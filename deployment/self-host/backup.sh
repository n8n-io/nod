#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
[ "${NOD_ENV_FILE:-.env}" = .env ] || { echo 'Backup and restore require the installation .env; unset NOD_ENV_FILE.' >&2; exit 1; }
usage() {
  echo 'Usage: sh backup.sh [--include-env] [--encrypt-passphrase-file /abs/path] [--keep N] /absolute/new-backup-directory' >&2
  exit 1
}
include_env=false
passphrase_file=${NOD_BACKUP_PASSPHRASE_FILE:-}
keep=${NOD_BACKUP_KEEP:-}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --include-env)
      include_env=true
      shift
      ;;
    --encrypt-passphrase-file)
      [ "$#" -ge 2 ] || usage
      passphrase_file=$2
      shift 2
      ;;
    --keep)
      [ "$#" -ge 2 ] || usage
      keep=$2
      shift 2
      ;;
    --)
      shift
      break
      ;;
    -*)
      usage
      ;;
    *)
      break
      ;;
  esac
done
[ "$#" -eq 1 ] || usage
case "$1" in /*) ;; *) echo 'Use an absolute backup path.' >&2; exit 1 ;; esac
if [ -n "$passphrase_file" ]; then
  case "$passphrase_file" in /*) ;; *) echo 'Use an absolute passphrase file path.' >&2; exit 1 ;; esac
  [ -f "$passphrase_file" ] && [ -r "$passphrase_file" ] || { echo 'Passphrase file does not exist or is not readable.' >&2; exit 1; }
  command -v openssl >/dev/null 2>&1 || { echo 'Encrypted backups require openssl in PATH.' >&2; exit 1; }
fi
if [ -n "$keep" ]; then
  printf '%s\n' "$keep" | grep -Eq '^[1-9][0-9]*$' || { echo '--keep must be a positive integer.' >&2; exit 1; }
fi
[ -f .env ] || { echo 'This installation has no .env.' >&2; exit 1; }
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?NOD_ENV_FILE[[:space:]]*=' .env; then
  echo 'Backup requires the installation .env; remove NOD_ENV_FILE from .env.' >&2
  exit 1
fi
if env | grep -Eq '^(NOD_AUTH_TOKEN|NOD_VAULT_KEY|NOD_POSTGRES_PASSWORD)='; then
  echo 'Keep server secrets in .env and unset shell overrides before backing up.' >&2
  exit 1
fi
if [ -n "${DATABASE_URL:-}" ] || grep -Eq '^[[:space:]]*(export[[:space:]]+)?DATABASE_URL[[:space:]]*=[[:space:]]*[^[:space:]]' .env; then
  echo 'This backup command supports the bundled database only. Use your external database backup procedure.' >&2
  exit 1
fi
if [ -f source-revision ]; then revision=$(cat source-revision); else revision=$(git -C ../.. rev-parse HEAD); fi
[ "${#revision}" -eq 40 ] && printf '%s\n' "$revision" | grep -Eq '^[a-f0-9]{40}$' || { echo 'Invalid installation source revision.' >&2; exit 1; }
running=$(docker compose --file compose.yaml --env-file .env ps --status running --services)
printf '%s\n' "$running" | grep -Fx postgres >/dev/null || { echo 'Start the bundled PostgreSQL service before backing up.' >&2; exit 1; }
volume_for() {
  container=$(docker compose --file compose.yaml --env-file .env ps --all --quiet "$1")
  [ -n "$container" ] || { echo "Missing $1 container." >&2; exit 1; }
  volume=$(docker inspect --format "{{range .Mounts}}{{if eq .Destination \"$2\"}}{{.Name}}{{end}}{{end}}" "$container")
  [ -n "$volume" ] || { echo "Missing $1 data volume." >&2; exit 1; }
  printf '%s\n' "$volume"
}
server_volume=$(volume_for server /var/lib/nod)
workspace_volume=$(volume_for workspace /workspace)
tools_volume=$(volume_for workspace /home/node)
browser_volume=$(volume_for browser /data)
helper_image=node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20
docker image inspect "$helper_image" >/dev/null 2>&1 || docker pull "$helper_image" >/dev/null
backup=$1
mkdir "$backup"
stopped=false
staging=
is_completed_backup() {
  [ ! -L "$1" ] && [ -d "$1" ] && [ -f "$1/complete" ] || return 1
  marker=$(cat "$1/complete" 2>/dev/null || true)
  case "$marker" in
    nod-self-host-backup-v1|nod-self-host-backup-v2|nod-self-host-backup-v2-enc) return 0 ;;
    *) return 1 ;;
  esac
}
prune_old_backups() {
  parent=$(dirname "$backup")
  backup_real=$(cd "$backup" && pwd -P) || return 0
  for candidate in "$parent"/*; do
    is_completed_backup "$candidate" || continue
    candidate_real=$(cd "$candidate" && pwd -P) || continue
    [ "$candidate_real" != "$backup_real" ] || continue
    newer=0
    for other in "$parent"/*; do
      is_completed_backup "$other" || continue
      [ "$other" != "$candidate" ] || continue
      if [ "$other" -nt "$candidate" ]; then
        newer=$((newer + 1))
      elif [ ! "$candidate" -nt "$other" ]; then
        other_real=$(cd "$other" && pwd -P) || continue
        if [ "$other_real" = "$backup_real" ] || [ "$(printf '%s\n%s\n' "$candidate" "$other" | LC_ALL=C sort | tail -n 1)" = "$other" ]; then
          newer=$((newer + 1))
        fi
      fi
    done
    if [ "$newer" -ge "$keep" ]; then
      rm -rf "$candidate" || true
    fi
  done
}
cleanup() {
  result=$?
  trap - EXIT HUP INT TERM
  if [ -n "$staging" ] && [ -d "$staging" ]; then
    rm -rf "$staging"
  fi
  if [ "$stopped" = true ]; then
    for service in browser workspace server; do
      if printf '%s\n' "$running" | grep -Fx "$service" >/dev/null; then
        docker compose --file compose.yaml --env-file .env start "$service" >/dev/null || result=1
      fi
    done
  fi
  if [ "$result" -ne 0 ]; then
    rm -f "$backup/complete" "$backup/backup.tar.enc"
    printf 'Backup incomplete: %s\n' "$backup" >&2
  else
    if [ -n "$keep" ]; then
      prune_old_backups || true
    fi
    printf 'Backup saved: %s\n' "$backup"
    if [ "$include_env" = false ]; then
      echo 'Note: .env was excluded from this backup. Keep a separate encrypted copy of .env (including NOD_VAULT_KEY).'
    fi
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
if [ -n "$passphrase_file" ]; then
  staging=$(mktemp -d)
  chmod 700 "$staging"
  payload=$staging
else
  payload=$backup
fi
stopped=true
docker compose --file compose.yaml --env-file .env stop server browser workspace >/dev/null
if [ "$include_env" = true ]; then
  cp .env "$payload/.env"
fi
printf '%s\n' "$revision" > "$backup/source-commit"
docker compose --file compose.yaml --env-file .env exec -T postgres pg_dump -U nod -d nod --format=custom > "$payload/postgres.dump"
archive_volume() {
  docker run --rm --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE \
    --security-opt no-new-privileges:true --mount "type=volume,src=$1,dst=/data,readonly" \
    --entrypoint tar "$helper_image" -C /data -czf - . > "$payload/$2.tar.gz"
}
archive_volume "$server_volume" server-data
archive_volume "$workspace_volume" workspace-data
archive_volume "$tools_volume" workspace-tools
archive_volume "$browser_volume" browser-data
if [ -n "$passphrase_file" ]; then
  set -- postgres.dump server-data.tar.gz workspace-data.tar.gz workspace-tools.tar.gz browser-data.tar.gz
  if [ "$include_env" = true ]; then
    set -- .env "$@"
  fi
  tar -C "$staging" -cf "$staging/backup.tar" "$@"
  openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -md sha256 -pass "file:$passphrase_file" -in "$staging/backup.tar" -out "$backup/backup.tar.enc"
  printf 'nod-self-host-backup-v2-enc\n' > "$backup/complete"
else
  printf 'nod-self-host-backup-v2\n' > "$backup/complete"
fi
