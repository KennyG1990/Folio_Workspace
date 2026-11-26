import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, Monitor, Sparkles, Square, Video, X } from 'lucide-react';
import {
  buildWalkthroughPageBlocks,
  generateSampleWalkthroughWavBase64,
  type ResetNoteSeedBlock,
} from '../lib/saasSuiteEngine';

interface WalkthroughClipRecorderModalProps {
  isOpen: boolean;
  pageTitle: string;
  authToken?: string | null;
  onClose: () => void;
  onInsertWalkthroughBlocks: (blocks: ResetNoteSeedBlock[]) => void;
}

export function WalkthroughClipRecorderModal({
  isOpen,
  pageTitle,
  authToken = null,
  onClose,
  onInsertWalkthroughBlocks,
}: WalkthroughClipRecorderModalProps) {
  const [mode, setMode] = useState<'screen' | 'voice'>('screen');
  const [clipTitle, setClipTitle] = useState('');
  const [transcript, setTranscript] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recordedBase64, setRecordedBase64] = useState<string | null>(null);
  const [recordedKind, setRecordedKind] = useState<'video' | 'audio'>('audio');
  const [recordedMime, setRecordedMime] = useState<'video/webm' | 'audio/wav'>('audio/wav');
  const [saving, setSaving] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (isOpen) {
      setClipTitle(`${pageTitle || 'Page'} Walkthrough`);
      setTranscript('');
      setRecordedBase64(null);
      setElapsedSeconds(0);
      setErrorMsg(null);
    }
  }, [isOpen, pageTitle]);

  const cleanupStreams = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    for (const s of streamsRef.current) {
      s.getTracks().forEach((t) => t.stop());
    }
    streamsRef.current = [];
  };

  useEffect(() => {
    return () => cleanupStreams();
  }, []);

  if (!isOpen) return null;

  const handleStartRecording = async () => {
    setErrorMsg(null);
    setRecordedBase64(null);
    chunksRef.current = [];

    try {
      let combinedStream: MediaStream;
      let targetKind: 'video' | 'audio' = 'audio';

      if (mode === 'screen') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          setErrorMsg(
            'Screen capture is not supported in this window. Switch to Voice Note or use Sample Clip below.'
          );
          return;
        }
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        streamsRef.current.push(displayStream);
        const tracks = [...displayStream.getTracks()];

        if (navigator.mediaDevices?.getUserMedia) {
          try {
            const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamsRef.current.push(micStream);
            tracks.push(...micStream.getAudioTracks());
          } catch {
            // Continue with screen video if mic permission declined
          }
        }
        combinedStream = new MediaStream(tracks);
        targetKind = 'video';
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          setErrorMsg(
            'Microphone access is unavailable here. Click "Load 1-Click Sample Walkthrough" below to test embedding.'
          );
          return;
        }
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamsRef.current.push(micStream);
        combinedStream = micStream;
        targetKind = 'audio';
      }

      const preferredMime =
        targetKind === 'video' && MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : targetKind === 'video'
            ? 'video/webm'
            : 'audio/webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType: MediaRecorder.isTypeSupported(preferredMime) ? preferredMime : undefined,
      });
      recorderRef.current = recorder;
      setElapsedSeconds(0);
      setIsRecording(true);

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((s) => s + 1);
      }, 1000);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        cleanupStreams();
        setIsRecording(false);
        const blob = new Blob(chunksRef.current, {
          type: targetKind === 'video' ? 'video/webm' : 'audio/webm',
        });
        if (blob.size < 32) return;

        const reader = new FileReader();
        reader.onloadend = async () => {
          const b64 =
            typeof reader.result === 'string' ? reader.result.split(',')[1] || '' : '';
          if (!b64) return;
          setRecordedBase64(b64);
          setRecordedKind('video'); // WebM container plays cleanly via <video>/<audio>
          setRecordedMime('video/webm');

          // Auto-transcribe spoken walkthrough via Jarvis STT
          setTranscribing(true);
          try {
            const sttResp = await fetch('/api/jarvis/stt', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify({
                audioBase64: b64,
                mimeType: blob.type || 'audio/webm',
              }),
            });
            const sttData = (await sttResp.json().catch(() => ({}))) as {
              transcript?: string;
            };
            if (sttResp.ok && sttData.transcript) {
              setTranscript(sttData.transcript);
            }
          } catch {
            // Optional transcript fallback
          } finally {
            setTranscribing(false);
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
    } catch {
      cleanupStreams();
      setIsRecording(false);
      setErrorMsg(
        'Recording permission was cancelled or unavailable. You can load a playable sample clip below to test.'
      );
    }
  };

  const handleStopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleLoadSampleClip = () => {
    setErrorMsg(null);
    const wavB64 = generateSampleWalkthroughWavBase64();
    setRecordedBase64(wavB64);
    setRecordedKind('audio');
    setRecordedMime('audio/wav');
    setElapsedSeconds(14);
    if (!clipTitle.trim()) {
      setClipTitle(`${pageTitle || 'Project'} 60s Voice Walkthrough`);
    }
    setTranscript(
      `Quick walkthrough on ${
        pageTitle || 'this page'
      }: we locked the revised scope, confirmed Friday's milestone handoff, and noted the top client questions for Jarvis to remember.`
    );
  };

  const handleEmbedOntoPage = async () => {
    if (!recordedBase64) {
      setErrorMsg('Record a screen/voice clip or load the sample clip first.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/walkthroughs/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          title: clipTitle.trim() || `${pageTitle || 'Page'} Walkthrough`,
          kind: recordedKind,
          mimeType: recordedMime,
          base64Data: recordedBase64,
          durationSeconds: Math.max(1, elapsedSeconds || 12),
          transcript: transcript.trim(),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        mediaPath?: string;
        kind?: 'video' | 'audio';
        title?: string;
        durationSeconds?: number;
        transcript?: string;
        error?: string;
      };

      if (!resp.ok || !data.mediaPath) {
        setErrorMsg(data.error || 'Could not upload walkthrough clip.');
        return;
      }

      const fullMediaUrl = `${window.location.origin}${data.mediaPath}`;
      const blocks = buildWalkthroughPageBlocks({
        title: data.title || clipTitle,
        mediaUrl: fullMediaUrl,
        kind: data.kind || recordedKind,
        durationSeconds: data.durationSeconds || elapsedSeconds || 12,
        transcript: data.transcript ?? transcript,
      });
      onInsertWalkthroughBlocks(blocks);
      onClose();
    } catch {
      setErrorMsg('Network error while saving walkthrough clip.');
    } finally {
      setSaving(false);
    }
  };

  const clockLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60
  ).padStart(2, '0')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="walkthrough-recorder-title"
      data-testid="walkthrough-recorder-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#2383E2] dark:text-[#6CB2F7]">
              Async walkthrough · Auto-searchable by Jarvis
            </p>
            <h2
              id="walkthrough-recorder-title"
              className="mt-1 text-lg font-bold tracking-tight text-[#2C2B28] dark:text-[#F1F1EF]"
            >
              Record Screen or Voice Clip
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close walkthrough recorder"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#757470] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-[#F5F5F3] p-1 dark:bg-[#262625]">
          <button
            type="button"
            onClick={() => setMode('screen')}
            disabled={isRecording}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              mode === 'screen'
                ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#1E1E1D] dark:text-[#F1F1EF]'
                : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97]'
            }`}
          >
            <Monitor className="h-3.5 w-3.5" />
            <span>Screen + Voice</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('voice')}
            disabled={isRecording}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              mode === 'voice'
                ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#1E1E1D] dark:text-[#F1F1EF]'
                : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97]'
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Voice Note Only</span>
          </button>
        </div>

        <div className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="walkthrough-clip-title"
              className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
            >
              Clip title
            </label>
            <input
              id="walkthrough-clip-title"
              data-testid="walkthrough-title-input"
              type="text"
              value={clipTitle}
              onChange={(e) => setClipTitle(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-[#F8F8F6] p-3.5 dark:border-white/[0.1] dark:bg-[#252524]">
            <div>
              <div className="text-xs font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                {isRecording
                  ? 'Recording live...'
                  : recordedBase64
                    ? `Clip ready (${clockLabel})`
                    : 'Ready to record'}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#757470] dark:text-[#9B9A97]">
                Duration {clockLabel}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isRecording ? (
                <button
                  type="button"
                  data-testid="walkthrough-start-record-btn"
                  onClick={() => void handleStartRecording()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-rose-700"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>{recordedBase64 ? 'Re-record' : 'Start recording'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="walkthrough-stop-record-btn"
                  onClick={handleStopRecording}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2C2B28] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 dark:bg-[#F1F1EF] dark:text-[#191919]"
                >
                  <Square className="h-3 w-3" />
                  <span>Stop</span>
                </button>
              )}

              {!isRecording && (
                <button
                  type="button"
                  data-testid="walkthrough-load-sample-btn"
                  onClick={handleLoadSampleClip}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#1E1E1D] dark:text-[#E6E5E1]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#2383E2]" />
                  <span>Sample clip</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="walkthrough-transcript-input"
                className="text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
              >
                Searchable transcript &amp; summary (indexed by Jarvis)
              </label>
              {transcribing && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#2383E2]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Transcribing...
                </span>
              )}
            </div>
            <textarea
              id="walkthrough-transcript-input"
              data-testid="walkthrough-transcript-input"
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Spoken words appear here automatically, or jot a quick note so Jarvis can find this clip later..."
              className="mt-1 w-full rounded-xl border border-black/[0.12] bg-white p-3 text-xs leading-relaxed text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl px-3 text-xs font-medium text-[#757470] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="walkthrough-embed-submit-btn"
              onClick={() => void handleEmbedOntoPage()}
              disabled={saving || isRecording || !recordedBase64}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Embedding...</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Embed Clip on Page</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
