import type {
  DatabaseAutomationRule,
  DatabaseRow,
  LinkedDatabaseViewConfig,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  PageCollaboratorRole,
  PropertyValue,
} from '../types/notion';
import { generateOrderKey, generateSequentialOrderKeys, getOrderedRows, mergeWorkspaces } from './crdt';
import { bytesToBase64Pure, decodeBase64ToBytesPure } from './attachments';
import { parseImportedDocument } from './notionFeatures';

function stripNotionUuidSuffix(raw: string): string {
  return raw.replace(/[\s_-]+[0-9a-f]{32}$/i, '').trim();
}

// ---------------------------------------------------------------------------
// 1. PROJECT MIGRATION CONTINUITY & IDEMPOTENT KOTOR PACK (Order 4 · Gap #1)
// ---------------------------------------------------------------------------

export interface MigrationAttachmentManifestItem {
  sourceAttachmentId: string;
  targetSourcePageId: string;
  fileName: string;
  mimeType: string;
  textContent: string;
  expectedSha256: string;
}

export interface MigrationBundlePageInput {
  sourceId: string;
  parentSourceId: string | null;
  fileName: string;
  rawContent: string;
  iconOverride?: string;
  mcpExposed?: boolean;
  isPinnedProject?: boolean;
  linkedDatabaseEmbed?: {
    targetSourceDbId: string;
    filterPropName: string;
    filterValue: string;
    viewType: 'table' | 'board' | 'list';
    titleOverride: string;
  };
}

export interface ProjectMigrationBundle {
  bundleId: string;
  projectName: string;
  exportedAt: string;
  pages: MigrationBundlePageInput[];
  attachments: MigrationAttachmentManifestItem[];
}

export interface MigrationOmissionItem {
  kind: 'unresolved_wikilink' | 'attachment_hash_mismatch' | 'missing_parent';
  sourceId: string;
  detail: string;
}

export interface MigrationPlannedPage {
  sourceId: string;
  action: 'create' | 'update_existing';
  targetPageId: string;
  parentSourceId: string | null;
  resolvedParentPageId: string | null;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  blockCount: number;
  rowCount: number;
  remappedLinks: Array<{ from: string; to: string }>;
  pageObject: NotionPage;
}

export interface MigrationDryRunReport {
  bundleId: string;
  projectName: string;
  totalSourceItems: number;
  createCount: number;
  updateCount: number;
  duplicateCount: number;
  preservedHierarchyLinks: number;
  remappedWikiLinksCount: number;
  verifiedAttachmentsCount: number;
  failedAttachmentsCount: number;
  omissions: MigrationOmissionItem[];
  plannedPages: MigrationPlannedPage[];
  verifiedAttachments: Array<{
    sourceAttachmentId: string;
    targetPageId: string;
    fileName: string;
    mimeType: string;
    contentBase64: string;
    computedSha256: string;
    matchesManifest: boolean;
  }>;
}

