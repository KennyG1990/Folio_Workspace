import assert from 'node:assert/strict';
import test from 'node:test';
import type { NotionPage } from '../types/notion';
import {
  buildClientPortalDraftFromProject,
  computeClientPortalProgress,
  computeFlowchartSvgLayout,
  computeProposalTotals,
  createDefaultProposalEstimateConfig,
  formatProposalMoney,
  normalizeGeneratedFlowchartPayload,
  parseFlowchartShorthand,
  sanitizeClientPortalPublishInput,
  sanitizeProposalConfigInput,
  validateClientPortalGuestResponse,
  validateGuestProposalSignInput,
} from './clientsAndFlowchartEngine';

test('computeProposalTotals calculates core items, optional add-ons, discount, and tax accurately', () => {
  const base = createDefaultProposalEstimateConfig({
    discountPercent: 10,
    taxPercent: 8,
  });

  // Without optional add-on selected: core = 1200 + 2800 = 4000; 10% discount = 400 -> 3600; 8% tax = 288 -> 3888
  const withoutAddOn = computeProposalTotals({
    lineItems: base.lineItems,
    selectedOptionalIds: [],
    discountPercent: base.discountPercent,
    taxPercent: base.taxPercent,
  });
  assert.equal(withoutAddOn.coreSubtotal, 4000);
  assert.equal(withoutAddOn.selectedAddOnsSubtotal, 0);
  assert.equal(withoutAddOn.discountAmount, 400);
  assert.equal(withoutAddOn.taxableSubtotal, 3600);
  assert.equal(withoutAddOn.taxAmount, 288);
  assert.equal(withoutAddOn.grandTotal, 3888);
  assert.equal(formatProposalMoney(withoutAddOn.grandTotal, 'USD'), '$3,888.00');

  // With optional $650 add-on toggled on: subtotal = 4650; 10% discount = 465 -> 4185; 8% tax = 334.80 -> 4519.80
  const withAddOn = computeProposalTotals({
    lineItems: base.lineItems,
    selectedOptionalIds: ['li_addon_retainer'],
    discountPercent: base.discountPercent,
    taxPercent: base.taxPercent,
  });
  assert.equal(withAddOn.selectedAddOnsSubtotal, 650);
  assert.equal(withAddOn.grandTotal, 4519.8);
  assert.deepEqual(withAddOn.selectedOptionalIds, ['li_addon_retainer']);
});

test('validateGuestProposalSignInput recomputes server-authoritative total and rejects unsafe schemes', () => {
  const cfg = createDefaultProposalEstimateConfig();

  const xssAttempt = validateGuestProposalSignInput({
    rawBody: {
      signerName: '<script>alert(1)</script>',
      signerEmail: 'alex@client.com',
    },
    lineItems: cfg.lineItems,
    discountPercent: 0,
    taxPercent: 0,
  });
  assert.equal(xssAttempt.ok, false);

  const valid = validateGuestProposalSignInput({
    rawBody: {
      signerName: 'Alex Rivera',
      signerEmail: 'alex@northstar.co',
      selectedAddOnIds: ['li_addon_retainer', 'non_existent_id'],
      acceptedTotal: 1, // Tampered low total from untrusted client must be ignored!
      clientNote: 'Excited to kick off next Monday.',
    },
    lineItems: cfg.lineItems,
    discountPercent: 0,
    taxPercent: 0,
    signedAtIso: '2026-11-26T14:00:00.000Z',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.receipt.acceptedTotal, 4650);
    assert.deepEqual(valid.receipt.selectedAddOnIds, ['li_addon_retainer']);
    assert.equal(valid.receipt.signerName, 'Alex Rivera');
  }
});

test('sanitizeProposalConfigInput rejects empty line items and javascript: payloads', () => {
  const emptyItems = sanitizeProposalConfigInput({
    title: 'Website Refresh',
    clientName: 'Acme',
    lineItems: [],
  });
  assert.equal(emptyItems.ok, false);

  const unsafeTitle = sanitizeProposalConfigInput({
    title: 'javascript:alert(1)',
    clientName: 'Acme',
    lineItems: [{ id: '1', description: 'Design', quantity: 1, unitPrice: 500 }],
  });
  assert.equal(unsafeTitle.ok, false);
});

