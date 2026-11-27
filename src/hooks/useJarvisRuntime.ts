import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getGoogleAuthIdToken,
  signInWithGoogleAccount,
  signOutGoogleWorkspace,
  subscribeGoogleIdentity,
} from '../lib/googleDriveAuth';
import type {
  JarvisClientAction,
  JarvisCompactionRecord,
  JarvisMemoryRecord,
  JarvisPersonaState,
  JarvisTurnRecord,
  JarvisVoiceName,
  JarvisWorkspaceEntityDigest,
} from '../lib/jarvisHarness';
import type { JarvisOrbMode } from '../lib/jarvisOrbPhysics';
import {
  detectReactiveAppearanceChange,
  type JarvisEnvironmentTelemetry,
  type JarvisUiEventRecord,
} from '../lib/jarvisOmniscience';

export interface JarvisSessionSummary {
  id: string;
  title: string;
  tokenEstimate: number;
  tokenBudget: number;
  compactionCount: number;
  activeProjectId: string | null;
  updatedAt: string;
}

export interface JarvisSessionDetail {
  id: string;
  title: string;
  tokenEstimate: number;
  tokenBudget: number;
  compactionCount: number;
  turns: JarvisTurnRecord[];
  compactions: JarvisCompactionRecord[];
}

export interface JarvisTokenBreakdown {
  identityTokens: number;
  memoryTokens: number;
  workspaceTokens: number;
  ragTokens: number;
  compactionTokens: number;
  recentTurnsTokens: number;
  totalTokens: number;
  budgetTokens: number;
  utilizationPct: number;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer);
  const out = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i += 1) {
    out[i] = pcm16[i] / 32768;
  }
  return out;
}

export interface UseJarvisRuntimeOptions {
  activeView: string;
  activePageId: string | null;
  darkMode: boolean;
  aeroGlassMode: boolean;
  environmentTelemetry: JarvisEnvironmentTelemetry;
  privateVaultTitles: string[];
  workspaceEntities: JarvisWorkspaceEntityDigest[];
  onExecuteClientActions: (actions: JarvisClientAction[]) => void;
}

const AMBIENT_REACTIONS_STORAGE_KEY = 'folio_jarvis_ambient_reactions_v1';

