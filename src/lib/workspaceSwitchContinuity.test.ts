import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ApplicationReceiptItem,
  ChangeProposalItem,
  EvidenceReferenceRecord,
  NotionPage,
} from '../types/notion';
import {
  applyVerifiedProposalMutation,
  buildHomeContinuityModel,
  buildProjectResumeBrief,
  checkResumeBriefAged,
  deriveDecisionRecordView,
  deriveProjectDefaultView,
  evaluateEvidenceApplicability,
  evaluateProposalReviewDecision,
  parseClipboardToStructuredBlocks,
  resolveStableWorkspaceTarget,
} from './workspaceSwitchContinuity';

function makeThreeProjectFixture(nowMs: number): {
  pages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
} {
  const yesterdayIso = new Date(nowMs - 24 * 3600 * 1000).toISOString();
  const sixHoursAgoIso = new Date(nowMs - 6 * 3600 * 1000).toISOString();
  const twoHoursAgoIso = new Date(nowMs - 2 * 3600 * 1000).toISOString();

  const projFolioEvidence: EvidenceReferenceRecord[] = [
    {
      id: 'ev_ci_98bd68a',
      projectId: 'proj_folio',
      claimKey: 'ci_build',
      claimLabel: 'CI Build & Unit Suite',
      milestoneLabel: 'Release 98bd68a',
      sourceKind: 'github_ci',
      sourceLabel: 'GitHub Actions #418',
      sourceId: 'gh_run_418',
      sourceUrl: 'https://github.com/KennyG1990/Folio_Workspace/actions/runs/418',
      subjectRevision: '98bd68a',
      expectedRevision: '98bd68a',
      method: 'node:test + tsc + rollout.py',
      observedAt: twoHoursAgoIso,
      recordedBy: 'github-actions',
      outcome: 'pass',
    },
    {
      id: 'ev_live_check_98bd68a',
      projectId: 'proj_folio',
      claimKey: 'runtime_gate',
      claimLabel: 'Live Server Runtime Check (Test Server on 84c102e)',
      milestoneLabel: 'Release 98bd68a',
      sourceKind: 'runtime_check',
      sourceLabel: 'Hetzner Staging Probe',
      sourceId: 'page_runtime_check_doc',
      restrictedPageId: 'page_runtime_check_doc',
      subjectRevision: '84c102e',
      expectedRevision: '98bd68a',
      method: 'Playwright + WSS /ws/collab probe',
      observedAt: twoHoursAgoIso,
      recordedBy: 'Riley',
      outcome: 'open',
    },
    {
      id: 'ev_restricted_audit',
      projectId: 'proj_folio',
      claimKey: 'sec_audit',
      claimLabel: 'Internal Key Vault Audit',
      sourceKind: 'folio_page',
      sourceLabel: 'Private Key Rotation Spec — Secret Excerpt',
      sourceId: 'page_secret_vault',
      restrictedPageId: 'page_secret_vault',
      subjectRevision: '98bd68a',
      method: 'Manual security audit',
      observedAt: yesterdayIso,
      recordedBy: 'Riley',
      outcome: 'pass',
    },
  ];

  const pages: Record<string, NotionPage> = {
    proj_folio: {
      id: 'proj_folio',
      title: 'Folio Live Rollout',
      icon: '🚀',
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: 'Riley',
        status: 'Stabilizing',
        outcome: 'Cut over Folio daily workspace with zero-downtime overlapping releases.',
        currentWorkItemId: 'page_runtime_check_doc',
        nextAction: 'Run live runtime check once 98bd68a deploys over 84c102e',
        nextActionOwner: 'Riley',
        nextActionTargetId: 'page_runtime_check_doc',
        blockerSummary: 'Staging server still running build 84c102e; live check pending deploy of 98bd68a',
        blockerDependencyId: 'page_runtime_check_doc',
        blockerUnblocker: 'Riley',
        workingDocIds: 'page_runtime_check_doc',
        unverifiedClaim: 'Agent note claims 98bd68a is already verified in production',
        evidenceRecordsJson: JSON.stringify(projFolioEvidence),
        externalFieldsJson: JSON.stringify([
          {
            field: 'ci_status',
            label: 'GitHub CI Status',
            authority: 'github',
            sourceRef: 'KennyG1990/Folio_Workspace',
            lastValue: 'Passed on commit 98bd68a',
            lastObservedAt: twoHoursAgoIso,
            refreshStatus: 'ok',
          },
        ]),
      },
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      tags: ['rollout'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        blk_1: {
          id: 'blk_1',
          type: 'paragraph',
          content: 'Initial rollout checklist baseline.',
          order: 'a0',
          hlc: '1000:0001:seed',
        },
      },
      order: 'a0',
      createdAt: nowMs - 86_400_000,
      updatedAt: nowMs - 3_600_000,
      hlc: '1000:0001:seed',
    },
    page_runtime_check_doc: {
      id: 'page_runtime_check_doc',
      title: 'Build 98bd68a Runtime Verification Checklist',
      icon: '🧪',
      parentId: 'proj_folio',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['qa'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        blk_rt_1: {
          id: 'blk_rt_1',
          type: 'todo',
          checked: false,
          content: 'Verify /ws/collab + Vite client transport after cutover',
          order: 'a0',
          hlc: '1000:0002:seed',
        },
      },
      order: 'a1',
      createdAt: nowMs - 70_000_000,
      updatedAt: nowMs - 1_800_000,
      hlc: '1000:0002:seed',
    },
    page_secret_vault: {
      id: 'page_secret_vault',
      title: 'Confidential Production Vault Keys',
      icon: '🔐',
      parentId: 'proj_folio',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['confidential'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'a2',
      createdAt: nowMs - 90_000_000,
      updatedAt: nowMs - 50_000_000,
      hlc: '1000:0003:seed',
    },
    dec_old_compile: {
      id: 'dec_old_compile',
      title: 'Compile-Only Pre-Release Check',
      icon: '📐',
      parentId: 'proj_folio',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Superseded',
        deciders: 'Riley',
        choice: 'Gate releases on tsc + vite build only',
        rationale: 'Fast local iteration',
        alternativesConsidered: 'Full browser smoke check',
        effectiveDate: '2026-11-01',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['decision'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'a3',
      createdAt: nowMs - 200_000_000,
      updatedAt: nowMs - 100_000_000,
      hlc: '1000:0004:seed',
    },
    dec_live_gate: {
      id: 'dec_live_gate',
      title: 'Require Live Browser + WebSocket Check Before Release Promotion',
      icon: '📐',
      parentId: 'proj_folio',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Accepted',
        deciders: 'Riley',
        choice: 'Require live WSS + Chromium check after deploy',
        rationale: 'Compile-only missed reverse-proxy WebSocket port mismatch',
        alternativesConsidered: 'Synthetic curl-only health check',
        effectiveDate: '2026-11-23',
        supersedesDecisionId: 'dec_old_compile',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['decision'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'a4',
      createdAt: nowMs - 10_000_000,
      updatedAt: nowMs - 3_000_000,
      hlc: '1000:0005:seed',
    },
    proj_kotor: {
      id: 'proj_kotor',
      title: 'KotOR Combat Queue & Importer',
      icon: '⚔️',
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: 'Riley',
        status: 'Active Build',
        outcome: 'Preserve module links, attachments, and deterministic 3000ms combat queue.',
        currentWorkItemId: 'proj_kotor',
        nextAction: 'Approve 3000ms combat round decision',
        nextActionOwner: 'Riley',
        nextActionTargetId: 'dec_kotor_round',
        blockerSummary: 'Waiting on QA walkmesh checksum sign-off',
        blockerUnblocker: 'Riley',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['kotor'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'b0',
      createdAt: nowMs - 80_000_000,
      updatedAt: nowMs - 7_200_000,
      hlc: '1000:0006:seed',
    },
    dec_kotor_round: {
      id: 'dec_kotor_round',
      title: 'Deterministic 3000ms Combat Round Tick',
      icon: '📐',
      parentId: 'proj_kotor',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Proposed',
        deciders: 'Riley',
        choice: 'Fixed 3000ms server-authoritative combat round',
        rationale: 'Eliminates animation-length desyncs',
        alternativesConsidered: 'Variable frame-driven queue',
        effectiveDate: '2026-11-24',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['kotor'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'b1',
      createdAt: nowMs - 40_000_000,
      updatedAt: nowMs - 2_400_000,
      hlc: '1000:0007:seed',
    },
    proj_deckwright: {
      id: 'proj_deckwright',
      title: 'Deckwright Coexistence & Proxy',
      icon: '🛡️',
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: '', // Intentionally missing owner to test explicit unassigned state!
        status: 'Active Build',
        outcome: 'Maintain shared Caddy reverse proxy and 640MB heap budget.',
        currentWorkItemId: 'proj_deckwright',
        nextAction: 'Reconnect GitHub Actions token',
        nextActionOwner: 'Riley',
        externalFieldsJson: JSON.stringify([
          {
            field: 'gh_deploy_feed',
            label: 'GitHub Deployment Feed',
            authority: 'github',
            sourceRef: 'Deckwright Actions Sync',
            lastValue: 'v1.4.1 healthy',
            lastObservedAt: sixHoursAgoIso,
            refreshStatus: 'disconnected',
            errorSummary: 'Token expired',
          },
        ]),
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['ops'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'c0',
      createdAt: nowMs - 95_000_000,
      updatedAt: nowMs - 5_000_000,
      hlc: '1000:0008:seed',
    },
  };

  const proposals: ChangeProposalItem[] = [
    {
      id: 'prop_edit_1',
      workspaceId: 'default',
      projectId: 'proj_folio',
      proposalType: 'document_edit',
      title: 'Update rollout checklist with WSS transport verification step',
      authorName: 'Codex Agent',
      authorKind: 'agent',
      targetPageId: 'page_runtime_check_doc',
      baseRevision: '1000:0002:seed',
      beforeSummary: 'Verify /ws/collab + Vite client transport after cutover',
      afterSummary: 'Verify /ws/collab + Vite client transport (hmrPort = null) after cutover',
      patch: {
        blockId: 'blk_rt_1',
        beforeContent: 'Verify /ws/collab + Vite client transport after cutover',
        afterContent: 'Verify /ws/collab + Vite client transport (hmrPort = null) after cutover',
      },
      sourceRefs: [{ label: 'GitHub Actions #418', targetId: 'proj_folio' }],
      status: 'pending',
      createdAt: twoHoursAgoIso,
      updatedAt: twoHoursAgoIso,
    },
    {
      id: 'prop_edit_2_competing',
      workspaceId: 'default',
      projectId: 'proj_folio',
      proposalType: 'document_edit',
      title: 'Competing update to runtime verification checklist item',
      authorName: 'Release Reviewer',
      authorKind: 'human',
      targetPageId: 'page_runtime_check_doc',
      baseRevision: '1000:0002:seed',
      beforeSummary: 'Verify /ws/collab + Vite client transport after cutover',
      afterSummary: 'Run 170 HTTPS probes + WSS reconnect check on Hetzner',
      patch: {
        blockId: 'blk_rt_1',
        beforeContent: 'Verify /ws/collab + Vite client transport after cutover',
        afterContent: 'Run 170 HTTPS probes + WSS reconnect check on Hetzner',
      },
      sourceRefs: [{ label: 'Live rollout spec', targetId: 'dec_live_gate' }],
      status: 'pending',
      createdAt: twoHoursAgoIso,
      updatedAt: twoHoursAgoIso,
    },
  ];

  return { pages, proposals };
}

describe('Daily Workspace Switch Spec — Pure Continuity, Evidence, Proposals & Brief Logic', () => {
  const FIXED_NOW = Date.parse('2026-11-23T20:00:00.000Z');

  it('P0 Home: surfaces Resume, Needs Me, and Changed Since Last Visit; supports dismiss/snooze without status mutation; isolates single-project viewers', () => {
    const { pages, proposals } = makeThreeProjectFixture(FIXED_NOW);

    const homeAll = buildHomeContinuityModel({
      pages,
      proposals,
      currentUserName: 'Riley',
      lastActiveProjectId: 'proj_folio',
      lastActivePageId: 'page_runtime_check_doc',
      lastVisitAtMs: FIXED_NOW - 7 * 86_400_000,
      nowMs: FIXED_NOW,
    });

    assert.equal(homeAll.visibleProjectCount, 3);
    assert.equal(homeAll.resume?.projectId, 'proj_folio');
    assert.equal(homeAll.resume?.activeDocumentId, 'page_runtime_check_doc');

    // Needs Me contains blocked task, waiting Proposed decision, and pending proposals
    assert.ok(homeAll.needsMe.some((i) => i.kind === 'blocker' && i.projectId === 'proj_folio'));
    assert.ok(homeAll.needsMe.some((i) => i.kind === 'decision' && i.targetPageId === 'dec_kotor_round'));
    assert.ok(homeAll.needsMe.some((i) => i.kind === 'proposal' && i.proposalId === 'prop_edit_1'));

    // Disconnected integration surfaces last observation + age
    const deckGroup = homeAll.changedGroups.find((g) => g.projectId === 'proj_deckwright');
    assert.ok(deckGroup);
    assert.match(deckGroup.disconnectedNotice ?? '', /Disconnected · Last known value observed 6h ago/);
    assert.ok(deckGroup.unreadCount > 0);

    // Dismissing & snoozing hides items from Home without mutating underlying decision/proposal status
    const homeFiltered = buildHomeContinuityModel({
      pages,
      proposals,
      currentUserName: 'Riley',
      dismissedItemIds: new Set(['decision:dec_kotor_round']),
      snoozedUntilById: { 'proposal:prop_edit_1': FIXED_NOW + 3_600_000 },
      nowMs: FIXED_NOW,
    });
    assert.ok(!homeFiltered.needsMe.some((i) => i.id === 'decision:dec_kotor_round'));
    assert.ok(!homeFiltered.needsMe.some((i) => i.id === 'proposal:prop_edit_1'));
    assert.equal(pages.dec_kotor_round.objectProperties?.status, 'Proposed');
    assert.equal(proposals[0].status, 'pending');
    assert.equal(homeFiltered.hiddenByDismissOrSnoozeCount, 2);

    // Single-project access scope sees ONLY that project's names, items, and counts
    const singleScope = buildHomeContinuityModel({
      pages,
      proposals,
      currentUserName: 'Guest Collaborator',
      allowedProjectIds: new Set(['proj_kotor']),
      nowMs: FIXED_NOW,
    });
    assert.equal(singleScope.visibleProjectCount, 1);
    assert.ok(singleScope.needsMe.every((i) => i.projectId === 'proj_kotor'));
    assert.ok(singleScope.changedGroups.every((g) => g.projectId === 'proj_kotor'));
  });

  it('P0 Project Default Page: shows CI pass vs open runtime check, flags missing owner, and resolves stable links after rename and move', () => {
    const { pages } = makeThreeProjectFixture(FIXED_NOW);

    // Rename project AND move its work document under another parent
    pages.proj_folio.title = 'Folio Core Cutover (Renamed)';
    pages.page_runtime_check_doc.title = 'Moved & Renamed Runtime Gate Spec';
    pages.page_runtime_check_doc.parentId = null;

    const projView = deriveProjectDefaultView(pages.proj_folio, pages, { nowMs: FIXED_NOW });
    assert.equal(projView.currentWorkItem.pageId, 'page_runtime_check_doc');
    assert.equal(projView.currentWorkItem.title, 'Moved & Renamed Runtime Gate Spec');
    assert.equal(projView.nextActionTarget.pageId, 'page_runtime_check_doc');

    // Shows both passing CI for 98bd68a and open runtime check on 84c102e -> 98bd68a
    const ciEv = projView.evidence.find((e) => e.id === 'ev_ci_98bd68a');
    const rtEv = projView.evidence.find((e) => e.id === 'ev_live_check_98bd68a');
    assert.equal(ciEv?.isCurrentProof, true);
    assert.equal(rtEv?.isCurrentProof, false);

    // Missing owner on Deckwright has explicit unassigned state
    const deckView = deriveProjectDefaultView(pages.proj_deckwright, pages, { nowMs: FIXED_NOW });
    assert.equal(deckView.ownerMissing, true);
    assert.match(deckView.owner, /Unassigned/);

    // Inaccessible target returns explicit restricted state without leaking private title
    const restrictedTarget = resolveStableWorkspaceTarget('page_secret_vault', pages, {
      allowedPageIds: new Set(['proj_folio', 'page_runtime_check_doc']),
    });
    assert.equal(restrictedTarget.accessible, false);
    assert.equal(restrictedTarget.kind, 'restricted');
    assert.ok(!restrictedTarget.title.includes('Confidential Production Vault Keys'));
  });

  it('P0 Evidence & Decisions: Release A pass does not satisfy Release B; superseding preserves lineage; restricted evidence leaks zero private text', () => {
    const { pages } = makeThreeProjectFixture(FIXED_NOW);
    const releaseACi: EvidenceReferenceRecord = {
      id: 'ev_rel_a',
      projectId: 'proj_folio',
      claimKey: 'release_ci',
      claimLabel: 'Release CI Verification',
      sourceKind: 'github_ci',
      sourceLabel: 'GitHub Run #410',
      sourceId: 'run_410',
      subjectRevision: 'release-A',
      method: 'CI test suite',
      observedAt: new Date(FIXED_NOW - 86_400_000).toISOString(),
      recordedBy: 'CI',
      outcome: 'pass',
    };

    const forA = evaluateEvidenceApplicability(releaseACi, {
      targetRevisionOverride: 'release-A',
      nowMs: FIXED_NOW,
    });
    assert.equal(forA.isCurrentProof, true);
    assert.equal(forA.status, 'confirmed');

    const forB = evaluateEvidenceApplicability(releaseACi, {
      targetRevisionOverride: 'release-B',
      nowMs: FIXED_NOW,
    });
    assert.equal(forB.isCurrentProof, false);
    assert.equal(forB.status, 'stale_newer_revision');
    assert.match(forB.badgeLabel, /Open check for release-B/);

    // Decision lineage preserved in both directions
    const oldDec = deriveDecisionRecordView(pages.dec_old_compile, pages);
    const newDec = deriveDecisionRecordView(pages.dec_live_gate, pages);
    assert.deepEqual(oldDec.supersededByDecisionIds, ['dec_live_gate']);
    assert.equal(newDec.supersedesDecisionId, 'dec_old_compile');
    assert.equal(newDec.supersedesDecisionTitle, 'Compile-Only Pre-Release Check');

    // Restricted evidence hides private sourceLabel/title completely
    const restrictedEv = evaluateEvidenceApplicability(
      {
        ...releaseACi,
        restrictedPageId: 'page_secret_vault',
        sourceLabel: 'Secret Key Rotation Log (3 keys)',
      },
      {
        pages,
        allowedPageIds: new Set(['proj_folio']),
        nowMs: FIXED_NOW,
      }
    );
    assert.equal(restrictedEv.accessible, false);
    assert.equal(restrictedEv.status, 'unavailable');
    assert.ok(!restrictedEv.sourceLabel.includes('Secret Key Rotation'));
  });

  it('P0 Proposals: applies first competing proposal once on replay, flags second as conflict with refreshed diff, and denies revoked reviewer without leaking content', () => {
    const { pages, proposals } = makeThreeProjectFixture(FIXED_NOW);
    const receipts: Record<string, ApplicationReceiptItem> = {};
    let revSeq = 10;

    // 1. Approve first proposal
    const eval1 = evaluateProposalReviewDecision({
      proposal: proposals[0],
      decision: 'approve',
      actorName: 'Riley',
      pages,
      existingReceiptsByProposalId: receipts,
      nextRevisionGenerator: () => `2000:00${revSeq++}:riley`,
      nowIso: new Date(FIXED_NOW).toISOString(),
    });
    assert.equal(eval1.allowedToApply, true);
    assert.equal(eval1.nextStatus, 'applied');
    receipts[proposals[0].id] = eval1.receipt;

    const updatedPages = applyVerifiedProposalMutation(
      pages,
      proposals[0],
      eval1.receipt.resultingRevision!,
      FIXED_NOW
    );
    assert.equal(
      updatedPages.page_runtime_check_doc.blocks.blk_rt_1.content,
      'Verify /ws/collab + Vite client transport (hmrPort = null) after cutover'
    );

    // 2. Replay submission of proposal 1 -> idempotent, state changes ONLY once
    const replayEval = evaluateProposalReviewDecision({
      proposal: proposals[0],
      decision: 'approve',
      actorName: 'Riley',
      pages: updatedPages,
      existingReceiptsByProposalId: receipts,
      nextRevisionGenerator: () => `2000:00${revSeq++}:riley`,
    });
    assert.equal(replayEval.allowedToApply, false);
    assert.equal(replayEval.alreadyAppliedReplay, true);
    assert.equal(replayEval.receipt.resultingRevision, eval1.receipt.resultingRevision);

    // 3. Approve competing proposal 2 -> detects conflict with newer revision & refreshes diff
    const eval2 = evaluateProposalReviewDecision({
      proposal: proposals[1],
      decision: 'approve',
      actorName: 'Riley',
      pages: updatedPages,
      existingReceiptsByProposalId: receipts,
      nextRevisionGenerator: () => `2000:00${revSeq++}:riley`,
    });
    assert.equal(eval2.allowedToApply, false);
    assert.equal(eval2.conflictDetected, true);
    assert.equal(eval2.nextStatus, 'conflict');
    assert.equal(
      eval2.refreshedBeforeSummary,
      'Verify /ws/collab + Vite client transport (hmrPort = null) after cutover'
    );

    // 4. Revoke reviewer access between opening and approving -> denied without leaking content
    const deniedEval = evaluateProposalReviewDecision({
      proposal: proposals[1],
      decision: 'approve',
      actorName: 'Revoked Reviewer',
      pages: updatedPages,
      existingReceiptsByProposalId: receipts,
      reviewerAllowedPageIds: new Set(['proj_kotor']), // no longer has access to page_runtime_check_doc
      nextRevisionGenerator: () => `2000:00${revSeq++}:riley`,
    });
    assert.equal(deniedEval.allowedToApply, false);
    assert.equal(deniedEval.nextStatus, 'denied');
    assert.equal(deniedEval.receipt.outcome, 'denied');
    assert.ok(!deniedEval.receipt.reasonSummary.includes('hmrPort'));
  });

  it('P1 Resume Brief: identifies unavailable sources & contradictory claims, tracks aged revisions, and filters restricted items for narrower recipients', () => {
    const { pages, proposals } = makeThreeProjectFixture(FIXED_NOW);

    // Scoped agent has access to proj_folio + page_runtime_check_doc + dec_live_gate, NOT page_secret_vault
    const brief = buildProjectResumeBrief({
      projectId: 'proj_folio',
      pages,
      proposals,
      recipientLabel: 'Scoped Agent (folio-rollout)',
      allowedPageIds: new Set(['proj_folio', 'page_runtime_check_doc', 'dec_live_gate', 'dec_old_compile']),
      nowMs: FIXED_NOW,
    });

    assert.ok(brief);
    assert.ok(brief.unavailableSources.length >= 1);
    assert.ok(brief.contradictions.length >= 2); // competing proposals + unverifiedClaim vs open runtime check
    assert.ok(!brief.markdownBrief.includes('Confidential Production Vault Keys'));
    assert.ok(!brief.markdownBrief.includes('Secret Excerpt'));

    // Initially fresh
    assert.equal(checkResumeBriefAged(brief, pages).aged, false);

    // Mutate underlying spec HLC -> brief detects aging immediately
    const newerPages = structuredClone(pages);
    newerPages.page_runtime_check_doc.hlc = '3000:0001:riley';
    const agedCheck = checkResumeBriefAged(brief, newerPages);
    assert.equal(agedCheck.aged, true);
    assert.deepEqual(agedCheck.changedPageIds, ['page_runtime_check_doc']);
  });

  it('P1 Editor Paste: converts HTML headings, lists, blockquotes, code, and links into structured Folio blocks', () => {
    const blocks = parseClipboardToStructuredBlocks(
      'Fallback plain',
      '<h2>Release Notes</h2><p>Verified <strong>WSS</strong> and <a href="https://example.com">status</a>.</p><ul><li>Item one</li><li>Item two</li></ul><blockquote>Zero stale proof</blockquote><pre><code>npm test</code></pre>'
    );
    assert.equal(blocks[0].type, 'heading2');
    assert.equal(blocks[0].content, 'Release Notes');
    assert.equal(blocks[1].type, 'paragraph');
    assert.match(blocks[1].content ?? '', /\*\*WSS\*\*/);
    assert.match(blocks[1].content ?? '', /\[status\]\(https:\/\/example\.com\)/);
    assert.equal(blocks[2].type, 'bulleted_list');
    assert.equal(blocks[4].type, 'quote');
    assert.equal(blocks[5].type, 'code');
  });
});
