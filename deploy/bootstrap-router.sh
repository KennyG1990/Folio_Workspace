#!/usr/bin/env bash
set -euo pipefail
umask 077

app=/opt/folio-workspace
shared=deckwright-caddy
live=folio-workspace
router=folio-router
caddyfile=/opt/deckwright/Caddyfile
origin=https://folio.2-28-58-140.sslip.io
deckwright=https://2-28-58-140.sslip.io/api/health
stage="$(realpath -- "$(dirname "$0")")"
router_dir="$app/router"
new_route="$stage/Caddyfile.folio-route"
checkpoint="$app/backups/router-$(date +%Y%m%dT%H%M%SZ)"
shared_touched=0
router_started=0

test "$(hostname -s)" = ubuntu-4gb-nbg1-2
[[ "$stage" == "$app"/.rollout-install.* ]]
test "$(systemctl show -p ActiveState --value folio-update.timer)" = inactive
test "$(systemctl show -p ActiveState --value folio-update.service)" != activating
test ! -e "$app/active-backend"
! docker container inspect "$router" >/dev/null 2>&1
if docker network inspect folio-backend >/dev/null 2>&1; then
  test "$(docker network inspect -f '{{len .Containers}}' folio-backend)" = 0
fi
test -f "$caddyfile" && test ! -L "$caddyfile"
revision="$(cat "$app/current-release")"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]

exec 9>/run/lock/folio-release.lock
flock -n 9
exec 8>/run/lock/folio-github-update.lock
flock -n 8

check_public() {
  curl -fsS --max-time 8 "$deckwright" |
    python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"] is True'
  test "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "$origin/api/health")" = 401
}

rollback() {
  local result=$?
  trap - EXIT
  if (( result == 0 )); then return; fi
  set +e
  if (( shared_touched )); then
    cat "$checkpoint/Caddyfile" > "$caddyfile"
    if ! docker exec "$shared" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
      echo "Shared proxy rollback failed. Preserve both Folio paths for recovery." >&2
      exit "$result"
    fi
  fi
  if (( router_started )); then
    docker logs --tail 25 "$router" >&2
    docker rm -f "$router" >/dev/null
  fi
  for file in release.sh update.sh README.md; do
    if [ -f "$checkpoint/$file" ]; then install -m 0700 "$checkpoint/$file" "$app/bin/$file"; fi
  done
  check_public
  systemctl start folio-update.timer
  exit "$result"
}

check_public
install -d -m 0700 "$checkpoint"
cp -p -- "$caddyfile" "$checkpoint/Caddyfile"
cp -p -- "$app/bin/"{release.sh,update.sh,README.md} "$checkpoint/"
trap rollback EXIT

install -d -m 0755 "$router_dir" "$router_dir/assets"
mkdir "$stage/old-bundles"
docker cp "$live:/app/dist/assets/." "$stage/old-bundles"
python3 "$stage/rollout.py" assets "$stage/old-bundles" "$router_dir/assets" > "$router_dir/active-assets"
python3 "$stage/rollout.py" render "$live" "$revision" > "$router_dir/Caddyfile"
chmod 0644 "$router_dir/Caddyfile"

if ! docker network inspect folio-backend >/dev/null 2>&1; then
  docker network create --driver bridge folio-backend >/dev/null
fi
router_image="$(docker inspect -f '{{.Image}}' "$shared")"
docker run -d --name "$router" --network deckwright_default --restart unless-stopped \
  --memory 96m --cpus 0.5 --pids-limit 100 --cap-drop ALL --cap-add NET_BIND_SERVICE --security-opt no-new-privileges \
  --read-only --tmpfs /config --tmpfs /data --tmpfs /tmp \
  --mount "type=bind,source=$router_dir,target=/router,readonly" \
  --mount "type=bind,source=$router_dir/assets,target=/srv/folio-assets,readonly" \
  --log-opt max-size=10m --log-opt max-file=3 \
  "$router_image" caddy run --config /router/Caddyfile --adapter caddyfile >/dev/null
router_started=1
docker network connect folio-backend "$router"

ready=0
for attempt in {1..20}; do
  if docker exec "$shared" wget -q -T 3 -O - http://folio-router:3000/api/health 2>/dev/null |
    python3 -c 'import json,sys; assert json.load(sys.stdin)["status"] == "ok"' 2>/dev/null; then
    ready=1
    break
  fi
  sleep 1
done
test "$ready" = 1

python3 - "$checkpoint/Caddyfile" "$new_route" <<'PY'
from pathlib import Path
import sys
before, after = map(Path, sys.argv[1:])
old = before.read_bytes()
target = b"reverse_proxy folio-workspace:3000 {"
assert old.count(target) == 1
after.write_bytes(old.replace(target, b"reverse_proxy folio-router:3000 {"))
PY
docker exec -i "$shared" sh -c 'umask 077; cat > /tmp/Caddyfile.folio-routing' < "$new_route"
docker exec "$shared" caddy validate --config /tmp/Caddyfile.folio-routing --adapter caddyfile
cmp -s "$checkpoint/Caddyfile" "$caddyfile"
shared_touched=1
# Preserve the inode of the shared proxy's single-file bind mount.
cat "$new_route" > "$caddyfile"
docker exec "$shared" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
check_public
docker exec "$shared" wget -q -T 5 -O /dev/null http://folio-router:3000/api/health

printf '%s\n' "$live" > "$app/active-backend"
for file in release.sh update.sh rollout.py README.md; do
  install -m 0700 "$stage/$file" "$app/bin/$file"
done
trap - EXIT
printf 'Folio router is active on the existing authenticated route. Rollback files: %s\n' "$checkpoint"
