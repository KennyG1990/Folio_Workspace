# Folio — Development Operations & Self-Hosted Execution

**Specification date:** 2026-11-29  
**Status:** Proposed implementation specification  
**Audience:** Folio implementation agent (Claude, Codex, Gemini)  
**Repository:** https://github.com/KennyG1990/Folio_Workspace

## 1. TL;DR

Transform Folio into a centralized development operations platform for the owner's entire software portfolio. Keep GitHub as the authoritative source for repositories, issues, pull requests and version history. Use Folio to explain, monitor, govern and manage automated work, while moving eligible private-repository execution to owner-controlled machines using official GitHub self-hosted runners. Gradually migrate suitable standalone integrations and scheduled tasks into Folio-native workers.

Do not rebuild GitHub Actions merely to avoid compute charges. Use the existing runner protocol and workflow definitions first. The desired end state is a single operational dashboard that tells the owner what is running, why, where, what failed, what it affects, what it costs and what action is required.

## 2. Problem statement and evidence

The owner operates numerous repositories and autonomous development agents. Frequent commits, issue changes and releases trigger automated jobs. The owner currently receives repeated failure notifications without a clear explanation of the underlying task, its purpose or operational impact.

November 2026 billing screenshots showed:

- GitHub Pro: $48/year; included compute $18/month, fully consumed.
- Total gross metered usage $34.64; total included discounts $34.64; additional Actions billable usage $0.
- Actions gross usage $34.54; Actions storage 0.2 GB of 2 GB included.
- Private-repository compute exhaustion is a strong explanation for recent widespread failures, but individual job failure annotations and budget settings have not been verified.

| Repository | Reported gross usage | Visibility | Known workflow purpose |
|---|---:|---|---|
| X4_Forge | $16.31 | Public | Quality checks and Discord synchronization |
| Deckwright | $11.47 | Private | Gates and UI checks |
| x4_AiLive | $3.09 | Private | Discord release announcements and issue-state synchronization |
| kotor-coop-lab | $2.93 | Private | OpenRouter live integration checks |
| Gridwright | $0.56 | Private | Extension packaging |
| Other | $0.29 | Mixed/unknown | Inventory required |

Amounts are displayed gross usage, not amounts owed; do not equate them automatically with private compute consumption. Rounding and product differences may affect totals. Standard public-repository runners are free; larger runners and separate storage/services may be chargeable.

Earlier sampled history showed 30 consecutive Deckwright failures (Gates and UI check), 15 consecutive private AiLive failures (two Discord workflows), and 19 failures in 23 KOTOR live-check executions. These are samples, not a full account-wide audit. The AiLive job logs were unavailable. Do not treat all failures as proven billing failures.

## 3. Intent and desired end state

1. Eliminate avoidable GitHub-hosted compute usage for eligible trusted private workloads.
2. Preserve existing automated quality gates, releases and integration behavior.
3. Give the owner plain-language operational visibility across all repositories and agents.
4. Route work to suitable machines based on capability, trust, availability and resource capacity.
5. Prevent runaway execution, repeated alerts and unauthorized costs.
6. Connect development governance, research, implementation, validation and reconciliation into a persistent, inspectable feedback loop.
7. Keep Folio responsive even while builds and tests are running.

Success does not mean every GitHub expense becomes zero: subscriptions, storage, external APIs, electricity, server rental and other paid services remain separate.

## 4. Architecture and ownership boundaries

```mermaid
flowchart TD
    A[Claude / Codex / Gemini / other agents] --> G[GitHub: code, issues, PRs, workflows]
    G --> F[Folio: inventory, monitoring, policy, approvals]
    F --> P[Approved routing and runner configuration]
    P --> G
    G --> H[Hetzner isolated GitHub runners]
    G --> D[Desktop isolated GitHub runners]
    G --> U[Free standard public GitHub runners]
    F --> N[Folio-native scheduler and integration workers]
    H --> G
    D --> G
    U --> G
    N --> E[Discord / Nexus / approved APIs]
    G --> R[Results, logs and checks]
    N --> R
    R --> F
    F --> A
```

GitHub remains the dispatcher for GitHub Actions jobs. Folio does not intercept or replace GitHub's runner protocol. It manages desired routing through approved workflow changes, runner registrations and labels; GitHub assigns jobs to eligible online runners. Folio independently dispatches only Folio-native tasks.

