# Folio product spec for becoming the daily workspace

**Status · SPECIFIED**  
**Baseline · November 23, 2026, deployed revision 98bd68a**  
**Primary user · Someone running several technical projects with both human and agent contributors**

I would choose Folio when it lets me return to a project after a week away, establish what actually changed, and take the correct next action faster than I can in my existing Notion setup. The first screen should answer four questions. What changed? What is confirmed? What is waiting on me? Where do I continue?

Notion already offers a cross-project task home, owned and verified wiki pages, and scoped custom agents with activity logs. Folio's opportunity is to make project work, supporting evidence, and proposed changes available together by default. The advantage needs to show up in ordinary work, including when the owner comes back after several days away. [Notion tasks and sprints](https://www.notion.com/help/sprints) · [Notion page verification](https://www.notion.com/help/wikis-and-verified-pages) · [Notion Custom Agents](https://www.notion.com/help/custom-agents)

The deployed Folio interface exposes project tools, agent discussions, and integrations through separate surfaces. In the reviewed workspace, the list of tools appeared above the project tree. Give the upcoming decisions and active work the space and priority they currently compete for.

## Product requirements

### P0 · Home shows what needs attention

Open into **Home** with three sections. **Resume** opens the last project and restores its active document or work item. **Needs me** shows decisions, proposals, and blockers that have a named owner and require the current person's action. **Changed since my last visit** groups material events by project and links to the exact changed item. Routine saves and agent chatter stay in their source views.

The primary navigation is Home, Projects, Inbox, and Search. The editor, graphs, databases, and integration tools remain reachable from the project, command palette, or a tools menu. A new workspace opens with a create-project action and an explicitly labeled sample option. A user can dismiss or snooze an item without changing its underlying status. A grouped event keeps its unread state until the user views it or marks it read.

**Acceptance.** Starting at Home with three active projects, find a blocked task, review a waiting decision, and reopen a recently edited spec. Each takes at most two actions after identifying the item. A disconnected integration displays its last observation and the time it was checked. A user with access to one project sees only that project's names, items, and counts.

### P0 · Each project has a useful default page

Use Folio's existing Project and Decision types. Every active project has one accountable owner, a one-sentence outcome, one current work item, an explicit next action with an owner, and a visible blocker if one exists. Optional sections hold active decisions, recent evidence, and links to the working documents and repository. A project waiting for outside input shows the dependency and who can move it.

Configure an authoritative source for each externally synced field. If GitHub owns issue state, the project page reads that state with its source and timestamp. A Folio-owned decision stays editable in Folio. A failed refresh preserves the last known value and labels it with its age. Dependencies reference stable work-item IDs. The project page can explain the blocker by following those links.

**Acceptance.** In the example of a code fix that passed CI while a runtime check remains open, the project page shows both facts and leads directly to the runtime check. Rename the project, move its work document, and reopen previously shared internal links. They resolve to the same objects. A missing owner or inaccessible source has an explicit state.

**Example project summary.** The board shows that a build passed CI on commit A, the test server is still running build B, and Riley owns the live check after A is deployed. The next action opens the one check for build A. The decision beside it links to the reason that check was made a release requirement.

### P0 · Decision and status changes retain their evidence

Keep decisions as short records with an owner, choice, rationale, alternatives considered, effective date, and links to supporting evidence. A successor decision links back to the earlier one so a returning user can see why the direction changed. Cite evidence for consequential milestones at the level at which it was observed. A release record can show the tested commit, the installed build, and the live acceptance result as distinct observations.

An evidence reference carries its source, the revision or run it applies to, the method, observation time, and who or what recorded it. Use a stable link to the original source wherever possible. Notes and agent summaries can propose claims. An accepted team decision or a qualifying source event can update the corresponding status. A newer revision, failed check, revoked source, or expired observation flags the affected status and explains why.

**Acceptance.** Link a passing CI run from yesterday to release A, then work on release B. Folio shows success for A and an open check for B. A contributor can see the source and reason in one action. Moving or superseding a decision preserves its history. If evidence becomes inaccessible, dependent users see a generic unavailable state and no private title, excerpt, or count.

### P0 · Changes proposed by agents can be reviewed before they land

Give the existing approval queue a human-facing review view for both agent and human proposals. The first slice covers a task update, a decision draft, and a bounded edit to a Folio document. Each proposal displays its author, project, exact before-and-after change, source references, and the revision it was drafted against. The reviewer can approve one change, request a revision, or dismiss it from where they already work.

The destination rechecks access, the target revision, and the proposal ID before applying. If the source changed in the meantime, show the conflict and refresh the diff for a new decision. Approval authorizes application. Application has its own confirmed outcome and links to the updated item. The agent can read the decision and outcome within its scope. The first slice applies Folio changes only and can link to work owned in another system.

**Acceptance.** Generate two competing updates to one item. Approve one and replay the submission. The visible state changes once. The second proposal displays a conflict with the newer state. Revoke the reviewer's access between opening and approving a proposal. Application is denied and the denial is recorded without revealing the newly restricted content.

### P1 · People and agents start from the same project context

