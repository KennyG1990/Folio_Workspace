#!/usr/bin/env bash
set -euo pipefail
umask 077

app=/opt/folio-workspace
live=folio-workspace
network=deckwright_default
proxy=deckwright-caddy
base=node@sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844
origin=https://folio.2-28-58-140.sslip.io
deckwright=https://2-28-58-140.sslip.io/api/health

source_dir="$(realpath -- "$1")"
release="$2"
test "$(hostname -s)" = ubuntu-4gb-nbg1-2
[[ "$source_dir" == "$app"/.stage.*/source ]]
[[ "$release" =~ ^([0-9a-f]{40}|privacy-[0-9a-f]{12})$ ]]
stage="${source_dir%/source}"
image="folio-workspace:$release"
candidate="folio-workspace-next-${release:0:12}"
previous="folio-workspace-before-${release:0:12}"
fixture="$stage/fixture"
backup="$app/backups/$release.db"
unit_changed=0
promoted=0
schema_changed=0
probe=''

exec 9>/run/lock/folio-release.lock
flock -n 9 || exit 75
if [ -f /opt/deckwright/deploy.lock ]; then
  exec 7</opt/deckwright/deploy.lock
  flock -n 7 || { echo "Deckwright is deploying. Try again after it finishes."; exit 75; }
fi
test ! -e "$backup"
test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$live")" = "$app/data"
old_image="$(docker inspect -f '{{.Image}}' "$live")"
old_schema="$(docker exec "$live" sha256sum /app/prisma/schema.prisma | cut -d ' ' -f 1)"
test -f "$source_dir/prisma/schema.prisma"
new_schema="$(sha256sum "$source_dir/prisma/schema.prisma" | cut -d ' ' -f 1)"
! find "$source_dir" -maxdepth 2 \( -name '.env' -o -name 'folio.db*' -o -name .git \) -print -quit | grep -q .
test "$(awk '/^MemAvailable:/ { print $2 }' /proc/meminfo)" -ge 1250000

capacity() {
  bash /opt/deckwright/check-capacity.sh | python3 -c '
import json, sys
report = json.load(sys.stdin)
assert report["status"] == "PASS", report
print("Shared server capacity PASSED")
'
}

database_backup() {
  python3 - "$1" "$2" <<'PY'
from pathlib import Path
import sqlite3
import sys
src, dst = map(Path, sys.argv[1:])
assert src.is_file() and not dst.exists()
with sqlite3.connect(src.as_uri() + "?mode=ro", uri=True, timeout=15) as old:
    with sqlite3.connect(dst) as new:
        old.backup(new)
        assert new.execute("PRAGMA quick_check").fetchone() == ("ok",)
PY
}

json_health() {
  python3 -c 'import json,sys; report=json.load(sys.stdin); assert report.get("status")=="ok" or report.get("ok") is True'
}

wait_http() {
  local port="$1" attempt
  for attempt in {1..25}; do
    if curl -fsS --max-time 4 "http://127.0.0.1:$port/api/health" 2>/dev/null | json_health 2>/dev/null; then
      return
    fi
    sleep 1
  done
  return 1
}

verify_proxy() {
  local target="$1"
  docker exec "$proxy" wget -q -O - "http://$target:3000/api/health" | json_health
  curl -fsS --max-time 8 "$deckwright" | json_health
  test "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "$origin/api/health")" = 401
}

quiet_workspace() {
  curl -fsS --max-time 8 http://127.0.0.1:3300/api/health | python3 -c '
import json, sys
assert json.load(sys.stdin).get("activeCollaborators") == 0
'
}

run_app() {
  local name="$1" data="$2" port="$3" restart="$4"
  docker run -d --name "$name" --network "$network" --publish "127.0.0.1:$port:3000" \
    --restart "$restart" --init --memory 512m --cpus 0.75 --pids-limit 128 \
    --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
    --env-file "$app/.env" --env "APP_URL=$origin" \
    --mount "type=bind,source=$data,target=/data" --log-opt max-size=10m --log-opt max-file=3 \
    --health-cmd="node -e \"fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\"" \
    --health-interval 30s --health-timeout 5s --health-start-period 20s "$image" >/dev/null
}

sync_schema() {
  docker run --rm --network none --memory 512m --cpus 0.75 --pids-limit 100 \
    --cap-drop ALL --security-opt no-new-privileges --env DATABASE_URL=file:/data/folio.db \
    --mount "type=bind,source=$1,target=/data" "$image" \
    ./node_modules/.bin/prisma db push --skip-generate
}

finish() {
  local result=$?
  trap - EXIT
  if (( result == 0 )); then return; fi
  set +e
  if [ -n "$probe" ]; then docker rm -f "$probe" >/dev/null 2>&1; fi
  if (( unit_changed )); then
    if (( promoted )); then docker rename "$live" "$candidate"; fi
    docker rm -f "$candidate" >/dev/null 2>&1
    if (( schema_changed && !promoted )); then
      local failed="$app/backups/$release.failed"
      install -d -m 0700 "$failed"
      for f in folio.db folio.db-wal folio.db-shm; do
        if [ -e "$app/data/$f" ]; then mv -- "$app/data/$f" "$failed/$f"; fi
      done
      install -m 0600 -o 1000 -g 1000 "$backup" "$app/data/folio.db"
    fi
    if docker container inspect "$previous" >/dev/null 2>&1; then
      docker rename "$previous" "$live"
    fi
    docker start "$live" >/dev/null
    if wait_http 3300 && verify_proxy "$live"; then
      echo "Previous Folio release restored" >&2
    else
      echo "Previous Folio release needs operator attention" >&2
    fi
  fi
  if [ -z "$(docker ps -aq --filter "ancestor=$image")" ]; then docker image rm "$image" >/dev/null 2>&1; fi
  exit "$result"
}