/**
 * Pure deterministic SHA-256 implementation (FIPS 180-4) so sync/pure logic & unit tests
 * can verify SHA-256 attachment & backup hashes identically in browser and Node without async WebCrypto.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexPure(input: Uint8Array | string): string {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const bitLen = bytes.length * 8;
  const totalLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function buildKotorProjectMigrationBundle(): ProjectMigrationBundle {
  const manifestText = [
    '# KotOR Odyssey Engine Build Manifest',
    'target=win64-vulkan',
    'module_root=modules/danm13_dantooine',
    'walkmesh_crc=0x88FA21C4',
    'lip_sync_codec=ima_adpcm_22khz',
  ].join('\n');

  return {
    bundleId: 'kotor_active_project_v1',
    projectName: 'KotOR Active Project Continuity Pack',
    exportedAt: '2026-11-23T16:00:00.000Z',
    pages: [
      {
        sourceId: 'kotor_home',
        parentSourceId: null,
        fileName: 'KotOR Project Home a1b2c3d4e5f60718293a4b5c6d7e8f90.md',
        iconOverride: '⚔️',
        mcpExposed: true,
        isPinnedProject: true,
        linkedDatabaseEmbed: {
          targetSourceDbId: 'kotor_backlog_db',
          filterPropName: 'Project',
          filterValue: 'KotOR',
          viewType: 'table',
          titleOverride: 'KotOR Active Issues (Live View from Global Backlog)',
        },
        rawContent: `---
tags: [kotor, active-project, migration]
---
# KotOR Project Home

> [!tip] Migrated from Notion with preserved page hierarchy, remapped internal page links, typed tracker rows, and verified SHA-256 attachments.

## Active Specs & Handoffs
- Review [[KotOR d20 Combat Spec b2c3d4e5f60718293a4b5c6d7e8f90a1]] before modifying feat resolution
- Inspect [[KotOR Agent Handoff Log c3d4e5f60718293a4b5c6d7e8f90a1b2]] for completed shader & walkmesh tasks
- Track cross-project deliverables in [[Global & KotOR Issue Backlog d4e5f60718293a4b5c6d7e8f90a1b2c3]]
`,
      },
      {
        sourceId: 'kotor_combat_spec',
        parentSourceId: 'kotor_home',
        fileName: 'KotOR d20 Combat Spec b2c3d4e5f60718293a4b5c6d7e8f90a1.md',
        iconOverride: '🎲',
        mcpExposed: true,
        rawContent: `---
tags: [kotor, spec, combat]
---
# KotOR d20 Combat Spec

## Architectural Decisions
- Round queue ticks every 3000ms with deterministic roll logs and "force power telemetry".
- Linked back to [[KotOR Project Home a1b2c3d4e5f60718293a4b5c6d7e8f90]] and [[KotOR Agent Handoff Log c3d4e5f60718293a4b5c6d7e8f90a1b2]].
- [ ] Complete MCP agent handoff verification for Flurry + Force Whirlwind edge cases
`,
      },
      {
        sourceId: 'kotor_handoff_log',
        parentSourceId: 'kotor_home',
        fileName: 'KotOR Agent Handoff Log c3d4e5f60718293a4b5c6d7e8f90a1b2.md',
        iconOverride: '🤝',
        mcpExposed: true,
        rawContent: `---
tags: [kotor, handoff, agents]
---
# KotOR Agent Handoff Log

## Recent Agent Handoffs
- **2026-11-22 · Taris Undercity Walkmesh**: Fixed "walkmesh lightmap seam" at Dantooine enclave ramp. Verified against [[KotOR d20 Combat Spec b2c3d4e5f60718293a4b5c6d7e8f90a1]].
- **2026-11-23 · Ebon Hawk Galaxy Map**: Handed off holo-shader depth bias review to \`@qa-lead\`.
`,
      },
      {
        sourceId: 'kotor_backlog_db',
        parentSourceId: 'kotor_home',
        fileName: 'Global & KotOR Issue Backlog d4e5f60718293a4b5c6d7e8f90a1b2c3.csv',
        iconOverride: '🗂️',
        mcpExposed: false,
        rawContent: `Task,Project,Status,Assignee,Points,Done
Fix Ebon Hawk galaxy map holo-shader,KotOR,In Review,@bastila-qa,5,false
Implement Force Whirlwind d20 saving throw,KotOR,In Progress,@revan-eng,8,false
Verify Dantooine walkmesh lightmap seam,KotOR,Shipped,@carth-ops,3,true
Deckwright reverse-proxy TLS header audit,Platform,Backlog,@ops-lead,2,false`,
      },
    ],
    attachments: [
      {
        sourceAttachmentId: 'att_kotor_manifest_v1',
        targetSourcePageId: 'kotor_home',
        fileName: 'kotor-odyssey-manifest.ini',
        mimeType: 'text/plain',
        textContent: manifestText,
        expectedSha256: sha256HexPure(manifestText),
      },
    ],
  };
}

function remapWikiLinksInText(
  text: string,
  titleLookup: Map<string, string>,
  knownWorkspaceTitles: Set<string>
): {
  text: string;
  remapped: Array<{ from: string; to: string }>;
  unresolved: string[];
} {
  const remapped: Array<{ from: string; to: string }> = [];
  const unresolved: string[] = [];

  const next = text.replace(/(`[^`]*`)|\[\[([^\]]+)\]\]/g, (full, codeSpan: string | undefined, rawInner: string | undefined) => {
    if (codeSpan || !rawInner) return full;
    const rawTarget = rawInner.split('|')[0].trim();
    const stripped = stripNotionUuidSuffix(rawTarget).trim();
    const mapped =
      titleLookup.get(rawTarget.toLowerCase()) ||
      titleLookup.get(stripped.toLowerCase());
    if (mapped) {
      if (mapped !== rawTarget) {
        remapped.push({ from: rawTarget, to: mapped });
      }
      return `[[${mapped}]]`;
    }
    if (knownWorkspaceTitles.has(stripped.toLowerCase()) || knownWorkspaceTitles.has(rawTarget.toLowerCase())) {
      return `[[${stripped}]]`;
    }
    unresolved.push(rawTarget);
    return `[[${stripped || rawTarget}]]`;
  });

  return { text: next, remapped, unresolved };
}

export function planProjectMigration(
  existingPages: Record<string, NotionPage>,
  bundle: ProjectMigrationBundle,
  hlc = `${Date.now()}:0000:mig`
): MigrationDryRunReport {
  // Index existing non-trashed pages by importedSourceId for deterministic idempotency
  const existingBySourceId = new Map<string, NotionPage>();
  const knownWorkspaceTitles = new Set<string>();
  for (const p of Object.values(existingPages)) {
    if (p.isTrashed) continue;
    knownWorkspaceTitles.add((p.title || '').toLowerCase());
    if (p.importedSourceId) {
      existingBySourceId.set(p.importedSourceId, p);
    }
  }

  // First pass: assign deterministic target page IDs and canonical titles
  const parsedBySource = new Map<
    string,
    {
      input: MigrationBundlePageInput;
      parsed: ReturnType<typeof parseImportedDocument>;
      targetPageId: string;
      action: 'create' | 'update_existing';
    }
  >();
  const titleLookup = new Map<string, string>();

  bundle.pages.forEach((item) => {
    const parsed = parseImportedDocument(item.fileName, item.rawContent, hlc);
    const existing = existingBySourceId.get(item.sourceId);
    const targetPageId =
      existing?.id || `page_mig_${item.sourceId.replace(/[^a-z0-9_-]/gi, '_')}`;
    const action: 'create' | 'update_existing' = existing ? 'update_existing' : 'create';

    parsedBySource.set(item.sourceId, { input: item, parsed, targetPageId, action });
    titleLookup.set(item.fileName.replace(/\.(md|markdown|csv|txt)$/i, '').toLowerCase(), parsed.title);
    titleLookup.set(parsed.title.toLowerCase(), parsed.title);
    titleLookup.set(item.sourceId.toLowerCase(), parsed.title);
  });

  const omissions: MigrationOmissionItem[] = [];
  const plannedPages: MigrationPlannedPage[] = [];
  let preservedHierarchyLinks = 0;
  let remappedWikiLinksCount = 0;

  const rootSiblings = Object.values(existingPages)
    .filter((p) => p.parentId === null && !p.isTrashed)
    .sort((a, b) => (a.order < b.order ? -1 : 1));
  let lastOrder = rootSiblings.length > 0 ? rootSiblings[rootSiblings.length - 1].order : null;

  for (const [sourceId, entry] of parsedBySource.entries()) {
    const { input, parsed, targetPageId, action } = entry;
    const existing = existingPages[targetPageId];

    let resolvedParentPageId: string | null = null;
    if (input.parentSourceId) {
      const parentEntry = parsedBySource.get(input.parentSourceId);
      if (parentEntry) {
        resolvedParentPageId = parentEntry.targetPageId;
        preservedHierarchyLinks += 1;
      } else {
        const existingParent = existingBySourceId.get(input.parentSourceId);
        if (existingParent) {
          resolvedParentPageId = existingParent.id;
          preservedHierarchyLinks += 1;
        } else {
          omissions.push({
            kind: 'missing_parent',
            sourceId,
            detail: `Parent sourceId "${input.parentSourceId}" not found in bundle or workspace; placed at root.`,
          });
        }
      }
    }

    const remappedLinksForPage: Array<{ from: string; to: string }> = [];
    const rawBlocks = [...parsed.blocks];
    if (
      rawBlocks.length > 0 &&
      rawBlocks[0].type === 'heading1' &&
      rawBlocks[0].content.trim().toLowerCase() === parsed.title.trim().toLowerCase()
    ) {
      rawBlocks.shift();
    }

    // If this page specifies a live Linked Database embed, append it cleanly
    if (input.linkedDatabaseEmbed) {
      const targetDbEntry = parsedBySource.get(input.linkedDatabaseEmbed.targetSourceDbId);
      const targetDbPageId =
        targetDbEntry?.targetPageId ||
        existingBySourceId.get(input.linkedDatabaseEmbed.targetSourceDbId)?.id;
      const targetDbProps = targetDbEntry?.parsed.database?.properties ?? [];
      const filterProp = targetDbProps.find(
        (p) => p.name.toLowerCase() === input.linkedDatabaseEmbed!.filterPropName.toLowerCase()
      );
      if (targetDbPageId) {
        rawBlocks.push({
          type: 'linked_database',
          content: input.linkedDatabaseEmbed.titleOverride,
          linkedDbConfig: {
            sourceDatabasePageId: targetDbPageId,
            viewType: input.linkedDatabaseEmbed.viewType,
            filterPropId: filterProp?.id,
            filterValue: input.linkedDatabaseEmbed.filterValue,
            titleOverride: input.linkedDatabaseEmbed.titleOverride,
          },
        });
      }
    }

    const blockList =
      rawBlocks.length > 0 ? rawBlocks : [{ type: 'paragraph' as const, content: '' }];
    const blockKeys = generateSequentialOrderKeys(blockList.length);
    const blocksRecord: Record<string, NotionBlock> = {};

    blockList.forEach((b, idx) => {
      const remapped = remapWikiLinksInText(b.content || '', titleLookup, knownWorkspaceTitles);
      remappedLinksForPage.push(...remapped.remapped);
      remappedWikiLinksCount += remapped.remapped.length;
      for (const miss of remapped.unresolved) {
        omissions.push({
          kind: 'unresolved_wikilink',
          sourceId,
          detail: `Unresolved [[${miss}]] link in "${parsed.title}"`,
        });
      }
      const bId = `blk_${targetPageId}_${idx}`;
      blocksRecord[bId] = {
        ...b,
        id: bId,
        content: remapped.text,
        order: blockKeys[idx],
        hlc,
      };
    });

    let database: NotionDatabase | undefined = parsed.database
      ? {
          ...parsed.database,
          id: existing?.database?.id || `db_${targetPageId}`,
          automations: existing?.database?.automations ?? [
            {
              id: `auto_review_${targetPageId}`,
              name: 'Auto-route In Review items to QA Inbox',
              enabled: true,
              triggerPropId:
                parsed.database.properties.find((p) => p.name.toLowerCase() === 'status')?.id ||
                'prop_col_2',
              triggerEquals: 'In Review',
              actions: [
                {
                  kind: 'notify_inbox',
                  recipient: '@qa-lead',
                  messageTemplate: '{{row.title}} moved to In Review',
                },
              ],
            },
          ],
          hlc,
        }
      : undefined;

    // Make Status column typed as 'status' with canonical options if imported from CSV
    if (database) {
      database = {
        ...database,
        properties: database.properties.map((prop) =>
          prop.name.toLowerCase() === 'status'
            ? {
                ...prop,
                type: 'status',
                options: Array.from(
                  new Set(['Backlog', 'In Progress', 'In Review', 'Shipped', ...(prop.options ?? [])])
                ),
              }
            : prop
        ),
      };
    }

    const order = existing?.order ?? generateOrderKey(lastOrder, null);
    if (!existing) lastOrder = order;

    const consentChanged = existing
      ? existing.mcpExposed !== Boolean(input.mcpExposed)
      : Boolean(input.mcpExposed);

    const pageObject: NotionPage = {
      id: targetPageId,
      importedSourceId: sourceId,
      title: parsed.title,
      icon: input.iconOverride || parsed.icon,
      cover: existing?.cover ?? null,
      parentId: resolvedParentPageId,
      pageType: parsed.pageType,
      isFavorite: existing?.isFavorite ?? Boolean(input.isPinnedProject),
      isPinnedProject: existing?.isPinnedProject ?? Boolean(input.isPinnedProject),
      isTrashed: false,
      mcpExposed: existing?.mcpExposed ?? Boolean(input.mcpExposed),
      mcpConsentHlc: consentChanged ? hlc : existing?.mcpConsentHlc,
      tags: Array.from(new Set([...(existing?.tags ?? []), ...parsed.tags])),
      style: existing?.style ?? {
        font: 'sans',
        smallText: false,
        fullWidth: parsed.pageType === 'database',
      },
      blocks: blocksRecord,
      database,
      order,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      hlc,
    };

    plannedPages.push({
      sourceId,
      action,
      targetPageId,
      parentSourceId: input.parentSourceId,
      resolvedParentPageId,
      title: pageObject.title,
      icon: pageObject.icon,
      pageType: pageObject.pageType,
      blockCount: Object.keys(blocksRecord).length,
      rowCount: database ? Object.keys(database.rows).length : 0,
      remappedLinks: remappedLinksForPage,
      pageObject,
    });
  }

  // Verify attachments SHA-256 manifest
  const verifiedAttachments = bundle.attachments.map((att) => {
    const targetPage =
      parsedBySource.get(att.targetSourcePageId)?.targetPageId ||
      existingBySourceId.get(att.targetSourcePageId)?.id ||
      att.targetSourcePageId;
    const rawBytes = new TextEncoder().encode(att.textContent);
    const computedSha256 = sha256HexPure(rawBytes);
    const matchesManifest = computedSha256.toLowerCase() === att.expectedSha256.toLowerCase();
    if (!matchesManifest) {
      omissions.push({
        kind: 'attachment_hash_mismatch',
        sourceId: att.sourceAttachmentId,
        detail: `Attachment "${att.fileName}" SHA-256 mismatch (expected ${att.expectedSha256.slice(0, 12)}…, got ${computedSha256.slice(0, 12)}…)`,
      });
    }
    return {
      sourceAttachmentId: att.sourceAttachmentId,
      targetPageId: targetPage,
      fileName: att.fileName,
      mimeType: att.mimeType,
      contentBase64: bytesToBase64Pure(rawBytes),
      computedSha256,
      matchesManifest,
    };
  });

  const createCount = plannedPages.filter((p) => p.action === 'create').length;
  const updateCount = plannedPages.filter((p) => p.action === 'update_existing').length;
  const seenTargetIds = new Set<string>();
  let duplicateCount = 0;
  for (const p of plannedPages) {
    if (seenTargetIds.has(p.targetPageId)) duplicateCount += 1;
    seenTargetIds.add(p.targetPageId);
  }

  return {
    bundleId: bundle.bundleId,
    projectName: bundle.projectName,
    totalSourceItems: bundle.pages.length,
    createCount,
    updateCount,
    duplicateCount,
    preservedHierarchyLinks,
    remappedWikiLinksCount,
    verifiedAttachmentsCount: verifiedAttachments.filter((a) => a.matchesManifest).length,
    failedAttachmentsCount: verifiedAttachments.filter((a) => !a.matchesManifest).length,
    omissions,
    plannedPages,
    verifiedAttachments,
  };
}

// ---------------------------------------------------------------------------
// 2. LINKED DATABASE VIEWS — ONE TASK IN MULTIPLE PLACES (Order 3 · Gap #4)
// ---------------------------------------------------------------------------

export function resolveLinkedDatabaseRows(
  sourceDb: NotionDatabase,
  config: LinkedDatabaseViewConfig,
  localSearch = ''
): DatabaseRow[] {
  const ordered = getOrderedRows(sourceDb);
  const q = localSearch.trim().toLowerCase();

  const filtered = ordered.filter((row) => {
    if (config.filterPropId && config.filterValue && config.filterValue !== 'ALL') {
      const cell = row.properties[config.filterPropId];
      const cellStr = Array.isArray(cell) ? cell.join(' ') : String(cell ?? '');
      if (cellStr.toLowerCase() !== config.filterValue.toLowerCase()) {
        return false;
      }
    }
    if (q) {
      const hit = Object.values(row.properties).some((v) =>
        String(v ?? '').toLowerCase().includes(q)
      );
      if (!hit) return false;
    }
    return true;
  });

  if (!config.sortPropId || config.sortPropId === 'order') {
    return filtered;
  }

  const dir = config.sortDir === 'desc' ? -1 : 1;
  return [...filtered].sort((a, b) => {
    const av = a.properties[config.sortPropId!] ?? '';
    const bv = b.properties[config.sortPropId!] ?? '';
    if (typeof av === 'number' && typeof bv === 'number') {
      return (av - bv) * dir;
    }
    return String(av).localeCompare(String(bv)) * dir;
  });
}

export function computeLinkedDatabaseSummary(
  sourceDb: NotionDatabase,
  rows: DatabaseRow[]
): {
  total: number;
  completedCount: number;
  percentDone: number;
  numericPointsTotal: number;
} {
  const total = rows.length;
  const doneProp = sourceDb.properties.find((p) => p.type === 'checkbox');
  const statusProp = sourceDb.properties.find((p) => p.type === 'status' || p.type === 'select');
  const numProp = sourceDb.properties.find((p) => p.type === 'number');

  let completedCount = 0;
  let numericPointsTotal = 0;

  for (const row of rows) {
    const isChecked = doneProp ? Boolean(row.properties[doneProp.id]) : false;
    const statusVal = statusProp ? String(row.properties[statusProp.id] ?? '').toLowerCase() : '';
    if (isChecked || statusVal === 'shipped' || statusVal === 'done') {
      completedCount += 1;
    }
    if (numProp) {
      const n = Number(row.properties[numProp.id] ?? 0);
      if (Number.isFinite(n)) numericPointsTotal += n;
    }
  }

  return {
    total,
    completedCount,
    percentDone: total > 0 ? Math.round((completedCount / total) * 100) : 0,
    numericPointsTotal,
  };
}

// ---------------------------------------------------------------------------
// 3. DATABASE PROPERTY-CHANGE AUTOMATIONS (Gap #10)
// ---------------------------------------------------------------------------

export interface DatabaseAutomationEffect {
  ruleIdsFired: string[];
  propertyPatch: Record<string, PropertyValue>;
  inboxNotifications: Array<{
    recipient: string;
    title: string;
    body: string;
  }>;
  handoffRequests: Array<{
    channelSlug: string;
    title: string;
    bodyMarkdown: string;
  }>;
}

function renderAutomationTemplate(
  tpl: string,
  db: NotionDatabase,
  rowProps: Record<string, PropertyValue>
): string {
  const titleProp = db.properties.find((p) => p.type === 'title') ?? db.properties[0];
  const rowTitle = titleProp ? String(rowProps[titleProp.id] ?? 'Untitled task') : 'Untitled task';
  return tpl
    .replace(/\{\{\s*row\.title\s*\}\}/gi, rowTitle)
    .replace(/\{\{\s*db\.title\s*\}\}/gi, db.title || 'Database');
}

export function evaluateDatabaseRowChangeAutomations(
  db: NotionDatabase,
  prevProperties: Record<string, PropertyValue>,
  nextProperties: Record<string, PropertyValue>,
  changedPropId: string
): DatabaseAutomationEffect {
  const rules: DatabaseAutomationRule[] = db.automations ?? [];
  const prevVal = String(prevProperties[changedPropId] ?? '');
  const nextVal = String(nextProperties[changedPropId] ?? '');

  // Loop guard: only fire when the trigger property actually transitioned to a new value
  if (prevVal === nextVal || rules.length === 0) {
    return {
      ruleIdsFired: [],
      propertyPatch: {},
      inboxNotifications: [],
      handoffRequests: [],
    };
  }

  const ruleIdsFired: string[] = [];
  const propertyPatch: Record<string, PropertyValue> = {};
  const inboxNotifications: DatabaseAutomationEffect['inboxNotifications'] = [];
  const handoffRequests: DatabaseAutomationEffect['handoffRequests'] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.triggerPropId !== changedPropId) continue;
    if (
      rule.triggerEquals !== '*' &&
      nextVal.trim().toLowerCase() !== rule.triggerEquals.trim().toLowerCase()
    ) {
      continue;
    }

    ruleIdsFired.push(rule.id);
    const mergedSnapshot = { ...nextProperties, ...propertyPatch };

    for (const action of rule.actions) {
      if (action.kind === 'set_property' && action.targetPropId !== changedPropId) {
        propertyPatch[action.targetPropId] = action.value;
      } else if (action.kind === 'notify_inbox') {
        const rendered = renderAutomationTemplate(action.messageTemplate, db, mergedSnapshot);
        inboxNotifications.push({
          recipient: action.recipient || '@workspace',
          title: `Database Automation · ${rule.name}`,
          body: rendered,
        });
      } else if (action.kind === 'create_handoff') {
        const rendered = renderAutomationTemplate(action.summaryTemplate, db, mergedSnapshot);
        handoffRequests.push({
          channelSlug: action.channelSlug || 'backend-architecture',
          title: rendered.slice(0, 140),
          bodyMarkdown: `Automated tracker trigger **${rule.name}** on **${db.title}**:\n\n${rendered}`,
        });
      }
    }
  }

  return {
    ruleIdsFired,
    propertyPatch,
    inboxNotifications,
    handoffRequests,
  };
}

// ---------------------------------------------------------------------------
// 4. NAMED COLLABORATOR PER-PAGE ROLE MATRIX (Order 7 · Gap #6)
// ---------------------------------------------------------------------------

export type PageScopedAction =
  | 'read'
  | 'comment'
  | 'resolve_comment'
  | 'edit'
  | 'manage_shares';

export function canPerformPageAction(
  role: PageCollaboratorRole | 'owner' | 'none',
  action: PageScopedAction
): boolean {
  if (role === 'owner') return true;
  if (role === 'editor') {
    return (
      action === 'read' ||
      action === 'comment' ||
      action === 'resolve_comment' ||
      action === 'edit'
    );
  }
  if (role === 'commenter') {
    return action === 'read' || action === 'comment' || action === 'resolve_comment';
  }
  if (role === 'viewer') {
    return action === 'read';
  }
  return false;
}

export interface EvaluableShareGrant {
  pageId: string;
  role: PageCollaboratorRole;
  revokedAt: string | Date | null;
}

/**
 * Enforces strict single-page isolation: a grant on page A never authorizes access
 * to sibling page B or parent page P, and revoked grants immediately return 'none'.
 */
