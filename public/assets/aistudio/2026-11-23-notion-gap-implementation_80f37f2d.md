# Folio Workspace implementation plan

Roadmap status: SPECIFIED · November 23, 2026

First implementation slice: VERIFIED on a local production build.

## Goal

Run one active project in Folio for a week. Move its notes, tracker, attachments, and agent handoffs. Finish with a clean-server restore that can reopen the project. Add features in the order needed to pass that test. Team workflows follow once the personal workspace can carry real data.

Baseline: `KennyG1990/Folio_Workspace` at `f561b9b6fa18a37d4e5ea3c71a8251930bae8a8a`. [Deployment record](F:/DEV_ENV/plans/2026-11-23-folio-workspace-hetzner.md)

Folio uses a React workspace engine, encrypted IndexedDB and CRDT sync, an Express API, and SQLite through Prisma. Build on the existing page model, agent index, importer, search, and attachment store. This document is the plan and handoff for the local source export. There were no Folio backlog, handoff, capability-map, or decision records in the checked GitHub tree or matching Folio entries in the indexed workspace. The global workflow governs Git operations and live deployment.

## Implementation order

| Order | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| 1 · P0 | **Private pages and agent indexing.** Use a content-free removal record for private or trashed pages. Make user-created pages private by default. Follow with server-side revocation ordering and an audit of attachment, history, and AI paths against their privacy labels. | Existing page flag and `AgentDocumentIndex` | The browser request contains only the ID and removal flag for a private or trashed page. An opted-in page is indexed. Revocation removes it. The follow-up proves stale clients and concurrent updates cannot restore revoked access. |
| 2 · P0 | **Automatic history and disaster recovery.** Extend manual Markdown checkpoints to versions of full pages and properties. Schedule encrypted, portable backups with manifests for attachment bytes and required key material. | Privacy rules from 1 | Recover a previous version and a deleted page. Restore a snapshot to a clean instance and open a page, database, and attachment. Report missing keys and corrupt backups before writing. |
| 3 · P1 | **Related databases and linked views.** Add stable row references, reverse relations, rollups, and views with persisted filters, sort and grouping over one source. Reuse the existing database editor and views. | History safety from 2 for data-model changes | A task appears in a global backlog and its project view. An edit reaches both and changes the rollup. Deleted, missing, and filtered rows resolve predictably without duplicating data. |
| 4 · P1 | **Project migration.** Extend the importer with a manifest, dry run, stable source IDs, parent and link remapping, typed columns, and attachment handling. Use the richer source data where export formats lose relationships. | 2 and 3 | Import one representative project and compare hierarchy, links, rows and attachment hashes. A second run is idempotent. The report identifies every omission. |
| 5 · P1 | **Cross-device and offline reliability.** Exercise the existing outbox, collaboration channel and attachment retry path. Surface pending edits, failed uploads and key mismatch separately. | 1 and 2 | Edit the same page on two paired devices, take one offline, attach a file, restart, then reconnect. Both devices converge and the attachment hash matches. No success indicator while changes are pending. |
| 6 · P1 | **Scoped agent access on Hetzner.** Give machine clients a route that can use Folio's OAuth and Bearer authorization. Keep the owner browser sign-in and verify origin and access policies by path. | 1 and its revocation follow-up. Owner approval for proxy changes. | One real MCP client reads an approved spec and posts a handoff. Private and out-of-scope pages stay inaccessible. Revocation denies the next request. Deckwright remains healthy. |
| 7 · P2 | **Named accounts and per-page sharing.** Introduce users and sessions, then owner/view/comment/edit roles checked by HTTP, WebSocket, search, exports and attachment reads. | 1 and 5 | Invite a guest to one spec. Verify read, comment, and edit permissions independently, sibling pages stay private, and revocation ends access. |
| 8 · P2 | **Comments and reviews in context.** Add anchored page and block threads, mentions, inbox notifications, and resolution. Reuse agent-board thread concepts where the data model fits. | 7 | A guest comments on a paragraph, the owner receives the mention, and the thread stays attached after an edit. Deleted anchors remain understandable. |
| 9 · P2 | **Search quality on real data.** Benchmark the current local index before changing ranking. Improve task, project and attachment results where the corpus shows a gap. Respect page permissions when 7 ships. | 4 for the corpus. 7 for shared search. | Measure ten known queries on the migrated project. Aim for the correct result in the top three for at least nine. Closed or unauthorized content stays out of the corresponding results. |
| 10 · P2 | **Daily navigation and capture.** Add pinned projects and collapsible sidebar groups around the existing editor, search and quick capture. Verify desktop and narrow layouts. | Existing UI. Independent of the data-model work. | Open a pinned project, capture a note, and return to the same page using keyboard-only navigation. Hidden sections stay hidden after reload. |

