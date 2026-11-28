# Historical planning source — ScanRadius → Folio

> Dated source preservation, not a second live task record or implementation approval. Original: https://app.notion.com/p/4264618ed15b81ef997ad7c0967edcb5. Fetched 2026-11-28. Source observations and design judgments keep their original scope; migration runs no analyzer or runtime tests. The source mentions an evidence bundle, but its retrievable asset identity is not exposed in this page: that specific artifact remains pending. Ordinary comments returned no visible content; suggested-edit access is unavailable. Current migration checkpoint: [Folio #1](https://github.com/KennyG1990/Folio_Workspace/issues/1).


**PREPARED — NOT ACTIVATED (****2026-11-28****):** A source-controlled preparation record preserving this plan's baseline, phased design, approval boundary, and non-activation state is on GitHub branch `docs/scanradius-folio-preparation`: [docs/migrations/scanradius-folio-preparation.md](https://github.com/KennyG1990/Folio_Workspace/blob/docs/scanradius-folio-preparation/docs/migrations/scanradius-folio-preparation.md). Review/recovery issue: [Folio\_Workspace #1](https://github.com/KennyG1990/Folio_Workspace/issues/1). This is documentation preparation only: no ScanRadius analyzer, Folio schema/service, workflow, deployment, scheduler, or receipt integration has been activated. This Notion page remains the detailed planning and historical baseline record.


## STATE

Plan and fresh baseline verification complete (28 November 2026, 04:12 EST). ScanRadius aade5b7 is unchanged: 3/16 acceptance cases pass; 1/30 selected import edges are found on both the frozen corpus and the supplemental current corpus. New Forge f3b4c39 has 617 scanned source files and zero graph edges. ReviewCtl critical filtering defect reproduced. Six harness guards pass. Analyzer and corpus sources are unchanged. The handoff now specifies parser packaging, CLI v2, configuration, result authority and exit codes. Next actor: implementation agent, not assigned in this request. Next action: implement Phase 1 and ReviewCtl safeguards, then validate a clean candidate SHA. Analyzer modernization and Folio receipt integration remain unimplemented.

## Latest verification — 28 November 2026, 04:12 EST

The unchanged ScanRadius revision `aade5b7aa0420647b64c20658e557b6cae98e67b` was tested again. Agent-brain, Agent Harness and Folio branch heads were unchanged. Forge advanced to `f3b4c393a562a37272fc70c006180f7b5e61ffe0`; it was cloned separately, preserving the original frozen acceptance corpus.

| Fresh check | Measured result |
| --- | --- |
| Synthetic acceptance cases | 3 passed / 16; 13 failed; exit 1 |
| Harness disclosure guards | 6 passed / 6; exit 0 |
| Original pinned corpus | 1 / 30 selected import edges found; exit 1 |
| Supplemental current corpus | 1 / 30 selected import edges found; exit 1 |
| Agent-brain | 21 source files, 17 graph edges, 1 / 10 selected edges found |
| Agent Harness | 80 source files, 0 graph edges, 0 / 10 selected edges found |
| New Forge snapshot | 617 source files, 0 graph edges, 0 / 10 selected edges found |
| Source integrity | Analyzer and all scanned repositories unchanged; clean Git states |

All ten Forge edge cases were revalidated by checking that both endpoints were byte-identical to their original pinned versions. The new Forge snapshot has 1,372 tracked files, including three additional source files. It is supplemental evidence; the original candidate acceptance corpus remains at `ee2296ec8a55e85f60aceb3eb2861791af2828f1`.

ReviewCtl was rerun on all three current snapshots in default and all-declared-extension modes. The only reported finding was the same synthetic redaction self-test in Forge, severity 10 and risk 6.8. Filtering at `--min-risk 7` removed it and reduced reported critical totals from one to zero. This establishes a reporting/policy defect; the synthetic fixture is not evidence of a leaked credential.

These are analyzer tests using application source as input. Application runtime suites, a modernized candidate and Folio ingestion have not been tested in this pass. No implementation claim follows from these baseline results.

Fresh evidence is in `followup-20261128/results/`; the supplemental manifests and endpoint revalidation are in `followup-20261128/inputs/`. `validation/rerun_current_corpus.py` reproduces the supplemental run. The original baseline evidence remains in `validation-results/`.

