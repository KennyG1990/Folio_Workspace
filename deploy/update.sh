#!/usr/bin/env bash
set -euo pipefail
umask 077

app=/opt/folio-workspace
repo="$app/git"
url=git@github.com:KennyG1990/Folio_Workspace.git
branch=refs/heads/main
tracking=refs/remotes/origin/main
floor="$(cat "$app/github-release-floor")"
[[ "$floor" =~ ^[0-9a-f]{40}$ ]]
test "$(hostname -s)" = ubuntu-4gb-nbg1-2
check_only=0
case "${1:-}" in
  '') ;;
  --check) check_only=1 ;;
  *) echo "Usage: $0 [--check]" >&2; exit 2 ;;
esac

exec 8>/run/lock/folio-github-update.lock
flock -n 8
export GIT_SSH_COMMAND="ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=10 -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$app/ssh/github_known_hosts -i $app/ssh/github_ed25519"
export GIT_TERMINAL_PROMPT=0
if [ ! -d "$repo" ]; then
  git init --bare -q "$repo"
  git -C "$repo" config remote.origin.url "$url"
  git -C "$repo" config remote.origin.promisor true
  git -C "$repo" config remote.origin.partialclonefilter blob:none
fi
test "$(git -C "$repo" remote get-url origin)" = "$url"
git -C "$repo" fetch --quiet --no-tags --filter=blob:none origin "+$branch:$tracking"
revision="$(git -C "$repo" rev-parse "$tracking")"
active="$(cat "$app/current-release")"
if [ "$revision" = "$active" ]; then
  echo "Folio already runs $revision"
  exit 0
fi
git -C "$repo" merge-base --is-ancestor "$floor" "$revision"
if [[ "$active" =~ ^[0-9a-f]{40}$ ]]; then
  git -C "$repo" merge-base --is-ancestor "$active" "$revision"
fi
if [ -f "$app/failed-release" ] && [ "$(cat "$app/failed-release")" = "$revision" ]; then
  echo "Folio release $revision failed earlier. Waiting for a newer GitHub revision or operator retry." >&2
  exit 1
fi
if (( !check_only )) && ! curl -fsS --max-time 8 http://127.0.0.1:3300/api/health | python3 -c '
import json, sys
assert json.load(sys.stdin).get("activeCollaborators") == 0
'; then
  echo "Folio deployment of $revision deferred until the workspace has no connected browsers."
  exit 0
fi

stage="$(mktemp -d "$app/.stage.XXXXXXXX")"
cleanup() {
  result=$?
  trap - EXIT
  if (( !check_only && result != 0 && result != 75 )); then printf '%s\n' "$revision" > "$app/failed-release"; fi
  if [[ "$stage" == "$app"/.stage.* && -d "$stage" ]]; then rm -rf -- "$stage"; fi
  exit "$result"
}
trap cleanup EXIT
git -C "$repo" archive -o "$stage/source.tar" "$revision" -- \
  bun.lock firebase-applet-config.json index.html metadata.json package.json \
  prisma/schema.prisma server.ts src public tsconfig.json vite.config.ts
python3 "$app/bin/pack.py" unpack "$stage/source.tar" "$stage/source"
if (( check_only )); then
  echo "Source for $revision was authenticated, staged and validated."
  exit 0
fi
FOLIO_AUTOMATIC=1 bash "$app/bin/release.sh" "$stage/source" "$revision" || {
  result=$?
  if (( result != 75 )); then exit "$result"; fi
}