The first migration is an isolated project copy. Complete 1–6 and pass the week-long project and clean restore checks before relying on Folio as the main workspace. Add 7 and 8 before moving shared workflows. The ten rows are ordered by dependency and switching impact.

## First implementation slice · Index request privacy

- Client entry point: `src/hooks/useWorkspaceEngine.ts`. Keep `POST /api/agent-index/sync` and its existing response. Construct a removal record with only the page ID and `mcpExposed: false` before reading any document fields. A page must be explicitly exposed and active to include its title, Markdown, database values or tags. Set the flag to false on create and import. Copies and templates share the new-page path. Existing stored settings and built-in example pages keep their recorded flags.
- Server entry point: `server.ts`. Add a schema branch for removal records and reuse the existing indexed-row deletion. Allow the old wire format so cached clients can still remove their rows. Parsing a legacy request happens after it reaches the server. Deploying the corrected browser bundle and refreshing older sessions are required to stop those clients from transmitting content.
- Reuse the current page-state and encryption code. An ID-only removal record lets the existing API delete the corresponding derived data without receiving its contents. In one browser, queue a fresh copy from the current page state behind any request in flight. Apply the server's batch in a transaction. Cross-device stale-write rejection and independent checks on history, attachments and AI calls remain in P0 follow-up.
- Local checks use a new SQLite test database and a headless browser. Cover private text and database fields, a public page, opt-in, opt-out, trashed content, and a malformed request. Inspect the actual browser POST and query the database for each transition. Run the repository tests and production build. Keep the pinned export as the rollback baseline.
- Local source changes are the scope of this pass. A release pairs the browser and server builds, uses an approved deploy to the existing container, and checks the live request and a fresh app session. Data already sent or retained in logs or backups needs a separate audit.

## Implementation record

- Added `src/lib/agentIndex.ts` and its regression tests. The browser now branches before reading title, blocks, database content or tags from any private or trashed page. Its index request carries only the page ID and removal flag for those pages.
- Updated `src/hooks/useWorkspaceEngine.ts`, `src/components/TopBar.tsx`, and `src/components/BlockEditor.tsx`. New and imported pages start with agent access off. The UI describes the setting and explains that turning it on sends page contents to the server. Existing stored flags were preserved.
- Updated `server.ts` to accept ID-only removal records, atomically update the index, and continue accepting legacy requests. The storage schema is unchanged. The pinned GitHub archive is the rollback baseline.
- `node --import tsx --test src/lib/*.test.ts` passed 87 tests. This includes the new test that detects any read of private document fields before serialization.
- `npm run lint` passed. Prisma 6.19.0 client generation and the Vite 8.3.8 production build passed on the frozen Bun dependencies.
- Headless Chrome against the production bundle verified private page creation and editing, private CSV import, opt-in, opt-out, and trash. Browser requests and SQLite rows agreed. A malformed mixed request returned 400 and preserved the previously indexed row. A legacy request could still revoke an index row. Evidence directory: `F:\DEV_ENV\.tmp\folio-privacy-20261123\05bc10f108`.
- Live Hetzner deployment is pending. Production remains on the pinned baseline. A corrected browser bundle and server must ship together. Review previously indexed copies, including any retained database files or backups, and address stale-write ordering as the remaining P0 work.

Commit point: Keep private Folio pages out of agent indexing.

## After-action review

- Paired browser request capture with the actual SQLite table. This distinguishes a browser leak from a correctly functioning server-side filter.
- The frozen install initially ran via the wrong Windows shim. A retry through `bun.cmd` completed. The build and lint checks ran after installation and Prisma generation.
- The Windows Prisma schema engine failed during `db push` with both absolute and relative URLs. `prisma migrate diff` generated SQLite DDL from the same schema. Applying it to a fresh fixture enabled the real Express, Prisma and browser integration test. The hosted database was outside that test.
- Highest remaining risk is a stale browser or second device re-indexing a page using older consent state. Verify revocation ordering across devices and the rollout behavior of cached clients before closing the full privacy item.
