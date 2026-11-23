# Folio deployment on Hetzner

The server checks GitHub `main` roughly every five minutes using one read-only repository deploy key. Open Folio tabs do not defer compatible releases.

`update.sh` fetches the exact revision, checks that it descends from the privacy release and the active revision, and stages application source from an allowlist. `release.sh` checks shared-host capacity, builds from locked dependencies, and runs type-checking, the test suite, and the private-page serialization check. It proves the new schema against an isolated SQLite copy. Releases that alter existing database objects require a maintenance window.

The new Folio backend starts before the internal router redirects requests. The previous backend gets a short drain window. Live collaboration reconnects and the router retains assets from the two most recent builds. Existing tabs load the updated interface on refresh.

## Operations on Hetzner

| Operation | Command |
| --- | --- |
| See the next check | `systemctl list-timers folio-update.timer` |
| See results | `journalctl -u folio-update.service -n 60 --no-pager` |
| Check the current GitHub revision without deployment | `bash /opt/folio-workspace/bin/update.sh --check` |
| Check now | `systemctl start folio-update.service` |
| Pause checks | `systemctl disable --now folio-update.timer` |
| Resume checks | `systemctl enable --now folio-update.timer` |

A failed revision is recorded in `/opt/folio-workspace/failed-release`. The build log or cutover error is in the service journal. A newer commit is eligible for a fresh attempt.

## Host ownership and rollback

The installed updater files live under `/opt/folio-workspace/bin`. Updates fetch application source only. Review and install changes to updater policy separately. Keep `/opt/folio-workspace/.env`, the data directory, and the private deploy key on Hetzner. The SQLite backups are in `/opt/folio-workspace/backups`.

If a live check fails after deployment, pause the timer and inspect the journal and the stopped rollback container. Folio's internal Caddy configuration is at `/opt/folio-workspace/router/Caddyfile`. Its route can be switched back to the previous healthy backend while keeping the current database. Restore a backup only with a plan for any edits made after it was taken. Revoke the deploy key in the repository settings when retiring this updater.
