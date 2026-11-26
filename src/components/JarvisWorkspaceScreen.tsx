import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Database,
  Mic,
  MicOff,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Shrink,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { JarvisEnergyOrbCanvas } from './JarvisEnergyOrb';
import type { JarvisRuntimeController } from '../hooks/useJarvisRuntime';
import {
  JARVIS_VOICE_OPTIONS,
  type JarvisCitation,
  type JarvisMemoryRecord,
  type JarvisVoiceName,
} from '../lib/jarvisHarness';

type ScreenSection = 'chat' | 'memory' | 'context';

interface JarvisWorkspaceScreenProps {
  runtime: JarvisRuntimeController;
  onOpenPage?: (pageId: string) => void;
}

const STARTER_PROMPTS = [
  'Give me a summary of my entire workspace',
  'Open the Folio Live Rollout project and summarize what is open',
  'Switch Folio to daytime with Aero Glass on and open Knowledge Graph',
] as const;

function renderInlineMarkdownSegments(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#181816] dark:text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[12px] dark:bg-white/[0.1]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

function renderFormattedAssistantMarkdown(content: string): React.ReactNode {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        const headingMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed);
        if (headingMatch) {
          return (
            <div
              key={idx}
              className="pt-1 text-[14px] font-semibold text-[#181816] dark:text-white"
            >
              {renderInlineMarkdownSegments(headingMatch[2])}
            </div>
          );
        }
        const bulletMatch = /^(\s*)([-*•]|\d+\.)\s+(.*)$/.exec(rawLine);
        if (bulletMatch) {
          const indentLevel = Math.min(2, Math.floor(bulletMatch[1].length / 2));
          return (
            <div
              key={idx}
              className={`flex items-start gap-2 ${
                indentLevel === 1 ? 'pl-4' : indentLevel === 2 ? 'pl-8' : ''
              }`}
            >
              <span aria-hidden="true" className="mt-0.5 shrink-0 text-[#787774] dark:text-[#9B9A97]">
                {/\d+\./.test(bulletMatch[2]) ? bulletMatch[2] : '•'}
              </span>
              <div className="min-w-0 flex-1">
                {renderInlineMarkdownSegments(bulletMatch[3])}
              </div>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdownSegments(rawLine)}</p>;
      })}
    </div>
  );
}