Add **Resume brief** on the project page. It assembles the goal, last confirmed change, open decisions, current blocker, and next action from the underlying records. The brief links to those records, names its sources, and shows when they were last checked. It works as a deterministic view. An optional summary can explain the same facts in prose, with source links and conflicts visible.

Let a user copy the brief or hand it to an authorized agent. Generate each version for its recipient's access. Store a reference to which revisions were included so the next session can tell if its brief has aged. One human and two agents looking at the same project can independently identify the accepted current work and remaining uncertainty.

**Acceptance.** Open the brief with a source unavailable and two contradictory claims recorded. The output identifies the unavailable source and the conflict. An older copied brief carries its source timestamp. A recipient with narrower access can read the permitted facts and links without seeing restricted content or metadata.

### P1 · Common editing work feels dependable

Make the everyday editor paths easy to discover and consistent with browser and operating-system conventions. Cover rich-text paste, text selection across blocks, moving sections, undo and redo, internal link insertion, keyboard navigation, and quick capture into a chosen project. Distinguish saving, saved locally, synced, and failed using messages that describe actual state. Preserve the edit and cursor when a retry is safe. Keep the common project and review actions usable on a narrow screen.

**Acceptance.** In a real browser, exercise twenty fixed editing cases covering headings, nested lists, tables, quotes, code, link targets, undo, redo, and browser back. Preserve content and structure for the supported formats. Complete the Home-to-project-to-proposal path using a keyboard and at a 390 CSS-pixel viewport. Record reproducible exceptions at the specific interaction step.

## Implementation boundaries

| Surface | Reuse and extend |
| --- | --- |
| Project screen | Project and Decision page types, the sidebar and project pins, the editor, and existing command palette. Store the project fields and use derived project views. |
| Evidence | GitHub Hub for repository references, linked Folio pages and blocks for workspace sources, and existing run and audit records where their evidence applies. Add explicit subject revision, observation type, and freshness for the displayed claim. |
| Proposals | Enterprise approvals, Agent Board threads, audit trail, and existing page/task mutation paths. Connect them with one review link and one application receipt per proposal. |
| Resume brief | Project records and existing context retrieval. Start with a deterministic brief. Add optional prose generation only after the underlying fields can answer the core questions. |
| Editor quality | Existing block editor, Markdown model, navigation, and undo stack. Use one set of interaction scenarios for desktop and narrow screens. |

The data contract is deliberately small. A project points to its approved goal and next work item. A decision points to its sources and any decision it supersedes. Evidence belongs to a specific claim and revision. A proposal points to its target and expected revision. An application receipt records the result, actor, and resulting revision. Use stable IDs and access checks on the record and its projection before returning text, links, badges, or counts.

For encrypted content applied by a trusted client, keep the page edit and application marker durable in the same local transaction where supported. Report completion only after the client confirms the resulting revision. Reconcile missing acknowledgments by the proposal ID and check the recorded result before retrying. Keep confidential document bodies in their existing encrypted path. A proposed integration scope identifies what data crosses that boundary.

Folio already has the underlying surfaces for much of this. The implementation should connect the current Project and Decision schemas, GitHub items, approval records, and audit views before introducing additional storage or buttons. [Folio object types](https://github.com/KennyG1990/Folio_Workspace/blob/98bd68a0755ef451a9e9e9525a94cd4461f57609/src/types/notion.ts#L102) · [GitHub Hub](https://github.com/KennyG1990/Folio_Workspace/blob/98bd68a0755ef451a9e9e9525a94cd4461f57609/src/components/GitHubHubView.tsx#L152) · [Approval queue](https://github.com/KennyG1990/Folio_Workspace/blob/98bd68a0755ef451a9e9e9525a94cd4461f57609/src/components/EnterpriseQueuePanel.tsx#L113)

## Delivery sequence

1. **Make a project easy to resume.** Ship the Home and project surfaces with fields populated through existing Folio records and one read-only GitHub connection. Test on one project that naturally alternates between development, deployment, and a human validation step.
2. **Make the state trustworthy.** Add evidence applicability, decision history, and stale-source behavior. Wire one reviewable internal change from proposal to confirmed application. Test conflicts and access changes before adding another proposal type.
3. **Make it routine.** Ship the shared brief and fix the highest-friction editing paths from observed use. Repeat with a second project so the result survives a switch in projects and operators.

## My threshold for switching

Run five matched exercises in Folio and in the current Notion setup using the same underlying project material. Start from each app's normal home screen. Rotate the order. Ask the participant to name the last confirmed change, find its proof, identify the current blocker, and continue the right task. Judge correctness against the source records. Record elapsed time and how often someone has to open another app or ask for clarification.

The proposed bar is **at least 30% faster median time to a correct next action, four of five exercises completed correctly without coaching, and zero cases where stale or out-of-scope evidence is treated as current proof**. Require the proposal tests for conflicts, retries, and access changes to pass. Then use Folio as the default start point over ten normal work sessions on two projects. Record every time the operator has to go back to Notion to reconstruct project state. A repeated fallback on the same core workflow is a release blocker for the switch.

If Folio passes that bar, I would use it as the daily home for those projects. Self-hosting adds control. The deciding advantage would be less time reconstructing what happened and more confidence in the next action.