## Concrete contract for the next implementation agent

**Implement Phase 1 and the ReviewCtl safeguards first.** Complete their candidate acceptance before starting the receipt runner, Folio schema/UI or enforcement. These decisions specify proposed behavior; none is implemented by this planning pass.

| Decision | Proposed implementation contract |
| --- | --- |
| Python parser | Use the standard-library AST; report interpreter/parser version and unsupported syntax. Never import corpus modules to discover dependencies. |
| TS/JS parser and packaging | Use the TypeScript compiler API in one Node helper per scan, packaged under `adapters/typescript/` with its own `package.json` and lockfile. Start with exact `typescript: 5.9.3`, already present in the pinned Agent Harness lockfile; test against both existing corpora. This is a deliberate compatibility pin, not a claim to use the latest release. Record the supported Node version in the package/CI contract and actual runtime in results. |
| Project resolution | Add a strict, versioned `.scanradius.json`, optionally selected by `--config`. Set `python.sourceRoots` (default repository root) and `typescript.projects` (explicit paths to tsconfig files). Read aliases/module-resolution settings from those configs. Include config and referenced-config content in the digest. Missing or escaping config paths, unsupported resolver settings and ambiguous project assignment must be explicit errors/incompleteness. Do not run project plugins or package scripts. |
| Public JSON compatibility | Keep existing entry points. Introduce BlastRadius `--output json-v2` and ReviewCtl `--format json-v2`; emit `schema_version: 2`. Keep legacy output separately testable. The later Folio receipt envelope has its own schema version, independent of CLI v2. |
| Graph fields | Sorted `direct_dependents`, `indirect_dependents` and `unique_affected`; direct and indirect are disjoint, exclude the changed file, and their union exactly equals unique affected. Counts and percentages use that union. Preserve legacy inclusive `transitive` only in the compatibility view. Include deterministic explanation paths. |
| Completeness | `status: complete \| incomplete \| error`, declared scope, structured `reasons`, unresolved imports and truncation metadata. Complete means complete within the stated scope. Unsupported resources and computed imports stay visible to the policy. |
| ReviewCtl authority | `all_findings` retains every detected finding with stable fingerprint, severity, suppression status/reason and redacted evidence. `display_finding_ids` implements display filtering. `summary_all`, `summary_unsuppressed` and the policy input are computed before display filtering. Explicit suppressions may affect policy under documented rules; a risk display threshold may not. |
| CLI v2 exits | 0 = complete and no configured policy blocker; 1 = complete with policy blocker; 2 = invocation/configuration/tool failure; 3 = partial or incomplete analysis. Error takes precedence over incomplete, then policy findings. Serialize findings even on nonzero exits when possible. Never map a missing/crashed/timed-out process to success. Legacy mode keeps its separately documented process contract. |
| Policy scope | An explicit, versioned policy is required before a ReviewCtl result can satisfy a Folio gate. A scan without a gating policy is advisory and labels policy as not evaluated. Do not silently invent a passing threshold. |
| Performance constraint | One graph build per ReviewCtl run, reused by all findings; one bounded TS helper invocation. Cache only after correctness; keep a serial path suitable for existing hardware. |