export function useJarvisRuntime({
  activeView,
  activePageId,
  darkMode,
  aeroGlassMode,
  environmentTelemetry,
  privateVaultTitles,
  workspaceEntities,
  onExecuteClientActions,
}: UseJarvisRuntimeOptions) {
  const [persona, setPersona] = useState<JarvisPersonaState>({
    agentName: 'Jarvis',
    isNamedByUser: false,
    userName: 'Owner',
    voiceName: 'Charon',
    personaPrompt: 'Calm, sharp executive engineering partner inside Folio.',
    googleEmail: null,
  });
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleSigningIn, setGoogleSigningIn] = useState(false);

  const [sessions, setSessions] = useState<JarvisSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<JarvisSessionDetail | null>(null);
  const [memories, setMemories] = useState<JarvisMemoryRecord[]>([]);
  const [indexStats, setIndexStats] = useState<{
    totalStoredChunks: number;
    consentedPageCount: number;
    embeddingModel: string;
  }>({
    totalStoredChunks: 0,
    consentedPageCount: 0,
    embeddingModel: 'gemini-embedding-2',
  });
  const [quotaInfo, setQuotaInfo] = useState<{
    configured: boolean;
    remainingDailyTokens: number;
    dailyLimit: number;
  }>({
    configured: true,
    remainingDailyTokens: 500_000,
    dailyLimit: 500_000,
  });
  const [lastTokenBreakdown, setLastTokenBreakdown] = useState<JarvisTokenBreakdown | null>(null);

  const [orbMode, setOrbMode] = useState<JarvisOrbMode>('idle');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [ambientReactionsEnabled, setAmbientReactionsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = localStorage.getItem(AMBIENT_REACTIONS_STORAGE_KEY);
      return saved === null ? true : saved !== '0';
    } catch {
      return true;
    }
  });
  const [ambientCommentBubble, setAmbientCommentBubble] = useState<string | null>(null);
  const [recentUiEvents, setRecentUiEvents] = useState<JarvisUiEventRecord[]>([]);
  const [sendingTurn, setSendingTurn] = useState(false);
  const [isRecordingStt, setIsRecordingStt] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveTranscriptPreview, setLiveTranscriptPreview] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  const googleIdTokenRef = useRef<string | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const activeBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveNextStartTimeRef = useRef<number>(0);
  const prevAppearanceRef = useRef<{ darkMode: boolean; aeroGlassMode: boolean }>({
    darkMode,
    aeroGlassMode,
  });
  const suppressSelfAppearanceUntilRef = useRef<number>(0);
  const ambientBubbleClearTimerRef = useRef<number | null>(null);

  const workspaceEntitiesRef = useRef(workspaceEntities);
  workspaceEntitiesRef.current = workspaceEntities;
  const environmentTelemetryRef = useRef(environmentTelemetry);
  environmentTelemetryRef.current = {
    ...environmentTelemetry,
    recentUiEvents,
  };
  const privateVaultTitlesRef = useRef(privateVaultTitles);
  privateVaultTitlesRef.current = privateVaultTitles;
  const onExecuteActionsRef = useRef(onExecuteClientActions);
  onExecuteActionsRef.current = onExecuteClientActions;

  const buildAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const freshToken = (await getGoogleAuthIdToken(false)) || googleIdTokenRef.current;
    if (freshToken) {
      googleIdTokenRef.current = freshToken;
      headers['x-google-id-token'] = freshToken;
    }
    return headers;
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const headers = await buildAuthHeaders();
      const res = await fetch('/api/jarvis/bootstrap', { headers });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Could not load Jarvis session state.');
        return;
      }
      if (data.persona) setPersona(data.persona);
      if (Array.isArray(data.sessions)) setSessions(data.sessions);
      if (data.activeSession) setActiveSession(data.activeSession);
      if (Array.isArray(data.memories)) setMemories(data.memories);
      if (data.indexStats) setIndexStats(data.indexStats);
      if (data.freeTierGemini) setQuotaInfo(data.freeTierGemini);
      if (data.caller?.googleVerified && data.caller?.email) {
        setGoogleEmail(data.caller.email);
      } else if (data.persona?.googleEmail) {
        setGoogleEmail(data.persona.googleEmail);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to connect to Jarvis backend.');
    }
  }, [buildAuthHeaders]);

  useEffect(() => {
    const unsub = subscribeGoogleIdentity(async (user) => {
      if (user) {
        setGoogleEmail(user.email || null);
        const token = await user.getIdToken().catch(() => null);
        if (token) googleIdTokenRef.current = token;
      }
    });
    return unsub;
  }, []);

  // Hydrate lightweight SQL persona & active session on mount and when opening the Agent screen
  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (activeView === 'jarvis-agent') {
      void loadBootstrap();
    }
  }, [activeView, loadBootstrap]);

  const stopCurrentSpeech = useCallback(() => {
    if (activeBufferSourceRef.current) {
      try {
        activeBufferSourceRef.current.onended = null;
        activeBufferSourceRef.current.stop();
      } catch {
        // ignore already stopped source
      }
      activeBufferSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const ensurePlaybackAudioGraph = useCallback((): {
    ctx: AudioContext;
    analyser: AnalyserNode;
  } => {
    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      playbackCtxRef.current = new AudioContext({ sampleRate: 24000 });
    }
    const ctx = playbackCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (!analyserRef.current || analyserRef.current.context !== ctx) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      analyser.connect(ctx.destination);
      analyserRef.current = analyser;
    }
    return { ctx, analyser: analyserRef.current };
  }, []);

  const speakReplyWithVisualizer = useCallback(
    async (text: string, voiceName: JarvisVoiceName) => {
      if (!voiceEnabled || !text.trim()) {
        setOrbMode('idle');
        return;
      }
      stopCurrentSpeech();
      setOrbMode('speaking');

      try {
        const headers = await buildAuthHeaders();
        const res = await fetch('/api/jarvis/tts', {
          method: 'POST',
          headers,
          body: JSON.stringify({ text, voiceName }),
        });
        if (res.ok) {
          const data = (await res.json()) as { wavBase64?: string };
          if (data.wavBase64) {
            const binary = atob(data.wavBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
              bytes[i] = binary.charCodeAt(i);
            }
            const { ctx, analyser } = ensurePlaybackAudioGraph();
            const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
            const src = ctx.createBufferSource();
            src.buffer = decoded;
            src.connect(analyser);
            activeBufferSourceRef.current = src;
            src.onended = () => {
              if (activeBufferSourceRef.current === src) {
                activeBufferSourceRef.current = null;
              }
              setOrbMode('idle');
            };
            src.start(0);
            return;
          }
        }
      } catch {
        // Fall back to SpeechSynthesis if Web Audio autoplay is restricted
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(text.replace(/[*#`_~]+/g, ''));
        utter.rate = 1.02;
        utter.onend = () => setOrbMode('idle');
        utter.onerror = () => setOrbMode('idle');
        window.speechSynthesis.speak(utter);
      } else {
        setOrbMode('idle');
      }
    },
    [buildAuthHeaders, ensurePlaybackAudioGraph, stopCurrentSpeech, voiceEnabled]
  );

  const showTransientAmbientBubble = useCallback((text: string) => {
    setAmbientCommentBubble(text);
    if (ambientBubbleClearTimerRef.current !== null) {
      window.clearTimeout(ambientBubbleClearTimerRef.current);
    }
    ambientBubbleClearTimerRef.current = window.setTimeout(() => {
      setAmbientCommentBubble(null);
      ambientBubbleClearTimerRef.current = null;
    }, 6800);
  }, []);

  const dismissAmbientComment = useCallback(() => {
    if (ambientBubbleClearTimerRef.current !== null) {
      window.clearTimeout(ambientBubbleClearTimerRef.current);
      ambientBubbleClearTimerRef.current = null;
    }
    setAmbientCommentBubble(null);
  }, []);

  // Watch live Daytime/Nighttime & Aero Glass toggles and proactively comment when user changes them
  useEffect(() => {
    const prev = prevAppearanceRef.current;
    const event = detectReactiveAppearanceChange(
      prev,
      { darkMode, aeroGlassMode },
      persona.userName || 'Owner'
    );
    prevAppearanceRef.current = { darkMode, aeroGlassMode };
    if (!event) return;

    const uiRecord: JarvisUiEventRecord = {
      kind: event.eventType === 'glass_changed' ? 'glass' : 'theme',
      summary: event.humanSummary,
      atIso: new Date().toISOString(),
    };
    setRecentUiEvents((prevList) => [...prevList.slice(-9), uiRecord]);

    // Keep live WS session synchronized with latest visual state if connected
    if (liveWsRef.current && liveWsRef.current.readyState === WebSocket.OPEN) {
      liveWsRef.current.send(
        JSON.stringify({
          type: 'update_context',
          workspaceEntities: workspaceEntitiesRef.current,
          environmentTelemetry: {
            ...environmentTelemetryRef.current,
            themeMode: event.themeMode,
            aeroGlassEnabled: event.aeroGlassEnabled,
            aeroVariant: event.aeroVariant,
            recentUiEvents: [...environmentTelemetryRef.current.recentUiEvents.slice(-9), uiRecord],
          },
        })
      );
    }

    // Skip autonomous reaction if Jarvis himself just triggered the UI toggle or if user disabled ambient reactions
    if (
      !ambientReactionsEnabled ||
      Date.now() < suppressSelfAppearanceUntilRef.current ||
      sendingTurn ||
      isRecordingStt ||
      liveConnected
    ) {
      return;
    }

    let cancelled = false;
    const debounceTimer = window.setTimeout(async () => {
      if (cancelled) return;
      try {
        const headers = await buildAuthHeaders();
        const res = await fetch('/api/jarvis/react-event', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sessionId: activeSession?.id,
            eventType: event.eventType,
            humanSummary: event.humanSummary,
            fallbackComment: event.fallbackComment,
            activeView,
            environmentTelemetry: {
              ...environmentTelemetryRef.current,
              themeMode: event.themeMode,
              aeroGlassEnabled: event.aeroGlassEnabled,
              aeroVariant: event.aeroVariant,
            },
          }),
        });
        if (cancelled) return;
        const data = (await res.json()) as {
          ok?: boolean;
          throttled?: boolean;
          comment?: string;
          voiceName?: JarvisVoiceName;
        };
        const spokenComment = (data.comment || event.fallbackComment).trim();
        if (spokenComment) {
          showTransientAmbientBubble(spokenComment);
          if (!data.throttled) {
            void speakReplyWithVisualizer(
              spokenComment,
              data.voiceName || persona.voiceName || 'Charon'
            );
          }
        }
      } catch {
        if (!cancelled) {
          showTransientAmbientBubble(event.fallbackComment);
        }
      }
    }, 950);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
    };
  }, [
    activeSession?.id,
    activeView,
    aeroGlassMode,
    ambientReactionsEnabled,
    buildAuthHeaders,
    darkMode,
    isRecordingStt,
    liveConnected,
    persona.userName,
    persona.voiceName,
    sendingTurn,
    showTransientAmbientBubble,
    speakReplyWithVisualizer,
  ]);

  const submitMessageTurn = useCallback(
    async (rawMessage: string, modality: 'text' | 'voice' = 'text'): Promise<boolean> => {
      const clean = rawMessage.trim();
      if (!clean || sendingTurn) return false;
      setSendingTurn(true);
      setErrorBanner(null);
      dismissAmbientComment();
      setOrbMode('thinking');

      try {
        const headers = await buildAuthHeaders();
        const res = await fetch('/api/jarvis/turn', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sessionId: activeSession?.id,
            message: clean,
            modality,
            activeView,
            activePageId,
            environmentTelemetry: environmentTelemetryRef.current,
            privateVaultTitles: privateVaultTitlesRef.current,
            workspaceEntities: workspaceEntitiesRef.current,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorBanner(data.error || 'Jarvis turn failed.');
          setOrbMode('idle');
          return false;
        }

        if (data.persona) setPersona(data.persona);
        if (data.session) {
          setActiveSession(data.session);
          setSessions((prev) => {
            const summary: JarvisSessionSummary = {
              id: data.session.id,
              title: data.session.title,
              tokenEstimate: data.session.tokenEstimate,
              tokenBudget: data.session.tokenBudget,
              compactionCount: data.session.compactionCount,
              activeProjectId: data.session.activeProjectId,
              updatedAt: data.session.updatedAt,
            };
            const filtered = prev.filter((s) => s.id !== summary.id);
            return [summary, ...filtered];
          });
        }
        if (Array.isArray(data.memories)) {
          setMemories(data.memories);
        }
        if (data.tokenBreakdown) {
          setLastTokenBreakdown(data.tokenBreakdown);
        }
        if (Array.isArray(data.clientActions) && data.clientActions.length > 0) {
          const actions = data.clientActions as JarvisClientAction[];
          if (
            actions.some(
              (a) => a.type === 'set_ui_preferences' && (a.theme || a.aeroGlass)
            )
          ) {
            suppressSelfAppearanceUntilRef.current = Date.now() + 2200;
          }
          onExecuteActionsRef.current(actions);
        }

        setSendingTurn(false);
        if (data.reply) {
          void speakReplyWithVisualizer(
            data.reply,
            (data.persona?.voiceName as JarvisVoiceName) || persona.voiceName
          );
        } else {
          setOrbMode('idle');
        }
        return true;
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Network error contacting Jarvis.');
        setOrbMode('idle');
        return false;
      } finally {
        setSendingTurn(false);
      }
    },
    [
      activePageId,
      activeSession?.id,
      activeView,
      buildAuthHeaders,
      dismissAmbientComment,
      persona.voiceName,
      sendingTurn,
      speakReplyWithVisualizer,
    ]
  );

  const toggleSttRecording = useCallback(async () => {
    if (isRecordingStt) {
      mediaRecorderRef.current?.stop();
      setIsRecordingStt(false);
      return;
    }

    stopCurrentSpeech();
    setErrorBanner(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const { ctx } = ensurePlaybackAudioGraph();
      const micSource = ctx.createMediaStreamSource(stream);
      const micAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 128;
      micSource.connect(micAnalyser);
      analyserRef.current = micAnalyser;

      const chunks: BlobPart[] = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        micStreamRef.current = null;
        analyserRef.current = null;

        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 200) {
          setOrbMode('idle');
          return;
        }
        setOrbMode('thinking');
        const arrayBuf = await blob.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i += 1) {
          binary += String.fromCharCode(bytes[i]);
        }
        const audioBase64 = btoa(binary);

        try {
          const headers = await buildAuthHeaders();
          const sttRes = await fetch('/api/jarvis/stt', {
            method: 'POST',
            headers,
            body: JSON.stringify({ audioBase64, mimeType: 'audio/webm' }),
          });
          const sttData = await sttRes.json();
          if (!sttRes.ok) {
            setErrorBanner(sttData.error || 'Speech transcription failed.');
            setOrbMode('idle');
            return;
          }
          const transcript = String(sttData.transcript || '').trim();
          if (transcript) {
            await submitMessageTurn(transcript, 'voice');
          } else {
            setOrbMode('idle');
          }
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Transcription request failed.');
          setOrbMode('idle');
        }
      };

      recorder.start();
      setIsRecordingStt(true);
      setOrbMode('listening');
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}`
          : 'Microphone permission was denied.'
      );
      setOrbMode('idle');
    }
  }, [buildAuthHeaders, ensurePlaybackAudioGraph, isRecordingStt, stopCurrentSpeech, submitMessageTurn]);

  const stopLiveVoiceSession = useCallback(() => {
    if (liveWsRef.current) {
      try {
        liveWsRef.current.close();
      } catch {
        // ignore
      }
      liveWsRef.current = null;
    }
    if (liveInputCtxRef.current) {
      void liveInputCtxRef.current.close().catch(() => {});
      liveInputCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setLiveConnected(false);
    setLiveTranscriptPreview('');
    setOrbMode('idle');
  }, []);

  const toggleLiveVoiceSession = useCallback(async () => {
    if (liveConnected) {
      stopLiveVoiceSession();
      return;
    }

    stopCurrentSpeech();
    setErrorBanner(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      liveInputCtxRef.current = inputCtx;
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      source.connect(processor);
      processor.connect(inputCtx.destination);

      const { ctx: outCtx, analyser } = ensurePlaybackAudioGraph();
      liveNextStartTimeRef.current = outCtx.currentTime;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/jarvis-live`);
      liveWsRef.current = ws;

      ws.onopen = () => {
        setLiveConnected(true);
        setOrbMode('listening');
        ws.send(
          JSON.stringify({
            type: 'init_context',
            sessionId: activeSession?.id,
            workspaceEntities: workspaceEntitiesRef.current,
            environmentTelemetry: environmentTelemetryRef.current,
          })
        );
      };

      processor.onaudioprocess = (ev) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const pcmBase64 = float32ToPcm16Base64(ev.inputBuffer.getChannelData(0));
        ws.send(JSON.stringify({ type: 'audio', audio: pcmBase64 }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as Record<string, unknown>;
          if (msg.type === 'audio' && typeof msg.audio === 'string') {
            setOrbMode('speaking');
            const samples = pcm16Base64ToFloat32(msg.audio);
            const buffer = outCtx.createBuffer(1, samples.length, 24000);
            buffer.getChannelData(0).set(samples);
            const node = outCtx.createBufferSource();
            node.buffer = buffer;
            node.connect(analyser);
            const startAt = Math.max(outCtx.currentTime, liveNextStartTimeRef.current);
            node.start(startAt);
            liveNextStartTimeRef.current = startAt + buffer.duration;
            node.onended = () => {
              if (outCtx.currentTime >= liveNextStartTimeRef.current - 0.05) {
                setOrbMode('listening');
              }
            };
          } else if (msg.type === 'interrupted') {
            liveNextStartTimeRef.current = outCtx.currentTime;
            setOrbMode('listening');
          } else if (
            (msg.type === 'input_transcript' || msg.type === 'output_transcript') &&
            typeof msg.text === 'string'
          ) {
            setLiveTranscriptPreview((prev) => `${prev}${msg.text}`.slice(-220));
          } else if (msg.type === 'client_action' && msg.action) {
            onExecuteActionsRef.current([msg.action as JarvisClientAction]);
          } else if (msg.type === 'turn_persisted') {
            setLiveTranscriptPreview('');
            void loadBootstrap();
          } else if (msg.type === 'error' && typeof msg.error === 'string') {
            setErrorBanner(msg.error);
          }
        } catch {
          // ignore malformed WS frame
        }
      };

      ws.onclose = () => {
        stopLiveVoiceSession();
      };
    } catch (err) {
      stopLiveVoiceSession();
      setErrorBanner(
        err instanceof Error
          ? `Could not start live audio stream: ${err.message}`
          : 'Live audio stream failed.'
      );
    }
  }, [
    activeSession?.id,
    ensurePlaybackAudioGraph,
    liveConnected,
    loadBootstrap,
    stopCurrentSpeech,
    stopLiveVoiceSession,
  ]);

  useEffect(() => {
    return () => {
      stopLiveVoiceSession();
      stopCurrentSpeech();
    };
  }, [stopCurrentSpeech, stopLiveVoiceSession]);

  /**
   * Direct single-click action on the ambient Holographic Energy Orb:
   * - If speaking -> interrupt speech immediately so user can talk or work
   * - If live voice active -> end live stream
   * - Otherwise -> start/stop Push-to-Talk speech turn (`gemini-3.5-transcribe` -> Jarvis -> TTS)
   */
  const handleOrbPrimaryClick = useCallback(() => {
    if (orbMode === 'speaking' && !liveConnected) {
      stopCurrentSpeech();
      setOrbMode('idle');
      return;
    }
    if (liveConnected) {
      stopLiveVoiceSession();
      return;
    }
    void toggleSttRecording();
  }, [liveConnected, orbMode, stopCurrentSpeech, stopLiveVoiceSession, toggleSttRecording]);

  const handleGoogleLogin = useCallback(async () => {
    setGoogleSigningIn(true);
    setErrorBanner(null);
    try {
      const { user, idToken } = await signInWithGoogleAccount();
      googleIdTokenRef.current = idToken;
      setGoogleEmail(user.email || null);
      const res = await fetch('/api/jarvis/google-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Google verification failed.');
        return;
      }
      if (data.persona) setPersona(data.persona);
      if (data.freeTierGemini) {
        setQuotaInfo({
          configured: Boolean(data.freeTierGemini.enabled),
          remainingDailyTokens: data.freeTierGemini.remainingDailyTokens,
          dailyLimit: data.freeTierGemini.dailyLimit,
        });
      }
      await loadBootstrap();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    } finally {
      setGoogleSigningIn(false);
    }
  }, [loadBootstrap]);

  const handleGoogleSignOut = useCallback(async () => {
    googleIdTokenRef.current = null;
    setGoogleEmail(null);
    await signOutGoogleWorkspace();
  }, []);

  const handleCreateSession = useCallback(async () => {
    setErrorBanner(null);
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/jarvis/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (res.ok && data.session) {
      setActiveSession(data.session);
      setSessions((prev) => [
        {
          id: data.session.id,
          title: data.session.title,
          tokenEstimate: data.session.tokenEstimate,
          tokenBudget: data.session.tokenBudget,
          compactionCount: data.session.compactionCount,
          activeProjectId: data.session.activeProjectId,
          updatedAt: data.session.updatedAt,
        },
        ...prev,
      ]);
    }
  }, [buildAuthHeaders]);

  const handleSwitchSession = useCallback(
    async (sessionId: string) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/jarvis/sessions/${encodeURIComponent(sessionId)}`, { headers });
      const data = await res.json();
      if (res.ok && data.session) {
        setActiveSession(data.session);
      }
    },
    [buildAuthHeaders]
  );

  const handleCompactNow = useCallback(async () => {
    if (!activeSession || compacting) return;
    setCompacting(true);
    setErrorBanner(null);
    try {
      const headers = await buildAuthHeaders();
      const res = await fetch(
        `/api/jarvis/sessions/${encodeURIComponent(activeSession.id)}/compact`,
        {
          method: 'POST',
          headers,
        }
      );
      const data = await res.json();
      if (res.ok && data.session) {
        setActiveSession(data.session);
      } else if (!res.ok) {
        setErrorBanner(data.error || 'Could not compact session.');
      }
    } finally {
      setCompacting(false);
    }
  }, [activeSession, buildAuthHeaders, compacting]);

  const handleSyncRagIndex = useCallback(async () => {
    if (reindexing) return;
    setReindexing(true);
    try {
      const headers = await buildAuthHeaders();
      const res = await fetch('/api/jarvis/index-sync', { method: 'POST', headers });
      const data = await res.json();
      if (res.ok) {
        setIndexStats((prev) => ({
          ...prev,
          totalStoredChunks: data.totalStoredChunks ?? prev.totalStoredChunks,
        }));
      }
    } finally {
      setReindexing(false);
    }
  }, [buildAuthHeaders, reindexing]);

  const handleSavePersonaPatch = useCallback(
    async (patch: Partial<JarvisPersonaState>) => {
      const headers = await buildAuthHeaders();
      const res = await fetch('/api/jarvis/persona', {
        method: 'PUT',
        headers,
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data.persona) {
        setPersona(data.persona);
        await loadBootstrap();
      }
    },
    [buildAuthHeaders, loadBootstrap]
  );

  const handleAddMemory = useCallback(
    async (input: {
      category: JarvisMemoryRecord['category'];
      memoryKey: string;
      content: string;
    }) => {
      if (!input.memoryKey.trim() || !input.content.trim()) return false;
      const headers = await buildAuthHeaders();
      const res = await fetch('/api/jarvis/memories', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          category: input.category,
          memoryKey: input.memoryKey.trim(),
          content: input.content.trim(),
          importance: 4,
          pinned: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.memory) {
        await loadBootstrap();
        return true;
      }
      return false;
    },
    [buildAuthHeaders, loadBootstrap]
  );

  const handleDeleteMemory = useCallback(
    async (id: string) => {
      const headers = await buildAuthHeaders();
      await fetch(`/api/jarvis/memories/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
      setMemories((prev) => prev.filter((m) => m.id !== id));
    },
    [buildAuthHeaders]
  );

  const toggleVoiceMute = useCallback(() => {
    setVoiceEnabled((prev) => {
      if (prev) {
        stopCurrentSpeech();
        if (!liveConnected && !isRecordingStt) setOrbMode('idle');
      }
      return !prev;
    });
  }, [isRecordingStt, liveConnected, stopCurrentSpeech]);

  const toggleAmbientReactions = useCallback(() => {
    setAmbientReactionsEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AMBIENT_REACTIONS_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      if (!next) dismissAmbientComment();
      return next;
    });
  }, [dismissAmbientComment]);

  return {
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
    ambientCommentBubble,
    environmentTelemetry: environmentTelemetryRef.current,
    sendingTurn,
    isRecordingStt,
    liveConnected,
    liveTranscriptPreview,
    errorBanner,
    setErrorBanner,
    compacting,
    reindexing,
    analyserRef,
    submitMessageTurn,
    toggleSttRecording,
    toggleLiveVoiceSession,
    stopLiveVoiceSession,
    stopCurrentSpeech,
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
    dismissAmbientComment,
  };
}

export type JarvisRuntimeController = ReturnType<typeof useJarvisRuntime>;