| Component | Responsibility |
|---|---|
| GitHub | Authoritative code, issue and PR state; workflow definitions; Actions job dispatch and check results |
| Folio | Operational views, workflow catalogue, policies, approvals, diagnostics, cost estimates, runner/worker registry, native scheduling |
| Official Actions runner | Executes GitHub-assigned jobs and reports results |
| Folio host agent | Restricted machine telemetry and allowlisted worker lifecycle operations |
| Native worker | Executes approved standalone Folio tasks with independent credentials and audit history |
| Existing governance tooling | Impact analysis, review gates, environment validation and evidence generation |

Notion, where still present, is a published/read-only engineering view rather than a competing task authority, subject to the repository's migration notice.

## 5. What a self-hosted runner is

A self-hosted runner is GitHub's official execution agent installed on a machine controlled by the owner. It maintains an outbound connection to GitHub, accepts eligible jobs, executes their commands and returns results. It is not an AI agent or a replacement for GitHub.

Install runners alongside Folio on Hetzner, not inside Folio's web/API process. Use separate isolated execution environments. Desktop runners may operate in a dedicated Linux VM or suitable Windows execution environment. A runner must be online to accept work; do not silently fall back to paid hosted compute when unavailable.

Personal-account repository registrations are repository-specific. Multiple registrations can reside on a single host, with separate identities and working directories. An organization-level runner pool is a possible later simplification; do not transfer repositories or create paid plans without owner approval.

## 6. Workload placement policy

| Workload | Default destination | Constraints |
|---|---|---|
| Discord issue/release synchronization | Hetzner isolated runner, later native integration | Lightweight, always-online; deduplicate events |
| Documentation synchronization | Hetzner/native worker | Respect repository ownership and migration notices |
| Scheduled audits and housekeeping | Hetzner/native worker | Bounded duration and retry policy |
| Lightweight API checks | Hetzner isolated runner | External API calls can cost money; explicit limits |
| Compilation and large test suites | Desktop isolated runner | Match OS/toolchain; limit contention with interactive use |
| Browser/UI integration tests | Desktop by default | Confirm browser dependencies and headless/display support |
| GPU/AI workloads | Desktop GPU worker | Exclusive GPU scheduling and explicit resource limits |
| Packaging and release preparation | Compatible desktop or Hetzner runner | Reproducibility and platform-specific dependencies |
| Nexus uploads and production releases | Restricted trusted release worker | Approval/branch policy, scoped secrets, idempotency |
| Public X4 Forge standard workflows | GitHub-hosted standard runners | Keep free public execution and isolate untrusted PRs |
| macOS or unavailable toolchains | Explicitly approved compatible runner | No assumed compatibility or automatic paid fallback |
| Artifacts and reports | Local storage where appropriate | Retention, integrity, access control; preserve required GitHub checks |

Initial desktop hardware context: Ryzen 9 5900XT, 32 GB RAM, RTX 5070; confirm current hardware and OS. Hetzner already hosts Folio; its available CPU, RAM, storage and virtualization capability are unknown. Perform capacity assessment before placing workloads there.

## 7. Functional requirements

### 7.1 Account-wide workflow catalogue

Discover authorized repositories, active branches and workflow definitions, including reusable workflows, triggers, jobs, matrices, runner labels, dependencies and external destinations. Reconcile with recent run history and identify disabled, obsolete and duplicate workflows. Record source SHA and inventory freshness. Never expose secrets.

Each workflow entry shall contain:

- Repository, workflow name, source path, branch and source link.
- Plain-language purpose and expected outcome, grounded in actual configuration.
- Trigger conditions, frequency, runner type, typical duration and dependencies.
- Criticality (critical, important, informational) and affected capability.
- Whether it is free, metered, self-hosted, externally billed or unknown.
- Current status, last successful execution, failure explanation and owner.
- Proposed execution destination and migration status.

Unverified explanations must be identified as inferred; missing metadata must remain unknown.

### 7.2 Operations dashboard

Provide a portfolio overview with repository filtering and drill-down. Display healthy, failed, queued, offline, stale and unknown states separately. Group repeated failures by repository, workflow, job and normalized cause. Show occurrences, first/last seen, most recent successful run and links to original evidence.

