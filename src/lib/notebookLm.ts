import type {
  AudioOverviewSegment,
  NotebookLmArtifactType,
  NotebookLmCitation,
  VideoOverviewSlide,
} from '../types/notion';

export interface NotebookSourceInput {
  id: string;
  title: string;
  sourceType: string;
  contentText: string;
}

const ALLOWED_ENTERPRISE_HOSTS = new Set([
  'discoveryengine.googleapis.com',
  'global-discoveryengine.googleapis.com',
  'us-discoveryengine.googleapis.com',
  'eu-discoveryengine.googleapis.com',
  'notebook.googleapis.com',
]);

const SLIDE_ACCENTS = ['#2383E2', '#0F7B6C', '#D97706', '#7C3AED', '#E11D48', '#0284C7'];

/**
 * Strictly allowlists official Google Discovery Engine / NotebookLM Enterprise API hosts.
 */
export function validateNotebookLmEnterpriseHost(rawHost: string): {
  valid: boolean;
  normalizedHost: string;
  reason?: string;
} {
  const cleaned = rawHost
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();

  if (!cleaned) {
    return { valid: false, normalizedHost: '', reason: 'Enterprise endpoint host is required.' };
  }
  if (!ALLOWED_ENTERPRISE_HOSTS.has(cleaned)) {
    return {
      valid: false,
      normalizedHost: cleaned,
      reason: `Host "${cleaned}" is not in the allowlisted Google NotebookLM Enterprise API domains (${Array.from(ALLOWED_ENTERPRISE_HOSTS).join(', ')}).`,
    };
  }
  return { valid: true, normalizedHost: cleaned };
}

export function slugifyNotebookTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || `notebook-${Date.now().toString(36)}`;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim())
    .filter((s) => s.length >= 18);
}

function tokenizeQuery(query: string): string[] {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'why',
    'are', 'was', 'were', 'have', 'has', 'about', 'into', 'your', 'our', 'can',
  ]);
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
}

export interface RankedSourceMatch {
  source: NotebookSourceInput;
  score: number;
  bestExcerpt: string;
}