test('Client Portal draft & sanitization strips private blocks and validates milestone approvals', () => {
  const mockProject: NotionPage = {
    id: 'proj_kitchen_1',
    title: 'Northstar Kitchen Remodel',
    icon: '🏠',
    parentId: null,
    pageType: 'page',
    objectType: 'project',
    objectProperties: {
      status: 'On Track',
      outcome: 'Complete cabinetry & countertop installation cleanly before December.',
      blockerSummary: 'PRIVATE INTERNAL MARGIN NOTE: supplier discount 22%',
    },
    isFavorite: false,
    isTrashed: false,
    mcpExposed: false,
    tags: ['restricted-private'],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {
      b1: {
        id: 'b1',
        type: 'paragraph',
        content: 'INTERNAL PRIVATE COST BREAKDOWN: Do not share with client',
        order: 'a0',
        hlc: '1',
      },
      b2: {
        id: 'b2',
        type: 'todo',
        content: 'Finalize cabinet finish selections',
        checked: true,
        order: 'a1',
        hlc: '2',
      },
      b3: {
        id: 'b3',
        type: 'todo',
        content: 'Approve countertop slab layout',
        checked: false,
        order: 'a2',
        hlc: '3',
      },
      b4: {
        id: 'b4',
        type: 'embed',
        content: 'javascript:alert(1)',
        embedMeta: {
          url: 'javascript:alert(1)',
          title: 'Malicious clip',
          mediaKind: 'video',
        },
        order: 'a3',
        hlc: '4',
      },
    },
    order: 'a0',
    createdAt: 1,
    updatedAt: 1,
    hlc: '1',
  };

  const draft = buildClientPortalDraftFromProject(mockProject);
  const serialized = JSON.stringify(draft);
  assert.equal(serialized.includes('INTERNAL PRIVATE COST BREAKDOWN'), false);
  assert.equal(serialized.includes('supplier discount 22%'), false);
  assert.equal(draft.walkthroughs.length, 0);
  assert.equal(draft.milestones.length, 2);

  const sanitized = sanitizeClientPortalPublishInput(draft as unknown as Record<string, unknown>);
  assert.equal(sanitized.ok, true);

  const progressBefore = computeClientPortalProgress(draft.milestones);
  assert.equal(progressBefore.completedCount, 1);
  assert.equal(progressBefore.totalCount, 2);
  assert.equal(progressBefore.percentComplete, 50);

  const approval = validateClientPortalGuestResponse({
    rawBody: {
      kind: 'approve_milestone',
      milestoneId: 'ms_b3',
      authorName: 'Jordan Lee',
      authorEmail: 'jordan@client.org',
    },
    milestones: draft.milestones,
  });
  assert.equal(approval.ok, true);
});

test('parseFlowchartShorthand and computeFlowchartSvgLayout handle multi-branch decisions in LR and TB', () => {
  const shorthand = [
    'Lead Intake -> Discovery Call -> [Fit & Budget?]',
    '[Fit & Budget?] -> Yes: Send Proposal',
    '[Fit & Budget?] -> No: Polite Referral',
    'Send Proposal -> Kickoff Portal',
  ].join('\n');

  const parsed = parseFlowchartShorthand(shorthand);
  assert.equal(parsed.nodes.length, 6);
  assert.equal(parsed.edges.length, 5);
  const decisionNode = parsed.nodes.find((n) => n.label === 'Fit & Budget?');
  assert.ok(decisionNode);
  assert.equal(decisionNode.kind, 'decision');

  const lrLayout = computeFlowchartSvgLayout(parsed.nodes, parsed.edges, 'LR');
  assert.equal(lrLayout.nodes.length, 6);
  assert.equal(lrLayout.edges.length, 5);
  assert.ok(lrLayout.width >= 520);

  const tbLayout = computeFlowchartSvgLayout(parsed.nodes, parsed.edges, 'TB');
  assert.equal(tbLayout.nodes.length, 6);
  assert.ok(tbLayout.height >= 220);

  const normalizedAi = normalizeGeneratedFlowchartPayload(
    {
      title: 'Onboarding Workflow',
      direction: 'TB',
      nodes: [
        { id: 'n1', label: 'Signed Proposal', kind: 'start' },
        { id: 'n2', label: 'Provision Portal', kind: 'step' },
        { id: 'n3', label: 'Kickoff Call', kind: 'outcome' },
      ],
      edges: [
        { fromId: 'n1', toId: 'n2', label: 'Auto' },
        { fromId: 'n2', toId: 'n3' },
      ],
    },
    'LR'
  );
  assert.ok(normalizedAi);
  assert.equal(normalizedAi?.direction, 'TB');
  assert.equal(normalizedAi?.nodes.length, 3);
  assert.equal(normalizedAi?.edges.length, 2);
});
