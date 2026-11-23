#!/usr/bin/env bash
set -euo pipefail
umask 077

app=/opt/folio-workspace
live="$(cat "$app/active-backend")"
network=folio-backend
router=folio-router
proxy=deckwright-caddy
base=node@sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844
origin=https://folio.2-28-58-140.sslip.io
deckwright=https://2-28-58-140.sslip.io/api/health

source_dir="$(realpath -- "$1")"
release="$2"
test "$(hostname -s)" = ubuntu-4gb-nbg1-2
[[ "$source_dir" == "$app"/.stage.*/source ]]
[[ "$release" =~ ^[0-9a-f]{40}$ ]]
stage="${source_dir%/source}"
image="folio-workspace:$release"
candidate="folio-app-${release:0:12}"
fixture="$stage/fixture"
backup="$app/backups/$release-$(date +%s).db"
route="$app/router/Caddyfile"
previous_route="$stage/Caddyfile.previous"
route_changed=0
candidate_started=0
probe=''
builder=''

exec 9>/run/lock/folio-release.lock
flock -n 9 || exit 75
if [ -f /opt/deckwright/deploy.lock ]; then
  exec 7</opt/deckwright/deploy.lock
  flock -n 7 || { echo "Deckwright is deploying. Try again after it finishes."; exit 75; }
fi
test ! -e "$backup"
test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$live")" = "$app/data"
old_image="$(docker inspect -f '{{.Image}}' "$live")"
test -f "$source_dir/prisma/schema.prisma"
[[ "$live" =~ ^(folio-workspace|folio-app-[0-9a-f]{12})$ ]]
test -f "$route"
cp "$route" "$previous_route"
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

wait_backend() {
  local target="$1" attempt
  for attempt in {1..25}; do
    if docker exec "$router" wget -q -T 4 -O - "http://$target:3000/api/health" | json_health 2>/dev/null; then
      return
    fi
    sleep 1
  done
  return 1
}

verify_proxy() {
  local expected="$1"
  docker exec "$proxy" wget -S -T 6 -O /dev/null "http://$router:3000/api/health" 2>&1 |
    tr -d '\r' | awk -v expected="$expected" 'tolower($1) == "x-folio-release:" && $2 == expected { found=1 } END { exit !found }'
  curl -fsS --max-time 8 "$deckwright" | json_health
  test "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "$origin/api/health")" = 401
}

run_app() {
  docker run -d --name "$candidate" --network "$network" \
    --restart unless-stopped --init --memory 512m --cpus 0.75 --pids-limit 128 \
    --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
    --env-file "$app/.env" --env "APP_URL=$origin" \
    --mount "type=bind,source=$app/data,target=/data" --log-opt max-size=10m --log-opt max-file=3 \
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
  if [ -n "$builder" ]; then docker rm -f "$builder" >/dev/null 2>&1; fi
  if [ -n "$probe" ]; then docker rm -f "$probe" >/dev/null 2>&1; fi
  if (( route_changed )); then
    cp "$previous_route" "$route.restore"
    mv -- "$route.restore" "$route"
    if ! docker exec "$router" caddy reload --config /router/Caddyfile --adapter caddyfile; then
      echo "Router rollback failed. Both backends remain available for recovery." >&2
      exit "$result"
    fi
    echo "Previous Folio route restored" >&2
  fi
  if (( candidate_started )); then docker rm -f "$candidate" >/dev/null 2>&1; fi
  if [ -z "$(docker ps -aq --filter "ancestor=$image")" ]; then docker image rm "$image" >/dev/null 2>&1; fi
  exit "$result"
}

trap finish EXIT
capacity
verify_proxy "$(cat "$app/current-release")"
install -d -m 0700 "$app/backups"
install -d -m 0700 -o 1000 -g 1000 "$fixture"
install -d -m 0700 -o 1000 -g 1000 "$stage/build-cache"

