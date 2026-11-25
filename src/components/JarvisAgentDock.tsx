import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  X,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { JarvisMatrixAvatar, type JarvisAvatarMode } from './JarvisMatrixAvatar';
import {
  getGoogleAuthIdToken,
  signInWithGoogleAccount,
  signOutGoogleWorkspace,
  subscribeGoogleIdentity,
} from '../lib/googleDriveAuth';
import {
  JARVIS_VOICE_OPTIONS,
  type JarvisCitation,
  type JarvisClientAction,
  type JarvisCompactionRecord,
  type JarvisMemoryRecord,
  type JarvisPersonaState,
  type JarvisTurnRecord,
  type JarvisVoiceName,
  type JarvisWorkspaceEntityDigest,
} from '../lib/jarvisHarness';

interface SessionListItem {
  id: string;
  title: string;
  tokenEstimate: number;
  tokenBudget: number;
  compactionCount: number;
  activeProjectId: string | null;
  updatedAt: string;
}

interface SessionDetailState {
  id: string;
  title: string;
  tokenEstimate: number;
  tokenBudget: number;
  compactionCount: number;
  turns: JarvisTurnRecord[];
  compactions: JarvisCompactionRecord[];
}

interface JarvisAgentDockProps {
  isOpen: boolean;
  darkMode: boolean;
  activeView: string;
  activePageId: string | null;
  workspaceEntities: JarvisWorkspaceEntityDigest[];
  onClose: () => void;
  onExecuteClientActions: (actions: JarvisClientAction[]) => void;
}

type DockTab = 'chat' | 'memory' | 'context';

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

