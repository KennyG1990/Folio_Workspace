import { GoogleGenAI } from '@google/genai';
import type { PrismaClient } from '@prisma/client';
import type { AiProviderId, AiProviderStatus, AiTaskType } from '../types/notion';
import { getDecryptedAntigravityAccessToken } from './antigravityOAuth';

export function isSafeAiEndpointUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getAiProviderStatuses(): AiProviderStatus[] {
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 8);
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim().length > 8);
  const hasCustom = Boolean(process.env.CUSTOM_AI_ENDPOINT && isSafeAiEndpointUrl(process.env.CUSTOM_AI_ENDPOINT));
  const hasGemini = Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim().length > 8 &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
  );
  const hasAntigravity = Boolean(
    (process.env.GEMINI_ANTIGRAVITY_API_KEY && process.env.GEMINI_ANTIGRAVITY_API_KEY.trim().length > 8) ||
      hasGemini
  );

  return [
    {
      id: 'antigravity',
      label: 'Google Gemini Antigravity',
      configured: hasAntigravity,
      envVar: 'GEMINI_ANTIGRAVITY_API_KEY',
      defaultModel: 'gemini-4-hydrogen',
    },
    {
      id: 'claude',
      label: 'Claude (Anthropic)',
      configured: hasAnthropic,
      envVar: 'ANTHROPIC_API_KEY',
      defaultModel: 'claude-sonnet-4-20250514',
    },
    {
      id: 'codex',
      label: 'Codex (OpenAI Code)',
      configured: hasOpenAi,
      envVar: 'OPENAI_API_KEY',
      defaultModel: 'o4-mini',
    },
    {
      id: 'chatgpt',
      label: 'ChatGPT (OpenAI)',
      configured: hasOpenAi,
      envVar: 'OPENAI_API_KEY',
      defaultModel: 'gpt-4o-mini',
    },
    {
      id: 'custom',
      label: 'Custom OpenAI-Compatible Route',
      configured: hasCustom,
      envVar: 'CUSTOM_AI_ENDPOINT',
      defaultModel: process.env.CUSTOM_AI_MODEL || 'default-model',
    },
    {
      id: 'gemini',
      label: 'Workspace AI (Server-Side)',
      configured: hasGemini,
      envVar: 'GEMINI_API_KEY',
      defaultModel: 'gemini-4-hydrogen',
    },
  ];
}

export async function ensureDefaultAiRouteRules(prisma: PrismaClient): Promise<void> {
  const defaults: Array<{
    taskType: AiTaskType;
    provider: AiProviderId;
    model: string;
    anonymizeByDefault: boolean;
  }> = [
    { taskType: 'generate', provider: 'auto', model: '', anonymizeByDefault: true },
    { taskType: 'summarize', provider: 'auto', model: '', anonymizeByDefault: true },
    { taskType: 'rephrase', provider: 'auto', model: '', anonymizeByDefault: true },
    { taskType: 'grammar', provider: 'auto', model: '', anonymizeByDefault: true },
    { taskType: 'handoff_triage', provider: 'auto', model: '', anonymizeByDefault: true },
  ];

  for (const rule of defaults) {
    await prisma.aiRouteRule.upsert({
      where: { taskType: rule.taskType },
      update: {},
      create: rule,
    });
  }
}

function buildSystemInstruction(taskType: AiTaskType, tone?: string): string {
  const placeholderRule =
    'Preserve any redaction tokens like [EMAIL_1], [SECRET_1], [IP_1], [PHONE_1], or [KEY_1] verbatim without altering them. Output clean Markdown only, without conversational preamble.';

  switch (taskType) {
    case 'summarize':
      return `You are a concise technical editor. Produce a crisp Markdown executive summary with 3-5 bullet points capturing key decisions, risks, and action items. ${placeholderRule}`;
    case 'rephrase':
      return `You are an editorial writer. Rewrite the provided text to be ${tone || 'clearer, tighter, and more direct'} while preserving all technical meaning and Markdown formatting. ${placeholderRule}`;
    case 'grammar':
      return `You are a precise copy editor. Fix grammar, spelling, punctuation, and awkward phrasing while preserving the author's voice and exact Markdown structure. ${placeholderRule}`;
    case 'handoff_triage':
      return `You are a Staff Software Engineer drafting an agent-to-agent SWE handoff packet. Produce concise Markdown sections: **Context**, **Current Blockers / Frictions**, **Files & Verification**, and **Recommended Next Step for Receiving Agent**. ${placeholderRule}`;
    case 'generate':
    default:
      return `You are a technical writer inside a Notion workspace. Generate well-structured, practical Markdown content matching the prompt and surrounding document context. ${placeholderRule}`;
  }
}