Every incident must answer: What is this task? Why does it exist? What failed? Does the software itself stop working? What is affected? Is it costing money? What can be done, and by whom?

Distinguish job execution failures from runner unavailability, billing rejection, cancellation, missing logs, external dependency failure and genuine code regressions. Use annotations and job logs where available; a missing log is not proof of billing failure. Redact secrets before storage or AI summarization.

### 7.3 Runner management

Maintain a registry of host identity, OS/architecture, GitHub registration scope, repository allowlist, labels, CPU/RAM/disk/GPU capabilities, online/busy state, heartbeat and isolation mode. Support operator-approved registration, draining, service restart, upgrade and removal. Report version drift and stale telemetry.

Use official GitHub registration APIs or owner-generated temporary tokens with narrowly scoped permissions. Treat provisioning as a privileged, audited operation. Registration tokens must not be persisted in logs, browser state or source code. Where API permissions are unavailable, supply a manual registration flow.

Host agent must not expose arbitrary remote shell execution. Lifecycle actions use a narrow authenticated allowlist. A paused runner receives no new native assignments; drain/unregister semantics for Actions must respect GitHub behavior and active jobs.

### 7.4 Routing and resource policy

Create a dry-run planner that maps each job to a compatible, authorized execution target. Check OS, architecture, toolchain, labels, trust boundary, required secrets, capacity, network access, exclusivity and concurrency constraints. Produce reviewable workflow patches; never apply mass `runs-on` substitution.

Start conservatively with one concurrent job per isolated host/worker pool until load testing establishes safe limits. Enforce CPU/RAM/disk limits using supported infrastructure mechanisms. Protect Folio production processes and database from runner load. Prevent duplicate concurrent runs where safe; never cancel production release steps indiscriminately.

If no compatible runner is online, surface queued/blocked status and notify the owner when actionable. No automatic paid GitHub fallback unless specifically authorized by policy.

### 7.5 Cost and billing management

Track actual billing data where authorized access exists and import manually supplied statements otherwise. Do not assume that a repository connector exposes account-level billing endpoints. Show actual versus estimated costs, covered versus billable usage, allowance remaining, renewal/reset date, source timestamps and currency.

Estimate avoided hosted cost using equivalent runner rates and observed job durations; label this counterfactual, not guaranteed cash savings. Distinguish public free usage, private hosted compute, self-hosted usage, storage, external model/API fees and existing server/electricity expenses.

Support configurable thresholds, run frequency limits, timeouts, retry limits, monthly projection and a review gate for potentially paid execution. A zero-extra-hosted-spend policy is the default proposed policy; only the owner may authorize additional spend. Native controls cannot guarantee enforcement for external or direct GitHub operations; reconcile against GitHub settings and display gaps.

### 7.6 Folio-native automation

Add a scheduler and event-driven worker framework for suitable standalone automation, beginning with lightweight administrative and synchronization tasks. Prefer webhook events over wasteful polling where supported. Use verified webhook signatures, delivery IDs, durable queues, idempotency keys, bounded retries with backoff, dead-letter handling and audit history.

Support approved integrations for Discord, Nexus, documentation synchronization and scheduled maintenance. Preserve current behavioral semantics and release safeguards. Before cutover, prove parity; prevent both old and new integrations from producing duplicate side effects. Maintain rollback switches. Do not move required CI checks into native workers without preserving their GitHub check/status contracts and branch protection behavior.

### 7.7 Artifacts and operational evidence

Store permitted build artifacts, test reports and diagnostic evidence on owner-controlled storage when appropriate. Retain content hashes, source commit, provenance, creation time, expiration, access controls and links. Set quotas and retention policies. Do not delete existing artifacts or history without an approved policy. Keep required checks and essential audit records accessible even if optional artifacts expire.

### 7.8 Development governance and feedback loop

Integrate existing Blast Radius, Review CTL and Dev Environment Studio (verify actual current capabilities first). Avoid duplicating their functionality inside Folio.

Desired loop: research -> proposal -> owner/agent review -> authoritative GitHub issue -> implementation -> impact analysis -> test execution -> evidence -> reconciliation -> next research or remediation task.

Folio should link every meaningful execution to its repository, commit, issue/PR and governing task where available. Failed validation should create a proposed remediation or update an existing incident; do not generate endless duplicate issues. Agents must be able to consume structured operational evidence through existing approved API/MCP interfaces or new documented adapters. Respect authoritative repository migration notices and avoid reintroducing Notion as the writable task record.

