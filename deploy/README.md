# Folio deployment on Hetzner

The server checks GitHub `main` roughly every five minutes. It uses one read-only repository deploy key and polls outbound to GitHub. Connected Folio browsers defer promotion. The next quiet check picks up the newest eligible commit.

`update.sh` fetches the exact revision, checks that it descends from the privacy release and the active revision, and stages application source from an allowlist. `release.sh` checks shared-host capacity, builds with the locked dependencies, runs type-checking and tests, and checks the private-page serialization rule. It boots the candidate on an isolated database copy before touching the live application. The cutover backs up SQLite and preserves the old container for rollback. Folio continues using its existing HTTPS route and persistent data directory.

## Operations on Hetzner

| Operation | Command |
| --- | --- |
| See the next check | `systemctl list-timers folio-update.timer` |
| See results | `journalctl -u folio-update.service -n 60 --no-pager` |
| Check the current GitHub revision without deployment | `bash /opt/folio-workspace/bin/update.sh --check` |
| Check now | `systemctl start folio-update.service` |
| Pause checks | `systemctl disable --now folio-update.timer` |
| Resume checks | `systemctl enable --now folio-update.timer` |

A failed revision is recorded in `/opt/folio-workspace/failed-release`. The build log or cutover error is in the service journal. A newer commit is eligible for a fresh attempt. Capacity and connection checks can defer a release without recording a failed revision.

## Host ownership and rollback

The installed updater files live under `/opt/folio-workspace/bin`. Updates fetch application source only. Review and install changes to updater policy separately. Keep `/opt/folio-workspace/.env`, the data directory, and the private deploy key on Hetzner. The SQLite backups are in `/opt/folio-workspace/backups`.

If a live check fails after deployment, pause the timer and inspect the journal and the stopped rollback container. Keep the current database while checking compatibility with the previous image. Restore a backup only with a plan for any edits made after it was taken. Revoke the deploy key in the repository settings when retiring this updater.
