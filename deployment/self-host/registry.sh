#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
fail() { echo "$*" >&2; exit 1; }
mode=${1:-}
lock=compose.override.yaml
tag=${NOD_IMAGE_TAG:-}
case "$mode" in
  --verify) [ "$#" -eq 1 ] || exit 1 ;;
  --restore) [ "$#" -eq 2 ] || exit 1; lock=$2/compose.override.yaml ;;
  ''|--https)
    [ "$#" -le 1 ] || exit 1
    [ "${NOD_ENV_FILE:-.env}" = .env ] || fail 'Keep configuration in .env; unset NOD_ENV_FILE.'
    if [ -f .env ] && grep -Eq '^[[:space:]]*(export[[:space:]]+)?NOD_ENV_FILE[[:space:]]*=' .env; then
      fail 'Remove NOD_ENV_FILE from .env before installing.'
    fi
    if [ -n "$tag" ]; then
      case "$tag" in *[!0-9a-z.-]*) fail 'Invalid NOD_IMAGE_TAG.' ;; esac
      printf '%s\n' "$tag" | grep -Eq '^(edge|latest|sha-[a-f0-9]{40}|(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$' ||
        fail 'Use NOD_IMAGE_TAG=X.Y.Z, sha-<full SHA>, latest or edge.'
      lock=
    fi ;;
  *) fail 'Usage: NOD_IMAGE_TAG=<tag> sh registry.sh [--https]' ;;
esac
for file in compose.yaml .env.example docker-proxy.mjs Caddyfile setup.sh backup.sh restore.sh; do
  [ -f "$file" ] && [ ! -L "$file" ] || fail "Missing regular deployment file: $file"
done
[ ! -f .env ] || [ -z "${COMPOSE_PROJECT_NAME:-}" ] || fail 'Unset COMPOSE_PROJECT_NAME to use the project in .env.'
[ -f registry-revision ] || fail 'Download the matching deployment files and record their commit in registry-revision.'
revision=$(cat registry-revision)
[ "${#revision}" -eq 40 ] && printf '%s\n' "$revision" | grep -Eq '^[a-f0-9]{40}$' || fail 'Invalid registry-revision.'
case "$tag" in sha-*) [ -n "$lock" ] || [ "$tag" = "sha-$revision" ] || fail 'The commit tag does not match registry-revision.' ;; esac
[ -z "$lock" ] || [ -f "$lock" ] || fail "Missing $lock. For a new installation, set NOD_IMAGE_TAG on the command line."
unset DOCKER_DEFAULT_PLATFORM
platform=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
case "$platform" in linux/amd64|linux/arm64) ;; *) fail "Unsupported Docker platform: $platform. Use linux/amd64 or linux/arm64." ;; esac
candidate=$(mktemp ./registry.XXXXXXXX)
trap 'rm -f "$candidate"' EXIT
printf 'services:\n' > "$candidate"
for service in server browser workspace workspace-network; do
  repository=ghcr.io/zhgqthomas/nod-${service%-network}
  if [ "$service" != workspace-network ]; then
    if [ -n "$lock" ]; then
      digest=$(awk -v prefix="$repository@" '$1 == "image:" && index($2, prefix) == 1 { print substr($2, length(prefix)+1); exit }' "$lock")
    else
      digest=$(docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "$repository:$tag") ||
        fail "Cannot resolve $repository:$tag."
    fi
    [ "${#digest}" -eq 71 ] && printf '%s\n' "$digest" | grep -Eq '^sha256:[a-f0-9]{64}$' || fail "Invalid $service digest."
    image=$repository@$digest
    if [ "$mode" != --verify ]; then
      docker pull --platform "$platform" "$image" >/dev/null || fail "Cannot pull $image for $platform."
      actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
      [ "$actual" = "$platform $revision" ] || fail "$image reports '$actual'; expected '$platform $revision' from registry-revision."
    fi
  fi
  if [ "$mode" = --verify ]; then
    id=$(docker compose --file compose.yaml --env-file .env ps --all --quiet "$service")
    [ -n "$id" ] || fail "Missing $service container."
    actual=$(docker inspect --format '{{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$id")
    [ "$actual" = "$image $revision" ] || fail "The $service container does not match the installed digest and revision."
  fi
  printf '  %s:\n    image: %s\n    pull_policy: never\n' "$service" "$image" >> "$candidate"
  if [ "$service" != workspace-network ]; then printf '    build: !reset null\n' >> "$candidate"; fi
  if [ "$service" = server ]; then printf '    environment:\n      NOD_APP_VERSION: "%s"\n' "$revision" >> "$candidate"; fi
done
if [ -n "$lock" ]; then cmp -s "$candidate" "$lock" || fail "Image lock $lock does not match the deployment files."; fi
case "$mode" in --verify|--restore) exit 0 ;; esac
sh setup.sh >/dev/null
if [ "$mode" = --https ]; then set -- --profile https; fi
docker compose --file compose.yaml --file "$candidate" --env-file .env "$@" up -d --no-build --wait --wait-timeout 180
mv "$candidate" compose.override.yaml
printf 'Installed revision: %s. Image digests: compose.override.yaml\n' "$revision"