## 8. Security and resilience requirements

- Treat every workflow as executable code, including workflows produced by trusted AI agents.
- Never run untrusted public/fork PR workloads on persistent personal or production runners. Keep those on isolated hosted infrastructure.
- Use dedicated least-privilege service identities and preferably disposable isolated VMs/workers where practical; containers alone are not a complete trust boundary.
- Do not mount Folio production databases, personal directories, SSH keys, agent credentials, Docker host sockets or unrestricted host files into job environments.
- Separate release credentials from ordinary test runners; restrict access by approved workflow/ref and enforce minimum GitHub token permissions.
- Keep OS/runner dependencies patched; pin third-party actions to reviewed immutable SHAs where feasible.
- Validate webhook signatures, authenticate host agents, encrypt transport, redact secrets and maintain audit records for privileged actions.
- Protect against duplicate delivery, restart, runner crash, disk exhaustion, service overload and unavailable GitHub/API access. Unknown telemetry must not be interpreted as zero load.
- Never sacrifice required tests or deploy unchecked changes simply to avoid a charge.

## 9. Implementation phases

### Phase 0 — Discovery and baseline

Read Folio's current architecture, repository instructions, existing modules, auth model, deployment configuration, GitHub integration and migration notice. Inventory all accessible repositories and actual workflow definitions. Identify required status checks, third-party dependencies, runner OS and secret scopes without reading secret values. Inspect available Hetzner and desktop resources only through authorized read-only methods. Produce a baseline, dependency map, threat model, cost report and proposed changes. Record unresolved access gaps.

### Phase 1 — Read-only operational visibility

Implement workflow catalogue, execution history, incident grouping, plain-language explanations and cost reporting. Use the existing Folio UI/design system and auth boundaries. Add mock fixtures and test API permission failures. No execution or billing changes in this phase.

### Phase 2 — Isolated runner pilot

Select a non-deploying Deckwright quality/test job after inspecting its actual YAML and prerequisites. Prepare an isolated environment on the compatible desktop or Hetzner host. Register the official runner at repository scope with specific labels. Perform a harmless smoke test, then compare the pilot job's outputs to its hosted baseline. Preserve required check names and rollback patch. Do not change all jobs or disable existing checks. Obtain owner authorization for host provisioning and workflow changes before live cutover.

Illustrative Linux routing only (not a ready-to-apply patch):

```yaml
jobs:
  validate:
    runs-on: [self-hosted, linux, x64, folio-deckwright]
    timeout-minutes: 20
    steps:
      - run: echo "Runner connectivity smoke test"
```

Actual labels, toolchain and timeout must come from discovery. Use GitHub's official setup commands and temporary registration token; install as a dedicated service. Verify online/idle state and a successful run. Do not put live tokens into the specification.

### Phase 3 — Controlled migration

Prioritize Deckwright, then private x4_AiLive synchronization, KOTOR live checks and Gridwright packaging subject to workflow compatibility and trust assessment. Keep public X4 Forge on free standard hosted runners. Validate each workflow independently and roll back on regressions. Evaluate runner pooling via an organization only after owner approval. Add host telemetry, resource limits, cost controls and operator lifecycle actions.

### Phase 4 — Folio-native worker framework

Implement durable event/schedule execution and migrate one low-risk integration through dry-run, shadow comparison and exclusive cutover. Do not run duplicate external side effects in shadow mode. Introduce artifact retention and approved operational scheduling. Extend to additional integrations after acceptance.

### Phase 5 — Governance and consolidation

Integrate existing governance utilities and agent-facing interfaces, reconcile task and test evidence, add recurring cost and health reports, and document operating procedures. Remove redundant automation only after equivalence is demonstrated and removal is approved.

## 10. Acceptance tests