export function JarvisWorkspaceScreen({ runtime, onOpenPage }: JarvisWorkspaceScreenProps) {
  const [section, setSection] = useState<ScreenSection>('chat');
  const [inputDraft, setInputDraft] = useState('');
  const [newMemKey, setNewMemKey] = useState('');
  const [newMemContent, setNewMemContent] = useState('');
  const [newMemCategory, setNewMemCategory] =
    useState<JarvisMemoryRecord['category']>('preference');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const {
    persona,
    setPersona,
    googleEmail,
    googleSigningIn,
    sessions,
    activeSession,
    memories,
    indexStats,
    quotaInfo,
    lastTokenBreakdown,
    orbMode,
    voiceEnabled,
    ambientReactionsEnabled,
    environmentTelemetry,
    sendingTurn,
    isRecordingStt,
    liveConnected,
    liveTranscriptPreview,
    errorBanner,
    compacting,
    reindexing,
    analyserRef,
    submitMessageTurn,
    toggleSttRecording,
    toggleLiveVoiceSession,
    handleOrbPrimaryClick,
    handleGoogleLogin,
    handleGoogleSignOut,
    handleCreateSession,
    handleSwitchSession,
    handleCompactNow,
    handleSyncRagIndex,
    handleSavePersonaPatch,
    handleAddMemory,
    handleDeleteMemory,
    toggleVoiceMute,
    toggleAmbientReactions,
  } = runtime;

  const uncompactedTurns = useMemo(
    () => (activeSession?.turns ?? []).filter((t) => !t.compactedInId),
    [activeSession?.turns]
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [uncompactedTurns.length, liveTranscriptPreview]);

  const handleSendForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = inputDraft.trim();
    if (!msg || sendingTurn) return;
    setInputDraft('');
    const ok = await submitMessageTurn(msg, 'text');
    if (!ok) {
      setInputDraft(msg);
    }
  };

  const handleMemorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await handleAddMemory({
      category: newMemCategory,
      memoryKey: newMemKey,
      content: newMemContent,
    });
    if (ok) {
      setNewMemKey('');
      setNewMemContent('');
    }
  };

  return (
    <div
      data-testid="jarvis-agent-screen"
      className="flex h-full min-h-0 w-full bg-[#FBFBF9]/85 text-[#2F2E2B] dark:bg-[#191918]/85 dark:text-[#EAE9E5]"
    >
      {/* Left Notion-Style Agent Session & Harness Rail */}
      <aside
        aria-label="Agent sessions and harness navigation"
        className="hidden w-[244px] shrink-0 flex-col border-r border-black/[0.06] bg-black/[0.015] p-3 md:flex dark:border-white/[0.07] dark:bg-white/[0.015]"
      >
        <button
          type="button"
          data-testid="jarvis-new-session-btn"
          onClick={() => {
            setSection('chat');
            void handleCreateSession();
          }}
          className="flex h-8.5 w-full items-center gap-2 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[13px] font-medium text-[#1F1F1D] transition-colors hover:bg-black/[0.03] dark:border-white/[0.1] dark:bg-[#232423] dark:text-[#F4F4F2] dark:hover:bg-white/[0.06]"
        >
          <Plus className="h-4 w-4 shrink-0 opacity-80" />
          <span>New chat</span>
        </button>

        {/* Clean segmented / list navigation (Chat, Memory, RAG & Context) */}
        <nav aria-label="Agent sections" className="mt-3 space-y-0.5 text-[13px]">
          {(
            [
              { id: 'chat', label: 'Chat' },
              { id: 'memory', label: `Memory · ${memories.length}` },
              { id: 'context', label: 'RAG & Context' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`jarvis-tab-${item.id}`}
              onClick={() => setSection(item.id)}
              className={`flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left transition-colors ${
                section === item.id
                  ? 'bg-black/[0.07] font-semibold text-[#1F1F1D] dark:bg-white/[0.1] dark:text-white'
                  : 'text-[#6F6E69] hover:bg-black/[0.04] hover:text-[#1F1F1D] dark:text-[#9B9A97] dark:hover:bg-white/[0.05] dark:hover:text-white'
              }`}
            >
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Sessions List */}
        <div className="mt-5 mb-1.5 px-2 text-[11.5px] font-medium text-[#787774] dark:text-[#8E8D89]">
          Sessions
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5 text-[12.5px]">
          {sessions.map((s) => {
            const isActive = activeSession?.id === s.id;
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`jarvis-session-item-${s.id}`}
                onClick={() => {
                  setSection('chat');
                  void handleSwitchSession(s.id);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                  isActive
                    ? 'bg-black/[0.065] font-medium text-[#1F1F1D] dark:bg-white/[0.09] dark:text-[#F4F4F2]'
                    : 'text-[#5A5852] hover:bg-black/[0.035] hover:text-[#1F1F1D] dark:text-[#A8A7A2] dark:hover:bg-white/[0.045] dark:hover:text-[#F4F4F2]'
                }`}
              >
                <span className="truncate">{s.title}</span>
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#8E8D89]">
                  {Math.round(s.tokenEstimate / 100) / 10}k
                </span>
              </button>
            );
          })}
        </div>

        {/* Google Account & Free-Tier Gemini Footer */}
        <div className="mt-3 border-t border-black/[0.06] pt-3 text-[11.5px] dark:border-white/[0.08]">
          {googleEmail ? (
            <div className="space-y-1">
              <div className="truncate text-[#4D4C47] dark:text-[#C8C7C2]">{googleEmail}</div>
              <div className="flex items-center justify-between text-[#787774] dark:text-[#9B9A97]">
                <span className="font-mono tabular-nums">
                  {Math.round(quotaInfo.remainingDailyTokens / 1000)}k free tok
                </span>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignOut()}
                  className="underline-offset-2 hover:underline"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="font-mono text-[11px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
                Free Gemini · {Math.round(quotaInfo.remainingDailyTokens / 1000)}k tok left
              </div>
              <GoogleSignInButton
                compact
                disabled={googleSigningIn}
                label={googleSigningIn ? 'Signing in...' : 'Sign in with Google'}
                testId="jarvis-google-signin-btn"
                onClick={() => void handleGoogleLogin()}
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Notion-Style Conversational & Harness Canvas */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Utility Strip (Mobile section tabs + Token telemetry + Voice mute) */}
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-black/[0.05] px-4 text-[12.5px] dark:border-white/[0.06]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              data-testid="jarvis-header-name"
              className="shrink-0 whitespace-nowrap font-semibold text-[#1F1F1D] dark:text-[#F4F4F2]"
            >
              {persona.agentName}
            </span>
            <span aria-hidden="true" className="shrink-0 text-[#8E8D89]">
              ·
            </span>
            <span className="max-w-[240px] truncate text-[#6F6E69] dark:text-[#9B9A97]">
              {activeSession?.title || 'New session'}
            </span>
            <span aria-hidden="true" className="hidden shrink-0 text-[#8E8D89] lg:inline">
              ·
            </span>
            <span
              data-testid="jarvis-env-status"
              className="hidden shrink-0 whitespace-nowrap text-[12px] text-[#6F6E69] lg:inline dark:text-[#9B9A97]"
            >
              {environmentTelemetry.themeMode === 'day' ? 'Daytime' : 'Nighttime'} ·{' '}
              {environmentTelemetry.aeroGlassEnabled ? 'Aero Glass' : 'Solid'}
            </span>
            <span aria-hidden="true" className="hidden shrink-0 text-[#8E8D89] sm:inline">
              ·
            </span>
            <span className="hidden shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[#787774] sm:inline dark:text-[#9B9A97]">
              {activeSession?.tokenEstimate ?? 0} / {activeSession?.tokenBudget ?? 12000} tok
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-1 md:hidden">
              {(['chat', 'memory', 'context'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSection(id)}
                  className={`rounded-md px-2 py-1 text-[11.5px] font-medium capitalize ${
                    section === id
                      ? 'bg-black/[0.08] text-[#1F1F1D] dark:bg-white/[0.12] dark:text-white'
                      : 'text-[#6F6E69] dark:text-[#9B9A97]'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="jarvis-ambient-reactions-toggle"
              onClick={toggleAmbientReactions}
              aria-pressed={ambientReactionsEnabled}
              title={
                ambientReactionsEnabled
                  ? 'Ambient reactions enabled (Jarvis notices Day/Night & Glass switches)'
                  : 'Ambient reactions paused'
              }
              className={`hidden h-7.5 shrink-0 items-center rounded-lg px-2.5 text-[12px] whitespace-nowrap transition-colors sm:inline-flex ${
                ambientReactionsEnabled
                  ? 'bg-black/[0.06] font-medium text-[#1F1F1D] dark:bg-white/[0.1] dark:text-[#F4F4F2]'
                  : 'text-[#6F6E69] hover:bg-black/[0.04] dark:text-[#9B9A97] dark:hover:bg-white/[0.06]'
              }`}
            >
              {ambientReactionsEnabled ? 'Ambient Reactions On' : 'Ambient Reactions Off'}
            </button>

            <button
              type="button"
              data-testid="jarvis-voice-mute-btn"
              onClick={toggleVoiceMute}
              aria-label={voiceEnabled ? 'Mute spoken voice' : 'Unmute spoken voice'}
              title={voiceEnabled ? 'Voice output enabled' : 'Voice output muted'}
              className="inline-flex h-7.5 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12px] whitespace-nowrap text-[#6F6E69] transition-colors hover:bg-black/[0.05] hover:text-[#1F1F1D] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
            >
              {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{persona.voiceName}</span>
            </button>
          </div>
        </div>

        {errorBanner && (
          <div
            role="alert"
            data-testid="jarvis-error-banner"
            className="mx-auto mt-3 w-full max-w-3xl px-4"
          >
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-700 dark:text-red-300">
              {errorBanner}
            </div>
          </div>
        )}

        {/* SECTION 1: NOTION-STYLE CHAT CANVAS */}
        {section === 'chat' && (
          <div className="flex min-h-0 flex-1 flex-col">
            {uncompactedTurns.length === 0 && !(activeSession?.compactions.length) ? (
              /* Notion AI Empty-State Centerpiece with Animated Holographic Energy Orb */
              <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-6 py-10">
                <button
                  type="button"
                  data-testid="jarvis-screen-orb-btn"
                  onClick={handleOrbPrimaryClick}
                  aria-label={`Click orb to talk to ${persona.agentName}`}
                  title={`Click to speak directly with ${persona.agentName}`}
                  className="mb-4 cursor-pointer rounded-full transition-transform duration-200 hover:scale-105 focus-visible:ring-2 focus-visible:ring-teal-400 focus-visible:outline-none"
                >
                  <JarvisEnergyOrbCanvas
                    mode={orbMode}
                    analyserRef={analyserRef}
                    size={144}
                    testId="jarvis-screen-orb-canvas"
                    ariaLabel={`${persona.agentName} holographic energy orb`}
                  />
                </button>

                <h1
                  style={{ textWrap: 'balance' }}
                  className="mb-6 text-center text-[24px] font-semibold text-[#1F1F1D] dark:text-[#F4F4F2]"
                >
                  How can I help you today, {persona.userName}?
                </h1>

                {/* Notion-Style Rounded Prompt Box */}
                <form
                  onSubmit={handleSendForm}
                  className="w-full rounded-2xl border border-black/[0.1] bg-white p-3 shadow-xs transition-colors focus-within:border-teal-500/60 dark:border-white/[0.11] dark:bg-[#222322]"
                >
                  <label htmlFor="jarvis-chat-input" className="sr-only">
                    Ask {persona.agentName}
                  </label>
                  <input
                    id="jarvis-chat-input"
                    data-testid="jarvis-chat-input"
                    type="text"
                    value={inputDraft}
                    onChange={(e) => setInputDraft(e.target.value)}
                    placeholder={`Ask ${persona.agentName} anything, or tell him which project to open...`}
                    disabled={sendingTurn}
                    className="h-9 w-full bg-transparent px-1 text-[14px] text-[#1F1F1D] placeholder:text-[#8E8D89] outline-none dark:text-[#F4F4F2]"
                  />

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2 dark:border-white/[0.06]">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="jarvis-stt-mic-btn"
                        onClick={() => void toggleSttRecording()}
                        disabled={liveConnected || sendingTurn}
                        className={`inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                          isRecordingStt
                            ? 'bg-sky-500 text-white'
                            : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                        }`}
                      >
                        {isRecordingStt ? (
                          <MicOff className="h-3.5 w-3.5" />
                        ) : (
                          <Mic className="h-3.5 w-3.5" />
                        )}
                        <span>{isRecordingStt ? 'Stop & Send' : 'Speak Turn'}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="jarvis-live-stream-btn"
                        onClick={() => void toggleLiveVoiceSession()}
                        disabled={isRecordingStt}
                        className={`inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                          liveConnected
                            ? 'bg-teal-600 text-white'
                            : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                        }`}
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span>{liveConnected ? 'End Live Voice' : 'Live Voice'}</span>
                      </button>
                    </div>

                    <button
                      type="submit"
                      data-testid="jarvis-send-btn"
                      disabled={sendingTurn || !inputDraft.trim()}
                      aria-label="Send message"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2F2E2B] text-white transition-colors hover:bg-black disabled:opacity-35 dark:bg-[#EAE9E5] dark:text-[#181918] dark:hover:bg-white"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </form>

                {/* Quiet Starter Action Suggestions */}
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void submitMessageTurn(prompt, 'text')}
                      disabled={sendingTurn}
                      className="rounded-xl border border-black/[0.07] bg-white/70 px-3 py-1.5 text-[12px] text-[#5A5852] transition-colors hover:border-black/[0.15] hover:text-[#1F1F1D] dark:border-white/[0.08] dark:bg-[#222322]/70 dark:text-[#B4B3AE] dark:hover:border-white/[0.18] dark:hover:text-white"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Populated Notion-Width Conversation Thread + Pinned Composer */
              <>
                <div
                  data-testid="jarvis-turn-list"
                  className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"
                >
                  <div className="mx-auto max-w-3xl space-y-5">
                    {/* Compact Live Orb Header inside Active Conversation */}
                    <div className="flex items-center gap-3 pb-1">
                      <button
                        type="button"
                        data-testid="jarvis-screen-orb-btn"
                        onClick={handleOrbPrimaryClick}
                        aria-label={`Click orb to speak with ${persona.agentName}`}
                        className="shrink-0 cursor-pointer rounded-full transition-transform hover:scale-105"
                      >
                        <JarvisEnergyOrbCanvas
                          mode={orbMode}
                          analyserRef={analyserRef}
                          size={56}
                          testId="jarvis-screen-orb-canvas"
                          ariaLabel={`${persona.agentName} holographic energy orb`}
                        />
                      </button>
                      <div className="min-w-0 text-[12.5px] text-[#6F6E69] dark:text-[#9B9A97]">
                        <div className="font-medium text-[#1F1F1D] dark:text-[#F4F4F2]">
                          {persona.agentName}
                        </div>
                        <div>
                          {orbMode === 'speaking'
                            ? `Speaking · ${persona.voiceName}`
                            : orbMode === 'listening'
                              ? 'Listening to microphone'
                              : orbMode === 'thinking'
                                ? 'Compiling RAG & workspace context...'
                                : 'Click the orb anytime to talk'}
                        </div>
                      </div>
                    </div>

                    {activeSession && activeSession.compactions.length > 0 && (
                      <div
                        data-testid="jarvis-compaction-banner"
                        className="rounded-xl border border-black/[0.07] bg-black/[0.02] p-3.5 text-[12.5px] text-[#5A5852] dark:border-white/[0.08] dark:bg-white/[0.025] dark:text-[#B4B3AE]"
                      >
                        <div className="font-semibold text-[#1F1F1D] dark:text-[#E6E5E1]">
                          Compacted Session Checkpoint ({activeSession.compactionCount})
                        </div>
                        <p className="mt-1 whitespace-pre-line leading-relaxed">
                          {activeSession.compactions[0].summaryMarkdown
                            .replace(/^### Compacted Session Context\s*/i, '')
                            .trim()}
                        </p>
                      </div>
                    )}

                    {uncompactedTurns.map((turn) => (
                      <div
                        key={turn.id}
                        data-testid={`jarvis-turn-${turn.role}`}
                        className={`flex flex-col ${
                          turn.role === 'user' ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`max-w-[88%] rounded-2xl px-4 py-3 text-[13.5px] leading-relaxed ${
                            turn.role === 'user'
                              ? 'bg-[#2F2E2B] text-white dark:bg-[#EAE9E5] dark:text-[#181918]'
                              : 'border border-black/[0.07] bg-white text-[#1F1F1D] dark:border-white/[0.09] dark:bg-[#222322] dark:text-[#EAE9E5]'
                          }`}
                        >
                          {turn.role === 'assistant' ? (
                            renderFormattedAssistantMarkdown(turn.content)
                          ) : (
                            <div className="whitespace-pre-wrap">{turn.content}</div>
                          )}

                          {turn.toolCalls.length > 0 && (
                            <div className="mt-2.5 space-y-1 border-t border-black/[0.07] pt-2 text-[11.5px] text-[#5A5852] dark:border-white/[0.08] dark:text-[#A8A7A2]">
                              {turn.toolCalls.map((tc, i) => {
                                const detailParts = [
                                  tc.title,
                                  tc.view,
                                  tc.theme ? `theme:${tc.theme}` : undefined,
                                  tc.aeroGlass ? `glass:${tc.aeroGlass}` : undefined,
                                  tc.layout ? `view:${tc.layout}` : undefined,
                                  tc.agentName,
                                ].filter(Boolean);
                                return (
                                  <div
                                    key={i}
                                    data-testid="jarvis-executed-action"
                                    className="flex items-center justify-between gap-2 font-mono"
                                  >
                                    <span className="truncate">
                                      Executed: {tc.type}
                                      {detailParts.length > 0
                                        ? ` -> ${detailParts.join(', ')}`
                                        : ''}
                                    </span>
                                    {tc.pageId && onOpenPage && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenPage(tc.pageId!)}
                                        className="inline-flex shrink-0 items-center gap-0.5 font-sans text-[11px] font-medium text-teal-600 hover:underline dark:text-teal-400"
                                      >
                                        <span>Open</span>
                                        <ArrowUpRight className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {turn.citations.length > 0 && (
                            <div className="mt-2 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                              Retrieved: {turn.citations.map((c: JarvisCitation) => c.title).join(' · ')}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}

                    {liveTranscriptPreview && (
                      <div className="rounded-xl border border-teal-500/25 bg-teal-500/10 px-3.5 py-2 text-[12.5px] text-teal-800 dark:text-teal-200">
                        {liveTranscriptPreview}
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>
                </div>

                {/* Bottom Notion-Width Composer */}
                <div className="border-t border-black/[0.06] px-4 py-3 sm:px-8 dark:border-white/[0.07]">
                  <form
                    onSubmit={handleSendForm}
                    className="mx-auto flex max-w-3xl items-center gap-2 rounded-2xl border border-black/[0.1] bg-white px-3 py-2 dark:border-white/[0.12] dark:bg-[#222322]"
                  >
                    <button
                      type="button"
                      data-testid="jarvis-stt-mic-btn"
                      onClick={() => void toggleSttRecording()}
                      disabled={liveConnected || sendingTurn}
                      aria-label={isRecordingStt ? 'Stop and send speech' : 'Speak turn'}
                      title={isRecordingStt ? 'Stop & Send' : 'Speak Turn'}
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                        isRecordingStt
                          ? 'bg-sky-500 text-white'
                          : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      {isRecordingStt ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      <span className="hidden sm:inline">
                        {isRecordingStt ? 'Stop & Send' : 'Speak'}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="jarvis-live-stream-btn"
                      onClick={() => void toggleLiveVoiceSession()}
                      disabled={isRecordingStt}
                      aria-label={liveConnected ? 'End Live Voice' : 'Start Live Voice'}
                      title={liveConnected ? 'End Live Voice' : 'Live Voice'}
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                        liveConnected
                          ? 'bg-teal-600 text-white'
                          : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">
                        {liveConnected ? 'Live On' : 'Live'}
                      </span>
                    </button>

                    <label htmlFor="jarvis-chat-input" className="sr-only">
                      Message {persona.agentName}
                    </label>
                    <input
                      id="jarvis-chat-input"
                      data-testid="jarvis-chat-input"
                      type="text"
                      value={inputDraft}
                      onChange={(e) => setInputDraft(e.target.value)}
                      placeholder={`Message ${persona.agentName} or ask to open a project...`}
                      disabled={sendingTurn}
                      className="h-8 min-w-0 flex-1 bg-transparent px-1 text-[13.5px] text-[#1F1F1D] placeholder:text-[#8E8D89] outline-none dark:text-[#F4F4F2]"
                    />

                    <button
                      type="submit"
                      data-testid="jarvis-send-btn"
                      disabled={sendingTurn || !inputDraft.trim()}
                      aria-label="Send message"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2F2E2B] text-white transition-colors hover:bg-black disabled:opacity-35 dark:bg-[#EAE9E5] dark:text-[#181918]"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        )}

        {/* SECTION 2: CROSS-SESSION SQL MEMORY & PERSONA */}
        {section === 'memory' && (
          <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10">
            <div className="mx-auto max-w-3xl space-y-8">
              <section className="space-y-3 border-b border-black/[0.07] pb-6 dark:border-white/[0.08]">
                <h2 className="text-[16px] font-semibold text-[#1F1F1D] dark:text-white">
                  Identity &amp; Voice Profile
                </h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="jarvis-agent-name-input"
                      className="mb-1 block text-[12px] text-[#6F6E69] dark:text-[#9B9A97]"
                    >
                      Agent name
                    </label>
                    <input
                      id="jarvis-agent-name-input"
                      type="text"
                      value={persona.agentName}
                      onChange={(e) => setPersona((p) => ({ ...p, agentName: e.target.value }))}
                      onBlur={() => void handleSavePersonaPatch({ agentName: persona.agentName })}
                      className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[13px] dark:border-white/[0.14] dark:bg-[#222322]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jarvis-user-name-input"
                      className="mb-1 block text-[12px] text-[#6F6E69] dark:text-[#9B9A97]"
                    >
                      Your name
                    </label>
                    <input
                      id="jarvis-user-name-input"
                      type="text"
                      value={persona.userName}
                      onChange={(e) => setPersona((p) => ({ ...p, userName: e.target.value }))}
                      onBlur={() => void handleSavePersonaPatch({ userName: persona.userName })}
                      className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[13px] dark:border-white/[0.14] dark:bg-[#222322]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jarvis-voice-select"
                      className="mb-1 block text-[12px] text-[#6F6E69] dark:text-[#9B9A97]"
                    >
                      Spoken voice
                    </label>
                    <select
                      id="jarvis-voice-select"
                      value={persona.voiceName}
                      onChange={(e) => {
                        const v = e.target.value as JarvisVoiceName;
                        setPersona((p) => ({ ...p, voiceName: v }));
                        void handleSavePersonaPatch({ voiceName: v });
                      }}
                      className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[13px] dark:border-white/[0.14] dark:bg-[#222322]"
                    >
                      {JARVIS_VOICE_OPTIONS.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <div className="space-y-0.5">
                  <h2 className="text-[16px] font-semibold text-[#1F1F1D] dark:text-white">
                    Always-On Cross-Session SQL Memory
                  </h2>
                  <p className="text-[12.5px] text-[#6F6E69] dark:text-[#9B9A97]">
                    {persona.agentName} automatically distills durable facts, mods, projects, and preferences from every conversation into SQLite and semantic RAG.
                  </p>
                </div>
                <form onSubmit={handleMemorySubmit} className="flex flex-wrap gap-2">
                  <select
                    aria-label="Memory category"
                    value={newMemCategory}
                    onChange={(e) =>
                      setNewMemCategory(e.target.value as JarvisMemoryRecord['category'])
                    }
                    className="h-9 rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12.5px] dark:border-white/[0.14] dark:bg-[#222322]"
                  >
                    <option value="preference">Preference</option>
                    <option value="project">Project</option>
                    <option value="decision">Decision</option>
                    <option value="identity">Identity</option>
                    <option value="fact">Fact</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Key (e.g. active_sprint)"
                    value={newMemKey}
                    onChange={(e) => setNewMemKey(e.target.value)}
                    className="h-9 w-44 rounded-lg border border-black/[0.12] bg-white px-3 text-[12.5px] dark:border-white/[0.14] dark:bg-[#222322]"
                  />
                  <input
                    type="text"
                    placeholder="Durable fact recalled across every session..."
                    value={newMemContent}
                    onChange={(e) => setNewMemContent(e.target.value)}
                    className="h-9 min-w-[220px] flex-1 rounded-lg border border-black/[0.12] bg-white px-3 text-[12.5px] dark:border-white/[0.14] dark:bg-[#222322]"
                  />
                  <button
                    type="submit"
                    disabled={!newMemKey.trim() || !newMemContent.trim()}
                    className="h-9 rounded-lg bg-[#2F2E2B] px-4 text-[12.5px] font-medium text-white disabled:opacity-40 dark:bg-[#EAE9E5] dark:text-[#181918]"
                  >
                    Save
                  </button>
                </form>

                <div data-testid="jarvis-memory-list" className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                  {memories.map((m) => (
                    <div key={m.id} className="flex items-start justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                          {m.category} · <span className="font-mono">{m.memoryKey}</span>
                          {m.pinned ? ' · pinned' : ''}
                        </div>
                        <div className="mt-0.5 text-[13.5px] text-[#1F1F1D] dark:text-[#F1F1EF]">
                          {m.content}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMemory(m.id)}
                        aria-label={`Delete memory ${m.memoryKey}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8E8D89] hover:bg-black/[0.05] hover:text-red-600 dark:hover:bg-white/[0.07]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* SECTION 3: CONTEXT COMPACTION & HYBRID SEMANTIC RAG */}
        {section === 'context' && (
          <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10">
            <div className="mx-auto max-w-3xl space-y-8">
              <section className="space-y-3 border-b border-black/[0.07] pb-6 dark:border-white/[0.08]">
                <div className="flex items-center justify-between">
                  <h2 className="text-[16px] font-semibold text-[#1F1F1D] dark:text-white">
                    Context Window &amp; Rolling Compaction
                  </h2>
                  <span className="font-mono text-[12px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
                    {activeSession?.tokenEstimate ?? 0} / {activeSession?.tokenBudget ?? 12000} tok
                  </span>
                </div>

                {lastTokenBreakdown && (
                  <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 font-mono text-[12px] tabular-nums text-[#5A5852] sm:grid-cols-3 dark:text-[#B4B3AE]">
                    <span>Identity: {lastTokenBreakdown.identityTokens}</span>
                    <span>SQL Memory: {lastTokenBreakdown.memoryTokens}</span>
                    <span>Workspace: {lastTokenBreakdown.workspaceTokens}</span>
                    <span>Vector RAG: {lastTokenBreakdown.ragTokens}</span>
                    <span>Compacted: {lastTokenBreakdown.compactionTokens}</span>
                    <span>Recent Turns: {lastTokenBreakdown.recentTurnsTokens}</span>
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    data-testid="jarvis-compact-now-btn"
                    disabled={compacting || (activeSession?.turns.length ?? 0) < 2}
                    onClick={() => void handleCompactNow()}
                    className="inline-flex h-8.5 items-center gap-2 rounded-lg border border-black/[0.12] bg-white px-3.5 text-[12.5px] font-medium transition-colors hover:bg-black/[0.03] disabled:opacity-45 dark:border-white/[0.14] dark:bg-[#222322] dark:hover:bg-white/[0.06]"
                  >
                    <Shrink className="h-3.5 w-3.5" />
                    <span>{compacting ? 'Compacting turns...' : 'Compact Context Now'}</span>
                  </button>
                </div>

                {activeSession && activeSession.compactions.length > 0 && (
                  <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-black/[0.07] bg-white p-3.5 font-sans text-[12.5px] leading-relaxed text-[#4D4C47] dark:border-white/[0.08] dark:bg-[#222322] dark:text-[#C8C7C2]">
                    {activeSession.compactions[0].summaryMarkdown}
                  </pre>
                )}
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-[16px] font-semibold text-[#1F1F1D] dark:text-white">
                    <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                    <span>Semantic Vector Index</span>
                  </h2>
                  <span className="font-mono text-[12px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
                    {indexStats.totalStoredChunks} chunks · {indexStats.consentedPageCount} shared pages
                  </span>
                </div>
                <p className="text-[13px] leading-relaxed text-[#6F6E69] dark:text-[#9B9A97]">
                  Hybrid retrieval combines <span className="font-mono">{indexStats.embeddingModel}</span>{' '}
                  dense vectors with BM25 lexical Reciprocal Rank Fusion. Only MCP-consented pages and
                  SQL memories are indexed; private encrypted pages never leave your browser.
                </p>
                <button
                  type="button"
                  data-testid="jarvis-reindex-btn"
                  disabled={reindexing}
                  onClick={() => void handleSyncRagIndex()}
                  className="inline-flex h-8.5 items-center gap-2 rounded-lg border border-black/[0.12] bg-white px-3.5 text-[12.5px] font-medium transition-colors hover:bg-black/[0.03] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#222322] dark:hover:bg-white/[0.06]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
                  <span>{reindexing ? 'Embedding workspace...' : 'Sync Semantic Embeddings'}</span>
                </button>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