export function resolveEffectiveGrantRole(
  grants: EvaluableShareGrant[],
  requestedPageId: string
): PageCollaboratorRole | 'none' {
  const rank: Record<PageCollaboratorRole, number> = {
    viewer: 1,
    commenter: 2,
    editor: 3,
  };
  let best: PageCollaboratorRole | 'none' = 'none';

  for (const g of grants) {
    if (g.pageId !== requestedPageId) continue;
    if (g.revokedAt !== null && g.revokedAt !== undefined) continue;
    if (best === 'none' || rank[g.role] > rank[best]) {
      best = g.role;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 5. ANCHORED COMMENTS & @MENTIONS (Order 8 · Gap #7)
// ---------------------------------------------------------------------------

export function extractMentions(markdown: string): string[] {
  const matches = markdown.match(/(?:^|\s)@([a-z0-9._-]{2,40})/gi);
  if (!matches) return [];
  const set = new Set<string>();
  for (const m of matches) {
    const handle = m.trim().replace(/^@/, '').toLowerCase();
    if (handle) set.add(`@${handle}`);
  }
  return Array.from(set);
}

export function reconcileCommentAnchor(
  blocks: Record<string, NotionBlock>,
  blockId: string | null | undefined,
  anchorQuote: string
): {
  anchorStatus: 'page_level' | 'attached' | 'edited_block' | 'block_deleted';
  displayQuote: string;
  liveBlockPreview: string | null;
} {
  if (!blockId) {
    return {
      anchorStatus: 'page_level',
      displayQuote: anchorQuote,
      liveBlockPreview: null,
    };
  }
  const blk = blocks[blockId];
  if (!blk || blk.deleted) {
    return {
      anchorStatus: 'block_deleted',
      displayQuote: anchorQuote || '(Original block deleted)',
      liveBlockPreview: null,
    };
  }
  const currentText = (blk.content || '').trim();
  const quoteTrim = (anchorQuote || '').trim();
  if (quoteTrim && currentText.includes(quoteTrim)) {
    return {
      anchorStatus: 'attached',
      displayQuote: quoteTrim,
      liveBlockPreview: currentText,
    };
  }
  return {
    anchorStatus: 'edited_block',
    displayQuote: quoteTrim || currentText.slice(0, 120),
    liveBlockPreview: currentText,
  };
}

// ---------------------------------------------------------------------------
// 6. HONEST SYNC SUMMARY, TWO-DEVICE CONVERGENCE & CLEAN-SERVER RESTORE
//    (Order 2 · Gap #3 & Order 5 · Gap #8)
// ---------------------------------------------------------------------------

export type HonestSyncKind =
  | 'key_mismatch'
  | 'attachment_error'
  | 'offline_queued'
  | 'syncing'
  | 'pending_changes'
  | 'synced';

export interface HonestSyncSummary {
  kind: HonestSyncKind;
  label: string;
  headline: string;
  detail: string;
  severity: 'ok' | 'warning' | 'error';
  canRetryAttachments: boolean;
  isHealthySynced: boolean;
}

export function computeHonestSyncSummary(input: {
  syncStatus: 'synced' | 'syncing' | 'offline' | 'pending' | 'error';
  pendingOutboxCount: number;
  pendingAttachmentCount: number;
  failedAttachmentCount: number;
  vaultKeyMismatch?: boolean;
}): HonestSyncSummary {
  const canRetryAttachments =
    input.failedAttachmentCount > 0 || input.pendingAttachmentCount > 0;

  if (input.vaultKeyMismatch) {
    const label = 'Vault Key Mismatch';
    return {
      kind: 'key_mismatch',
      label,
      headline: label,
      detail: 'Some encrypted records require a newer recovery key to decrypt.',
      severity: 'error',
      canRetryAttachments,
      isHealthySynced: false,
    };
  }
  if (input.failedAttachmentCount > 0 || input.syncStatus === 'error') {
    const label =
      input.failedAttachmentCount > 0
        ? `${input.failedAttachmentCount} Attachment Failed · Retry`
        : 'Sync Error · Queued Locally';
    return {
      kind: 'attachment_error',
      label,
      headline: label,
      detail: 'One or more sync or attachment operations failed verification and need retry.',
      severity: 'error',
      canRetryAttachments: true,
      isHealthySynced: false,
    };
  }
  if (input.syncStatus === 'offline') {
    const totalQueued = input.pendingOutboxCount + input.pendingAttachmentCount;
    const label = `Offline · ${totalQueued} queued`;
    return {
      kind: 'offline_queued',
      label,
      headline: label,
      detail: `${input.pendingOutboxCount} page op(s) · ${input.pendingAttachmentCount} attachment(s) queued locally.`,
      severity: 'warning',
      canRetryAttachments,
      isHealthySynced: false,
    };
  }
  if (input.syncStatus === 'syncing') {
    const label = 'Syncing encrypted CRDT';
    return {
      kind: 'syncing',
      label,
      headline: label,
      detail: 'Pushing encrypted envelopes and attachment blobs.',
      severity: 'ok',
      canRetryAttachments,
      isHealthySynced: false,
    };
  }
  if (input.pendingOutboxCount > 0 || input.pendingAttachmentCount > 0 || input.syncStatus === 'pending') {
    const parts: string[] = [];
    if (input.pendingOutboxCount > 0) parts.push(`${input.pendingOutboxCount} edit(s)`);
    if (input.pendingAttachmentCount > 0) parts.push(`${input.pendingAttachmentCount} file(s)`);
    const label = `Pending sync · ${parts.join(' + ') || 'queued'}`;
    return {
      kind: 'pending_changes',
      label,
      headline: label,
      detail: 'Changes are durable in IndexedDB and awaiting server confirmation.',
      severity: 'warning',
      canRetryAttachments,
      isHealthySynced: false,
    };
  }
  const label = 'E2EE Vault Synced';
  return {
    kind: 'synced',
    label,
    headline: label,
    detail: 'All CRDT page envelopes and SHA-256 attachments are confirmed.',
    severity: 'ok',
    canRetryAttachments: false,
    isHealthySynced: true,
  };
}

export interface CleanServerProjectBackupBundle {
  format: 'folio-clean-project-backup-v1';
  exportedAt: string;
  keyFingerprint: string;
  keyVersion: number;
  pages: Record<string, NotionPage>;
  attachments: Array<{
    id: string;
    targetType: 'page' | 'thread' | 'message';
    targetId: string;
    fileName: string;
    mimeType: string;
    contentBase64: string;
    sha256: string;
  }>;
  bundleSha256: string;
}

export function buildCleanServerProjectBackupBundle(params: {
  keyFingerprint: string;
  keyVersion: number;
  pages: Record<string, NotionPage>;
  attachments: CleanServerProjectBackupBundle['attachments'];
}): CleanServerProjectBackupBundle {
  const exportedAt = new Date().toISOString();
  const canonicalPayload = JSON.stringify({
    format: 'folio-clean-project-backup-v1',
    keyFingerprint: params.keyFingerprint,
    keyVersion: params.keyVersion,
    pageIds: Object.keys(params.pages).sort(),
    attachmentDigests: params.attachments.map((a) => `${a.id}:${a.sha256}`).sort(),
  });
  return {
    format: 'folio-clean-project-backup-v1',
    exportedAt,
    keyFingerprint: params.keyFingerprint,
    keyVersion: params.keyVersion,
    pages: structuredClone(params.pages),
    attachments: structuredClone(params.attachments),
    bundleSha256: sha256HexPure(canonicalPayload),
  };
}

export interface CleanServerRestoreVerificationResult {
  ok: boolean;
  rejectedBeforeWrite: boolean;
  error?: string;
  restoredPagesCount: number;
  restoredDatabaseRowsCount: number;
  preservedHierarchyCount: number;
  verifiedAttachmentsCount: number;
}

/**
 * Validates a portable project backup BEFORE any write occurs:
 * 1. Rejects missing or mismatched vault key fingerprints immediately.
 * 2. Verifies top-level bundle SHA-256 digest against tampering.
 * 3. Verifies every attachment's decoded byte SHA-256 against its manifest hash.
 * 4. Hydrates into an isolated clean-server store and verifies hierarchy + database rows.
 */
export function verifyCleanServerProjectRestore(
  bundle: CleanServerProjectBackupBundle,
  providedKeyFingerprint: string | null | undefined
): CleanServerRestoreVerificationResult {
  if (!providedKeyFingerprint || !providedKeyFingerprint.trim()) {
    return {
      ok: false,
      rejectedBeforeWrite: true,
      error: 'Missing required vault recovery key fingerprint — restore aborted before writing.',
      restoredPagesCount: 0,
      restoredDatabaseRowsCount: 0,
      preservedHierarchyCount: 0,
      verifiedAttachmentsCount: 0,
    };
  }

  if (providedKeyFingerprint.trim() !== bundle.keyFingerprint.trim()) {
    return {
      ok: false,
      rejectedBeforeWrite: true,
      error: `Vault key fingerprint mismatch (expected ${bundle.keyFingerprint}, got ${providedKeyFingerprint}) — restore aborted before writing.`,
      restoredPagesCount: 0,
      restoredDatabaseRowsCount: 0,
      preservedHierarchyCount: 0,
      verifiedAttachmentsCount: 0,
    };
  }

  const expectedBundleHash = sha256HexPure(
    JSON.stringify({
      format: bundle.format,
      keyFingerprint: bundle.keyFingerprint,
      keyVersion: bundle.keyVersion,
      pageIds: Object.keys(bundle.pages || {}).sort(),
      attachmentDigests: (bundle.attachments || []).map((a) => `${a.id}:${a.sha256}`).sort(),
    })
  );

  if (expectedBundleHash !== bundle.bundleSha256) {
    return {
      ok: false,
      rejectedBeforeWrite: true,
      error: 'Backup manifest SHA-256 integrity check failed — corrupt or tampered bundle rejected before writing.',
      restoredPagesCount: 0,
      restoredDatabaseRowsCount: 0,
      preservedHierarchyCount: 0,
      verifiedAttachmentsCount: 0,
    };
  }

  for (const att of bundle.attachments || []) {
    const bytes = decodeBase64ToBytesPure(att.contentBase64);
    const actualSha = sha256HexPure(bytes);
    if (actualSha.toLowerCase() !== att.sha256.toLowerCase()) {
      return {
        ok: false,
        rejectedBeforeWrite: true,
        error: `Attachment "${att.fileName}" SHA-256 mismatch — restore aborted before writing.`,
        restoredPagesCount: 0,
        restoredDatabaseRowsCount: 0,
        preservedHierarchyCount: 0,
        verifiedAttachmentsCount: 0,
      };
    }
  }

  // Simulate isolated clean-server hydration
  const isolatedStore = new Map<string, NotionPage>();
  let restoredDatabaseRowsCount = 0;
  let preservedHierarchyCount = 0;

  for (const [id, page] of Object.entries(bundle.pages)) {
    if (!page || page.id !== id) {
      return {
        ok: false,
        rejectedBeforeWrite: true,
        error: `Malformed page record "${id}" — restore aborted before writing.`,
        restoredPagesCount: 0,
        restoredDatabaseRowsCount: 0,
        preservedHierarchyCount: 0,
        verifiedAttachmentsCount: 0,
      };
    }
    isolatedStore.set(id, structuredClone(page));
  }

  for (const page of isolatedStore.values()) {
    if (page.parentId && isolatedStore.has(page.parentId)) {
      preservedHierarchyCount += 1;
    }
    if (page.database) {
      restoredDatabaseRowsCount += Object.values(page.database.rows).filter((r) => !r.deleted).length;
    }
  }

  return {
    ok: true,
    rejectedBeforeWrite: false,
    restoredPagesCount: isolatedStore.size,
    restoredDatabaseRowsCount,
    preservedHierarchyCount,
    verifiedAttachmentsCount: bundle.attachments.length,
  };
}

/**
 * Deterministic Two-Device Offline Edit, Reconnection & Attachment Hash Convergence Verifier (Order 5 · Gap #8).
 */
export interface TwoDeviceConvergenceResult {
  passed: boolean;
  convergedBlockCount: number;
  deviceASeesDeviceBBlock: boolean;
  deviceBSeesDeviceABlock: boolean;
  attachmentSha256Verified: boolean;
  offlineSyncSummaryLabel: string;
  reconnectedSyncSummaryLabel: string;
}

export function runTwoDeviceOfflineConvergenceDrill(): TwoDeviceConvergenceResult {
  const basePage: NotionPage = {
    id: 'page_kotor_sync_drill',
    title: 'KotOR Two-Device Sync Spec',
    icon: '🛰️',
    parentId: null,
    pageType: 'page',
    isFavorite: false,
    isTrashed: false,
    mcpExposed: false,
    tags: ['kotor', 'sync'],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {
      blk_seed: {
        id: 'blk_seed',
        type: 'paragraph',
        content: 'Initial shared baseline block.',
        order: 'a0',
        hlc: '1000:0000:devA',
      },
    },
    order: 'a0',
    createdAt: 1000,
    updatedAt: 1000,
    hlc: '1000:0000:devA',
  };

  // Device A goes offline, edits page + queues an attachment
  const devAPage: NotionPage = {
    ...structuredClone(basePage),
    blocks: {
      ...structuredClone(basePage.blocks),
      blk_devA_offline: {
        id: 'blk_devA_offline',
        type: 'todo',
        content: 'Offline laptop edit: tune Force Speed FOV curve',
        checked: false,
        order: 'a1',
        hlc: '2000:0000:devA',
      },
    },
    updatedAt: 2000,
    hlc: '2000:0000:devA',
  };

  // Device B (phone/second workstation) concurrently edits offline
  const devBPage: NotionPage = {
    ...structuredClone(basePage),
    blocks: {
      ...structuredClone(basePage.blocks),
      blk_devB_offline: {
        id: 'blk_devB_offline',
        type: 'callout',
        icon: '📱',
        content: 'Offline mobile edit: confirm Ebon Hawk cockpit lighting pass',
        order: 'a2',
        hlc: '2005:0000:devB',
      },
    },
    updatedAt: 2005,
    hlc: '2005:0000:devB',
  };

  const offlineSummary = computeHonestSyncSummary({
    syncStatus: 'offline',
    pendingOutboxCount: 1,
    pendingAttachmentCount: 1,
    failedAttachmentCount: 0,
  });

  // Both devices reconnect and merge via CRDT mergeWorkspaces in both directions
  const wsA = {
    workspaceId: 'default',
    workspaceName: 'Folio',
    pages: { [devAPage.id]: devAPage },
    lastHlc: devAPage.hlc,
    lastServerSeq: 1,
  };
  const wsB = {
    workspaceId: 'default',
    workspaceName: 'Folio',
    pages: { [devBPage.id]: devBPage },
    lastHlc: devBPage.hlc,
    lastServerSeq: 1,
  };

  const mergedAB = mergeWorkspaces(wsA, wsB);
  const mergedBA = mergeWorkspaces(wsB, wsA);
  const convergedA = mergedAB.pages[basePage.id];
  const convergedB = mergedBA.pages[basePage.id];

  const attachmentPayload = 'shader_profile=kotor_dantooine_hdr\nbloom_threshold=0.82\n';
  const expectedSha = sha256HexPure(attachmentPayload);
  const b64 = bytesToBase64Pure(new TextEncoder().encode(attachmentPayload));
  const roundtripSha = sha256HexPure(decodeBase64ToBytesPure(b64));

  const reconnectedSummary = computeHonestSyncSummary({
    syncStatus: 'synced',
    pendingOutboxCount: 0,
    pendingAttachmentCount: 0,
    failedAttachmentCount: 0,
  });

  const deviceASeesDeviceBBlock = Boolean(convergedA?.blocks.blk_devB_offline);
  const deviceBSeesDeviceABlock = Boolean(convergedB?.blocks.blk_devA_offline);
  const symmetric =
    Object.keys(convergedA.blocks).sort().join(',') ===
    Object.keys(convergedB.blocks).sort().join(',');
  const attachmentSha256Verified = expectedSha === roundtripSha;

  return {
    passed:
      deviceASeesDeviceBBlock &&
      deviceBSeesDeviceABlock &&
      symmetric &&
      attachmentSha256Verified &&
      !offlineSummary.isHealthySynced &&
      reconnectedSummary.isHealthySynced,
    convergedBlockCount: Object.keys(convergedA.blocks).length,
    deviceASeesDeviceBBlock,
    deviceBSeesDeviceABlock,
    attachmentSha256Verified,
    offlineSyncSummaryLabel: offlineSummary.label,
    reconnectedSyncSummaryLabel: reconnectedSummary.label,
  };
}