| ID | Test | Pass condition |
|---|---|---|
| T01 | Inventory | All authorized repositories discovered; pagination, access gaps and source SHAs visible; sample catalogue matches YAML |
| T02 | Plain-language diagnosis | Fixture failures distinguish code, billing, offline runner, missing logs and external API errors without inventing a cause |
| T03 | Alert deduplication | 30 equivalent failures become one incident with count 30 and individual evidence links |
| T04 | Runner smoke test | Approved self-hosted job runs on the intended machine and reports success to GitHub |
| T05 | Execution parity | Representative migrated tests match expected hosted results and required check names remain valid |
| T06 | Offline runner | Job is visibly queued/blocked; no unauthorized paid fallback occurs |
| T07 | Isolation | Test runner cannot access production secrets, host personal files, database or privileged control surfaces |
| T08 | Resource pressure | Under controlled load, configured resource limits hold and Folio meets a baseline-derived latency/error threshold |
| T09 | Compatibility | Linux-only tasks are not routed to incompatible Windows workers; missing toolchains block routing |
| T10 | Untrusted code | Public/fork workflows cannot target persistent private runners |
| T11 | Cost attribution | Fixture report separates gross, discounts, billable, estimates and external charges; unknown billing data stays unknown |
| T12 | Budget guard | Attempted disallowed hosted fallback or paid API execution is rejected by Folio-controlled policy and audited |
| T13 | Native idempotency | Replayed webhook and worker restart produce only one external side effect |
| T14 | Recovery | Transient dependency failure retries within bounds; permanent failure reaches dead-letter queue and actionable incident |
| T15 | Rollback | Restore previous workflow/route and verify required checks and integration behavior; old/new workers never both emit side effects |
| T16 | Authorization | Unauthorized runner registration, lifecycle control or policy change is denied and logged |
| T17 | Data redaction | Synthetic secrets absent from logs, dashboard, AI summaries and exported evidence |
| T18 | Governance loop | A test failure links to source commit and existing issue or proposed remediation, and subsequent success reconciles the incident |
| T19 | Storage limits | Artifact retention and quota enforcement preserve required evidence and prevent disk exhaustion |
| T20 | API outage | Stale state is labeled; rate limits respected; recovery reconciles missed events |

Use deterministic mocks first, then controlled integration tests. Do not intentionally consume paid compute or external API credits during tests without authorization. Billing validation may require a subsequent billing refresh; record timing rather than claiming instantaneous verification.

## 11. Definition of done

- The owner can identify every active workflow's purpose, destination, latest outcome and operational impact from Folio.
- Eligible migrated private workloads execute on isolated owner-controlled hardware and preserve check/release behavior.
- No unauthorized paid fallback, budget increase, repository visibility change or production deployment occurs.
- Repeated failures are consolidated into actionable incidents with traceable evidence.
- Folio remains responsive under the agreed runner workload.
- Cost reporting differentiates confirmed amounts from estimates and includes remaining unavoidable costs.
- Native integrations have parity, auditability, bounded retries and tested rollback.
- Repository documentation, agent instructions and governance records accurately reflect the implemented system.

## 12. Handoff instructions to implementation agent

Treat this as an architectural specification, not permission to deploy blindly. Begin with Phase 0 and compare the proposed design against Folio's actual codebase. Reuse existing components, identify conflicts and write a phased implementation plan with dependency order, concrete files/modules, tests and rollback steps. Record work in authoritative GitHub issues and link it from Folio. Preserve existing functionality and active development.

Implement read-only and deterministic testable components first. Report what was inspected, what changed, what was tested, what passed and what remains blocked. Never claim an unperformed test passed. Obtain approval before installing privileged host services, changing live workflows, creating paid resources, increasing billing limits, transferring repositories, weakening protections or deploying to production.

The following decisions are proposed defaults, not independently verified facts about the current deployment: isolated runners, conservative concurrency, no paid fallback, initial Deckwright pilot, Hetzner for lightweight workloads, desktop for heavy workloads and native integration migration after parity testing. Adjust after discovery, with rationale and owner approval for material changes.

## 13. Official references

- GitHub Actions billing and usage: https://docs.github.com/en/actions/concepts/billing-and-usage
- GitHub Actions product billing: https://docs.github.com/en/billing/concepts/product-billing/github-actions
- Self-hosted runner concepts: https://docs.github.com/en/actions/concepts/runners/self-hosted-runners
- Adding self-hosted runners: https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/add-runners
- Runner requirements: https://docs.github.com/en/actions/reference/runners/self-hosted-runners
- Runner groups and access: https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/manage-access
- Secure use reference: https://docs.github.com/en/actions/reference/security/secure-use

Documentation checked 2026-11-29. Reconfirm current plan rules, permissions and runner requirements before deployment.
