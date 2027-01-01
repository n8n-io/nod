#!/bin/sh
set -eu
set -C
cd "$(dirname "$0")"
umask 077
if env | grep -Eq '^(NOD_AUTH_TOKEN|NOD_VAULT_KEY|NOD_POSTGRES_PASSWORD)='; then
  echo 'Keep server secrets in .env and unset shell overrides before running setup or Compose.' >&2
  exit 1
fi
command -v docker >/dev/null 2>&1 || { echo 'Install Docker with Compose first.' >&2; exit 1; }
docker compose version >/dev/null
docker version --format '{{.Server.Version}}' >/dev/null
command -v openssl >/dev/null 2>&1 || { echo 'Install OpenSSL first.' >&2; exit 1; }
if [ -L .env ] || { [ -e .env ] && [ ! -f .env ]; }; then
  echo '.env must be a regular file.' >&2
  exit 1
fi
if [ -e .env ]; then
  echo 'Using the existing .env. Its keys and data are unchanged.'
else
  project=${COMPOSE_PROJECT_NAME:-nod-$(openssl rand -hex 8)}
  case "$project" in ''|*[!a-z0-9_-]*|[-_]*) echo 'COMPOSE_PROJECT_NAME must begin with a lowercase letter or digit and contain only lowercase letters, digits, hyphens or underscores.' >&2; exit 1 ;; esac
  if [ -n "$(docker ps --all --quiet --filter "label=com.docker.compose.project=$project")" ] ||
    [ -n "$(docker volume ls --quiet --filter "name=^${project}_")" ] ||
    [ -n "$(docker network ls --quiet --filter "label=com.docker.compose.project=$project")" ]; then
    echo 'That Compose project already has resources. Choose a different COMPOSE_PROJECT_NAME for this new installation.' >&2
    exit 1
  fi
  (
    sed '/^COMPOSE_PROJECT_NAME=/d; /^NOD_AUTH_TOKEN=/d; /^NOD_VAULT_KEY=/d; /^NOD_POSTGRES_PASSWORD=/d' .env.example
    printf 'COMPOSE_PROJECT_NAME=%s\n' "$project"
    printf 'NOD_AUTH_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'NOD_VAULT_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'NOD_POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    case "$(docker info --format '{{.SecurityOptions}}')" in *name=rootless*)
      socket=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
      printf 'NOD_DOCKER_SOCKET=%s\n' "${socket#unix://}"
    esac
  ) > .env
fi
# Select the bundled database profile from the effective DATABASE_URL.
# Preserve other profiles (for example, https) already configured in .env.
database_url=${DATABASE_URL-}
if [ -z "$database_url" ]; then
  database_url=$(sed -n 's/^DATABASE_URL=//p' .env | tail -n 1)
fi
profiles=$(sed -n 's/^COMPOSE_PROFILES=//p' .env | tail -n 1)
profiles=$(printf '%s' "$profiles" | tr -d '"')
if [ -z "$database_url" ]; then
  case ",$profiles," in
    *,local-database,*) ;;
    *) profiles=${profiles:+$profiles,}local-database ;;
  esac
else
  profiles=$(printf '%s' "$profiles" | awk -F, '{
    result = ""
    for (i = 1; i <= NF; i++) {
      if ($i != "" && $i != "local-database") {
        result = result (result == "" ? "" : ",") $i
      }
    }
    print result
  }')
fi
tmp_file=$(mktemp .env.XXXXXX)
awk -v profiles="$profiles" '
  /^COMPOSE_PROFILES=/ { if (!written) print "COMPOSE_PROFILES=" profiles; written=1; next }
  { print }
  END { if (!written) print "COMPOSE_PROFILES=" profiles }
' .env > "$tmp_file"
cat "$tmp_file" > .env
rm -f "$tmp_file"
chmod 600 .env

# The inactive PostgreSQL service is still interpolated by Compose. Supply a
# harmless value when an external DATABASE_URL makes the bundled DB unused.
compose_env=$(mktemp)
trap 'rm -f "$compose_env"' EXIT HUP INT TERM
if [ -n "$database_url" ] && [ -z "${NOD_POSTGRES_PASSWORD-}" ]; then
  printf '%s\n' 'NOD_POSTGRES_PASSWORD=external-database-not-used' > "$compose_env"
  docker compose --file compose.yaml --env-file .env --env-file "$compose_env" config --quiet
  # Stop a previously enabled bundled database when switching to an external URL.
  docker compose --profile local-database --file compose.yaml --env-file .env --env-file "$compose_env" stop postgres
else
  docker compose --file compose.yaml --env-file .env config --quiet
fi
rm -f "$compose_env"
trap - EXIT HUP INT TERM
printf '%s\n' 'Ready. Run: docker compose --file compose.yaml --env-file .env up -d --build --wait' 'The local-database profile is enabled only when DATABASE_URL is unset. Set DATABASE_URL in .env to use an external PostgreSQL server.' 'Open the configured NOD_PUBLIC_URL and enter NOD_AUTH_TOKEN from .env. For a remote server, open an SSH tunnel first.' 'For HTTPS on port 443, set NOD_PUBLIC_URL and run: docker compose --file compose.yaml --env-file .env up -d --build --wait'