export interface AiAssistInput {
  taskType: AiTaskType;
  providerOverride?: AiProviderId;
  modelOverride?: string;
  customBaseUrlOverride?: string | null;
  prompt: string;
  text: string;
  tone?: string;
}

export interface AiAssistOutput {
  output: string;
  providerUsed: string;
  modelUsed: string;
  latencyMs: number;
}

export async function runAiAssist(
  prisma: PrismaClient,
  input: AiAssistInput
): Promise<{ ok: true; data: AiAssistOutput } | { ok: false; status: number; error: string }> {
  const startMs = Date.now();
  const statuses = getAiProviderStatuses();
  const savedRule = await prisma.aiRouteRule.findUnique({ where: { taskType: input.taskType } });

  const requestedProvider: AiProviderId =
    input.providerOverride && input.providerOverride !== 'auto'
      ? input.providerOverride
      : ((savedRule?.provider as AiProviderId) || 'auto');

  const resolvedModelOverride = input.modelOverride?.trim() || savedRule?.model?.trim() || '';
  const resolvedCustomUrl = input.customBaseUrlOverride?.trim() || savedRule?.customBaseUrl?.trim() || process.env.CUSTOM_AI_ENDPOINT || '';

  // Resolve 'auto' to the first configured server-side provider
  let targetProvider: Exclude<AiProviderId, 'auto'>;
  if (requestedProvider === 'auto') {
    const firstReady = statuses.find((s) => s.configured);
    if (!firstReady) {
      return {
        ok: false,
        status: 503,
        error:
          'No server-side AI provider key is configured. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, CUSTOM_AI_ENDPOINT, or GEMINI_API_KEY in your server environment.',
      };
    }
    targetProvider = firstReady.id;
  } else {
    targetProvider = requestedProvider;
  }

  const systemInstruction = buildSystemInstruction(input.taskType, input.tone);
  const userMessage = input.prompt
    ? `${input.prompt}\n\n---\n\n${input.text}`.trim()
    : input.text.trim();

  if (!userMessage) {
    return { ok: false, status: 400, error: 'Provide text or a prompt for the AI action.' };
  }

  // 1. ANTHROPIC CLAUDE
  if (targetProvider === 'claude') {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        status: 503,
        error:
          'Claude is selected, but ANTHROPIC_API_KEY is not configured on the server. Add ANTHROPIC_API_KEY in your server .env (or switch route to an active provider).',
      };
    }
    const model = resolvedModelOverride || 'claude-sonnet-4-20250514';
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1400,
        system: systemInstruction,
        messages: [{ role: 'user', content: userMessage }],
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, status: resp.status, error: `Claude API error (${resp.status}): ${errText.slice(0, 200)}` };
    }
    const data = (await resp.json()) as { content?: Array<{ type: string; text?: string }> };
    const textOut = data.content?.map((c) => c.text || '').join('\n').trim() || '';
    return {
      ok: true,
      data: { output: textOut, providerUsed: 'claude', modelUsed: model, latencyMs: Date.now() - startMs },
    };
  }

  // 2. OPENAI CHATGPT OR CODEX
  if (targetProvider === 'chatgpt' || targetProvider === 'codex') {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        status: 503,
        error: `${targetProvider === 'codex' ? 'Codex' : 'ChatGPT'} is selected, but OPENAI_API_KEY is not configured on the server. Add OPENAI_API_KEY in your server .env (or switch route to an active provider).`,
      };
    }
    const model = resolvedModelOverride || (targetProvider === 'codex' ? 'o4-mini' : 'gpt-4o-mini');
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userMessage },
        ],
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, status: resp.status, error: `OpenAI API error (${resp.status}): ${errText.slice(0, 200)}` };
    }
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const textOut = data.choices?.[0]?.message?.content?.trim() || '';
    return {
      ok: true,
      data: { output: textOut, providerUsed: targetProvider, modelUsed: model, latencyMs: Date.now() - startMs },
    };
  }

  // 3. CUSTOM OPENAI-COMPATIBLE ROUTE (SSRF-VALIDATED)
  if (targetProvider === 'custom') {
    if (!resolvedCustomUrl || !isSafeAiEndpointUrl(resolvedCustomUrl)) {
      return {
        ok: false,
        status: 400,
        error:
          'Custom AI route requires a public https:// or http:// OpenAI-compatible endpoint URL (private/loopback networks are blocked). Set CUSTOM_AI_ENDPOINT or configure the route URL.',
      };
    }
    const model = resolvedModelOverride || process.env.CUSTOM_AI_MODEL || 'default-model';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.CUSTOM_AI_API_KEY) {
      headers.Authorization = `Bearer ${process.env.CUSTOM_AI_API_KEY}`;
    }
    const endpoint = resolvedCustomUrl.replace(/\/$/, '') + '/chat/completions';
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userMessage },
        ],
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, status: resp.status, error: `Custom AI endpoint error (${resp.status}): ${errText.slice(0, 200)}` };
    }
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const textOut = data.choices?.[0]?.message?.content?.trim() || '';
    return {
      ok: true,
      data: { output: textOut, providerUsed: 'custom', modelUsed: model, latencyMs: Date.now() - startMs },
    };
  }

  // 4. GOOGLE GEMINI ANTIGRAVITY & SERVER-SIDE GEMINI (AUTO FALLBACK / WORKSPACE AI)
  if (targetProvider === 'antigravity') {
    const oauthConn = await getDecryptedAntigravityAccessToken(prisma);
    if (oauthConn?.accessToken) {
      const model = resolvedModelOverride || 'gemini-2.5-flash';
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${oauthConn.accessToken}`,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: 'user', parts: [{ text: userMessage }] }],
            }),
          }
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const textOut =
            data.candidates?.[0]?.content?.parts
              ?.map((p) => p.text || '')
              .join('')
              .trim() || '';
          return {
            ok: true,
            data: {
              output: textOut,
              providerUsed: 'antigravity',
              modelUsed: `${model} (OAuth: ${oauthConn.email})`,
              latencyMs: Date.now() - startMs,
            },
          };
        }
      } catch {
        // Fall through cleanly to configured GEMINI_ANTIGRAVITY_API_KEY / GEMINI_API_KEY
      }
    }
  }

  const geminiKey =
    targetProvider === 'antigravity'
      ? process.env.GEMINI_ANTIGRAVITY_API_KEY?.trim() || process.env.GEMINI_API_KEY
      : process.env.GEMINI_API_KEY;
  if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
    return {
      ok: false,
      status: 503,
      error:
        targetProvider === 'antigravity'
          ? 'Connect your Google Gemini Antigravity account in Settings → MCP & API OAuth, or set GEMINI_ANTIGRAVITY_API_KEY in server secrets.'
          : 'GEMINI_API_KEY is not set in the server environment. Configure a key in Settings > Secrets.',
    };
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const model = resolvedModelOverride || 'gemini-4-hydrogen';
  try {
    const response = await ai.models.generateContent({
      model,
      contents: userMessage,
      config: {
        systemInstruction,
      },
    });
    const textOut = (response.text ?? '').trim();
    return {
      ok: true,
      data: {
        output: textOut,
        providerUsed: targetProvider === 'antigravity' ? 'antigravity' : 'gemini',
        modelUsed: model,
        latencyMs: Date.now() - startMs,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Upstream AI request failed';
    return { ok: false, status: 502, error: msg };
  }
}
