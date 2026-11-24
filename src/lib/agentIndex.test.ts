import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NotionPage } from '../types/notion';
import { buildAgentIndexSyncPayload, shouldAcceptIndexTransition } from './agentIndex';

function makePage(overrides: Partial<NotionPage> = {}): NotionPage {
  return {
    id: 'page_1',
    title: 'Sensitive Private Note',
    icon: '🔒',
    cover: null,
    parentId: null,
    pageType: 'page',
    isFavorite: false,
    isTrashed: false,
    mcpExposed: false,
    tags: ['secret-tag'],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {
      blk_1: {
        id: 'blk_1',
        type: 'paragraph',
        content: 'TOP SECRET API KEY OR JOURNAL ENTRY',
        order: 'a0',
        hlc: '0001700000000-0001-devA',
      },
    },
    order: 'a0',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    hlc: '0001700000000-0001-devA',
    ...overrides,
  };
}

function wrapForbiddenContentProxy(page: NotionPage): NotionPage {
  const forbidden = new Set([
    'title',
    'icon',
    'cover',
    'parentId',
    'blocks',
    'database',
    'tags',
    'style',
  ]);
  return new Proxy(page, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && forbidden.has(prop)) {
        throw new Error(`Privacy violation: accessed forbidden field "${prop}" on non-indexed page ${target.id}`);
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

describe('buildAgentIndexSyncPayload (Zero-Leak Client Serialization & Dedicated Consent Clock)', () => {
  it('emits ID-only removal record for private pages using mcpConsentHlc (never page.hlc) without reading content', () => {
    const privatePage = wrapForbiddenContentProxy(
      makePage({
        id: 'page_private',
        mcpExposed: false,
        mcpConsentHlc: '0001700000010-0000-devA',
        isTrashed: false,
        hlc: '0001700000099-0000-devA',
      })
    );

    const payload = buildAgentIndexSyncPayload({ page_private: privatePage });
    assert.equal(payload.length, 1);
    assert.deepEqual(payload[0], {
      id: 'page_private',
      mcpExposed: false,
      consentHlc: '0001700000010-0000-devA',
    });
    assert.equal('title' in payload[0], false);
    assert.equal('markdown' in payload[0], false);
    assert.equal('dbJson' in payload[0], false);
    assert.equal('tags' in payload[0], false);
  });

  it('emits ID-only removal record without consentHlc when neither mcpConsentHlc nor hlc is set', () => {
    const neverClocked = wrapForbiddenContentProxy(
      makePage({
        id: 'page_never_exposed',
        mcpExposed: false,
        isTrashed: false,
        hlc: '',
      })
    );

    const payload = buildAgentIndexSyncPayload([neverClocked]);
    assert.deepEqual(payload, [{ id: 'page_never_exposed', mcpExposed: false }]);
  });

  it('satisfies Hetzner release.sh zero-leak gate for synthetic private and trashed records with hlc only', () => {
    const clock = '1795459026000-0000-release';
    const pages = {
      private: { id: 'private', mcpExposed: false, hlc: clock, markdown: 'private test marker' },
      trashed: {
        id: 'trashed',
        mcpExposed: true,
        isTrashed: true,
        hlc: clock,
        title: 'trashed test marker',
      },
    } as unknown as Record<string, NotionPage>;

    assert.deepEqual(buildAgentIndexSyncPayload(pages), [
      { id: 'private', mcpExposed: false, consentHlc: clock },
      { id: 'trashed', mcpExposed: false, consentHlc: clock },
    ]);
  });

  it('emits ID-only removal record for trashed pages even if mcpExposed is true, without reading content', () => {
    const trashedPage = wrapForbiddenContentProxy(
      makePage({
        id: 'page_trashed',
        mcpExposed: true,
        mcpConsentHlc: '0001700000020-0000-devA',
        isTrashed: true,
        hlc: '0001700000050-0000-devA',
      })
    );

    const payload = buildAgentIndexSyncPayload([trashedPage]);
    assert.equal(payload.length, 1);
    assert.deepEqual(payload[0], {
      id: 'page_trashed',
      mcpExposed: false,
      consentHlc: '0001700000020-0000-devA',
    });
  });

  it('serializes full content only for explicitly opted-in pages and separates consentHlc from contentHlc', () => {
    const exposed = makePage({
      id: 'page_public',
      title: 'Shared Engineering Runbook',
      mcpExposed: true,
      mcpConsentHlc: '0001700000010-0000-devA',
      isTrashed: false,
      tags: ['ops', 'runbook'],
      hlc: '0001700000030-0000-devA',
    });
    const priv = wrapForbiddenContentProxy(
      makePage({
        id: 'page_vault',
        mcpExposed: false,
        mcpConsentHlc: '0001700000031-0000-devA',
        isTrashed: false,
        hlc: '0001700000099-0000-devA',
      })
    );

    const payload = buildAgentIndexSyncPayload({ page_public: exposed, page_vault: priv });
    assert.equal(payload.length, 2);

    const pubRec = payload.find((r) => r.id === 'page_public');
    assert.ok(pubRec && pubRec.mcpExposed === true);
    assert.equal(pubRec.title, 'Shared Engineering Runbook');
    assert.match(pubRec.markdown, /TOP SECRET API KEY OR JOURNAL ENTRY/);
    assert.deepEqual(pubRec.tags, ['ops', 'runbook']);
    assert.equal(pubRec.consentHlc, '0001700000010-0000-devA');
    assert.equal(pubRec.contentHlc, '0001700000030-0000-devA');

    const privRec = payload.find((r) => r.id === 'page_vault');
    assert.deepEqual(privRec, {
      id: 'page_vault',
      mcpExposed: false,
      consentHlc: '0001700000031-0000-devA',
    });
  });
});

describe('shouldAcceptIndexTransition (Monotonic Server-Side Revocation & Offline-Edit Regression)', () => {
  const HLC_1 = '0001700000010-0000-devA'; // initial opt-in
  const HLC_2 = '0001700000020-0000-devB'; // revocation on device B
  const HLC_3 = '0001700000030-0000-devA'; // ordinary offline edit on device A (hlc > HLC_2, consentHlc still HLC_1)
  const HLC_4 = '0001700000040-0000-devA'; // explicit fresh re-opt-in

  it('P1 REGRESSION: rejects an offline ordinary edit (contentHlc = HLC_3 > revocation HLC_2) whose consentHlc is still HLC_1', () => {
    // 1. Device A opted in at HLC_1
    const step1 = shouldAcceptIndexTransition(null, {
      mcpExposed: true,
      consentHlc: HLC_1,
      contentHlc: HLC_1,
    });
    assert.equal(step1.accept, true);

    // 2. Device B revoked access at HLC_2
    const step2 = shouldAcceptIndexTransition(
      { mcpExposed: true, lastHlc: step1.nextHlc, lastContentHlc: step1.nextContentHlc },
      { mcpExposed: false, consentHlc: HLC_2 }
    );
    assert.equal(step2.accept, true);
    assert.equal(step2.reason, 'revocation_accepted');
    assert.equal(step2.nextHlc, HLC_2);

    // 3. Offline Device A makes an ordinary edit at HLC_3 (newer wall-clock!) without changing consent
    const offlinePage = makePage({
      id: 'page_offline',
      mcpExposed: true,
      mcpConsentHlc: HLC_1, // consent clock did NOT advance on ordinary edit
      hlc: HLC_3, // page edit clock DID advance past HLC_2
    });
    const [syncItem] = buildAgentIndexSyncPayload([offlinePage]);
    assert.equal(syncItem.mcpExposed, true);
    assert.equal(syncItem.consentHlc, HLC_1);
    assert.equal(syncItem.contentHlc, HLC_3);

    const step3 = shouldAcceptIndexTransition(
      { mcpExposed: false, lastHlc: step2.nextHlc, lastContentHlc: step2.nextContentHlc },
      syncItem
    );
    assert.equal(step3.accept, false);
    assert.equal(step3.reason, 'stale_write_older_than_revocation');
    assert.equal(step3.nextHlc, HLC_2);
  });

  it('P1 REGRESSION: also rejects an offline edit from a legacy copy that lacked mcpConsentHlc (only contentHlc = HLC_3)', () => {
    const legacyOfflinePage = makePage({
      id: 'page_legacy_offline',
      mcpExposed: true,
      mcpConsentHlc: undefined,
      hlc: HLC_3,
    });
    const [syncItem] = buildAgentIndexSyncPayload([legacyOfflinePage]);
    assert.equal(syncItem.mcpExposed, true);
    assert.equal(syncItem.consentHlc, undefined);
    assert.equal(syncItem.contentHlc, HLC_3);

    const decision = shouldAcceptIndexTransition(
      { mcpExposed: false, lastHlc: HLC_2, lastContentHlc: null },
      syncItem
    );
    assert.equal(decision.accept, false);
    assert.equal(decision.reason, 'unversioned_write_after_revocation');
  });

  it('does NOT advance the server consent watermark (nextHlc) during ordinary content edits', () => {
    const existing = { mcpExposed: true, lastHlc: HLC_1, lastContentHlc: HLC_1 };
    const edit = shouldAcceptIndexTransition(existing, {
      mcpExposed: true,
      consentHlc: HLC_1,
      contentHlc: HLC_3,
    });
    assert.equal(edit.accept, true);
    assert.equal(edit.reason, 'content_update_accepted');
    assert.equal(edit.nextHlc, HLC_1); // Consent clock stayed at HLC_1!
    assert.equal(edit.nextContentHlc, HLC_3);
  });

  it('rejects a stale tab re-indexing a page with an older or equal consentHlc after revocation', () => {
    const existing = { mcpExposed: false, lastHlc: HLC_2 };

    const older = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_1 });
    assert.equal(older.accept, false);
    assert.equal(older.reason, 'stale_write_older_than_revocation');

    const equal = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_2 });
    assert.equal(equal.accept, false);
    assert.equal(equal.reason, 'stale_write_older_than_revocation');
  });

  it('accepts an intentional newer opt-in (consentHlc = HLC_4 > HLC_2) after revocation', () => {
    const existing = { mcpExposed: false, lastHlc: HLC_2 };
    const newerOptIn = shouldAcceptIndexTransition(existing, {
      mcpExposed: true,
      consentHlc: HLC_4,
      contentHlc: HLC_4,
    });
    assert.equal(newerOptIn.accept, true);
    assert.equal(newerOptIn.reason, 'opt_in_accepted');
    assert.equal(newerOptIn.nextHlc, HLC_4);
  });

  it('rejects a stale older revocation arriving after a newer opt-in', () => {
    const existing = { mcpExposed: true, lastHlc: HLC_4, lastContentHlc: HLC_4 };
    const staleRevoke = shouldAcceptIndexTransition(existing, { mcpExposed: false, consentHlc: HLC_1 });
    assert.equal(staleRevoke.accept, false);
    assert.equal(staleRevoke.reason, 'stale_revocation_older_than_opt_in');
  });

  it('accepts an unversioned revocation fail-closed while preserving existing HLC watermark', () => {
    const existing = { mcpExposed: true, lastHlc: HLC_2 };
    const revoke = shouldAcceptIndexTransition(existing, { mcpExposed: false });
    assert.equal(revoke.accept, true);
    assert.equal(revoke.reason, 'revocation_accepted');
    assert.equal(revoke.nextHlc, HLC_2);
  });

  it('rejects older content updates from overwriting fresher indexed content', () => {
    const existing = { mcpExposed: true, lastHlc: HLC_1, lastContentHlc: HLC_3 };
    const staleEdit = shouldAcceptIndexTransition(existing, {
      mcpExposed: true,
      consentHlc: HLC_1,
      contentHlc: HLC_2,
    });
    assert.equal(staleEdit.accept, false);
    assert.equal(staleEdit.reason, 'stale_content_update');
  });
});