if ! docker image inspect "$base" >/dev/null 2>&1; then docker pull "$base"; fi
# Build in one disposable layer. Mount package-manager caches outside the
# image so the server keeps neither a duplicate build tree nor BuildKit layers.
builder="$(docker create --memory 950m --memory-swap 1200m --cpus 0.85 --pids-limit 128 \
  --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
  --label "io.folio.release=$release" \
  --mount "type=bind,source=$stage/build-cache,target=/build-cache" --workdir /app "$base" sh -euc '
    export HOME=/build-cache NODE_OPTIONS=--max-old-space-size=640 BUN_INSTALL_CACHE_DIR=/build-cache/bun
    npm install --prefix /build-cache/tools --no-audit --no-fund bun@1.4.5
    /build-cache/tools/node_modules/.bin/bun install --frozen-lockfile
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
  ')"
tar --owner=1000 --group=1000 --transform='s,^source,app,' -C "$stage" -cf - source |
  docker cp -a - "$builder:/"
docker start -a "$builder"
test "$(docker inspect -f '{{.State.ExitCode}}' "$builder")" = 0
docker commit --change 'ENV NODE_ENV=production HOME=/tmp' --change 'EXPOSE 3000' \
  --change 'CMD ["node","--import","tsx","server.ts"]' "$builder" "$image"
docker rm "$builder" >/dev/null
builder=''
test "$(realpath -- "$stage/build-cache")" = "$stage/build-cache"
rm -rf -- "$stage/build-cache"
capacity

database_backup "$app/data/folio.db" "$fixture/folio.db"
chown 1000:1000 "$fixture/folio.db"
python3 "$app/bin/rollout.py" snapshot "$fixture/folio.db" "$stage/schema-before.json"
sync_schema "$fixture"
python3 "$app/bin/rollout.py" plan "$stage/schema-before.json" "$fixture/folio.db" "$stage/schema-plan.json"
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

# The old app remains available while additive schema and the candidate start.
database_backup "$app/data/folio.db" "$backup"
python3 "$app/bin/rollout.py" apply "$app/data/folio.db" "$stage/schema-plan.json"
run_app
candidate_started=1
wait_backend "$candidate"
mkdir "$stage/bundles"
docker cp "$candidate:/app/dist/assets/." "$stage/bundles"
python3 "$app/bin/rollout.py" assets "$stage/bundles" "$app/router/assets" > "$stage/assets.txt"
python3 "$app/bin/rollout.py" render "$candidate" "$release" > "$route.next"
chmod 0644 "$route.next"
docker exec "$router" caddy validate --config /router/Caddyfile.next --adapter caddyfile
route_changed=1
mv -- "$route.next" "$route"
docker exec "$router" caddy reload --config /router/Caddyfile --adapter caddyfile
verify_proxy "$release"

record="$app/current-release.tmp"
printf '%s\n' "$release" > "$record"
printf '%s\n' "$candidate" > "$app/active-backend.tmp"
mv -- "$app/active-backend.tmp" "$app/active-backend"
mv -- "$record" "$app/current-release"
trap - EXIT
printf 'Folio release %s is healthy. Previous image %s, rollback container %s, SQLite backup %s\n' "$release" "$old_image" "$live" "$backup"
sleep 25
if ! docker stop --time 10 "$live" >/dev/null; then echo "Drain completed but the old Folio container needs attention" >&2; fi
if python3 "$app/bin/rollout.py" retain-assets "$app/router/assets" "$stage/assets.txt" "$app/router/active-assets"; then
  install -m 0600 "$stage/assets.txt" "$app/router/active-assets"
else
  echo "Bundle retention needs attention. Active and previous assets remain available." >&2
fi

# Keep the new backend and the one it replaced. Reclaim only this updater's
# older stopped containers. The original pre-router container stays available.
while read -r container; do
  if [[ "$container" != folio-app-* || "$container" == "$live" || "$container" == "$candidate" ]]; then continue; fi
  if [ "$(docker inspect -f '{{.State.Status}}' "$container")" != exited ]; then continue; fi
  retired_image="$(docker inspect -f '{{.Image}}' "$container")"
  label="$(docker image inspect -f '{{index .Config.Labels "io.folio.release"}}' "$retired_image")"
  if [[ ! "$label" =~ ^([0-9a-f]{40}|privacy-[0-9a-f]{12})$ ]]; then continue; fi
  docker rm "$container" >/dev/null || continue
  docker image rm "folio-workspace:$label" >/dev/null 2>&1 || true
done < <(docker ps -a --filter name=folio-app- --format '{{.Names}}')