The TypeScript compiler API documentation currently warns about incompatible API changes in later major generations. The explicit package pin prevents an unreviewed compiler upgrade from silently changing the resolver. Python AST syntax support also depends on the interpreter version. Sources: [TypeScript API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), [Python AST](https://docs.python.org/3/library/ast.html), [Agent Harness lockfile](https://github.com/KennyG1990/Agent_Harness_Extension/blob/04a1bb7150484a2ce8aa82d6c4f0bb31190fac9b/package-lock.json), [Forge lockfile](https://github.com/KennyG1990/X4_Forge/blob/f3b4c393a562a37272fc70c006180f7b5e61ffe0/package-lock.json).

### Candidate completion evidence

Add a candidate contract suite for v2; keep the historical baseline outputs unchanged. Port the substantive assertions rather than treating the old failures as expected for repaired code. Require all 16 existing behaviors to pass under the appropriate compatibility/v2 interfaces, plus resolver forms, explanation paths, redaction, configuration failures, exit precedence, unfiltered totals and one-graph-per-run checks.

Run the original frozen 30-edge corpus with `--mode candidate --analyzer-commit <full candidate SHA>` on a clean candidate checkout. All 30 selected edges must be found; graph totals may legitimately increase. If the internal graph API changes, provide a narrow compatibility adapter rather than weaken the independent edge assertions. Require matching before/after source manifests and all six harness guards.

The newer Forge corpus is an additional regression run, never a silent replacement for the original input. Add independently selected holdout cases before claiming broad language coverage. A sample success rate does not estimate overall parser recall or application correctness.

The next agent should return the implementation diff, full candidate SHA, commands and exit codes, candidate result JSON, source integrity checks and any declared coverage limitations. A plan, baseline run or successful process exit alone does not meet completion.

Date: 2026-11-28.

## Status and decision

**This deliverable is a modernization plan plus executed baseline validation of the existing tools. The modernized analyzer and Folio integration have not been implemented or deployed.** The reusable validation harness is new; the scanned repositories and the original ScanRadius implementation are unchanged.

My engineering judgment is approximately **90% confidence** that a portable analysis runner feeding structured execution receipts into Folio is the best fit for this workflow. That percentage is an architectural assessment, not a measured reliability score. The alternatives are running analysis inside the Folio server, which couples its availability and resources to scans, or maintaining separate scripts in every project, which makes behavior and evidence formats drift.

The present ScanRadius output is not reliable enough to choose lighter validation or mark a task verified. The observed import failures are substantial, and successful process exit currently says little about completeness. The right first milestone is a trustworthy dependency graph and report contract.

## 1. Scope and pinned sources

| Repository | Exact revision | Treatment |
| --- | --- | --- |
| KennyG1990/ScanRadius | aade5b7aa0420647b64c20658e557b6cae98e67b | Existing BlastRadius and ReviewCtl executed unchanged |
| KennyG1990/agent-brain | 6a61a89a2423e32d72d3890c233c777774a528c3 | Complete isolated shallow source checkout, read-only scan |
| KennyG1990/Agent\_Harness\_Extension | 04a1bb7150484a2ce8aa82d6c4f0bb31190fac9b | Complete isolated shallow source checkout, read-only scan |
| KennyG1990/X4\_Forge | ee2296ec8a55e85f60aceb3eb2861791af2828f1 | Complete isolated shallow source checkout, read-only scan |
| KennyG1990/Folio\_Workspace | e5bfe49d2e9556c02d787decde04e51e097efaa1 | Integration source review through authenticated GitHub access |

The source scans test the analyzers using other repositories as inputs. They are **not** application test-suite runs, native extension tests, game QA, or production Folio tests. Direct cloning of Folio failed because this execution environment lacked direct Git credentials for that repository; authenticated source reads succeeded. Folio is therefore excluded from the executed corpus statistics.

ScanRadius contains BlastRadius and ReviewCtl. References in documentation to other DevGov tools do not establish that those components exist in this checkout. Test-impact selection and the Folio receipt adapter below are proposed work.

## 2. Implementation plan

### Phase 1 — repair the analysis core

Keep a portable command-line entry point. Introduce a shared analysis core so ReviewCtl uses one graph per scan, instead of rebuilding a graph through a subprocess for each finding-bearing file.

Replace line-by-line import regexes with language-aware parsers: Python AST for Python; a pinned parser/module resolver compatible with the target TypeScript/JavaScript version for TS/JS. Keep Lua and non-code resources as explicitly declared adapters or unsupported coverage. Do not describe a whole project as covered when only a subset of its languages and dependency types were analyzed.

For Python, support absolute imports, relative imports, multiple aliases, parenthesized imports, package initializers and configured source roots. For TS/JS, cover relative paths, explicit source extensions, extension substitution supported by the chosen resolver, index modules, multiline imports, side-effect imports, type-only imports, re-exports, literal dynamic imports, and configured aliases. Distinguish local resolution failures from external packages. Dynamic computed paths remain an explicit uncertainty.

Define graph semantics once: dependencies are outgoing edges; dependents are reverse edges. Direct dependents and indirect-only dependents must be disjoint, exclude the changed file, and have a separately stored unique union. Cycles must terminate. Return a reproducible explanation path for each affected file. A depth or resource limit must report truncation.

Those disjoint fields describe the new receipt contract. The legacy CLI may retain its conventional inclusive `transitive` array for compatibility, provided `total_affected` and its percentage use the unique union. Version any incompatible CLI/schema change; do not make a correct inclusive representation fail solely because of its name.

Sort the analysis collections deterministically. Repeated-run comparisons should compare the canonical analysis payload; naturally changing receipt timestamps and execution IDs are separate metadata, not graph nondeterminism.

Bind analysis to an exact source snapshot. For changes, inspect both base and head graphs so deletions, renames and removed imports retain their historical consumers. Include a working-tree digest for dirty local changes; a clean HEAD SHA alone does not identify unsaved or uncommitted source.

**Done when:** portable fixtures pass; all 30 known source edges in this validation set are found; duplicate counts disappear; malformed/unsupported/truncated analysis is explicit; repeated output is stable; the scanner does not modify the source tree. Add new holdout cases before claiming broad language coverage.

### Phase 2 — make ReviewCtl policy honest

Represent finding severity, affected scope and analysis certainty separately. A small dependency footprint must not erase a critical finding. Preserve all findings in the machine-readable record; a display filter may hide them in a view but must not change authoritative severity totals or gate inputs.

Honor YAML severity settings, disabled rules and documented exceptions. Treat malformed configuration, unavailable parsers, timeouts and malformed analyzer output as tool/configuration errors. Give findings stable fingerprints based on rule, location and normalized evidence, instead of traversal-order sequence numbers alone. Redact secret values from reports.

Use language-appropriate checks or ingest existing project linter results. The current Python-shaped regex set is not a complete TypeScript review engine. An unsupported rule/language combination must be visible rather than returning an unexplained zero.

**Done when:** the critical-retention, configuration, suppression, false-positive and failure-path fixtures pass; summary totals reconcile with the unfiltered findings; tool errors and policy failures have distinguishable process outcomes.

### Phase 3 — add a bounded runner and execution receipt

The runner executes on an existing local checkout or an isolated CI worker. It obtains a bounded task context, exact base/head revisions, approved test manifest, analyzer version and policy/configuration digests. It runs analysis and the required checks, then emits a versioned result envelope.

Build the graph once. Cache parsing by file content plus parser/configuration version; invalidate graph resolution when the inventory, aliases, source roots, lockfiles or relevant build configuration change. Keep CPU work serial initially and enforce timeout/output/memory budgets. Measure the repaired implementation on Riley's target hardware before making speed claims; a fast scan that misses every edge is not a meaningful performance benchmark.

The runner must preserve results when Folio is unavailable and retry delivery with the same receipt identity. It must not turn a delivery failure into a successful task. This does not require a new distributed platform: a small durable local spool and bounded retries are sufficient for the first implementation.

**Done when:** crashes, timeouts, partial scans, interrupted tests, retries and dirty snapshots produce accurate receipts; source hashes remain unchanged; command results are real and complete rather than inferred from agent text.

### Phase 4 — add Folio ingestion and read-only evidence display

Add immutable receipt storage and an authenticated endpoint. Bind every accepted receipt to the configured repository, task, source snapshot and required policy. Derive the current view only from matching evidence. Historical evidence remains accessible but cannot satisfy checks for a new commit.

Start with advisory display. Keep owner-authored facts and explicit ownership unchanged. Evidence records and a compact generated STATE should refer back to the existing task row, not create a new task for every scan or retry.

**Done when:** duplicate delivery creates one receipt and one projection; wrong-task/wrong-repo/stale results cannot update current state; the current row links to the exact evidence; concurrent receipt handling is transactionally safe.

### Phase 5 — add test-impact advice and enforceable gates

Test-impact advice should come from explicit test-to-module ownership plus the dependency graph. Missing mappings, unknown imports or relevant unsupported resources must select full required validation or an unresolved state. Small impact alone does not qualify executable changes for a paperwork-only Light lane.

Schema, authentication, authorization, public interfaces, build/dependency configuration and other configured high-risk surfaces retain their mandatory checks regardless of graph size. A selected test set must be proved against controlled mutations and held-out repository changes before it is allowed to skip checks.

Enable enforcement only for configured policies with a known complete receipt. The integration must never auto-merge, auto-deploy or grant new permissions merely because a scan passed. A passing analysis is one part of the task's acceptance evidence.

**Done when:** policy tests cover every rejection and missing-evidence path; selected checks detect seeded regressions in their scope; a controlled end-to-end test proves one task, one current STATE, correct next actor, and complete history.

## 3. Test requirements and acceptance gates

| Area | Required proof | Current execution status |
| --- | --- | --- |
| Graph semantics | Unique direct/indirect/union counts, cycles, self-edge exclusion, stable ordering and explanation chains | Core baseline cases executed; explanation-chain feature is future work |
| Python imports | Absolute, relative, multiple aliases, multiline, package and source-root resolution | Baseline fixtures and 10 real source edges checked |
| TS/JS imports | Relative paths, multiline/type/side-effect imports, re-exports, extensions, aliases and literal dynamic imports | Core fixtures and 20 real source edges checked; full resolver matrix remains a release gate |
| Unsupported input | Parse errors, unreadable files, dynamic resolution, unknown language, traversal/resource limits produce explicit incomplete/error state | Selected negative fixtures executed; full matrix remains required |
| Changed revisions | Base/head comparison, deletion, rename and removed-import consumers | Not implemented; required before change-impact claims |
| Review policy | Severity configuration, suppression, stable finding identity, critical retention, accurate totals, secret redaction | Selected baseline fixtures and live-source scans executed |
| Read-only behavior | Source inventory and content digests unchanged; artifacts written outside source | Verified on all three corpora |
| Portability | Clean Linux/Windows execution, no personal absolute path, meaningful nonzero failure status | Linux baseline executed; Windows not run |
| Resource behavior | Single graph per run, cache invalidation, bounded memory/time/output | Planned; baseline timings are recorded but not a performance qualification |
| Folio ingestion | Strict schema, trusted sender, repository/task/revision binding, payload bounds, idempotency and concurrency | Design only; endpoint not implemented |
| Folio state | Stale evidence cannot become current; one task/STATE; owner prose preserved; explicit actor routing | Design only |
| Folio workflow gate | Unknown actions fail; missing/incomplete/wrong-policy evidence cannot pass | Source defect identified; runtime regression test still required |
| End to end | Runner failure, retry, restart, policy rejection and successful completion all preserve evidence | Not run; integration does not exist yet |

The executable baseline suite evaluates both legacy correctness claims and the new safety requirements needed by Folio. A failed new requirement is not automatically a regression against an old advertised feature. The exact suite results and per-case commands are included in the evidence bundle.

The corpus runner distinguishes archival baseline reproduction from candidate acceptance. Baseline mode checks the old analyzer revision and historical counts. Candidate mode requires an explicitly supplied candidate commit and clean source checkout, keeps the corpus revisions/content fixed, requires the known edges, and reports graph-count changes without requiring the old broken zero-edge totals. Both modes verify the complete tracked inventory and before/after source identity.

Secret-like text in comments is not automatically exempt: real credentials can occur there. The suppression check uses an explicit documented exception for a known synthetic fixture and confirms that an unexcepted synthetic secret is still reported. This avoids teaching the new scanner to ignore secrets merely because they occur in prose.

## 4. Results from the real repositories

| Corpus | Tracked files | Source files scanned | Graph edges returned | Independently checked source edges found |
| --- | --- | --- | --- | --- |
| agent-brain | 36 | 21 | 17 | 1 / 10 |
| Agent\_Harness\_Extension | 183 | 80 | 0 | 0 / 10 |
| X4\_Forge | 1,369 | 614 | 0 | 0 / 10 |

These 30 examples were deliberately selected for definite, existing local imports. They are a targeted acceptance set, not a random sample, a complete reference graph, or a general accuracy estimate. CSS/JSON imports were kept outside this declared-source score; they remain relevant coverage gaps for later work.

### Final portable-suite results

The corrected and independently rerun suite contains **16 cases: 3 passed and 13 failed** on the unchanged legacy tools. The harness exits 1 to preserve those failures. Its six focused disclosure-oracle self-checks pass. YAML support was installed during the run. The runtime was Linux x86\_64, Python 3.12.14, PyYAML 6.0.3 and Git 2.56.1.

| Requirement | Legacy result |
| --- | --- |
| Simple Python import | PASS |
| Unique affected total and percentage | FAIL |
| Cycle handling and unique affected total | FAIL |
| Python from-package child import | FAIL |
| JavaScript relative import | FAIL |
| TypeScript multiline relative import | FAIL |
| TypeScript re-export | FAIL |
| Docstring text is not an import edge | FAIL |
| Stable output across four hash seeds | FAIL |
| Depth limit reported as incomplete | FAIL |
| Syntax failure reported explicitly | FAIL |
| Configured YAML severity applied | FAIL |
| Severity-10 finding survives risk filtering | FAIL |
| Explicit suppression plus retained secret candidates | PASS |
| Missing rules rejected | PASS |
| TypeScript review scope reported honestly | FAIL |

These are targeted cases with overlapping failure causes, not 13 independent defects or an estimate of general reliability. The reviewed suppression case deliberately tests explicit exceptions; it does not teach the scanner to ignore secrets in comments. The negative-path oracle rejects timeouts, undefined exits and misleading completeness metadata.

### Reproduced observations

- **Relative TS imports were missed.** For example, the harness's `src/extension.ts` imports `./harness/loop`, but the returned graph has no edges. The resolver treats JavaScript slash-relative names using Python-style leading-dot logic, losing their correct path base.
- **Python package imports were missed.** `agentbrain/data.py` imports `config`, `consent` and `secrets` using `from . import ...`; those module edges were absent. The explicit `from .sources import ...` example in `normalize.py` did resolve.
- **Zero detected edges was presented as low impact.** A CLI run against the harness's `src/harness/types.ts` returned zero affected files and `MINIMAL` score 2. Missing edges were not surfaced as uncertainty.
- **The shipped smoke script is not a reliable pass/fail gate.** In an isolated temporary directory on this Linux host it printed `FAILED` because of its hardcoded Windows path, yet exited with status 0.
- **The ReviewCtl risk filter can remove severity-10 findings.** With all declared source extensions enabled, the Forge scan reported one severity-10 finding with risk 6.8; `--min-risk 7` removed it and reported zero critical findings. The source was a synthetic value in a redaction self-test, not a confirmed exposed credential. This example demonstrates the filtering semantics, not a vulnerability in Forge.
- **All three corpus snapshots were unchanged.** Tracked-file content manifests matched before and after the scans, and each Git worktree remained clean.

ReviewCtl was run in default Python mode and with `py,js,jsx,ts,tsx,lua` on each repository. Every invocation exited 0. The default runs reported zero findings. The all-extension runs reported zero for agent-brain and the harness and the single self-test finding for Forge. None included a machine-readable coverage/completeness field. Zero findings cannot be interpreted as full language coverage or application correctness.

Cold graph-build observations on this host were approximately 0.017 seconds (agent-brain), 0.050 seconds (harness), and 0.482 seconds (Forge). They describe this incomplete legacy implementation and are not estimates of the repaired engine's performance on Riley's hardware.

## 5. How this plugs into Folio

### Responsibilities

| Component | Responsibility | What it produces |
| --- | --- | --- |
| Agent | Work on a bounded task under the existing authority and scope | Proposed changes and explicit owner-authored claims |
| Local/CI runner | Analyze the exact checkout and execute the required checks | Actual commands, outcomes, source identity, completeness and artifacts |
| Folio receipt service | Authenticate, validate, deduplicate and persist results | Accepted evidence tied to one task and source snapshot |
| Folio policy/projector | Evaluate matching evidence under an approved policy | Compact current STATE and explicit next action |
| Human/independent reviewer | Resolve required review or decision gates | A separately attributable decision, not a rewritten tool result |

For Riley, the operating experience should be: point an agent at a Folio task; let it execute its existing workflow; have the runner deliver the test record automatically; open the same task to see what changed, what ran, what remains unknown and who acts next. The agent does not need to rewrite a long status page after every file edit.

### Existing Folio surfaces to extend

| File or surface | Concrete proposed change |
| --- | --- |
| `prisma/schema.prisma` | Add an immutable analysis receipt model, receipt delivery identity and indexed task/repo/snapshot/policy association. Keep execution attempts separate from the current task projection. |
| New `src/server/analysisReceiptService.ts` | Strict envelope validation, sender/repository scope checks, content digest verification, idempotency, immutable persistence and projection eligibility. |
| `server.ts` | Mount a bounded authenticated `POST /api/analysis-receipts` route and read endpoints. The route ingests evidence; it does not run repository code. |
| `src/server/githubHub.ts` | Reject unknown `uses:` actions. Add a real receipt-aware check once implemented. Bind an exact expected commit in workflow context; the present context has repository/ref but no `github.sha` value. |
| `src/server/agentAuditService.ts` | Record receipt decisions with redacted data. Review atomicity/concurrency and hashing of normalized fields before depending on it for receipt integrity. |
| `src/types/notion.ts` or a dedicated analysis type module | Share precise receipt, coverage, gate and next-action response types. |
| `src/components/GitHubHubView.tsx` and the existing task/board view | Show revision, scan status, coverage, critical findings, executed checks, missing evidence and receipt links. Keep one existing task row. |
| `deploy/release.sh` / test scripts | Include the new server/ingestion tests in the real release gate. The current release script already runs build, type-checking, `node --import tsx --test src/lib/*.test.ts`, and privacy assertions; adding server tests requires extending that coverage. |

Source inspection found two important integration constraints. `folio/quality-gate@v1` presently counts Agent Operations blockers; it is not a code-analysis gate. Unknown action names currently log a successful custom action without dispatching an analyzer. A YAML action name alone is therefore insufficient to create the integration.

### Proposed receipt envelope

The following is a design sketch, not an implemented API or a real successful run:

```json
{
  "schemaVersion": 1,
  "receiptId": "stable-execution-id",
  "taskId": "existing-folio-task-id",
  "subject": {
    "repository": "owner/repository",
    "baseSha": "full-base-commit",
    "headSha": "full-head-commit",
    "sourceDigest": "sha256:exact-analyzed-tree",
    "dirty": false
  },
  "analyzer": {
    "name": "scanradius",
    "version": "pinned-version",
    "sourceCommit": "analyzer-commit",
    "configDigest": "sha256:config",
    "policyDigest": "sha256:approved-policy"
  },
  "analysis": {
    "status": "complete | incomplete | error",
    "supportedScope": ["declared-language-and-edge-types"],
    "unresolved": [],
    "truncated": false,
    "directDependents": [],
    "indirectDependents": [],
    "uniqueAffected": []
  },
  "findings": [],
  "checks": [
    {"id": "required-check", "command": ["executable", "argument"], "status": "passed | failed | skipped | error", "exitCode": 0, "artifactDigest": "sha256:log"}
  ],
  "execution": {
    "runnerId": "configured-producer",
    "attempt": 1,
    "startedAt": "timestamp",
    "completedAt": "timestamp"
  }
}
```

Validate real SHAs, hashes, enums and dates strictly. Keep scan completeness, check outcomes and the policy decision as separate concepts. A complete dependency scan is not equivalent to passing tests; passing tests is not equivalent to a completed owner review.

Here, complete means complete within a declared supported analysis scope. It does not establish that every runtime dependency, generated resource, XML reference, native interface or dynamic dispatch path has been understood. Those limits remain explicit inputs to the validation policy.

### Acceptance, retries and authority

Authenticate a configured producer using a scoped credential or signed envelope. Bind its identity server-side to permitted repositories/tasks. Sign exact canonical request bytes or an explicitly documented canonical digest; verify with timing-safe comparison. Signing credentials belong to trusted runner/delivery code, never to untrusted checked-out PR code. A valid signature authenticates a producer, not the truth of arbitrary supplied claims.

Use a stable execution/receipt ID for delivery idempotency and a content hash for conflict detection. An identical retry returns the existing result. Reusing an ID with different content is rejected. A fresh retry may use a fresh delivery nonce while keeping the same logical receipt identity; transport replay protection must not make legitimate delivery retry impossible.

Persist the receipt and its projection/outbox event in one transaction. A crash between storage and audit/display must be recoverable without creating a second task or losing evidence. Associate current evidence with exact task, repo, base/head or dirty-tree identity, analyzer/config/policy version and producer trust. Keep previous attempts; do not choose correctness by timestamp alone. Older or wrong-context evidence may be historical but cannot overwrite the current verdict.

Do not let receipt content change its own required policy, select an arbitrary owner, execute commands in the web process, or fetch arbitrary artifact URLs. Store bounded sanitized output and links/hashes. Missing fields, output truncation, skipped mandatory checks and analysis errors remain visible.

### Required Folio tests before enabling a gate

- Valid receipt accepted; unsupported schema rejected; malformed/oversized payload rejected.
- Wrong or disabled signer, modified body, wrong repository/task, invalid timestamp and stale replay rejected.
- Same ID/same content is idempotent; same ID/different content conflicts; concurrent duplicates produce one accepted record.
- A valid result for an earlier commit or another configuration cannot satisfy current checks.
- Missing receipt, incomplete analysis, skipped mandatory check and analyzer error cannot produce a passing gate.
- Unknown workflow action fails instead of creating a synthetic successful step.
- Receipt insertion and projection/outbox update survive process restart atomically.
- Board projection preserves owner-authored text and one canonical task; next actor follows an explicit policy/assignment.
- Secret-like source values and credentials do not appear in logs, UI or audit payloads.
- New server tests actually execute during release; migration rehearsal and rollback preserve prior receipts and task records.

## 6. Rollout and rollback

First ship the analyzer fixes with the regression suite. Then ship the versioned receipt exporter. Add Folio schema/service behind a disabled integration flag and test against an isolated database. Show advisory results on one repository before allowing any workflow gate to depend on them. Add a gate only after the exact-revision and negative-path tests pass.

Keep schema changes additive for the first release. Rollback disables receipt-driven policy/projection and restores the previous app version while retaining immutable evidence. Existing required validation continues. No production deployment, merge, workflow dispatch, game execution or target-repository source edit occurred in this validation pass.

The first implementation unit is **Phase 1 plus the ReviewCtl severity/configuration safeguards**, with the test suite as its acceptance contract. Test-impact reduction, symbol-level precision and Folio enforcement remain later units. This order gives the next agent a bounded job and prevents a UI integration from making incorrect analysis look authoritative.

The supplied harness targets the existing CLI and graph API. A future interface change needs a compatibility adapter or a separately versioned contract test, rather than weakening assertions to accommodate a new output. The additional unexecuted gates in Section 3 still apply before a production release.

## Sources and evidence

- [ScanRadius source](https://github.com/KennyG1990/ScanRadius/tree/aade5b7aa0420647b64c20658e557b6cae98e67b)
- [BlastRadius implementation](https://github.com/KennyG1990/ScanRadius/blob/aade5b7aa0420647b64c20658e557b6cae98e67b/blastradius/blastradius.py)
- [ReviewCtl implementation](https://github.com/KennyG1990/ScanRadius/blob/aade5b7aa0420647b64c20658e557b6cae98e67b/reviewctl/reviewctl.py)
- [Original smoke test](https://github.com/KennyG1990/ScanRadius/blob/aade5b7aa0420647b64c20658e557b6cae98e67b/blastradius/test_granularity.py)
- [Folio workflow executor](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/src/server/githubHub.ts)
- [Folio schema](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/prisma/schema.prisma)
- [Folio audit writer](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/src/server/agentAuditService.ts)
- [Actual Folio release gate](https://github.com/KennyG1990/Folio_Workspace/blob/e5bfe49d2e9556c02d787decde04e51e097efaa1/deploy/release.sh)
- [Python AST documentation](https://docs.python.org/3/library/ast.html)
- [TypeScript compiler API documentation](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) — the current page warns that the API differs across major compiler generations; select and pin deliberately.
- [GitHub Actions secure-use reference](https://docs.github.com/en/actions/reference/security/secure-use)

Independent review passed the planning deliverable and corrected test harness; that review does not certify the legacy analyzer. The accompanying evidence bundle contains per-case JSON, source manifest hashes, graph output, selected-edge provenance, CLI commands and the portable test harness. It contains no copied application source trees or database files.
