import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type {
  NotebookLmArtifactRecord,
  NotebookLmArtifactType,
  NotebookLmCitation,
  NotebookLmEnterpriseConfigRecord,
  NotebookLmNotebookDetail,
  NotebookLmNotebookRecord,
  NotebookLmQueryRecord,
  NotebookLmSourceRecord,
  NotebookLmSourceType,
} from '../types/notion';
import {
  buildFolioPageFromNotebook,
  buildGroundedCitationAnswer,
  countWords,
  generateStudioArtifact,
  slugifyNotebookTitle,
  validateNotebookLmEnterpriseHost,
} from '../lib/notebookLm';
import { decryptSecretValue, encryptSecretValue } from './secretsVault';

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function mapSource(row: {
  id: string;
  notebookId: string;
  title: string;
  sourceType: string;
  originUrl: string | null;
  linkedPageId: string | null;
  mimeType: string;
  contentText: string;
  wordCount: number;
  sha256: string;
  createdAt: Date;
}): NotebookLmSourceRecord {
  return {
    id: row.id,
    notebookId: row.notebookId,
    title: row.title,
    sourceType: row.sourceType as NotebookLmSourceType,
    originUrl: row.originUrl,
    linkedPageId: row.linkedPageId,
    mimeType: row.mimeType,
    contentText: row.contentText,
    wordCount: row.wordCount,
    sha256: row.sha256,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapArtifact(row: {
  id: string;
  notebookId: string;
  artifactType: string;
  title: string;
  status: string;
  summary: string;
  contentMarkdown: string;
  structuredJson: string;
  generatedBy: string;
  createdAt: Date;
}): NotebookLmArtifactRecord {
  return {
    id: row.id,
    notebookId: row.notebookId,
    artifactType: row.artifactType as NotebookLmArtifactType,
    title: row.title,
    status: row.status as 'ready' | 'generating' | 'error',
    summary: row.summary,
    contentMarkdown: row.contentMarkdown,
    structuredJson: safeJsonParse<Record<string, unknown>>(row.structuredJson, {}),
    generatedBy: row.generatedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapQuery(row: {
  id: string;
  notebookId: string;
  question: string;
  answerMarkdown: string;
  citationsJson: string;
  askedBy: string;
  createdAt: Date;
}): NotebookLmQueryRecord {
  return {
    id: row.id,
    notebookId: row.notebookId,
    question: row.question,
    answerMarkdown: row.answerMarkdown,
    citations: safeJsonParse<NotebookLmCitation[]>(row.citationsJson, []),
    askedBy: row.askedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

let seededPromise: Promise<void> | null = null;

export async function ensureDefaultNotebookLmSeed(prisma: PrismaClient): Promise<void> {
  if (!seededPromise) {
    seededPromise = (async () => {
      const count = await prisma.notebookLmNotebook.count();
      if (count > 0) return;

      const archNotebook = await prisma.notebookLmNotebook.create({
        data: {
          slug: 'folio-e2ee-agent-architecture',
          title: 'Folio E2EE & Agent Architecture',
          description:
            'Research notebook grounding Folio CRDT sync, AES-256-GCM encryption, MCP agent tooling, and Live Data Canvas design.',
          icon: '📓',
          syncMode: 'local_studio',
        },
      });

      const archSources = [
        {
          title: 'Zero-Knowledge AES-256-GCM Vault Spec',
          sourceType: 'folio_page',
          contentText:
            'Folio derives a 256-bit workspace master key in the browser using WebCrypto PBKDF2 and encrypts every page block and database cell with AES-256-GCM before syncing ciphertext envelopes to SQLite. Financial sheets such as Investment Portfolio Profile default to Agent Access OFF so private holdings remain invisible to connected LLM agents unless explicitly opted in.',
        },
        {
          title: 'Hybrid Logical Clock & Offline CRDT Replication',
          sourceType: 'markdown',
          contentText:
            'Every edit generates a deterministic Hybrid Logical Clock stamp and fractional base-62 order key. Concurrent offline edits across laptops converge deterministically with zero merge conflicts, and local IndexedDB queues automatically flush when connectivity returns.',
        },
        {
          title: 'Multi-Agent MCP & NotebookLM Environment Bridge',
          sourceType: 'markdown',
          contentText:
            'Connected agents (Gemini Antigravity, Claude, Codex, ChatGPT) authenticate with scoped OAuth 2.0 Bearer tokens. Through Folio MCP tools, agents can list notebooks, ingest files, run citation-grounded queries, generate narrated Video Overviews and Audio Overviews, and import deliverables directly into Agent Handoff Board threads.',
        },
      ];

      const createdSources = [];
      for (const s of archSources) {
        const rec = await prisma.notebookLmSource.create({
          data: {
            notebookId: archNotebook.id,
            title: s.title,
            sourceType: s.sourceType,
            mimeType: 'text/markdown',
            contentText: s.contentText,
            wordCount: countWords(s.contentText),
            sha256: sha256Hex(s.contentText),
          },
        });
        createdSources.push(rec);
      }

      const sourceInputs = createdSources.map((s) => ({
        id: s.id,
        title: s.title,
        sourceType: s.sourceType,
        contentText: s.contentText,
      }));

      const videoArt = generateStudioArtifact(
        'video_overview',
        archNotebook.title,
        sourceInputs,
        'Explain how Folio combines E2EE privacy with multi-agent MCP workflows'
      );
      await prisma.notebookLmArtifact.create({
        data: {
          notebookId: archNotebook.id,
          artifactType: 'video_overview',
          title: videoArt.title,
          status: 'ready',
          summary: videoArt.summary,
          contentMarkdown: videoArt.contentMarkdown,
          structuredJson: JSON.stringify(videoArt.structuredJson),
          generatedBy: 'folio-studio',
        },
      });

      const audioArt = generateStudioArtifact('audio_overview', archNotebook.title, sourceInputs);
      await prisma.notebookLmArtifact.create({
        data: {
          notebookId: archNotebook.id,
          artifactType: 'audio_overview',
          title: audioArt.title,
          status: 'ready',
          summary: audioArt.summary,
          contentMarkdown: audioArt.contentMarkdown,
          structuredJson: JSON.stringify(audioArt.structuredJson),
          generatedBy: 'folio-studio',
        },
      });

      const initialQa = buildGroundedCitationAnswer(
        'How does Folio protect private financial spreadsheets while still supporting MCP agents?',
        sourceInputs
      );
      await prisma.notebookLmQueryLog.create({
        data: {
          notebookId: archNotebook.id,
          question: 'How does Folio protect private financial spreadsheets while still supporting MCP agents?',
          answerMarkdown: initialQa.answerMarkdown,
          citationsJson: JSON.stringify(initialQa.citations),
          askedBy: 'workspace-user',
        },
      });

      // Second sample notebook: Portfolio & Macro Research
      const macroNotebook = await prisma.notebookLmNotebook.create({
        data: {
          slug: 'q4-portfolio-macro-thesis',
          title: 'Q4 Portfolio & Macro Research',
          description:
            'Asset allocation notes, rebalancing thresholds, and monthly cashflow discipline linked to your Folio Investment Portfolio Canvas.',
          icon: '📊',
          syncMode: 'local_studio',
        },
      });

      const macroSources = [
        {
          title: 'Core-Satellite Allocation Policy',
          sourceType: 'markdown',
          contentText:
            'Target allocation maintains 55% US Equities (VOO + QQQM), 12% International Equities (VXUS), 10% High-Conviction Tech, 10% Fixed Income (BND), 8% Digital Assets (BTC), and 5% Treasury Cash Reserve. Rebalance whenever any holding drifts more than 3% from target weight.',
        },
        {
          title: 'Monthly Cashflow & AI Infrastructure Budget',
          sourceType: 'text',
          contentText:
            'Fixed housing and wellness obligations stay under 45% of monthly budget while automated index contributions remain fixed at $1,800/month. Variable LLM API and GPU hosting spend is monitored monthly against a $450 cap inside the Costs vs. Spending Canvas.',
        },
      ];

      const macroCreated = [];
      for (const s of macroSources) {
        const rec = await prisma.notebookLmSource.create({
          data: {
            notebookId: macroNotebook.id,
            title: s.title,
            sourceType: s.sourceType,
            mimeType: 'text/markdown',
            contentText: s.contentText,
            wordCount: countWords(s.contentText),
            sha256: sha256Hex(s.contentText),
          },
        });
        macroCreated.push(rec);
      }

      const briefingArt = generateStudioArtifact(
        'briefing_doc',
        macroNotebook.title,
        macroCreated.map((s) => ({
          id: s.id,
          title: s.title,
          sourceType: s.sourceType,
          contentText: s.contentText,
        }))
      );
      await prisma.notebookLmArtifact.create({
        data: {
          notebookId: macroNotebook.id,
          artifactType: 'briefing_doc',
          title: briefingArt.title,
          status: 'ready',
          summary: briefingArt.summary,
          contentMarkdown: briefingArt.contentMarkdown,
          structuredJson: JSON.stringify(briefingArt.structuredJson),
          generatedBy: 'folio-studio',
        },
      });
    })().catch(() => {
      seededPromise = null;
    });
  }
  await seededPromise;
}

export async function listNotebookLmNotebooks(
  prisma: PrismaClient
): Promise<NotebookLmNotebookRecord[]> {
  await ensureDefaultNotebookLmSeed(prisma);
  const rows = await prisma.notebookLmNotebook.findMany({
    orderBy: { updatedAt: 'desc' },
    include: {
      _count: { select: { sources: true, artifacts: true, queries: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    icon: r.icon,
    syncMode: r.syncMode as 'local_studio' | 'enterprise_synced',
    enterpriseNotebookName: r.enterpriseNotebookName,
    lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
    sourceCount: r._count.sources,
    artifactCount: r._count.artifacts,
    queryCount: r._count.queries,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getNotebookLmNotebookDetail(
  prisma: PrismaClient,
  idOrSlug: string
): Promise<NotebookLmNotebookDetail | null> {
  await ensureDefaultNotebookLmSeed(prisma);
  const row = await prisma.notebookLmNotebook.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    include: {
      sources: { orderBy: { createdAt: 'desc' } },
      artifacts: { orderBy: { createdAt: 'desc' } },
      queries: { orderBy: { createdAt: 'desc' }, take: 30 },
    },
  });
  if (!row) return null;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    icon: row.icon,
    syncMode: row.syncMode as 'local_studio' | 'enterprise_synced',
    enterpriseNotebookName: row.enterpriseNotebookName,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    sourceCount: row.sources.length,
    artifactCount: row.artifacts.length,
    queryCount: row.queries.length,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    sources: row.sources.map(mapSource),
    artifacts: row.artifacts.map(mapArtifact),
    queries: row.queries.map(mapQuery),
  };
}

export async function createNotebookLmNotebook(
  prisma: PrismaClient,
  input: { title: string; description?: string; icon?: string }
): Promise<NotebookLmNotebookRecord> {
  const baseSlug = slugifyNotebookTitle(input.title);
  const existing = await prisma.notebookLmNotebook.findUnique({ where: { slug: baseSlug } });
  const slug = existing ? `${baseSlug}-${Date.now().toString(36).slice(-4)}` : baseSlug;

  const created = await prisma.notebookLmNotebook.create({
    data: {
      slug,
      title: input.title.trim(),
      description: (input.description ?? '').trim(),
      icon: (input.icon ?? '📓').trim() || '📓',
      syncMode: 'local_studio',
    },
  });

  return {
    id: created.id,
    slug: created.slug,
    title: created.title,
    description: created.description,
    icon: created.icon,
    syncMode: 'local_studio',
    enterpriseNotebookName: null,
    lastSyncedAt: null,
    sourceCount: 0,
    artifactCount: 0,
    queryCount: 0,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString(),
  };
}

export async function deleteNotebookLmNotebook(
  prisma: PrismaClient,
  notebookId: string
): Promise<boolean> {
  const existing = await prisma.notebookLmNotebook.findUnique({ where: { id: notebookId } });
  if (!existing) return false;
  await prisma.notebookLmNotebook.delete({ where: { id: notebookId } });
  return true;
}

export async function addNotebookLmSource(
  prisma: PrismaClient,
  notebookIdOrSlug: string,
  input: {
    title: string;
    sourceType?: NotebookLmSourceType;
    originUrl?: string | null;
    linkedPageId?: string | null;
    mimeType?: string;
    contentText: string;
  }
): Promise<NotebookLmSourceRecord> {
  const nb = await prisma.notebookLmNotebook.findFirst({
    where: { OR: [{ id: notebookIdOrSlug }, { slug: notebookIdOrSlug }] },
  });
  if (!nb) throw new Error(`Notebook "${notebookIdOrSlug}" not found.`);

  const content = input.contentText.trim();
  const created = await prisma.notebookLmSource.create({
    data: {
      notebookId: nb.id,
      title: input.title.trim() || 'Untitled Source',
      sourceType: input.sourceType ?? 'text',
      originUrl: input.originUrl ?? null,
      linkedPageId: input.linkedPageId ?? null,
      mimeType: input.mimeType ?? 'text/markdown',
      contentText: content,
      wordCount: countWords(content),
      sha256: sha256Hex(content),
    },
  });

  await prisma.notebookLmNotebook.update({
    where: { id: nb.id },
    data: { updatedAt: new Date() },
  });

  return mapSource(created);
}

export async function deleteNotebookLmSource(
  prisma: PrismaClient,
  sourceId: string
): Promise<boolean> {
  const existing = await prisma.notebookLmSource.findUnique({ where: { id: sourceId } });
  if (!existing) return false;
  await prisma.notebookLmSource.delete({ where: { id: sourceId } });
  return true;
}

export async function queryNotebookLmNotebook(
  prisma: PrismaClient,
  notebookIdOrSlug: string,
  question: string,
  askedBy = 'workspace-user'
): Promise<NotebookLmQueryRecord> {
  const nb = await prisma.notebookLmNotebook.findFirst({
    where: { OR: [{ id: notebookIdOrSlug }, { slug: notebookIdOrSlug }] },
    include: { sources: true },
  });
  if (!nb) throw new Error(`Notebook "${notebookIdOrSlug}" not found.`);

  const { answerMarkdown, citations } = buildGroundedCitationAnswer(
    question,
    nb.sources.map((s) => ({
      id: s.id,
      title: s.title,
      sourceType: s.sourceType,
      contentText: s.contentText,
    }))
  );

  const saved = await prisma.notebookLmQueryLog.create({
    data: {
      notebookId: nb.id,
      question: question.trim(),
      answerMarkdown,
      citationsJson: JSON.stringify(citations),
      askedBy,
    },
  });

  return mapQuery(saved);
}

export async function generateNotebookLmArtifact(
  prisma: PrismaClient,
  notebookIdOrSlug: string,
  artifactType: NotebookLmArtifactType,
  focusPrompt?: string,
  generatedBy = 'folio-studio'
): Promise<NotebookLmArtifactRecord> {
  const nb = await prisma.notebookLmNotebook.findFirst({
    where: { OR: [{ id: notebookIdOrSlug }, { slug: notebookIdOrSlug }] },
    include: { sources: { orderBy: { createdAt: 'asc' } } },
  });
  if (!nb) throw new Error(`Notebook "${notebookIdOrSlug}" not found.`);

  const generated = generateStudioArtifact(
    artifactType,
    nb.title,
    nb.sources.map((s) => ({
      id: s.id,
      title: s.title,
      sourceType: s.sourceType,
      contentText: s.contentText,
    })),
    focusPrompt
  );

  const saved = await prisma.notebookLmArtifact.create({
    data: {
      notebookId: nb.id,
      artifactType,
      title: generated.title,
      status: 'ready',
      summary: generated.summary,
      contentMarkdown: generated.contentMarkdown,
      structuredJson: JSON.stringify(generated.structuredJson),
      generatedBy,
    },
  });

  await prisma.notebookLmNotebook.update({
    where: { id: nb.id },
    data: { updatedAt: new Date() },
  });

  return mapArtifact(saved);
}

export async function importNotebookToAgentBoard(
  prisma: PrismaClient,
  input: {
    notebookIdOrSlug: string;
    artifactId?: string;
    channelSlug?: string;
    actor?: string;
  }
): Promise<{
  threadId: string;
  channelSlug: string;
  title: string;
  attachmentId: string;
  markdown: string;
}> {
  const nb = await prisma.notebookLmNotebook.findFirst({
    where: { OR: [{ id: input.notebookIdOrSlug }, { slug: input.notebookIdOrSlug }] },
    include: {
      sources: true,
      artifacts: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!nb) throw new Error(`Notebook "${input.notebookIdOrSlug}" not found.`);

  const artifact = input.artifactId
    ? nb.artifacts.find((a) => a.id === input.artifactId) ?? null
    : nb.artifacts[0] ?? null;

  const packaged = buildFolioPageFromNotebook(
    nb.title,
    nb.sources.map((s) => ({
      id: s.id,
      title: s.title,
      sourceType: s.sourceType,
      contentText: s.contentText,
    })),
    artifact
      ? {
          title: artifact.title,
          artifactType: artifact.artifactType,
          contentMarkdown: artifact.contentMarkdown,
        }
      : null
  );

  let channel = input.channelSlug
    ? await prisma.agentChannel.findUnique({ where: { slug: input.channelSlug } })
    : null;
  if (!channel) {
    channel = await prisma.agentChannel.findFirst({ orderBy: { createdAt: 'asc' } });
  }
  if (!channel) {
    channel = await prisma.agentChannel.create({
      data: {
        slug: 'general',
        name: 'General Engineering',
        description: 'Multi-agent handoffs and NotebookLM research imports.',
      },
    });
  }

  const actor = input.actor?.trim() || 'notebooklm-studio';
  const thread = await prisma.agentThread.create({
    data: {
      channelId: channel.id,
      title: packaged.title,
      kind: 'handoff',
      priority: 'medium',
      status: 'open',
      fromAgent: actor,
      toAgent: 'workspace-team',
      tagsJson: JSON.stringify(['Documentation', 'NotebookLM', artifact ? artifact.artifactType : 'Research']),
      messages: {
        create: {
          senderAgent: actor,
          senderProvider: 'custom',
          messageType: 'handoff',
          bodyMarkdown: packaged.markdown,
          artifactsJson: JSON.stringify([
            {
              kind: 'file',
              label: `${nb.slug}-${artifact?.artifactType ?? 'notebook'}.md`,
              content: packaged.markdown.slice(0, 600),
            },
          ]),
        },
      },
    },
  });

  const mdBuffer = Buffer.from(packaged.markdown, 'utf8');
  const attachment = await prisma.postAttachment.create({
    data: {
      targetType: 'thread',
      targetId: thread.id,
      fileName: `${nb.slug}-${artifact?.artifactType ?? 'briefing'}.md`,
      mimeType: 'text/markdown',
      sizeBytes: mdBuffer.length,
      sha256: sha256Hex(packaged.markdown),
      category: 'data',
      description: `Imported from NotebookLM notebook "${nb.title}"`,
      uploadedBy: actor,
      uploaderType: actor.startsWith('mcp:') ? 'agent' : 'user',
      contentBase64: mdBuffer.toString('base64'),
    },
  });

  return {
    threadId: thread.id,
    channelSlug: channel.slug,
    title: packaged.title,
    attachmentId: attachment.id,
    markdown: packaged.markdown,
  };
}

export async function getNotebookLmEnterpriseConfig(
  prisma: PrismaClient
): Promise<NotebookLmEnterpriseConfigRecord> {
  const row = await prisma.notebookLmEnterpriseConfig.findUnique({ where: { id: 'default' } });
  if (!row) {
    return {
      enabled: false,
      projectId: '',
      location: 'global',
      endpointHost: 'discoveryengine.googleapis.com',
      oauthScope: 'https://www.googleapis.com/auth/notebook',
      hasAccessToken: false,
      lastSyncStatus: 'Not connected — local NotebookLM Studio active',
      lastSyncAt: null,
    };
  }
  return {
    enabled: row.enabled,
    projectId: row.projectId,
    location: row.location,
    endpointHost: row.endpointHost,
    oauthScope: row.oauthScope,
    hasAccessToken: Boolean(row.encryptedToken && row.tokenIv && row.tokenAuthTag),
    lastSyncStatus: row.lastSyncStatus,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
  };
}

export async function updateNotebookLmEnterpriseConfig(
  prisma: PrismaClient,
  input: {
    enabled?: boolean;
    projectId?: string;
    location?: string;
    endpointHost?: string;
    accessToken?: string;
    clearToken?: boolean;
  }
): Promise<NotebookLmEnterpriseConfigRecord> {
  const hostToCheck = input.endpointHost?.trim() || 'discoveryengine.googleapis.com';
  const validation = validateNotebookLmEnterpriseHost(hostToCheck);
  if (!validation.valid) {
    throw new Error(validation.reason || 'Invalid Google NotebookLM Enterprise endpoint host.');
  }

  const cleanLocation = (input.location ?? 'global').trim().replace(/[^a-z0-9-]/gi, '') || 'global';
  const cleanProject = (input.projectId ?? '').trim().replace(/[^a-z0-9-]/gi, '');

  const existing = await prisma.notebookLmEnterpriseConfig.findUnique({ where: { id: 'default' } });

  let encryptedToken = existing?.encryptedToken ?? null;
  let tokenIv = existing?.tokenIv ?? null;
  let tokenAuthTag = existing?.tokenAuthTag ?? null;

  if (input.clearToken) {
    encryptedToken = null;
    tokenIv = null;
    tokenAuthTag = null;
  } else if (input.accessToken && input.accessToken.trim().length > 0) {
    const enc = encryptSecretValue(input.accessToken.trim());
    encryptedToken = enc.encryptedValue;
    tokenIv = enc.iv;
    tokenAuthTag = enc.authTag;
  }

  const saved = await prisma.notebookLmEnterpriseConfig.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      enabled: Boolean(input.enabled),
      projectId: cleanProject,
      location: cleanLocation,
      endpointHost: validation.normalizedHost,
      oauthScope: 'https://www.googleapis.com/auth/notebook',
      encryptedToken,
      tokenIv,
      tokenAuthTag,
      lastSyncStatus: input.enabled ? 'Configured — ready to sync' : 'Saved (disabled)',
    },
    update: {
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? false,
      projectId: input.projectId !== undefined ? cleanProject : existing?.projectId ?? '',
      location: input.location !== undefined ? cleanLocation : existing?.location ?? 'global',
      endpointHost: validation.normalizedHost,
      encryptedToken,
      tokenIv,
      tokenAuthTag,
      lastSyncStatus: input.enabled ? 'Configured — ready to sync' : 'Saved',
    },
  });

  return {
    enabled: saved.enabled,
    projectId: saved.projectId,
    location: saved.location,
    endpointHost: saved.endpointHost,
    oauthScope: saved.oauthScope,
    hasAccessToken: Boolean(saved.encryptedToken && saved.tokenIv && saved.tokenAuthTag),
    lastSyncStatus: saved.lastSyncStatus,
    lastSyncAt: saved.lastSyncAt ? saved.lastSyncAt.toISOString() : null,
  };
}

/**
 * Syncs notebooks from Google NotebookLM Enterprise API (Discovery Engine) when configured.
 */
export async function syncNotebookLmEnterprise(prisma: PrismaClient): Promise<{
  ok: boolean;
  syncedCount: number;
  statusMessage: string;
}> {
  const cfg = await prisma.notebookLmEnterpriseConfig.findUnique({ where: { id: 'default' } });
  if (!cfg || !cfg.enabled || !cfg.projectId || !cfg.encryptedToken || !cfg.tokenIv || !cfg.tokenAuthTag) {
    return {
      ok: false,
      syncedCount: 0,
      statusMessage:
        'Enterprise connector not configured. Provide a Google Cloud Project ID and OAuth Bearer token with scope https://www.googleapis.com/auth/notebook to sync remote Enterprise notebooks.',
    };
  }

  const validation = validateNotebookLmEnterpriseHost(cfg.endpointHost);
  if (!validation.valid) {
    return {
      ok: false,
      syncedCount: 0,
      statusMessage: validation.reason || 'Disallowed endpoint host.',
    };
  }

  const bearerToken = decryptSecretValue({
    encryptedValue: cfg.encryptedToken,
    iv: cfg.tokenIv,
    authTag: cfg.tokenAuthTag,
  });
  if (!bearerToken) {
    return {
      ok: false,
      syncedCount: 0,
      statusMessage: 'Stored Enterprise OAuth token could not be decrypted. Re-enter and save your token.',
    };
  }
  const url = `https://${validation.normalizedHost}/v1alpha/projects/${encodeURIComponent(
    cfg.projectId
  )}/locations/${encodeURIComponent(cfg.location)}/notebooks`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      const msg = `Google NotebookLM Enterprise API responded HTTP ${resp.status}. Verify your project ID, license (roles/discoveryengine.notebookLmUser), and OAuth token.`;
      await prisma.notebookLmEnterpriseConfig.update({
        where: { id: 'default' },
        data: { lastSyncStatus: msg, lastSyncAt: new Date() },
      });
      return { ok: false, syncedCount: 0, statusMessage: msg };
    }

    const payload = (await resp.json()) as {
      notebooks?: Array<{ name?: string; title?: string; description?: string }>;
    };
    const remoteList = Array.isArray(payload.notebooks) ? payload.notebooks : [];
    let syncedCount = 0;

    for (const remote of remoteList) {
      const remoteName = String(remote.name || '').trim();
      const title = String(remote.title || 'Enterprise Notebook').trim();
      if (!remoteName) continue;
      const existing = await prisma.notebookLmNotebook.findFirst({
        where: { enterpriseNotebookName: remoteName },
      });
      if (existing) {
        await prisma.notebookLmNotebook.update({
          where: { id: existing.id },
          data: { title, syncMode: 'enterprise_synced', lastSyncedAt: new Date() },
        });
      } else {
        const slug = `${slugifyNotebookTitle(title)}-${Date.now().toString(36).slice(-4)}`;
        await prisma.notebookLmNotebook.create({
          data: {
            slug,
            title,
            description: String(remote.description || 'Synced from Google NotebookLM Enterprise'),
            icon: '☁️',
            syncMode: 'enterprise_synced',
            enterpriseNotebookName: remoteName,
            lastSyncedAt: new Date(),
          },
        });
      }
      syncedCount += 1;
    }

    const statusMessage = `Synced ${syncedCount} Enterprise notebook${syncedCount === 1 ? '' : 's'} from ${validation.normalizedHost}.`;
    await prisma.notebookLmEnterpriseConfig.update({
      where: { id: 'default' },
      data: { lastSyncStatus: statusMessage, lastSyncAt: new Date() },
    });

    return { ok: true, syncedCount, statusMessage };
  } catch (err) {
    clearTimeout(timer);
    const msg =
      err instanceof Error ? `Enterprise sync request failed: ${err.message}` : 'Enterprise sync request failed.';
    await prisma.notebookLmEnterpriseConfig.update({
      where: { id: 'default' },
      data: { lastSyncStatus: msg, lastSyncAt: new Date() },
    });
    return { ok: false, syncedCount: 0, statusMessage: msg };
  }
}