trap finish EXIT
if [ "${FOLIO_AUTOMATIC:-0}" = 1 ] && ! quiet_workspace; then
  echo "Folio update deferred while a browser is connected."
  exit 75
fi
capacity
curl -fsS --max-time 8 "$deckwright" | json_health
install -d -m 0700 "$app/backups"
install -d -m 0700 -o 1000 -g 1000 "$fixture"
cp "$(dirname "$(realpath "$0")")/Dockerfile" "$source_dir/Dockerfile"
chown -R 1000:1000 "$source_dir"

if ! docker image inspect "$base" >/dev/null 2>&1; then docker pull "$base"; fi
docker run --rm --memory 950m --memory-swap 1200m --cpus 0.85 --pids-limit 128 \
  --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
  --env HOME=/tmp --env NODE_OPTIONS=--max-old-space-size=640 \
  --mount "type=bind,source=$source_dir,target=/app" --workdir /app "$base" sh -euc '
    npm install --prefix /tmp/folio-build-tools --no-audit --no-fund bun@1.4.5
    /tmp/folio-build-tools/node_modules/.bin/bun install --frozen-lockfile
    npm run build
    npm run lint
    node --import tsx --test src/lib/*.test.ts
    node --import tsx --input-type=module << "JS"
import assert from "node:assert/strict";
import { buildAgentIndexSyncPayload } from "./src/lib/agentIndex.ts";
const clock = "1795459026000-0000-release";
const pages = {
  private: { id: "private", mcpExposed: false, hlc: clock, markdown: "private test marker" },
  trashed: { id: "trashed", mcpExposed: true, isTrashed: true, hlc: clock, title: "trashed test marker" },
};
assert.deepEqual(buildAgentIndexSyncPayload(pages), [
  { id: "private", mcpExposed: false, consentHlc: clock },
  { id: "trashed", mcpExposed: false, consentHlc: clock },
]);
JS
    test -s dist/index.html
  '
docker build --network none --build-arg "BASE_IMAGE=$base" --label "io.folio.release=$release" --tag "$image" "$source_dir"
capacity

database_backup "$app/data/folio.db" "$fixture/folio.db"
chown 1000:1000 "$fixture/folio.db"
sync_schema "$fixture"
# Health-check the new code and migrated fixture without network access or live secrets.
probe="$(docker run -d --network none --init --memory 512m --cpus 0.75 --pids-limit 128 --cap-drop ALL \
  --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --env DATABASE_URL=file:/data/folio.db --mount "type=bind,source=$fixture,target=/data" "$image")"
test_result=1
for attempt in {1..25}; do
  if docker exec "$probe" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    test_result=0
    break
  fi
  sleep 1
done
if (( test_result != 0 )); then docker logs --tail 30 "$probe" >&2; fi
docker rm -f "$probe" >/dev/null
probe=''
test "$test_result" = 0

# Only the Folio service is paused from here through name promotion.
if [ "${FOLIO_AUTOMATIC:-0}" = 1 ] && ! quiet_workspace; then
  echo "Folio update deferred because a browser connected during the build."
  exit 75
fi
unit_changed=1
docker stop "$live" >/dev/null
database_backup "$app/data/folio.db" "$backup"
docker rename "$live" "$previous"
# The old app and candidate share no data until after the isolated schema check.
if [ "$new_schema" != "$old_schema" ]; then
  schema_changed=1
  sync_schema "$app/data"
fi
run_app "$candidate" "$app/data" 3300 unless-stopped
wait_http 3300
docker exec "$proxy" wget -q -O - "http://$candidate:3000/api/health" | json_health
docker rename "$candidate" "$live"
promoted=1
verify_proxy "$live"

record="$app/current-release.tmp"
printf '%s\n' "$release" > "$record"
mv -- "$record" "$app/current-release"
trap - EXIT
printf 'Folio release %s is healthy. Previous image %s, rollback container %s, SQLite backup %s\n' "$release" "$old_image" "$previous" "$backup"

# Keep the current and previous containers. Dispose of older containers and
# images made by this release script. Original or manually managed images stay.
while read -r container; do
  if [[ "$container" != folio-workspace-before-* || "$container" == "$previous" ]]; then continue; fi
  if [ "$(docker inspect -f '{{.State.Status}}' "$container")" != exited ]; then continue; fi
  retired_image="$(docker inspect -f '{{.Image}}' "$container")"
  label="$(docker image inspect -f '{{index .Config.Labels "io.folio.release"}}' "$retired_image")"
  if [[ ! "$label" =~ ^([0-9a-f]{40}|privacy-[0-9a-f]{12})$ ]]; then continue; fi
  docker rm "$container" >/dev/null || continue
  docker image rm "folio-workspace:$label" >/dev/null 2>&1 || true
done < <(docker ps -a --filter name=folio-workspace-before- --format '{{.Names}}')
