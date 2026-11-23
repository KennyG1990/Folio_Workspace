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

describe('buildAgentIndexSyncPayload (Zero-Leak Client Serialization)', () => {
  it('emits ID-only removal record for private pages without reading any content fields', () => {
    const privatePage = wrapForbiddenContentProxy(
      makePage({ id: 'page_private', mcpExposed: false, isTrashed: false, hlc: '0001700000010-0000-devA' })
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

  it('emits ID-only removal record for trashed pages even if mcpExposed is true, without reading content', () => {
    const trashedPage = wrapForbiddenContentProxy(
      makePage({ id: 'page_trashed', mcpExposed: true, isTrashed: true, hlc: '0001700000020-0000-devA' })
    );

    const payload = buildAgentIndexSyncPayload([trashedPage]);
    assert.equal(payload.length, 1);
    assert.deepEqual(payload[0], {
      id: 'page_trashed',
      mcpExposed: false,
      consentHlc: '0001700000020-0000-devA',
    });
  });

  it('serializes full content only for explicitly opted-in, non-trashed pages', () => {
    const exposed = makePage({
      id: 'page_public',
      title: 'Shared Engineering Runbook',
      mcpExposed: true,
      isTrashed: false,
      tags: ['ops', 'runbook'],
      hlc: '0001700000030-0000-devA',
    });
    const priv = wrapForbiddenContentProxy(
      makePage({ id: 'page_vault', mcpExposed: false, isTrashed: false, hlc: '0001700000031-0000-devA' })
    );

    const payload = buildAgentIndexSyncPayload({ page_public: exposed, page_vault: priv });
    assert.equal(payload.length, 2);

    const pubRec = payload.find((r) => r.id === 'page_public');
    assert.ok(pubRec && pubRec.mcpExposed === true);
    assert.equal(pubRec.title, 'Shared Engineering Runbook');
    assert.match(pubRec.markdown, /TOP SECRET API KEY OR JOURNAL ENTRY/);
    assert.deepEqual(pubRec.tags, ['ops', 'runbook']);
    assert.equal(pubRec.consentHlc, '0001700000030-0000-devA');

    const privRec = payload.find((r) => r.id === 'page_vault');
    assert.deepEqual(privRec, {
      id: 'page_vault',
      mcpExposed: false,
      consentHlc: '0001700000031-0000-devA',
    });
  });
});

describe('shouldAcceptIndexTransition (Monotonic Server-Side Revocation Ordering)', () => {
  const HLC_1 = '0001700000010-0000-devA';
  const HLC_2 = '0001700000020-0000-devB';
  const HLC_3 = '0001700000030-0000-devA';

  it('rejects a stale tab re-indexing a page with an older or equal HLC after revocation', () => {
    const existing = { mcpExposed: false, lastHlc: HLC_2 };

    const older = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_1 });
    assert.equal(older.accept, false);
    assert.equal(older.reason, 'stale_write_older_than_revocation');

    const equal = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_2 });
    assert.equal(equal.accept, false);
    assert.equal(equal.reason, 'stale_write_older_than_revocation');
  });

  it('rejects an unversioned legacy write after a versioned revocation (fail-closed)', () => {
    const existing = { mcpExposed: false, lastHlc: HLC_2 };
    const legacy = shouldAcceptIndexTransition(existing, { mcpExposed: true });
    assert.equal(legacy.accept, false);
    assert.equal(legacy.reason, 'unversioned_write_after_revocation');
  });

  it('accepts an intentional newer opt-in after revocation', () => {
    const existing = { mcpExposed: false, lastHlc: HLC_2 };
    const newerOptIn = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_3 });
    assert.equal(newerOptIn.accept, true);
    assert.equal(newerOptIn.reason, 'opt_in_accepted');
    assert.equal(newerOptIn.nextHlc, HLC_3);
  });

  it('rejects a stale older revocation arriving after a newer opt-in', () => {
    const existing = { mcpExposed: true, lastHlc: HLC_3 };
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
    const existing = { mcpExposed: true, lastHlc: HLC_3 };
    const staleEdit = shouldAcceptIndexTransition(existing, { mcpExposed: true, consentHlc: HLC_2 });
    assert.equal(staleEdit.accept, false);
    assert.equal(staleEdit.reason, 'stale_content_update');
  });
});
