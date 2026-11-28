# ScanRadius → Folio: prepared migration record

> **Status: PREPARED — NOT ACTIVATED.**
>
> This document preserves the planning and baseline findings from the [ScanRadius → Folio Notion plan](https://app.notion.com/p/4264618ed15b81ef997ad7c0967edcb5). It does not implement, configure, deploy, enable, or certify any ScanRadius/Folio integration.
>
> Tracking issue: [#1](https://github.com/KennyG1990/Folio_Workspace/issues/1). Prepared on branch `docs/scanradius-folio-preparation`; do not merge or deploy as an activation.

## Source and evidence boundary

The source Notion page is retained as history and detailed planning evidence. This Git document is a reviewable, source-controlled migration record.

The ScanRadius tests analyze application source as corpus input. They are **not** Folio application tests, production integration tests, native-extension QA, game QA, or deployment proof. No claim below turns an architecture proposal or a successful process exit into implementation proof.

The concise record below omits local paths and raw logs. [The preserved software planning source](sources/scanradius-folio-notion-source.md) retains the full proposed contract and historical provenance; no tokens, database artifacts or application source trees are imported.

## Preserved state as of 2026-11-28

| Item | State |
| --- | --- |
| Plan and fresh baseline verification | Complete |
| Legacy ScanRadius implementation | Unchanged |
| Analyzer modernization | Unimplemented |
| ReviewCtl filtering safeguard | Unimplemented; defect reproduced |
| Bounded runner / execution receipt | Unimplemented |
| Folio receipt storage / endpoint / display | Unimplemented |
| Workflow enforcement | Unimplemented |
| Deployment / production activation | Not authorized by this record |

Baseline source revisions and treatment:

| Repository | Revision | Treatment |
| --- | --- | --- |
| [ScanRadius](https://github.com/KennyG1990/ScanRadius/tree/aade5b7aa0420647b64c20658e557b6cae98e67b) | `aade5b7aa0420647b64c20658e557b6cae98e67b` | Existing BlastRadius and ReviewCtl ran unchanged |
| [agent-brain](https://github.com/KennyG1990/agent-brain/tree/6a61a89a2423e32d72d3890c233c777774a528c3) | `6a61a89a2423e32d72d3890c233c777774a528c3` | Read-only scan corpus |
| [Agent_Harness_Extension](https://github.com/KennyG1990/Agent_Harness_Extension/tree/04a1bb7150484a2ce8aa82d6c4f0bb31190fac9b) | `04a1bb7150484a2ce8aa82d6c4f0bb31190fac9b` | Read-only scan corpus |
| [X4_Forge](https://github.com/KennyG1990/X4_Forge/tree/ee2296ec8a55e85f60aceb3eb2861791af2828f1) | `ee2296ec8a55e85f60aceb3eb2861791af2828f1` | Read-only frozen acceptance corpus |
| Folio_Workspace | `e5bfe49d2e9556c02d787decde04e51e097efaa1` | Authenticated source review; excluded from executed corpus statistics |

## Baseline observations

| Check | Measured baseline |
| --- | --- |
| Synthetic acceptance cases | 3 / 16 passed; exit 1 |
| Harness disclosure guards | 6 / 6 passed; exit 0 |
| Frozen selected import edges | 1 / 30 found; exit 1 |
| Supplemental selected import edges | 1 / 30 found; exit 1 |
| agent-brain | 21 source files; 17 returned graph edges; 1 / 10 selected edges found |
| Agent Harness | 80 source files; 0 returned graph edges; 0 / 10 selected edges found |
| Supplemental Forge snapshot | 617 source files; 0 returned graph edges; 0 / 10 selected edges found |

The ReviewCtl run reported a synthetic redaction self-test at severity 10 and risk 6.8, then removed it from the displayed result at `--min-risk 7`. This is a reporting/policy defect. It is **not** evidence of a leaked credential.

## Specified implementation order — proposed behavior

### Phase 1 — repair analysis core

Use language-aware parsing: Python standard-library AST and a pinned TypeScript compiler API helper. Define one deterministic dependency graph with explicit scope, resolution failures, unsupported resources, dynamic-import limitations, stable ordering, cycles, truncation, and explanation paths.

Graph semantics must make direct dependents, indirect-only dependents, and their unique union explicit and non-overlapping. Legacy inclusive `transitive` output may remain only as a compatibility view.

**Candidate gate:** all 16 appropriate compatibility/v2 behaviors pass; all 30 frozen selected import edges are found on a clean candidate checkout; sources remain unchanged; all six harness guards pass.

### Phase 2 — make ReviewCtl policy honest

Retain all findings with stable fingerprints, severity, suppression information, redacted evidence, and unfiltered authoritative summaries. Display filters must not alter policy inputs or authoritative totals. Unsupported language/rule combinations, malformed configuration, timeouts, and analyzer failures must remain explicit.

**Candidate gate:** critical-retention, configuration, suppression, false-positive, redaction, and failure-path fixtures pass; nonzero outcomes distinguish policy blocks, tool/configuration errors, and incomplete analysis.

### Phase 3 — bounded runner and execution receipt

Run in an existing checkout or isolated worker. Bind results to task context, exact base/head revisions, analyzer/configuration/policy digests, source identity, required checks, and dirty-tree state. Preserve results through delivery failures and retries; a delivery failure cannot become a successful task.

### Phase 4 — Folio advisory receipt ingestion

Only after Phases 1–3 pass, add authenticated, immutable, idempotent receipt storage and a read-only/advisory projection. Bind every receipt to repository, task, source snapshot, and required policy. Historical evidence remains visible but cannot satisfy a new revision.

**No auto-merge, auto-deploy, permission grant, or policy success claim is permitted from a passing analysis alone.**

### Phase 5 — test-impact advice and enforceable gates

Test-impact advice requires explicit test-to-module ownership plus a dependency graph. Missing mappings, unknown imports, or unsupported relevant resources select full required validation or unresolved status. Enforcement is allowed only after a configured policy and complete receipt are verified through negative-path tests.

## Required receipt contract

A future receipt must include, at minimum:

- schema version and stable receipt identity;
- existing Folio task identity;
- repository plus exact base/head source revisions and source digest;
- analyzer revision, configuration digest, policy digest, and supported analysis scope;
- `complete`, `incomplete`, or `error` analysis state with structured reasons/truncation;
- unfiltered findings and check outcomes with exit codes and bounded artifact identities;
- producer identity, attempt identity, and timing metadata.

Required protections include authenticated producer scope, strict payload validation, replay/idempotency handling, same-ID/different-content conflict rejection, transactionally consistent receipt/projection storage, stale/wrong-context rejection, bounded redacted output, and failure-closed treatment of missing or incomplete evidence.

## Explicit non-activation and recovery boundary

This branch is documentation preparation only.

- Do **not** merge it into `main` as a substitute for implementation review.
- Do **not** operate Folio deployment, updater, database, schema, scheduler, or GitHub workflow behavior.
- Do **not** assert that Folio currently ingests ScanRadius receipts or gates any work.
- If this preparation must be abandoned, close [#1](https://github.com/KennyG1990/Folio_Workspace/issues/1) as not proceeding and delete or retain this isolated branch according to normal repository practice. No production state has changed.

## Approval and next action

The next action is a separately bounded implementation issue for **Phase 1 plus ReviewCtl safeguards only**. It must attach a full candidate SHA, commands and exit codes, candidate JSON, source-integrity evidence, known coverage limits, and candidate acceptance results before runner, Folio schema/UI, or enforcement work begins.

## Full contract and remaining evidence

Read the [preserved source snapshot](sources/scanradius-folio-notion-source.md) for the complete parser/CLI-v2 contract, exit precedence, negative-path matrix, receipt fields and historical counts. The source's referenced evidence bundle is not retrievable from an exposed asset identifier in the page; it remains at the original source pending recovery. This limits independent reproduction, not the accuracy of the preserved reported results.

## Source links

- [Notion source plan](https://app.notion.com/p/4264618ed15b81ef997ad7c0967edcb5)
- [ScanRadius BlastRadius](https://github.com/KennyG1990/ScanRadius/blob/aade5b7aa0420647b64c20658e557b6cae98e67b/blastradius/blastradius.py)
- [ScanRadius ReviewCtl](https://github.com/KennyG1990/ScanRadius/blob/aade5b7aa0420647b64c20658e557b6cae98e67b/reviewctl/reviewctl.py)
- [Folio workflow executor at reviewed revision](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/src/server/githubHub.ts)
- [Folio schema at reviewed revision](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/prisma/schema.prisma)
- [Folio release gate at reviewed revision](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/deploy/release.sh)