export function JarvisAgentDock({
  isOpen,
  darkMode,
  activeView,
  activePageId,
  workspaceEntities,
  onClose,
  onExecuteClientActions,
}: JarvisAgentDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('chat');
  const [persona, setPersona] = useState<JarvisPersonaState>({
    agentName: 'Jarvis',
    isNamedByUser: false,
    userName: 'Riley',
    voiceName: 'Charon',
    personaPrompt: 'Calm, sharp executive engineering partner inside Folio.',
    googleEmail: null,
  });
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleSigningIn, setGoogleSigningIn] = useState(false);

  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [activeSession, setActiveSession] = useState<SessionDetailState | null>(null);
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
  const [lastTokenBreakdown, setLastTokenBreakdown] = useState<{
    identityTokens: number;
    memoryTokens: number;
    workspaceTokens: number;
    ragTokens: number;
    compactionTokens: number;
    recentTurnsTokens: number;
    totalTokens: number;
    budgetTokens: number;
    utilizationPct: number;
  } | null>(null);

  const [avatarMode, setAvatarMode] = useState<JarvisAvatarMode>('idle');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [inputDraft, setInputDraft] = useState('');
  const [sendingTurn, setSendingTurn] = useState(false);
  const [isRecordingStt, setIsRecordingStt] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveTranscriptPreview, setLiveTranscriptPreview] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Memory form state
  const [newMemKey, setNewMemKey] = useState('');
  const [newMemContent, setNewMemContent] = useState('');
  const [newMemCategory, setNewMemCategory] = useState<JarvisMemoryRecord['category']>('preference');
  const [compacting, setCompacting] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  // Strict in-memory Google ID token & audio refs (never written to localStorage)
  const googleIdTokenRef = useRef<string | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const currentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveNextStartTimeRef = useRef<number>(0);
  const workspaceEntitiesRef = useRef(workspaceEntities);
  workspaceEntitiesRef.current = workspaceEntities;
  const onExecuteActionsRef = useRef(onExecuteClientActions);
  onExecuteActionsRef.current = onExecuteClientActions;
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (isOpen) {
      void loadBootstrap();
    }
  }, [isOpen, loadBootstrap]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.turns.length, liveTranscriptPreview]);

  const stopCurrentSpeech = useCallback(() => {
    if (currentAudioElRef.current) {
      currentAudioElRef.current.pause();
      currentAudioElRef.current = null;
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
    if (!analyserRef.current) {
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
        setAvatarMode('idle');
        return;
      }
      stopCurrentSpeech();
      setAvatarMode('speaking');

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
            src.onended = () => {
              setAvatarMode('idle');
            };
            src.start(0);
            return;
          }
        }
      } catch {
        // Fall through to browser speechSynthesis fallback if audio context is blocked
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(text.replace(/[*#`_~]+/g, ''));
        utter.rate = 1.02;
        utter.onend = () => setAvatarMode('idle');
        utter.onerror = () => setAvatarMode('idle');
        window.speechSynthesis.speak(utter);
      } else {
        setAvatarMode('idle');
      }
    },
    [buildAuthHeaders, ensurePlaybackAudioGraph, stopCurrentSpeech, voiceEnabled]
  );

  const submitMessageTurn = useCallback(
    async (rawMessage: string, modality: 'text' | 'voice' = 'text') => {
      const clean = rawMessage.trim();
      if (!clean || sendingTurn) return;
      setSendingTurn(true);
      setErrorBanner(null);
      setAvatarMode('thinking');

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
            workspaceEntities: workspaceEntitiesRef.current,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (modality === 'text') setInputDraft(clean);
          setErrorBanner(data.error || 'Jarvis turn failed.');
          setAvatarMode('idle');
          return;
        }

        if (data.persona) setPersona(data.persona);
        if (data.session) {
          setActiveSession(data.session);
          setSessions((prev) => {
            const summary: SessionListItem = {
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
          onExecuteActionsRef.current(data.clientActions as JarvisClientAction[]);
        }

        setSendingTurn(false);
        if (data.reply) {
          void speakReplyWithVisualizer(
            data.reply,
            (data.persona?.voiceName as JarvisVoiceName) || persona.voiceName
          );
        } else {
          setAvatarMode('idle');
        }
      } catch (err) {
        if (modality === 'text') setInputDraft(clean);
        setErrorBanner(err instanceof Error ? err.message : 'Network error contacting Jarvis.');
        setAvatarMode('idle');
      } finally {
        setSendingTurn(false);
      }
    },
    [
      activePageId,
      activeSession?.id,
      activeView,
      buildAuthHeaders,
      persona.voiceName,
      sendingTurn,
      speakReplyWithVisualizer,
    ]
  );

  // Push-to-Talk / Click-to-Record STT (`gemini-3.5-transcribe`)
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
          setAvatarMode('idle');
          return;
        }
        setAvatarMode('thinking');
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
            setAvatarMode('idle');
            return;
          }
          const transcript = String(sttData.transcript || '').trim();
          if (transcript) {
            await submitMessageTurn(transcript, 'voice');
          } else {
            setAvatarMode('idle');
          }
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Transcription request failed.');
          setAvatarMode('idle');
        }
      };

      recorder.start();
      setIsRecordingStt(true);
      setAvatarMode('listening');
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}`
          : 'Microphone permission was denied.'
      );
      setAvatarMode('idle');
    }
  }, [buildAuthHeaders, ensurePlaybackAudioGraph, isRecordingStt, stopCurrentSpeech, submitMessageTurn]);

  // Real-time Bidirectional Live Voice WebSocket (`/ws/jarvis-live` -> `gemini-3.8-live`)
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
    setAvatarMode('idle');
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
        setAvatarMode('listening');
        ws.send(
          JSON.stringify({
            type: 'init_context',
            sessionId: activeSession?.id,
            workspaceEntities: workspaceEntitiesRef.current,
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
            setAvatarMode('speaking');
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
                setAvatarMode('listening');
              }
            };
          } else if (msg.type === 'interrupted') {
            liveNextStartTimeRef.current = outCtx.currentTime;
            setAvatarMode('listening');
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

  const handleGoogleLogin = async () => {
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
  };

  const handleGoogleSignOut = async () => {
    googleIdTokenRef.current = null;
    setGoogleEmail(null);
    await signOutGoogleWorkspace();
  };

  const handleCreateSession = async () => {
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
  };

  const handleSwitchSession = async (sessionId: string) => {
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/jarvis/sessions/${encodeURIComponent(sessionId)}`, { headers });
    const data = await res.json();
    if (res.ok && data.session) {
      setActiveSession(data.session);
    }
  };

  const handleCompactNow = async () => {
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
  };

  const handleSyncRagIndex = async () => {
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
  };

  const handleSavePersonaPatch = async (patch: Partial<JarvisPersonaState>) => {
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
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemKey.trim() || !newMemContent.trim()) return;
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/jarvis/memories', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        category: newMemCategory,
        memoryKey: newMemKey.trim(),
        content: newMemContent.trim(),
        importance: 4,
        pinned: true,
      }),
    });
    const data = await res.json();
    if (res.ok && data.memory) {
      setNewMemKey('');
      setNewMemContent('');
      await loadBootstrap();
    }
  };

  const handleDeleteMemory = async (id: string) => {
    const headers = await buildAuthHeaders();
    await fetch(`/api/jarvis/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  const uncompactedTurns = useMemo(
    () => (activeSession?.turns ?? []).filter((t) => !t.compactedInId),
    [activeSession?.turns]
  );

  if (!isOpen) return null;

  return (
    <aside
      data-testid="jarvis-agent-dock"
      aria-label={`${persona.agentName} voice and workspace agent`}
      className="folio-aero-peek flex h-full w-full shrink-0 flex-col border-l border-black/[0.08] bg-[#FBFBF9] text-[#2F2E2B] sm:w-[380px] dark:border-white/[0.09] dark:bg-[#181918] dark:text-[#EAE9E5]"
    >
      {/* 1. Top Dock Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-3 dark:border-white/[0.08]">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span
            data-testid="jarvis-header-name"
            className="truncate font-semibold text-[#1F1F1D] dark:text-[#F4F4F2]"
          >
            {persona.agentName}
          </span>
          <span aria-hidden="true" className="text-[#8E8D89]">
            ·
          </span>
          <span className="truncate font-mono text-[11px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
            {activeSession?.tokenEstimate ?? 0} / {activeSession?.tokenBudget ?? 12000} tok
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="jarvis-voice-mute-btn"
            onClick={() => {
              setVoiceEnabled((prev) => {
                if (prev) stopCurrentSpeech();
                return !prev;
              });
            }}
            aria-label={voiceEnabled ? 'Mute spoken voice' : 'Unmute spoken voice'}
            title={voiceEnabled ? 'Spoken voice enabled' : 'Spoken voice muted'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#6F6E69] transition-colors hover:bg-black/[0.05] hover:text-[#1F1F1D] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            data-testid="jarvis-close-btn"
            onClick={onClose}
            aria-label="Close voice agent panel"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#6F6E69] transition-colors hover:bg-black/[0.05] hover:text-[#1F1F1D] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 2. Dissolved-Data Digital Face + Symmetric 24-Bar Equalizer */}
      <JarvisMatrixAvatar
        mode={avatarMode}
        agentName={persona.agentName}
        voiceName={persona.voiceName}
        analyserRef={analyserRef}
        darkMode={darkMode}
      />

      {/* 3. Google Account Sign-In & Free-Tier Gemini Strip */}
      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-black/[0.02] px-3 py-2 text-[11.5px] dark:border-white/[0.07] dark:bg-white/[0.02]">
        {googleEmail ? (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="truncate text-[#4D4C47] dark:text-[#C8C7C2]">
              {googleEmail} · Free Gemini
            </span>
            <button
              type="button"
              onClick={handleGoogleSignOut}
              className="shrink-0 text-[11px] font-medium text-[#787774] underline-offset-2 hover:underline dark:text-[#9B9A97]"
            >
              Sign out
            </button>
          </div>
        ) : (
          <div className="flex w-full items-center justify-between gap-2">
            <span className="truncate text-[#6F6E69] dark:text-[#9B9A97]">
              Free Gemini ({Math.round(quotaInfo.remainingDailyTokens / 1000)}k tok left)
            </span>
            <GoogleSignInButton
              compact
              disabled={googleSigningIn}
              label={googleSigningIn ? 'Signing in...' : 'Sign in with Google'}
              testId="jarvis-google-signin-btn"
              onClick={handleGoogleLogin}
            />
          </div>
        )}
      </div>

      {/* 4. Segmented Harness View Switcher + Session Controls */}
      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-3 py-2 dark:border-white/[0.07]">
        <div
          role="tablist"
          aria-label="Agent harness views"
          className="grid flex-1 grid-cols-3 gap-1 rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.06]"
        >
          {(
            [
              { id: 'chat', label: 'Session' },
              { id: 'memory', label: `Memory (${memories.length})` },
              { id: 'context', label: 'RAG & Context' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-testid={`jarvis-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-md px-2 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-[#1F1F1D] shadow-2xs dark:bg-[#2B2C2B] dark:text-white'
                  : 'text-[#6F6E69] hover:text-[#1F1F1D] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          data-testid="jarvis-error-banner"
          className="mx-3 mt-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-700 dark:text-red-300"
        >
          {errorBanner}
        </div>
      )}

      {/* TAB 1: CONVERSATION & SESSION HARNESS */}
      {activeTab === 'chat' && (
        <>
          <div className="flex items-center gap-1.5 border-b border-black/[0.05] px-3 py-1.5 dark:border-white/[0.06]">
            <label htmlFor="jarvis-session-select" className="sr-only">
              Active session
            </label>
            <select
              id="jarvis-session-select"
              data-testid="jarvis-session-select"
              value={activeSession?.id || ''}
              onChange={(e) => void handleSwitchSession(e.target.value)}
              className="h-7 min-w-0 flex-1 truncate rounded-md border border-black/[0.1] bg-white px-2 text-[12px] text-[#2F2E2B] outline-none focus:border-emerald-600 dark:border-white/[0.12] dark:bg-[#222322] dark:text-[#EAE9E5]"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid="jarvis-new-session-btn"
              onClick={() => void handleCreateSession()}
              aria-label="New session"
              title="Start new session (cross-session SQL memory persists)"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] font-medium whitespace-nowrap text-[#2F2E2B] transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#222322] dark:text-[#EAE9E5] dark:hover:bg-white/[0.06]"
            >
              <Plus className="h-3 w-3" />
              <span>New</span>
            </button>
          </div>

          <div
            data-testid="jarvis-turn-list"
            className="flex-1 space-y-3 overflow-y-auto px-3 py-3 text-[13px]"
          >
            {activeSession && activeSession.compactions.length > 0 && (
              <div
                data-testid="jarvis-compaction-banner"
                className="rounded-lg border border-black/[0.07] bg-black/[0.025] p-2.5 text-[11.5px] text-[#5A5852] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#B4B3AE]"
              >
                <div className="font-semibold text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Compacted Context ({activeSession.compactionCount} checkpoint
                  {activeSession.compactionCount === 1 ? '' : 's'})
                </div>
                <p className="mt-1 line-clamp-3 leading-relaxed">
                  {activeSession.compactions[0].summaryMarkdown
                    .replace(/^### Compacted Session Context\s*/i, '')
                    .trim()}
                </p>
              </div>
            )}

            {uncompactedTurns.length === 0 && (
              <div className="space-y-2 py-4 text-[12.5px] leading-relaxed text-[#6F6E69] dark:text-[#9B9A97]">
                <p className="font-medium text-[#2F2E2B] dark:text-[#EAE9E5]">
                  Talk or type to {persona.agentName}, {persona.userName}.
                </p>
                <p>
                  Try saying: &ldquo;What&rsquo;s your name?&rdquo;, &ldquo;Your name is Jarvis&rdquo;,
                  or &ldquo;Today I want to work on the Folio Live Rollout project.&rdquo;
                </p>
              </div>
            )}

            {uncompactedTurns.map((turn) => (
              <div
                key={turn.id}
                data-testid={`jarvis-turn-${turn.role}`}
                className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-3 py-2 leading-relaxed ${
                    turn.role === 'user'
                      ? 'bg-[#2F2E2B] text-white dark:bg-[#EAE9E5] dark:text-[#181918]'
                      : 'border border-black/[0.07] bg-white text-[#2F2E2B] dark:border-white/[0.09] dark:bg-[#222322] dark:text-[#EAE9E5]'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{turn.content}</div>

                  {turn.toolCalls.length > 0 && (
                    <div className="mt-2 space-y-1 border-t border-black/[0.07] pt-1.5 text-[11px] text-[#5A5852] dark:border-white/[0.08] dark:text-[#A8A7A2]">
                      {turn.toolCalls.map((tc, i) => (
                        <div key={i} data-testid="jarvis-executed-action" className="font-mono">
                          Executed: {tc.type}
                          {tc.title ? ` -> ${tc.title}` : tc.agentName ? ` -> ${tc.agentName}` : ''}
                        </div>
                      ))}
                    </div>
                  )}

                  {turn.citations.length > 0 && (
                    <div className="mt-1.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                      Context: {turn.citations.map((c: JarvisCitation) => c.title).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {liveTranscriptPreview && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[12px] text-emerald-800 dark:text-emerald-200">
                {liveTranscriptPreview}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Voice + Text Composer */}
          <div className="border-t border-black/[0.07] p-3 dark:border-white/[0.08]">
            <div className="mb-2 flex items-center gap-1.5">
              <button
                type="button"
                data-testid="jarvis-stt-mic-btn"
                onClick={() => void toggleSttRecording()}
                disabled={liveConnected || sendingTurn}
                className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                  isRecordingStt
                    ? 'border-sky-500 bg-sky-500 text-white'
                    : 'border-black/[0.12] bg-white text-[#2F2E2B] hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#222322] dark:text-[#EAE9E5] dark:hover:bg-white/[0.06]'
                }`}
              >
                {isRecordingStt ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{isRecordingStt ? 'Stop & Send' : 'Speak Turn'}</span>
              </button>

              <button
                type="button"
                data-testid="jarvis-live-stream-btn"
                onClick={() => void toggleLiveVoiceSession()}
                disabled={isRecordingStt}
                className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                  liveConnected
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-black/[0.12] bg-white text-[#2F2E2B] hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#222322] dark:text-[#EAE9E5] dark:hover:bg-white/[0.06]'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>{liveConnected ? 'End Live Voice' : 'Live Voice'}</span>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const msg = inputDraft;
                setInputDraft('');
                void submitMessageTurn(msg, 'text');
              }}
              className="flex items-center gap-1.5"
            >
              <label htmlFor="jarvis-chat-input" className="sr-only">
                Message {persona.agentName}
              </label>
              <input
                id="jarvis-chat-input"
                data-testid="jarvis-chat-input"
                type="text"
                value={inputDraft}
                onChange={(e) => setInputDraft(e.target.value)}
                placeholder={`Talk to ${persona.agentName} or ask to open a project...`}
                disabled={sendingTurn}
                className="h-9 min-w-0 flex-1 rounded-lg border border-black/[0.12] bg-white px-3 text-[12.5px] text-[#1F1F1D] outline-none focus:border-emerald-600 dark:border-white/[0.14] dark:bg-[#222322] dark:text-[#F4F4F2]"
              />
              <button
                type="submit"
                data-testid="jarvis-send-btn"
                disabled={sendingTurn || !inputDraft.trim()}
                aria-label="Send message"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white transition-colors hover:bg-emerald-500 disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </>
      )}

      {/* TAB 2: CROSS-SESSION SQL MEMORY & PERSONA */}
      {activeTab === 'memory' && (
        <div className="flex-1 space-y-4 overflow-y-auto p-3 text-[12.5px]">
          <div className="space-y-2.5 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
            <div className="font-semibold text-[#1F1F1D] dark:text-white">
              Agent Identity &amp; Voice
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="jarvis-agent-name-input"
                  className="mb-1 block text-[11px] text-[#6F6E69] dark:text-[#9B9A97]"
                >
                  Agent name
                </label>
                <input
                  id="jarvis-agent-name-input"
                  type="text"
                  value={persona.agentName}
                  onChange={(e) => setPersona((p) => ({ ...p, agentName: e.target.value }))}
                  onBlur={() => void handleSavePersonaPatch({ agentName: persona.agentName })}
                  className="h-8 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] dark:border-white/[0.14] dark:bg-[#222322]"
                />
              </div>
              <div>
                <label
                  htmlFor="jarvis-user-name-input"
                  className="mb-1 block text-[11px] text-[#6F6E69] dark:text-[#9B9A97]"
                >
                  Your name
                </label>
                <input
                  id="jarvis-user-name-input"
                  type="text"
                  value={persona.userName}
                  onChange={(e) => setPersona((p) => ({ ...p, userName: e.target.value }))}
                  onBlur={() => void handleSavePersonaPatch({ userName: persona.userName })}
                  className="h-8 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] dark:border-white/[0.14] dark:bg-[#222322]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="jarvis-voice-select"
                className="mb-1 block text-[11px] text-[#6F6E69] dark:text-[#9B9A97]"
              >
                Voice profile
              </label>
              <select
                id="jarvis-voice-select"
                value={persona.voiceName}
                onChange={(e) => {
                  const v = e.target.value as JarvisVoiceName;
                  setPersona((p) => ({ ...p, voiceName: v }));
                  void handleSavePersonaPatch({ voiceName: v });
                }}
                className="h-8 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] dark:border-white/[0.14] dark:bg-[#222322]"
              >
                {JARVIS_VOICE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <form onSubmit={handleAddMemory} className="space-y-2 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
            <div className="font-semibold text-[#1F1F1D] dark:text-white">
              Save Cross-Session SQL Memory
            </div>
            <div className="flex gap-1.5">
              <select
                aria-label="Memory category"
                value={newMemCategory}
                onChange={(e) =>
                  setNewMemCategory(e.target.value as JarvisMemoryRecord['category'])
                }
                className="h-8 rounded-lg border border-black/[0.12] bg-white px-2 text-[11.5px] dark:border-white/[0.14] dark:bg-[#222322]"
              >
                <option value="preference">Preference</option>
                <option value="project">Project</option>
                <option value="decision">Decision</option>
                <option value="identity">Identity</option>
                <option value="fact">Fact</option>
              </select>
              <input
                type="text"
                placeholder="Key (e.g. coding_style)"
                value={newMemKey}
                onChange={(e) => setNewMemKey(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] dark:border-white/[0.14] dark:bg-[#222322]"
              />
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="Durable fact recalled across all sessions..."
                value={newMemContent}
                onChange={(e) => setNewMemContent(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] dark:border-white/[0.14] dark:bg-[#222322]"
              />
              <button
                type="submit"
                className="h-8 shrink-0 rounded-lg bg-[#2F2E2B] px-3 text-[11.5px] font-medium text-white dark:bg-[#EAE9E5] dark:text-[#181918]"
              >
                Save
              </button>
            </div>
          </form>

          <div data-testid="jarvis-memory-list" className="space-y-2">
            {memories.map((m) => (
              <div
                key={m.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-black/[0.07] bg-white p-2.5 dark:border-white/[0.08] dark:bg-[#222322]"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-[#6F6E69] dark:text-[#9B9A97]">
                    {m.category} · <span className="font-mono">{m.memoryKey}</span>
                    {m.pinned ? ' · pinned' : ''}
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#1F1F1D] dark:text-[#F1F1EF]">
                    {m.content}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteMemory(m.id)}
                  aria-label={`Delete memory ${m.memoryKey}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8E8D89] hover:bg-black/[0.05] hover:text-red-600 dark:hover:bg-white/[0.07]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: PROMPT COMPILER, CONTEXT COMPACTION & VECTOR RAG */}
      {activeTab === 'context' && (
        <div className="flex-1 space-y-4 overflow-y-auto p-3 text-[12.5px]">
          <div className="space-y-2 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1F1F1D] dark:text-white">
                Context Window &amp; Compaction
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
                {activeSession?.tokenEstimate ?? 0} / {activeSession?.tokenBudget ?? 12000} tok
              </span>
            </div>

            {lastTokenBreakdown && (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
                <span>Identity: {lastTokenBreakdown.identityTokens}</span>
                <span>SQL Memory: {lastTokenBreakdown.memoryTokens}</span>
                <span>Workspace: {lastTokenBreakdown.workspaceTokens}</span>
                <span>Vector RAG: {lastTokenBreakdown.ragTokens}</span>
                <span>Compacted: {lastTokenBreakdown.compactionTokens}</span>
                <span>Recent Turns: {lastTokenBreakdown.recentTurnsTokens}</span>
              </div>
            )}

            <button
              type="button"
              data-testid="jarvis-compact-now-btn"
              disabled={compacting || (activeSession?.turns.length ?? 0) < 2}
              onClick={() => void handleCompactNow()}
              className="mt-1 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 text-[12px] font-medium transition-colors hover:bg-black/[0.03] disabled:opacity-45 dark:border-white/[0.14] dark:bg-[#222322] dark:hover:bg-white/[0.06]"
            >
              <Shrink className="h-3.5 w-3.5" />
              <span>{compacting ? 'Compacting turns...' : 'Compact Context Now'}</span>
            </button>
          </div>

          <div className="space-y-2 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-[#1F1F1D] dark:text-white">
                <Database className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Semantic Vector Index</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#6F6E69] dark:text-[#9B9A97]">
                {indexStats.totalStoredChunks} chunks
              </span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-[#6F6E69] dark:text-[#9B9A97]">
              Model: <span className="font-mono">{indexStats.embeddingModel}</span> + BM25 RRF.
              Only pages marked &ldquo;Allow MCP / API access&rdquo; ({indexStats.consentedPageCount}{' '}
              pages) and SQL memories are embedded; private encrypted pages stay client-only.
            </p>
            <button
              type="button"
              data-testid="jarvis-reindex-btn"
              disabled={reindexing}
              onClick={() => void handleSyncRagIndex()}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 text-[12px] font-medium transition-colors hover:bg-black/[0.03] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#222322] dark:hover:bg-white/[0.06]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
              <span>{reindexing ? 'Embedding workspace...' : 'Sync Semantic Embeddings'}</span>
            </button>
          </div>

          {activeSession && activeSession.compactions.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-[#1F1F1D] dark:text-white">
                Latest Compaction Checkpoint
              </div>
              <pre className="whitespace-pre-wrap rounded-lg border border-black/[0.07] bg-white p-2.5 font-sans text-[11.5px] leading-relaxed text-[#4D4C47] dark:border-white/[0.08] dark:bg-[#222322] dark:text-[#C8C7C2]">
                {activeSession.compactions[0].summaryMarkdown}
              </pre>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