export function rankNotebookSources(
  sources: NotebookSourceInput[],
  query: string
): RankedSourceMatch[] {
  const terms = tokenizeQuery(query);
  return sources
    .map((source) => {
      const sentences = splitSentences(source.contentText);
      const titleLower = source.title.toLowerCase();
      let bestSentence = sentences[0] ?? source.contentText.slice(0, 220).trim();
      let bestSentenceScore = 0;
      let totalScore = 0;

      for (const term of terms) {
        if (titleLower.includes(term)) totalScore += 3;
      }

      for (const sentence of sentences) {
        const lower = sentence.toLowerCase();
        let sScore = 0;
        for (const term of terms) {
          if (lower.includes(term)) sScore += 2;
        }
        if (sScore > bestSentenceScore) {
          bestSentenceScore = sScore;
          bestSentence = sentence;
        }
        totalScore += sScore;
      }

      if (terms.length === 0) {
        totalScore = 1;
      }

      return {
        source,
        score: totalScore,
        bestExcerpt: bestSentence.slice(0, 240),
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Produces a strictly grounded Markdown response with inline [Source N] citations.
 */
export function buildGroundedCitationAnswer(
  question: string,
  sources: NotebookSourceInput[]
): { answerMarkdown: string; citations: NotebookLmCitation[] } {
  if (sources.length === 0) {
    return {
      answerMarkdown:
        'This notebook does not have any sources yet. Add a document, Folio page, or note to the Sources panel to run grounded Q&A.',
      citations: [],
    };
  }

  const ranked = rankNotebookSources(sources, question).slice(0, 4);
  const matched = ranked.filter((r) => r.score > 0);
  const chosen = matched.length > 0 ? matched : ranked.slice(0, Math.min(2, ranked.length));

  const citations: NotebookLmCitation[] = chosen.map((item, idx) => ({
    index: idx + 1,
    sourceId: item.source.id,
    sourceTitle: item.source.title,
    excerpt: item.bestExcerpt,
  }));

  const bulletFindings = chosen
    .map(
      (item, idx) =>
        `- **${item.source.title}** [Source ${idx + 1}]: ${item.bestExcerpt}`
    )
    .join('\n');

  const answerMarkdown = [
    `### Grounded Synthesis for: "${question.trim()}"`,
    '',
    `Based strictly on ${chosen.length} indexed source${chosen.length === 1 ? '' : 's'} in this notebook:`,
    '',
    bulletFindings,
    '',
    `> Grounding check: All claims above are directly anchored to [${citations.map((c) => `Source ${c.index}`).join(', ')}].`,
  ].join('\n');

  return { answerMarkdown, citations };
}

/**
 * Generates an interactive NotebookLM Video Overview storyboard (narrated visual slide deck).
 */
export function generateVideoOverviewStoryboard(
  notebookTitle: string,
  sources: NotebookSourceInput[],
  focusPrompt?: string
): {
  slides: VideoOverviewSlide[];
  totalDurationSec: number;
  summary: string;
  markdown: string;
} {
  const safeSources = sources.length > 0
    ? sources
    : [
        {
          id: 'empty',
          title: notebookTitle,
          sourceType: 'note',
          contentText: `Overview of ${notebookTitle}. Add sources to enrich narration and citations.`,
        },
      ];

  const slides: VideoOverviewSlide[] = [];

  // Slide 1: Title & Thesis
  slides.push({
    slideNumber: 1,
    title: notebookTitle,
    bulletPoints: [
      focusPrompt?.trim()
        ? `Focus Brief: ${focusPrompt.trim()}`
        : `Synthesized from ${safeSources.length} notebook source${safeSources.length === 1 ? '' : 's'}`,
      `Sources indexed: ${safeSources.map((s) => s.title).slice(0, 3).join(' · ')}`,
      'Grounded visual overview with inline source citations',
    ],
    narrationScript: `Welcome to the Video Overview for ${notebookTitle}. ${
      focusPrompt?.trim()
        ? `In this briefing we focus specifically on ${focusPrompt.trim()}. `
        : ''
    }We have distilled ${safeSources.length} core source${safeSources.length === 1 ? '' : 's'} into clear visual takeaways you can review or export straight to a Folio board.`,
    visualCue: 'Editorial title card with source architecture diagram',
    accentColor: SLIDE_ACCENTS[0],
    durationSec: 12,
    citations: safeSources.slice(0, 2).map((s) => s.title),
  });

  // Middle slides: 1 per top source (up to 4)
  safeSources.slice(0, 4).forEach((src, idx) => {
    const sentences = splitSentences(src.contentText);
    const bullets = sentences.slice(0, 3).map((s) => (s.length > 120 ? `${s.slice(0, 117)}...` : s));
    if (bullets.length === 0) {
      bullets.push(src.contentText.slice(0, 120) || 'Primary reference material.');
    }
    slides.push({
      slideNumber: slides.length + 1,
      title: src.title,
      bulletPoints: bullets,
      narrationScript: `Next, let's examine ${src.title}. ${sentences.slice(0, 2).join(' ')}`,
      visualCue: `Structured callout frame highlighting key metrics and quotes from ${src.title}`,
      accentColor: SLIDE_ACCENTS[(idx + 1) % SLIDE_ACCENTS.length],
      durationSec: 16,
      citations: [src.title],
    });
  });

  // Closing slide: Actionable Synthesis
  slides.push({
    slideNumber: slides.length + 1,
    title: 'Key Takeaways & Next Actions',
    bulletPoints: [
      `Cross-source synthesis complete across ${safeSources.length} reference file${safeSources.length === 1 ? '' : 's'}`,
      'Ready to import directly into a Folio Page or Agent Handoff Board thread',
      'Agents can query this notebook programmatically via Folio MCP tools',
    ],
    narrationScript: `To wrap up ${notebookTitle}: every insight in this storyboard maps back to your notebook sources. Use Import to Folio Page or Send to Agent Board to turn these findings into executable work.`,
    visualCue: 'Summary roadmap card with Folio board handoff checklist',
    accentColor: SLIDE_ACCENTS[1],
    durationSec: 12,
    citations: safeSources.map((s) => s.title),
  });

  const totalDurationSec = slides.reduce((sum, s) => sum + s.durationSec, 0);
  const summary = `${slides.length}-slide narrated Video Overview (${totalDurationSec}s runtime) grounded in ${safeSources.length} source${safeSources.length === 1 ? '' : 's'}.`;

  const markdown = [
    `# Video Overview: ${notebookTitle}`,
    '',
    `> ${summary}`,
    '',
    ...slides.flatMap((s) => [
      `## Slide ${s.slideNumber}: ${s.title} (${s.durationSec}s)`,
      ...s.bulletPoints.map((b) => `- ${b}`),
      '',
      `**Narration:** ${s.narrationScript}`,
      `*Visual Cue:* ${s.visualCue} · *Citations:* ${s.citations.join(', ')}`,
      '',
    ]),
  ].join('\n');

  return { slides, totalDurationSec, summary, markdown };
}

/**
 * Generates a NotebookLM Audio Overview (dual-host deep-dive podcast script).
 */
export function generateAudioOverviewScript(
  notebookTitle: string,
  sources: NotebookSourceInput[],
  focusPrompt?: string
): {
  segments: AudioOverviewSegment[];
  estimatedDurationSec: number;
  summary: string;
  markdown: string;
} {
  const safeSources = sources.length > 0
    ? sources
    : [{ id: 'empty', title: notebookTitle, sourceType: 'note', contentText: notebookTitle }];

  const segments: AudioOverviewSegment[] = [
    {
      speaker: 'Host A',
      text: `Welcome back to Deep Dive Audio Overview. Today we're unpacking "${notebookTitle}" using ${safeSources.length} grounded source${safeSources.length === 1 ? '' : 's'}.${focusPrompt?.trim() ? ` Our listener specifically asked us to focus on: ${focusPrompt.trim()}.` : ''}`,
      citations: safeSources.slice(0, 2).map((s) => s.title),
    },
    {
      speaker: 'Host B',
      text: `What jumped out immediately when reading through ${safeSources[0].title} is how concrete the architecture and evidence are. Let's walk through the core ideas one by one.`,
      citations: [safeSources[0].title],
    },
  ];

  safeSources.slice(0, 4).forEach((src, idx) => {
    const sentences = splitSentences(src.contentText);
    const lead = sentences[0] ?? src.contentText.slice(0, 180);
    const followup = sentences[1] ?? `This connects directly back to the overarching goal of ${notebookTitle}.`;
    segments.push({
      speaker: idx % 2 === 0 ? 'Host A' : 'Host B',
      text: `Looking at "${src.title}": ${lead}`,
      citations: [src.title],
    });
    segments.push({
      speaker: idx % 2 === 0 ? 'Host B' : 'Host A',
      text: `Exactly — and the practical implication there is clear: ${followup}`,
      citations: [src.title],
    });
  });

  segments.push({
    speaker: 'Host A',
    text: `That's a wrap on "${notebookTitle}". Every talking point is linked back to your notebook filesystem and ready to drop into your Folio workspace or Agent Handoff Board.`,
    citations: safeSources.map((s) => s.title),
  });

  const estimatedDurationSec = segments.length * 14;
  const summary = `Dual-host Audio Overview (${segments.length} turns, ~${Math.round(estimatedDurationSec / 60)}m ${estimatedDurationSec % 60}s) grounded in ${safeSources.length} source${safeSources.length === 1 ? '' : 's'}.`;

  const markdown = [
    `# Audio Overview: ${notebookTitle}`,
    '',
    `> ${summary}`,
    '',
    ...segments.map(
      (seg) => `**${seg.speaker}:** ${seg.text} _[${seg.citations.join(', ')}]_`
    ),
  ].join('\n\n');

  return { segments, estimatedDurationSec, summary, markdown };
}

/**
 * Generates any of the 7 NotebookLM Studio artifacts deterministically with structured payloads.
 */
export function generateStudioArtifact(
  artifactType: NotebookLmArtifactType,
  notebookTitle: string,
  sources: NotebookSourceInput[],
  focusPrompt?: string
): {
  title: string;
  summary: string;
  contentMarkdown: string;
  structuredJson: Record<string, unknown>;
} {
  if (artifactType === 'video_overview') {
    const vid = generateVideoOverviewStoryboard(notebookTitle, sources, focusPrompt);
    return {
      title: `Video Overview · ${notebookTitle}`,
      summary: vid.summary,
      contentMarkdown: vid.markdown,
      structuredJson: {
        slides: vid.slides,
        totalDurationSec: vid.totalDurationSec,
      },
    };
  }

  if (artifactType === 'audio_overview') {
    const aud = generateAudioOverviewScript(notebookTitle, sources, focusPrompt);
    return {
      title: `Audio Overview · ${notebookTitle}`,
      summary: aud.summary,
      contentMarkdown: aud.markdown,
      structuredJson: {
        segments: aud.segments,
        estimatedDurationSec: aud.estimatedDurationSec,
      },
    };
  }

  if (artifactType === 'briefing_doc') {
    const sections = sources.map((s, idx) => {
      const top = splitSentences(s.contentText).slice(0, 3);
      return `## ${idx + 1}. ${s.title}\n${top.map((t) => `- ${t}`).join('\n') || `- ${s.contentText.slice(0, 180)}`}`;
    });
    const contentMarkdown = [
      `# Executive Briefing: ${notebookTitle}`,
      '',
      focusPrompt?.trim() ? `**Focus:** ${focusPrompt.trim()}\n` : '',
      `Synthesizes **${sources.length}** source document${sources.length === 1 ? '' : 's'}.`,
      '',
      ...sections,
    ].join('\n');
    return {
      title: `Briefing Doc · ${notebookTitle}`,
      summary: `Executive synthesis across ${sources.length} source${sources.length === 1 ? '' : 's'}.`,
      contentMarkdown,
      structuredJson: { sourceCount: sources.length },
    };
  }

  if (artifactType === 'study_guide') {
    const questions = sources.map((s, idx) => {
      const first = splitSentences(s.contentText)[0] ?? s.contentText.slice(0, 140);
      return `${idx + 1}. **What is the core thesis of "${s.title}"?**\n   - *Reference Answer:* ${first}`;
    });
    const contentMarkdown = [
      `# Study Guide: ${notebookTitle}`,
      '',
      '## Key Concepts & Review Questions',
      '',
      ...questions,
    ].join('\n\n');
    return {
      title: `Study Guide · ${notebookTitle}`,
      summary: `${sources.length} review questions & reference answers derived from notebook sources.`,
      contentMarkdown,
      structuredJson: { questionCount: questions.length },
    };
  }

  if (artifactType === 'faq') {
    const faqs = sources.map((s) => {
      const lines = splitSentences(s.contentText);
      return `### Q: What should teams know about ${s.title}?\n${lines.slice(0, 2).join(' ') || s.contentText.slice(0, 200)}`;
    });
    const contentMarkdown = [`# FAQ: ${notebookTitle}`, '', ...faqs].join('\n\n');
    return {
      title: `FAQ · ${notebookTitle}`,
      summary: `Frequently asked questions grounded in ${sources.length} sources.`,
      contentMarkdown,
      structuredJson: { faqCount: faqs.length },
    };
  }

  if (artifactType === 'timeline') {
    const entries = sources.map((s, idx) => {
      const dateMatch = s.contentText.match(/\b(20\d{2}-\d{2}-\d{2}|20\d{2}|Q[1-4]\s*20\d{2})\b/);
      const marker = dateMatch ? dateMatch[1] : `Phase ${idx + 1}`;
      const summary = splitSentences(s.contentText)[0] ?? s.contentText.slice(0, 140);
      return { marker, title: s.title, summary };
    });
    const contentMarkdown = [
      `# Timeline: ${notebookTitle}`,
      '',
      ...entries.map((e) => `- **${e.marker}** — **${e.title}**: ${e.summary}`),
    ].join('\n');
    return {
      title: `Timeline · ${notebookTitle}`,
      summary: `Chronological milestone map across ${entries.length} entries.`,
      contentMarkdown,
      structuredJson: { entries },
    };
  }

  // mind_map
  const nodes = sources.map((s) => ({
    id: s.id,
    label: s.title,
    children: splitSentences(s.contentText)
      .slice(0, 3)
      .map((line) => (line.length > 72 ? `${line.slice(0, 69)}...` : line)),
  }));
  const contentMarkdown = [
    `# Mind Map: ${notebookTitle}`,
    '',
    ...nodes.flatMap((n) => [`- **${n.label}**`, ...n.children.map((c) => `  - ${c}`)]),
  ].join('\n');

  return {
    title: `Mind Map · ${notebookTitle}`,
    summary: `Hierarchical concept tree with ${nodes.length} primary branches.`,
    contentMarkdown,
    structuredJson: { root: notebookTitle, branches: nodes },
  };
}

/**
 * Packages a notebook (and optional artifact) into clean Markdown for 1-click Folio Page / Agent Board import.
 */
export function buildFolioPageFromNotebook(
  notebookTitle: string,
  sources: NotebookSourceInput[],
  artifact?: { title: string; artifactType: string; contentMarkdown: string } | null
): { title: string; markdown: string } {
  const pageTitle = artifact ? artifact.title : `NotebookLM Import · ${notebookTitle}`;
  const sections: string[] = [
    `# ${pageTitle}`,
    '',
    `> Imported from Folio NotebookLM Library (**${notebookTitle}** · ${sources.length} source${sources.length === 1 ? '' : 's'})`,
    '',
  ];

  if (artifact) {
    sections.push(artifact.contentMarkdown, '', '---', '');
  }

  sections.push('## Indexed Notebook Sources', '');
  for (const s of sources) {
    const excerpt = splitSentences(s.contentText).slice(0, 2).join(' ') || s.contentText.slice(0, 200);
    sections.push(`- **${s.title}** (${s.sourceType}): ${excerpt}`);
  }

  return {
    title: pageTitle,
    markdown: sections.join('\n'),
  };
}
