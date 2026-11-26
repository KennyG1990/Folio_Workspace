import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, MicOff, Sparkles, Volume2, X } from 'lucide-react';
import {
  WORKSPACE_PERSONAS,
  type WorkspacePersonaId,
} from '../lib/meetingAndPersonaEngine';
import {
  buildDeterministicStartFreshPlan,
  START_FRESH_PERSONA_PRESETS,
  validateStartFreshInput,
  type StartFreshWorkspacePlan,
} from '../lib/saasSuiteEngine';

interface StartFreshJarvisModalProps {
  isOpen: boolean;
  initialPersonaId: WorkspacePersonaId;
  authToken?: string | null;
  onClose: () => void;
  onApplyPlan: (personaId: WorkspacePersonaId, plan: StartFreshWorkspacePlan) => void;
}

const PERSONA_IDS: WorkspacePersonaId[] = ['business', 'creator', 'personal', 'software'];

export function StartFreshJarvisModal({
  isOpen,
  initialPersonaId,
  authToken = null,
  onClose,
  onApplyPlan,
}: StartFreshJarvisModalProps) {
  const [personaId, setPersonaId] = useState<WorkspacePersonaId>(initialPersonaId);
  const [projectsAnswer, setProjectsAnswer] = useState('');
  const [todayFocusAnswer, setTodayFocusAnswer] = useState('');
  const [activeVoiceField, setActiveVoiceField] = useState<'projects' | 'focus' | null>(null);
  const [building, setBuilding] = useState(false);
  const [speakingQuestion, setSpeakingQuestion] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewPlan, setPreviewPlan] = useState<StartFreshWorkspacePlan | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (isOpen) {
      setPersonaId(initialPersonaId);
      setErrorMsg(null);
      setPreviewPlan(null);
    }
  }, [initialPersonaId, isOpen]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  if (!isOpen) return null;

  const preset = START_FRESH_PERSONA_PRESETS[personaId];

  const handleUsePreset = () => {
    setProjectsAnswer(preset.projectsAnswer);
    setTodayFocusAnswer(preset.todayFocusAnswer);
    setErrorMsg(null);
  };

  const handleSpeakPromptOutLoud = async () => {
    if (speakingQuestion) return;
    setSpeakingQuestion(true);
    try {
      const resp = await fetch('/api/jarvis/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          text: "Let's clear the desk and build your workspace in thirty seconds. What are the one or two main projects on your plate right now, and what is the number one thing you want to move forward today?",
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
        if (data.audioBase64) {
          const audio = new Audio(
            `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`
          );
          await audio.play().catch(() => {});
        }
      }
    } catch {
      // Non-blocking if speaker playback is unavailable
    } finally {
      setSpeakingQuestion(false);
    }
  };

  const handleToggleVoiceDictation = async (field: 'projects' | 'focus') => {
    if (activeVoiceField === field && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setActiveVoiceField(null);
      return;
    }

    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone access is not available in this browser. You can type or tap a quick example below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      setActiveVoiceField(field);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 64) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64 = typeof reader.result === 'string' ? reader.result.split(',')[1] || '' : '';
          if (!base64) return;
          try {
            const sttResp = await fetch('/api/jarvis/stt', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify({
                audioBase64: base64,
                mimeType: blob.type || 'audio/webm',
              }),
            });
            const sttData = (await sttResp.json().catch(() => ({}))) as {
              transcript?: string;
              error?: string;
            };
            if (sttResp.ok && sttData.transcript) {
              if (field === 'projects') {
                setProjectsAnswer((prev) =>
                  prev ? `${prev}, ${sttData.transcript}` : sttData.transcript || ''
                );
              } else {
                setTodayFocusAnswer(sttData.transcript);
              }
            } else if (sttData.error) {
              setErrorMsg(sttData.error);
            }
          } catch {
            setErrorMsg('Could not transcribe voice clip. Please type your answer below.');
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
    } catch {
      setActiveVoiceField(null);
      setErrorMsg('Microphone permission was declined. You can type your answer directly.');
    }
  };

  const handleBuildWorkspace = async (mode: 'jarvis_ai' | 'instant_local') => {
    setErrorMsg(null);
    const check = validateStartFreshInput({
      personaId,
      projectsAnswer,
      todayFocusAnswer,
    });
    if (!check.ok) {
      setErrorMsg(check.error);
      return;
    }

    if (mode === 'instant_local') {
      const localPlan = buildDeterministicStartFreshPlan(check.input);
      setPreviewPlan(localPlan);
      return;
    }

    setBuilding(true);
    try {
      const resp = await fetch('/api/onboarding/build-workspace', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(check.input),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        plan?: StartFreshWorkspacePlan;
        error?: string;
      };
      if (!resp.ok || !data.plan) {
        setErrorMsg(
          data.error ||
            'Jarvis could not reach the AI service right now. You can use Quick Build right next to the button.'
        );
        return;
      }
      setPreviewPlan(data.plan);
    } catch {
      setErrorMsg('Network connection interrupted. Try Quick Build to set up immediately.');
    } finally {
      setBuilding(false);
    }
  };

  const handleConfirmApply = () => {
    if (!previewPlan) return;
    onApplyPlan(personaId, previewPlan);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-fresh-jarvis-title"
      data-testid="start-fresh-jarvis-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl sm:p-7 dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
              30-second clean desk setup
            </p>
            <h2
              id="start-fresh-jarvis-title"
              className="mt-1 text-xl font-bold tracking-tight text-[#2C2B28] dark:text-[#F1F1EF]"
            >
              Start Fresh with Jarvis
            </h2>
            <p className="mt-1 text-[13px] text-[#757470] dark:text-[#9B9A97]">
              Answer two plain-English questions. Jarvis clears away sample clutter and builds your real projects, an intake board, and today&apos;s focus schedule.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSpeakPromptOutLoud()}
              disabled={speakingQuestion}
              aria-label="Hear Jarvis ask the setup questions"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] px-2.5 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06]"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>{speakingQuestion ? 'Speaking...' : 'Hear Jarvis'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Start Fresh setup"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#757470] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Persona selector */}
        <div className="mt-5">
          <span className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]">
            What are you mainly organizing?
          </span>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {PERSONA_IDS.map((id) => {
              const p = WORKSPACE_PERSONAS[id];
              const active = personaId === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`start-fresh-persona-${id}`}
                  onClick={() => setPersonaId(id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'border-[#2383E2] bg-[#2383E2]/[0.08] text-[#1B6EC2] dark:border-[#529CCA] dark:bg-[#529CCA]/[0.14] dark:text-[#8CC6F9]'
                      : 'border-black/[0.08] text-[#5A5852] hover:bg-black/[0.03] dark:border-white/[0.09] dark:text-[#C8C7C3] dark:hover:bg-white/[0.04]'
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {!previewPlan ? (
          <div className="mt-5 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="start-fresh-projects-input"
                  className="text-[13px] font-medium text-[#2C2B28] dark:text-[#EAE9E5]"
                >
                  1. What are the 1 or 2 main projects on your plate right now?
                </label>
                <button
                  type="button"
                  onClick={() => void handleToggleVoiceDictation('projects')}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    activeVoiceField === 'projects'
                      ? 'bg-rose-600 text-white'
                      : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                  }`}
                >
                  {activeVoiceField === 'projects' ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" />
                      <span>Stop mic</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>Speak</span>
                    </>
                  )}
                </button>
              </div>
              <input
                id="start-fresh-projects-input"
                data-testid="start-fresh-projects-input"
                type="text"
                value={projectsAnswer}
                onChange={(e) => setProjectsAnswer(e.target.value)}
                placeholder={`e.g. ${preset.projectsAnswer}`}
                className="mt-1.5 h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3.5 text-sm text-[#2C2B28] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="start-fresh-focus-input"
                  className="text-[13px] font-medium text-[#2C2B28] dark:text-[#EAE9E5]"
                >
                  2. What&apos;s the #1 thing you want to move forward today?
                </label>
                <button
                  type="button"
                  onClick={() => void handleToggleVoiceDictation('focus')}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    activeVoiceField === 'focus'
                      ? 'bg-rose-600 text-white'
                      : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
                  }`}
                >
                  {activeVoiceField === 'focus' ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" />
                      <span>Stop mic</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>Speak</span>
                    </>
                  )}
                </button>
              </div>
              <input
                id="start-fresh-focus-input"
                data-testid="start-fresh-focus-input"
                type="text"
                value={todayFocusAnswer}
                onChange={(e) => setTodayFocusAnswer(e.target.value)}
                placeholder={`e.g. ${preset.todayFocusAnswer}`}
                className="mt-1.5 h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3.5 text-sm text-[#2C2B28] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#757470] dark:text-[#9B9A97]">
              <span>Want to test how it looks first?</span>
              <button
                type="button"
                data-testid="start-fresh-fill-example-btn"
                onClick={handleUsePreset}
                className="font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
              >
                Fill {preset.label} example
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                data-testid="start-fresh-error-banner"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                data-testid="start-fresh-quick-local-btn"
                onClick={() => void handleBuildWorkspace('instant_local')}
                disabled={building}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.1] px-3.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                Quick Build
              </button>
              <button
                type="button"
                data-testid="start-fresh-generate-btn"
                onClick={() => void handleBuildWorkspace('jarvis_ai')}
                disabled={building}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-60"
              >
                {building ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Building with Jarvis...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Build My Workspace</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div data-testid="start-fresh-preview-card" className="mt-5 space-y-4">
            <div className="rounded-xl border border-black/[0.07] bg-[#F7F7F5] p-4 dark:border-white/[0.08] dark:bg-[#252524]">
              <p className="text-sm font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                {previewPlan.welcomeHeadline}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                {previewPlan.jarvisSpokenSummary}
              </p>

              <div className="mt-3.5 space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                {previewPlan.projects.map((proj) => (
                  <div
                    key={proj.title}
                    className="flex items-baseline justify-between gap-2 text-xs text-[#2C2B28] dark:text-[#E6E5E1]"
                  >
                    <span className="font-medium">
                      {proj.icon} {proj.title}
                    </span>
                    <span className="tabular-nums text-[#757470] dark:text-[#9B9A97]">
                      {proj.tasks.length} starter tasks
                    </span>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-2 text-xs text-[#2C2B28] dark:text-[#E6E5E1]">
                  <span className="font-medium">📥 {previewPlan.intakeBoardTitle}</span>
                  <span className="text-[#757470] dark:text-[#9B9A97]">
                    Ready for 1-click public form
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setPreviewPlan(null)}
                className="h-9 rounded-xl px-3 text-xs font-medium text-[#757470] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white"
              >
                Edit answers
              </button>
              <button
                type="button"
                data-testid="start-fresh-confirm-apply-btn"
                onClick={handleConfirmApply}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0F7B6C] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#0B6256]"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Open My Clean Workspace</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
