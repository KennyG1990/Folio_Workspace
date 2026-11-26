import React from 'react';
import {
  Calendar,
  FolderKanban,
  Home,
  Library,
  Mic,
  Radio,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AppViewId } from '../types/notion';
import type { JarvisRuntimeController } from '../hooks/useJarvisRuntime';
import { JarvisEnergyOrbCanvas } from './JarvisEnergyOrb';

interface MobileBottomNavProps {
  activeView: AppViewId;
  homeBadgeCount?: number;
  onSelectHome: () => void;
  onSelectProjects: () => void;
  onOpenCommuteVoice: () => void;
  onSelectMeetings: () => void;
  onSelectLibrary: () => void;
}

/**
 * Thumb-zone mobile bottom navigation bar (`md:hidden`, 56px height so TopBar 44px + BottomNav 56px = 100px,
 * keeping aggregate mobile sticky height at 11.8% <= 15% of 844px viewport).
 */
export function MobileBottomNav({
  activeView,
  homeBadgeCount = 0,
  onSelectHome,
  onSelectProjects,
  onOpenCommuteVoice,
  onSelectMeetings,
  onSelectLibrary,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Mobile quick navigation"
      data-testid="mobile-bottom-nav"
      className="fixed right-0 bottom-0 left-0 z-30 grid h-14 grid-cols-5 items-center border-t border-black/[0.08] bg-white/95 px-1 backdrop-blur-md md:hidden dark:border-white/[0.1] dark:bg-[#191918]/95"
    >
      <button
        type="button"
        data-testid="mobile-nav-home"
        onClick={onSelectHome}
        className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl transition-colors ${
          activeView === 'home'
            ? 'text-[#2383E2]'
            : 'text-[#6B6A65] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
        }`}
      >
        <Home className="h-4.5 w-4.5" />
        <span className="mt-0.5 text-[10px] font-medium whitespace-nowrap">Home</span>
        {homeBadgeCount > 0 && (
          <span className="absolute top-1 right-3 font-mono text-[9.5px] font-semibold tabular-nums text-[#2383E2]">
            {homeBadgeCount}
          </span>
        )}
      </button>

      <button
        type="button"
        data-testid="mobile-nav-projects"
        onClick={onSelectProjects}
        className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl transition-colors ${
          activeView === 'projects'
            ? 'text-[#2383E2]'
            : 'text-[#6B6A65] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
        }`}
      >
        <FolderKanban className="h-4.5 w-4.5" />
        <span className="mt-0.5 text-[10px] font-medium whitespace-nowrap">Projects</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-commute-voice"
        aria-label="Open hands-free voice mode"
        onClick={onOpenCommuteVoice}
        className="mx-auto flex min-h-[44px] min-w-[56px] flex-col items-center justify-center rounded-2xl bg-[#112629] px-2.5 text-teal-200 transition-transform active:scale-95 dark:bg-teal-500/20 dark:text-teal-200"
      >
        <Mic className="h-4.5 w-4.5" />
        <span className="mt-0.5 text-[10px] font-semibold whitespace-nowrap">Voice</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-meetings"
        onClick={onSelectMeetings}
        className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl transition-colors ${
          activeView === 'meetings'
            ? 'text-[#2383E2]'
            : 'text-[#6B6A65] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
        }`}
      >
        <Calendar className="h-4.5 w-4.5" />
        <span className="mt-0.5 text-[10px] font-medium whitespace-nowrap">Meetings</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-library"
        onClick={onSelectLibrary}
        className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl transition-colors ${
          activeView === 'library'
            ? 'text-[#2383E2]'
            : 'text-[#6B6A65] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
        }`}
      >
        <Library className="h-4.5 w-4.5" />
        <span className="mt-0.5 text-[10px] font-medium whitespace-nowrap">Library</span>
      </button>
    </nav>
  );
}

interface JarvisCommuteModalProps {
  isOpen: boolean;
  runtime: JarvisRuntimeController;
  onClose: () => void;
  onOpenFullWorkspaceScreen: () => void;
}

const HANDS_FREE_PROMPTS = [
  "What's on my schedule today?",
  'Give me a quick summary of my active projects',
  'Schedule 1 hour of deep work on my top task today',
] as const;

/**
 * Full-screen Hands-Free Commute / Walk Voice Mode for Jarvis.
 * Designed for large one-thumb tap targets (>= 48px) while walking, driving, or away from a desk.
 */
