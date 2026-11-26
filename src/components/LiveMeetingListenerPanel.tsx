import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  FileCheck2,
  Loader2,
  Mic,
  Square,
  Wand2,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  WORKSPACE_PERSONAS,
  validateMeetingSynthesisInput,
  type MeetingActionItemDraft,
  type MeetingSynthesisResult,
  type WorkspacePersonaId,
} from '../lib/meetingAndPersonaEngine';

interface LiveMeetingListenerPanelProps {
  pages: Record<string, NotionPage>;
  personaId: WorkspacePersonaId;
  authToken?: string | null;
  onSaveSynthesizedMeeting: (payload: {
    synthesis: MeetingSynthesisResult;
    roughNotes: string;
    transcript: string;
    projectId: string | null;
    selectedActions: MeetingActionItemDraft[];
    scheduleSelectedIntoToday: boolean;
  }) => void;
}

export function LiveMeetingListenerPanel({
  pages,
  personaId,
  authToken,
  onSaveSynthesizedMeeting,
}: LiveMeetingListenerPanelProps) {
  const personaCfg = WORKSPACE_PERSONAS[personaId] ?? WORKSPACE_PERSONAS.business;

  const projectOptions = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed && p.objectType === 'project')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  const [meetingTitle, setMeetingTitle] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => projectOptions[0]?.id ?? '');
  const [roughNotes, setRoughNotes] = useState('');
  const [transcript, setTranscript] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [transcribingMic, setTranscribingMic] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [synthesizing, setSynthesizing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [synthesis, setSynthesis] = useState<MeetingSynthesisResult | null>(null);
  const [scheduleIntoToday, setScheduleIntoToday] = useState(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!isRecording) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const formatTimer = (sec: number): string => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Could not read recorded audio.'));
      reader.readAsDataURL(blob);
    });

  const handleToggleMic = async () => {
    setErrorMsg(null);
    if (isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone capture is not available in this browser. You can paste a transcript or load a sample call.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const allChunks = audioChunksRef.current;
        audioChunksRef.current = [];
        if (streamRef.current) {
          for (const t of streamRef.current.getTracks()) {
            t.stop();
          }
          streamRef.current = null;
        }
        if (allChunks.length === 0) return;

        setTranscribingMic(true);
        try {
          const audioBlob = new Blob(allChunks, { type: mimeType });
          const base64Audio = await blobToBase64(audioBlob);
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (authToken) {
            headers.Authorization = `Bearer ${authToken}`;
          }
          const resp = await fetch('/api/jarvis/stt', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify({
              audioBase64: base64Audio,
              mimeType: 'audio/webm',
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            transcript?: string;
            error?: string;
          };
          if (!resp.ok || !data.ok) {
            setErrorMsg(data.error || 'Could not transcribe audio segment.');
            return;
          }
          const cleanSpoken = (data.transcript || '').trim();
          if (cleanSpoken) {
            const stamp = `[${formatTimer(elapsedSeconds)}]`;
            setTranscript((prev) =>
              prev.trim() ? `${prev.trim()}\n${stamp} ${cleanSpoken}` : `${stamp} ${cleanSpoken}`
            );
          }
        } catch {
          setErrorMsg('Audio transcription request failed.');
        } finally {
          setTranscribingMic(false);
        }
      };

      setElapsedSeconds(0);
      recorder.start();
      setIsRecording(true);
    } catch {
      setErrorMsg('Microphone permission was denied. Paste a call transcript or click Load sample call to try synthesis.');
    }
  };

  const handleLoadSampleCall = () => {
    setErrorMsg(null);
    setMeetingTitle(personaCfg.sampleMeetingTitle);
    setRoughNotes(personaCfg.sampleRoughNotes);
    setTranscript(personaCfg.sampleTranscript);
    setSynthesis(null);
  };

  const handleSynthesize = async () => {
    setErrorMsg(null);
    const selectedProject = projectOptions.find((p) => p.id === selectedProjectId) ?? null;
    const validation = validateMeetingSynthesisInput({
      meetingTitle: meetingTitle || 'Meeting Notes',
      roughNotes,
      transcript,
      projectName: selectedProject?.title || '',
    });
    if (!validation.ok) {
      setErrorMsg(validation.error);
      return;
    }

    setSynthesizing(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const resp = await fetch('/api/meetings/synthesize', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          meetingTitle: validation.meetingTitle,
          roughNotes: validation.roughNotes,
          transcript: validation.transcript,
          projectName: validation.projectName,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        synthesis?: MeetingSynthesisResult;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.synthesis) {
        setErrorMsg(data.error || 'Could not synthesize meeting summary.');
        return;
      }
      setSynthesis(data.synthesis);
      if (!meetingTitle.trim() && data.synthesis.title) {
        setMeetingTitle(data.synthesis.title);
      }
    } catch {
      setErrorMsg('Network error while generating meeting summary.');
    } finally {
      setSynthesizing(false);
    }
  };

  const toggleActionSelection = (actionId: string) => {
    setSynthesis((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        actionItems: prev.actionItems.map((item) =>
          item.id === actionId ? { ...item, selected: !item.selected } : item
        ),
      };
    });
  };

  const handleSaveAndSchedule = () => {
    if (!synthesis) return;
    const selectedActions = synthesis.actionItems.filter((a) => a.selected);
    onSaveSynthesizedMeeting({
      synthesis: {
        ...synthesis,
        title: meetingTitle.trim() || synthesis.title,
      },
      roughNotes,
      transcript,
      projectId: selectedProjectId || null,
      selectedActions,
      scheduleSelectedIntoToday: scheduleIntoToday,
    });
    setSynthesis(null);
    setMeetingTitle('');
    setRoughNotes('');
    setTranscript('');
  };

  const selectedActionCount = synthesis
    ? synthesis.actionItems.filter((a) => a.selected).length
    : 0;

  return (
    <section
      data-testid="live-meeting-listener-panel"
      aria-label="Live meeting listener and action extractor"
      className="mt-6 rounded-xl border border-black/[0.08] bg-[#FBFBFA] p-5 dark:border-white/[0.09] dark:bg-[#1E1E1D]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3.5 dark:border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
            <span>Live Meeting Listener &amp; Action Extractor</span>
            {(isRecording || elapsedSeconds > 0) && (
              <>
                <span aria-hidden="true" className="text-[#787774]">·</span>
                <span className="font-mono text-[12px] font-normal tabular-nums text-[#787774] dark:text-[#9B9A97]">
                  {isRecording ? `Listening ${formatTimer(elapsedSeconds)}` : formatTimer(elapsedSeconds)}
                </span>
              </>
            )}
          </div>
          <p className="mt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
            Jot rough notes while recording a call—Folio turns both into a clean summary, locked decisions, and scheduled follow-ups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="meeting-load-sample-btn"
            onClick={handleLoadSampleCall}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium whitespace-nowrap text-[#5A5852] transition-colors hover:bg-black/[0.04] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <span>Load sample call</span>
          </button>

          <button
            type="button"
            data-testid="meeting-mic-toggle-btn"
            onClick={() => void handleToggleMic()}
            disabled={transcribingMic}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium whitespace-nowrap transition-colors ${
              isRecording
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'border border-black/[0.12] bg-white text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#252524] dark:text-[#F1F1EF] dark:hover:bg-white/[0.08]'
            }`}
          >
            {transcribingMic ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Transcribing...</span>
              </>
            ) : isRecording ? (
              <>
                <Square className="h-3 w-3 fill-current" />
                <span>Stop &amp; transcribe</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5 text-[#2383E2]" />
                <span>Listen with mic</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Title + Optional Project Attachment */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] sm:col-span-2 dark:text-[#9B9A97]">
          <span>Meeting title</span>
          <input
            type="text"
            data-testid="meeting-listener-title-input"
            value={meetingTitle}
            onChange={(e) => setMeetingTitle(e.target.value)}
            placeholder="e.g. Client Scope & Pricing Call"
            className="h-8.5 rounded-md border border-black/[0.11] bg-white px-2.5 text-[13px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.13] dark:bg-[#161615] dark:text-[#E6E5E1]"
          />
        </label>

        <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
          <span>Link to project (optional)</span>
          <select
            data-testid="meeting-listener-project-select"
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="h-8.5 rounded-md border border-black/[0.11] bg-white px-2.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.13] dark:bg-[#161615] dark:text-[#E6E5E1]"
          >
            <option value="">Standalone meeting note</option>
            {projectOptions.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.icon} {proj.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Two-Column Granola Notes + Live Transcript */}
      <div className="mt-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
          <span>Your rough jotted notes</span>
          <textarea
            rows={5}
            data-testid="meeting-rough-notes-input"
            value={roughNotes}
            onChange={(e) => setRoughNotes(e.target.value)}
            placeholder="- Main goal or budget cap&#10;- Promises made on the call&#10;- Open questions..."
            className="resize-y rounded-md border border-black/[0.11] bg-white p-2.5 text-[12.5px] leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.13] dark:bg-[#161615] dark:text-[#E6E5E1]"
          />
        </label>

        <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
          <span>Captured call transcript (mic or pasted)</span>
          <textarea
            rows={5}
            data-testid="meeting-transcript-input"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Click 'Listen with mic' during your call, or paste a Zoom/Meet/phone transcript here..."
            className="resize-y rounded-md border border-black/[0.11] bg-white p-2.5 text-[12.5px] leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.13] dark:bg-[#161615] dark:text-[#E6E5E1]"
          />
        </label>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="meeting-listener-error"
          className="mt-3 text-[12px] font-medium text-red-600 dark:text-red-400"
        >
          {errorMsg}
        </div>
      )}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
          Saved meeting notes automatically sync with Jarvis&apos;s memory.
        </span>

        <button
          type="button"
          data-testid="meeting-synthesize-btn"
          onClick={() => void handleSynthesize()}
          disabled={synthesizing}
          className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-[12.5px] font-medium whitespace-nowrap text-white transition-colors hover:bg-[#1B70C5] disabled:opacity-60"
        >
          {synthesizing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Extracting summary &amp; tasks...</span>
            </>
          ) : (
            <>
              <Wand2 className="h-3.5 w-3.5" />
              <span>Extract summary &amp; tasks</span>
            </>
          )}
        </button>
      </div>

      {/* Synthesized Review Pane */}
      {synthesis && (
        <div
          data-testid="meeting-synthesis-result"
          className="mt-5 space-y-4 border-t border-black/[0.08] pt-4 dark:border-white/[0.09]"
        >
          <div>
            <div className="text-[12px] font-semibold text-[#787774] dark:text-[#9B9A97]">
              Executive Summary
            </div>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
              {synthesis.executiveSummary}
            </p>
          </div>

          {synthesis.keyDecisions.length > 0 && (
            <div>
              <div className="text-[12px] font-semibold text-[#787774] dark:text-[#9B9A97]">
                Decisions Locked ({synthesis.keyDecisions.length})
              </div>
              <ul className="mt-1.5 space-y-1 text-[13px] text-[#37352F] dark:text-[#E6E5E1]">
                {synthesis.keyDecisions.map((dec, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span aria-hidden="true" className="text-[#787774]">•</span>
                    <span>{dec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {synthesis.actionItems.length > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#787774] dark:text-[#9B9A97]">
                  Follow-Up Action Items ({selectedActionCount} selected)
                </span>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[#5A5852] dark:text-[#B4B3AE]">
                  <input
                    type="checkbox"
                    checked={scheduleIntoToday}
                    onChange={(e) => setScheduleIntoToday(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#2383E2]"
                  />
                  <span>Also block time on Today&apos;s schedule</span>
                </label>
              </div>

              <div className="mt-2 divide-y divide-black/[0.06] border-y border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
                {synthesis.actionItems.map((item) => (
                  <label
                    key={item.id}
                    data-testid={`meeting-action-row-${item.id}`}
                    className="flex cursor-pointer items-center justify-between gap-3 py-2.5 text-[13px]"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleActionSelection(item.id)}
                        className="h-4 w-4 shrink-0 accent-[#2383E2]"
                      />
                      <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                        {item.title}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                      {item.owner} · {item.dueHint} · {item.durationMinutes}m · {item.priority}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setSynthesis(null)}
              className="inline-flex h-8.5 shrink-0 items-center rounded-md px-3 text-[12.5px] whitespace-nowrap text-[#787774] hover:text-[#37352F] dark:hover:text-white"
            >
              Discard draft
            </button>
            <button
              type="button"
              data-testid="meeting-save-and-schedule-btn"
              onClick={handleSaveAndSchedule}
              className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-md bg-[#0F7B6C] px-3.5 text-[12.5px] font-medium whitespace-nowrap text-white transition-colors hover:bg-[#0B6357]"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              <span>
                Save meeting note
                {selectedActionCount > 0 ? ` & ${selectedActionCount} task${selectedActionCount === 1 ? '' : 's'}` : ''}
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