export function JarvisCommuteModal({
  isOpen,
  runtime,
  onClose,
  onOpenFullWorkspaceScreen,
}: JarvisCommuteModalProps) {
  const baselineTurnCountRef = React.useRef<number>(0);
  const wasOpenRef = React.useRef<boolean>(false);

  const turns = runtime.activeSession?.turns ?? [];
  if (isOpen && !wasOpenRef.current) {
    baselineTurnCountRef.current = turns.length;
  }
  wasOpenRef.current = isOpen;

  if (!isOpen) return null;

  const agentName = runtime.persona.agentName || 'Jarvis';
  const userName = runtime.persona.userName || 'there';

  const sessionAssistantTurns = turns
    .slice(baselineTurnCountRef.current)
    .filter((t) => t.role === 'assistant');
  const latestSessionAssistantTurn =
    sessionAssistantTurns.length > 0
      ? sessionAssistantTurns[sessionAssistantTurns.length - 1]
      : null;

  const statusText =
    runtime.orbMode === 'speaking'
      ? `${agentName} is speaking — tap anywhere on the orb to interrupt`
      : runtime.isRecordingStt
        ? 'Listening — tap Finish & Send when done speaking'
        : runtime.liveConnected
          ? 'Live two-way voice active — speak naturally'
          : runtime.sendingTurn
            ? `${agentName} is working on that...`
            : `Hands-free mode ready, ${userName}`;

  const primaryActionLabel =
    runtime.orbMode === 'speaking'
      ? 'Interrupt Speech'
      : runtime.isRecordingStt
        ? 'Finish & Send'
        : runtime.liveConnected
          ? 'End Live Conversation'
          : `Tap to Talk to ${agentName}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${agentName} hands-free voice mode`}
      data-testid="jarvis-commute-modal"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-[#0B1113] px-5 py-5 text-[#ECFEFF]"
    >
      {/* Top Bar: Quiet Controls */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold tracking-tight text-white">
            {agentName} · Hands-Free
          </div>
          <div className="truncate text-[12px] text-teal-200/70">
            {statusText}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={runtime.toggleVoiceMute}
            aria-label={runtime.voiceEnabled ? 'Mute spoken replies' : 'Unmute spoken replies'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl border border-white/[0.12] bg-white/[0.05] text-teal-100 hover:bg-white/[0.1]"
          >
            {runtime.voiceEnabled ? (
              <Volume2 className="h-5 w-5" />
            ) : (
              <VolumeX className="h-5 w-5 text-white/50" />
            )}
          </button>

          <button
            type="button"
            data-testid="commute-close-btn"
            onClick={onClose}
            aria-label="Exit hands-free voice mode"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl border border-white/[0.12] bg-white/[0.05] text-white hover:bg-white/[0.1]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Center Stretch Zone: Giant Spiking Holographic Orb + High-Contrast Spoken Readout */}
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-4 text-center">
        <button
          type="button"
          data-testid="commute-orb-trigger"
          onClick={runtime.handleOrbPrimaryClick}
          aria-label={primaryActionLabel}
          className="flex items-center justify-center rounded-full p-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-teal-300 focus-visible:outline-none"
        >
          <JarvisEnergyOrbCanvas
            size={196}
            mode={runtime.orbMode}
            analyserRef={runtime.analyserRef}
            testId="commute-jarvis-orb-canvas"
            ariaLabel={`${agentName} hands-free holographic orb`}
          />
        </button>

        <div
          data-testid="commute-transcript-readout"
          className="mt-4 max-h-40 w-full overflow-y-auto px-2 text-[16px] leading-relaxed font-medium text-teal-50/95"
        >
          {runtime.liveTranscriptPreview
            ? runtime.liveTranscriptPreview
            : latestSessionAssistantTurn
              ? latestSessionAssistantTurn.content.slice(0, 320) +
                (latestSessionAssistantTurn.content.length > 320 ? '...' : '')
              : `Tap below and speak naturally — ask what's on your schedule, summarize a project, or block focus time.`}
        </div>

        {runtime.errorBanner && (
          <div className="mt-3 text-[13px] text-amber-300">
            {runtime.errorBanner}
          </div>
        )}
      </div>

      {/* Bottom Natural Thumb Zone: Huge Tap Prompts + Primary Voice Action */}
      <div className="mx-auto w-full max-w-lg space-y-2.5 pb-1">
        <div className="grid grid-cols-1 gap-2">
          {HANDS_FREE_PROMPTS.map((promptText, idx) => (
            <button
              key={idx}
              type="button"
              data-testid={`commute-quick-prompt-${idx}`}
              disabled={runtime.sendingTurn}
              onClick={() => {
                void runtime.submitMessageTurn(promptText, 'voice');
              }}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-white/[0.1] bg-white/[0.05] px-4 text-left text-[13.5px] font-medium text-teal-50 transition-colors hover:bg-white/[0.1] active:scale-[0.99] disabled:opacity-50"
            >
              <span className="truncate">{promptText}</span>
              <span className="ml-2 shrink-0 text-[11.5px] text-teal-300/80">Ask →</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
          <button
            type="button"
            data-testid="commute-primary-talk-btn"
            onClick={runtime.handleOrbPrimaryClick}
            className={`flex h-14 items-center justify-center gap-2.5 rounded-2xl px-5 text-[15px] font-semibold whitespace-nowrap transition-transform active:scale-[0.98] sm:col-span-2 ${
              runtime.isRecordingStt
                ? 'bg-red-500 text-white hover:bg-red-600'
                : 'bg-teal-400 text-[#07191C] hover:bg-teal-300'
            }`}
          >
            <Mic className="h-5 w-5 shrink-0" />
            <span>{primaryActionLabel}</span>
          </button>

          <button
            type="button"
            data-testid="commute-live-stream-btn"
            onClick={() => void runtime.toggleLiveVoiceSession()}
            className={`flex h-14 items-center justify-center gap-2 rounded-2xl border px-4 text-[13.5px] font-medium whitespace-nowrap transition-colors ${
              runtime.liveConnected
                ? 'border-teal-300 bg-teal-500/25 text-teal-100'
                : 'border-white/[0.14] bg-white/[0.06] text-teal-100 hover:bg-white/[0.12]'
            }`}
          >
            <Radio className="h-4 w-4 shrink-0" />
            <span>{runtime.liveConnected ? 'Live On' : 'Two-Way Live'}</span>
          </button>
        </div>

        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFullWorkspaceScreen();
            }}
            className="min-h-[36px] px-3 text-[12px] whitespace-nowrap text-teal-200/70 hover:text-white"
          >
            Open full {agentName} chat &amp; memory →
          </button>
        </div>
      </div>
    </div>
  );
}
