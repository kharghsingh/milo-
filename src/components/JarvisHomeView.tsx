import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
  Menu,
  Mic,
  MicOff,
  Paperclip,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch, streamChat } from '../lib/api';
import {
  getVoiceCapabilities,
  isStopSpeechCommand,
  MiloVoiceController,
  type StreamedSpeechSession,
} from '../lib/voiceEngine';
import { MarkdownText } from './MarkdownText';
import { MiloRobot3D } from './MiloRobot3D';
import type {
  AttachmentPayload,
  BrowserSessionItem,
  ChatMessageItem,
  ConversationItem,
  DiscoveryState,
  EmotionSignal,
  MemoryItem,
  OwnerSettings,
  PerformanceMetrics,
  ProjectItem,
  RobotVisualState,
  RoutingMode,
} from '../types';

interface JarvisHomeViewProps {
  projects: ProjectItem[];
  settings: OwnerSettings;
  ownerName: string;
  discovery?: DiscoveryState | null;
  pendingPrompt: string | null;
  pendingApprovalsCount: number;
  onDiscoveryChanged?: (d: DiscoveryState) => void;
  onConsumePendingPrompt: () => void;
  onOpenControlCenter: (section?: 'workspace' | 'memory' | 'twin' | 'voice' | 'browser' | 'settings') => void;
  onTasksChanged: () => void;
  onMemoriesChanged: () => void;
}

const STARTER_PROMPTS = [
  'Plan my highest-leverage priorities for today using my Digital Twin.',
  'Hinglish mein aaj ke top 3 focus tasks batao.',
  'Open https://example.com and inspect the page for me.',
];

const STATE_CAPTIONS: Record<RobotVisualState, string> = {
  idle: 'Ready · Central Intelligence',
  listening: 'Listening to you...',
  thinking: 'Reasoning...',
  speaking: 'Speaking...',
  executing: 'Executing autonomous task...',
  waiting_permission: 'Waiting for owner permission...',
  problem_detected: 'Problem detected — analyzing root cause...',
  recovering: 'Recovering & retrying cleanly...',
  completed: 'Completed & verified',
  interrupted: 'Interrupted — listening',
  error: 'Attention needed',
};

export const JarvisHomeView: React.FC<JarvisHomeViewProps> = ({
  projects,
  settings,
  ownerName,
  discovery,
  pendingPrompt,
  pendingApprovalsCount,
  onDiscoveryChanged,
  onConsumePendingPrompt,
  onOpenControlCenter,
  onTasksChanged,
  onMemoriesChanged,
}) => {
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);

  const [input, setInput] = useState('');
  const [routingMode, setRoutingMode] = useState<RoutingMode>(settings.routingMode || 'auto');
  const [showModes, setShowModes] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStage, setStreamStage] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [robotState, setRobotState] = useState<RobotVisualState>('idle');
  const [audioLevel, setAudioLevel] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);

  // Voice & Wake-Word state
  const [isPushToTalkRecording, setIsPushToTalkRecording] = useState(false);
  const [voiceLoopActive, setVoiceLoopActive] = useState(false);
  const [voicePaused, setVoicePaused] = useState(false);
  const [voiceBanner, setVoiceBanner] = useState<string | null>(null);

  // Inline Browser Permission & Memory Confirmation cards in Chat
  const [permissionSessions, setPermissionSessions] = useState<BrowserSessionItem[]>([]);
  const [pendingMemoryProposals, setPendingMemoryProposals] = useState<MemoryItem[]>([]);
  const [runningBrowserId, setRunningBrowserId] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [expandedCouncilIds, setExpandedCouncilIds] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const streamedSpeakerRef = useRef<StreamedSpeechSession | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endOfMessagesRef = useRef<HTMLDivElement | null>(null);
  const voiceControllerRef = useRef<MiloVoiceController | null>(null);
  const voiceLoopRef = useRef<boolean>(false);
  const settingsRef = useRef<OwnerSettings>(settings);
  const sendMessageRef = useRef<(text?: string, mode?: RoutingMode) => Promise<void>>(async () => {});
  const completedTimerRef = useRef<number | null>(null);
  const submittingRef = useRef<boolean>(false);

  useEffect(() => {
    settingsRef.current = settings;
    voiceControllerRef.current?.setLanguage(settings.primaryLanguage);
  }, [settings]);

  useEffect(() => {
    voiceLoopRef.current = voiceLoopActive;
  }, [voiceLoopActive]);

  useEffect(() => {
    const ctrl = new MiloVoiceController({
      onAudioLevel: (lvl) => setAudioLevel(lvl),
      onSpeakingChange: (speaking) => {
        setIsSpeaking(speaking);
        if (speaking) {
          setRobotState('speaking');
        } else {
          setSpeakingMsgId(null);
          setRobotState((prev) => (prev === 'speaking' ? (voiceLoopRef.current ? 'listening' : 'idle') : prev));
        }
      },
    });
    voiceControllerRef.current = ctrl;
    return () => {
      ctrl.stopContinuousConversation();
      ctrl.stopSpeaking();
      if (completedTimerRef.current) window.clearTimeout(completedTimerRef.current);
    };
  }, []);

  const flashRobotState = (next: RobotVisualState, durationMs = 2600) => {
    if (completedTimerRef.current) window.clearTimeout(completedTimerRef.current);
    setRobotState(next);
    completedTimerRef.current = window.setTimeout(() => {
      setRobotState(voiceLoopRef.current ? 'listening' : 'idle');
    }, durationMs);
  };

  const loadConversations = useCallback(async (selectId?: string) => {
    const q = searchQuery.trim() ? `?q=${encodeURIComponent(searchQuery.trim())}` : '';
    const data = await apiFetch<{ conversations: ConversationItem[] }>(`/api/conversations${q}`);
    setConversations(data.conversations);
    if (selectId) {
      setActiveConvId(selectId);
    }
  }, [searchQuery]);

  const loadMessages = useCallback(async (convId: string) => {
    const data = await apiFetch<{ messages: ChatMessageItem[] }>(`/api/conversations/${convId}/messages`);
    setMessages(data.messages);
  }, []);

  useEffect(() => {
    loadConversations().catch(() => {});
  }, [loadConversations]);

  useEffect(() => {
    if (activeConvId) {
      loadMessages(activeConvId).catch(() => {});
    } else {
      setMessages([]);
    }
  }, [activeConvId, loadMessages]);

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, permissionSessions]);

  useEffect(() => {
    if (
      permissionSessions.some((s) => s.status === 'waiting_approval') &&
      !isStreaming &&
      !runningBrowserId
    ) {
      setRobotState('waiting_permission');
    }
  }, [permissionSessions, isStreaming, runningBrowserId]);

  const handleStopSpeaking = () => {
    const wasSpeaking = isSpeaking || Boolean(streamedSpeakerRef.current);
    streamedSpeakerRef.current?.cancel();
    streamedSpeakerRef.current = null;
    voiceControllerRef.current?.stopSpeaking();
    setSpeakingMsgId(null);
    setIsSpeaking(false);
    if (wasSpeaking) {
      flashRobotState('interrupted', 900);
    } else {
      setRobotState(voiceLoopActive ? 'listening' : 'idle');
    }
  };

  const speakReply = async (text: string, msgId?: string) => {
    if (!text.trim()) return;
    if (msgId) setSpeakingMsgId(msgId);
    const s = settingsRef.current;
    await voiceControllerRef.current?.speakText(text, {
      voiceName: s.voiceName || 'Kore',
      speed: s.speechSpeed || 1.0,
      styleHint: s.personalityTone === 'friendly' ? 'Warm, friendly and natural' : 'Clear, warm personal assistant',
      languageLabel: s.primaryLanguage,
    });
    if (voiceLoopRef.current) {
      voiceControllerRef.current?.extendConversationWindow();
    }
  };

  const handleNewChat = async () => {
    handleStopSpeaking();
    setPermissionSessions([]);
    setActiveConvId(null);
    setMessages([]);
    setErrorMsg(null);
    setShowHistoryDrawer(false);
    setRobotState(voiceLoopActive ? 'listening' : 'idle');
  };

  const handleDeleteConv = async (id: string) => {
    await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
    const remaining = conversations.filter((c) => c.id !== id);
    setConversations(remaining);
    if (activeConvId === id) {
      setActiveConvId(null);
      setMessages([]);
    }
  };

  const handleTogglePin = async (conv: ConversationItem) => {
    await apiFetch(`/api/conversations/${conv.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !conv.pinned }),
    });
    await loadConversations(activeConvId || undefined);
  };

  const handleSaveRename = async (id: string) => {
    if (!renameValue.trim()) {
      setRenamingId(null);
      return;
    }
    await apiFetch(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: renameValue.trim() }),
    });
    setRenamingId(null);
    await loadConversations(activeConvId || undefined);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const next: AttachmentPayload[] = [];
    for (const file of files.slice(0, 4)) {
      if (file.size > 6 * 1024 * 1024) {
        setErrorMsg(`${file.name} exceeds 6 MB limit.`);
        continue;
      }
      if (file.type.startsWith('image/') || file.type === 'application/pdf') {
        const base64Data = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
          reader.readAsDataURL(file);
        });
        next.push({ name: file.name, mimeType: file.type, size: file.size, base64Data });
      } else {
        const textContent = await file.text();
        next.push({
          name: file.name,
          mimeType: file.type || 'text/plain',
          size: file.size,
          textContent,
        });
      }
    }
    setAttachments((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const sendMessage = async (
    overrideText?: string,
    overrideMode?: RoutingMode,
    options?: { regenerateLast?: boolean; emotionOverride?: EmotionSignal; autoSpeakReply?: boolean }
  ) => {
    const text = (overrideText ?? input).trim();
    if (!text || isStreaming || submittingRef.current) return;

    if (isStopSpeechCommand(text)) {
      handleStopSpeaking();
      setInput('');
      return;
    }

    submittingRef.current = true;
    handleStopSpeaking();
    setErrorMsg(null);

    let targetConvId = activeConvId;
    if (!targetConvId) {
      const created = await apiFetch<{ conversation: ConversationItem }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ title: text.slice(0, 46) }),
      });
      targetConvId = created.conversation.id;
      setActiveConvId(targetConvId);
    }

    const activeAttachments = options?.regenerateLast ? [] : attachments;
    if (!options?.regenerateLast) {
      setInput('');
      setAttachments([]);
      setMessages((prev) => [
        ...prev,
        {
          id: `temp_${Date.now()}`,
          conversationId: targetConvId!,
          role: 'user',
          content: text,
          modelUsed: null,
          providerUsed: null,
          agentUsed: null,
          emotionSignal: null,
          citations: [],
          council: [],
          attachments: activeAttachments.map((a) => ({ name: a.name, mimeType: a.mimeType, size: a.size })),
          latencyMs: null,
          createdAt: new Date().toISOString(),
        },
      ]);
    } else {
      setMessages((prev) => (prev[prev.length - 1]?.role === 'assistant' ? prev.slice(0, -1) : prev));
    }

    setIsStreaming(true);
    setRobotState('thinking');
    const isHinglishAck =
      /\b(bhai|yaar|aaj|kal|karo|batao|banao|samjho|chahiye|karna|mujhe|mera|meri|hindi|hinglish)\b/i.test(text);
    setStreamStage(isHinglishAck ? 'Ji, samajh gaya — processing...' : 'Understanding request...');
    setStreamingText('');
    const controller = new AbortController();
    abortRef.current = controller;

    const shouldSpeak = Boolean(
      options?.autoSpeakReply || (settingsRef.current.voiceEnabled && settingsRef.current.autoSpeak)
    );
    const turnStartedPerf = performance.now();
    let firstAudioElapsedMs: number | null = null;
    let latestMetrics: PerformanceMetrics | null = null;

    if (shouldSpeak && voiceControllerRef.current) {
      const s = settingsRef.current;
      streamedSpeakerRef.current = voiceControllerRef.current.startStreamedSpeech({
        voiceName: s.voiceName || 'Kore',
        speed: s.speechSpeed || 1.0,
        styleHint: s.personalityTone === 'friendly' ? 'Warm, friendly and natural' : 'Clear, warm personal assistant',
        languageLabel: s.primaryLanguage,
        onFirstAudio: () => {
          firstAudioElapsedMs = Math.round(performance.now() - turnStartedPerf);
          if (latestMetrics) {
            apiFetch(`/api/diagnostics/latency/${latestMetrics.requestId}/audio`, {
              method: 'POST',
              body: JSON.stringify({ firstAudioMs: firstAudioElapsedMs }),
            }).catch(() => {});
          }
        },
      });
    }

    await streamChat(
      {
        conversationId: targetConvId,
        message: text,
        mode: overrideMode ?? routingMode,
        attachments: activeAttachments,
        regenerateLast: options?.regenerateLast,
        emotionOverride: options?.emotionOverride,
        isVoiceMode: shouldSpeak,
      },
      {
        onStage: (stage) => {
          setStreamStage(stage);
          if (/problem|failed|error/i.test(stage)) {
            setRobotState('problem_detected');
          } else if (/recover|retry/i.test(stage)) {
            setRobotState('recovering');
          } else if (/permission|approval/i.test(stage)) {
            setRobotState('waiting_permission');
          } else if (/research|executing|generating|streaming/i.test(stage)) {
            setRobotState('executing');
          } else {
            setRobotState('thinking');
          }
        },
        onToken: (chunk) => {
          setStreamingText((prev) => prev + chunk);
          streamedSpeakerRef.current?.pushTextChunk(chunk);
        },
        onPermission: (session) => {
          setPermissionSessions((prev) => {
            const exists = prev.some((s) => s.id === session.id);
            return exists ? prev : [...prev, session];
          });
          setRobotState('waiting_permission');
        },
        onMetrics: (metrics) => {
          latestMetrics = metrics;
          if (firstAudioElapsedMs !== null) {
            apiFetch(`/api/diagnostics/latency/${metrics.requestId}/audio`, {
              method: 'POST',
              body: JSON.stringify({ firstAudioMs: firstAudioElapsedMs }),
            }).catch(() => {});
          }
        },
        onMemoryProposal: (mem) => {
          setPendingMemoryProposals((prev) => (prev.some((m) => m.id === mem.id) ? prev : [...prev, mem]));
          onMemoriesChanged();
        },
        onDone: async () => {
          submittingRef.current = false;
          setIsStreaming(false);
          setStreamStage(null);
          setStreamingText('');
          await loadMessages(targetConvId!);
          await loadConversations(targetConvId!);
          onTasksChanged();
          onMemoriesChanged();

          if (discovery?.status === 'in_progress') {
            apiFetch<{ discovery: DiscoveryState }>('/api/discovery')
              .then((res) => onDiscoveryChanged?.(res.discovery))
              .catch(() => {});
          }

          if (streamedSpeakerRef.current) {
            const speaker = streamedSpeakerRef.current;
            await speaker.finishStream();
            streamedSpeakerRef.current = null;
            if (voiceLoopRef.current) {
              voiceControllerRef.current?.extendConversationWindow();
            }
          } else {
            flashRobotState('completed', 2000);
          }
        },
        onError: (err) => {
          submittingRef.current = false;
          streamedSpeakerRef.current?.cancel();
          streamedSpeakerRef.current = null;
          setIsStreaming(false);
          setStreamStage(null);
          setStreamingText('');
          setErrorMsg(err);
          flashRobotState('error', 3500);
        },
      },
      controller.signal
    );
    submittingRef.current = false;
  };

  useEffect(() => {
    sendMessageRef.current = (t?: string, m?: RoutingMode) =>
      sendMessage(t, m, { autoSpeakReply: voiceLoopRef.current });
  });

  useEffect(() => {
    if (pendingPrompt) {
      setInput(pendingPrompt);
      onConsumePendingPrompt();
    }
  }, [pendingPrompt, onConsumePendingPrompt]);

  // Toggle Voice Conversation ("Hello MILO" / "Hey MILO" wake-word + continuous loop)
  const toggleVoiceConversation = async () => {
    const ctrl = voiceControllerRef.current;
    if (!ctrl) return;

    if (voiceLoopActive) {
      ctrl.stopContinuousConversation();
      setVoiceLoopActive(false);
      setVoicePaused(false);
      setVoiceBanner(null);
      setRobotState('idle');
      return;
    }

    if (settings.voiceConversationMode === 'push_to_talk') {
      setVoiceBanner('Voice mode is set to Push-to-Talk in Settings. Use the Microphone button or switch Voice Mode.');
      return;
    }

    const caps = getVoiceCapabilities();
    if (!caps.speechRecognitionSupported) {
      setVoiceBanner(caps.note);
      return;
    }

    setErrorMsg(null);
    const requireWake = settings.voiceConversationMode === 'wake_word' && (settings.wakeWordEnabled ?? true);
    const started = await ctrl.startContinuousConversation({
      languageLabel: settings.primaryLanguage,
      requireWakeWordInitially: requireWake,
      onStateLabel: (lbl) => setVoiceBanner(lbl),
      onWakeTriggered: () => {
        setRobotState('listening');
        setVoiceBanner('MILO activated — listening...');
      },
      onCommand: (cmd) => {
        setVoiceBanner(`Heard: "${cmd}"`);
        sendMessageRef.current(cmd, routingMode);
      },
      onInterrupt: () => {
        streamedSpeakerRef.current?.cancel();
        streamedSpeakerRef.current = null;
        flashRobotState('interrupted', 900);
      },
      onStopSpeechRequested: () => {
        streamedSpeakerRef.current?.cancel();
        streamedSpeakerRef.current = null;
        setVoiceBanner('Speech stopped.');
        setRobotState('listening');
      },
      onError: (err) => {
        setErrorMsg(err);
        setVoiceLoopActive(false);
        setVoicePaused(false);
        setVoiceBanner(null);
        flashRobotState('error', 3000);
      },
    });

    if (started) {
      setVoiceLoopActive(true);
      setVoicePaused(false);
      setRobotState('listening');
    }
  };

  const toggleVoicePause = () => {
    const ctrl = voiceControllerRef.current;
    if (!ctrl || !voiceLoopActive) return;
    if (voicePaused) {
      ctrl.resumeListening();
      setVoicePaused(false);
      setVoiceBanner('Listening resumed — say "Hello MILO", "Hey MILO", or "MILO"');
      setRobotState('listening');
    } else {
      ctrl.pauseListening();
      setVoicePaused(true);
      setVoiceBanner('Wake listener paused');
      setRobotState('idle');
    }
  };

  // Push-to-talk Microphone button (works across all browsers via MediaRecorder + Gemini STT)
  const toggleMicCapture = async () => {
    if (isPushToTalkRecording) {
      mediaRecorderRef.current?.stop();
      setIsPushToTalkRecording(false);
      setRobotState('thinking');
      return;
    }

    handleStopSpeaking();
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = async () => {
          const base64Audio = String(reader.result).split(',')[1] || '';
          try {
            setStreamStage('Transcribing voice...');
            const res = await apiFetch<{ transcript: string }>('/api/voice/transcribe', {
              method: 'POST',
              body: JSON.stringify({
                base64Audio,
                mimeType: blob.type || 'audio/webm',
                languageHint: settings.primaryLanguage,
              }),
            });
            setStreamStage(null);
            if (res.transcript) {
              if (isStopSpeechCommand(res.transcript)) {
                handleStopSpeaking();
                return;
              }
              await sendMessage(res.transcript, routingMode, { autoSpeakReply: settings.voiceEnabled });
            } else {
              setRobotState('idle');
            }
          } catch (err) {
            setStreamStage(null);
            setErrorMsg(err instanceof Error ? err.message : 'Voice transcription failed.');
            flashRobotState('error', 3000);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsPushToTalkRecording(true);
      setRobotState('listening');
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
      flashRobotState('error', 3000);
    }
  };

  // Inline Browser Permission Allow / Deny handlers
  const handleAllowBrowser = async (sessionId: string) => {
    setRunningBrowserId(sessionId);
    setRobotState('executing');
    try {
      const res = await apiFetch<{ session: BrowserSessionItem }>(`/api/browser/${sessionId}/allow`, {
        method: 'POST',
      });
      setPermissionSessions((prev) => prev.map((s) => (s.id === sessionId ? res.session : s)));
      flashRobotState(res.session.verified ? 'completed' : 'error', 2800);
      onTasksChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Browser execution failed.');
      flashRobotState('error', 3000);
    } finally {
      setRunningBrowserId(null);
    }
  };

  const handleDenyBrowser = async (sessionId: string) => {
    const res = await apiFetch<{ session: BrowserSessionItem }>(`/api/browser/${sessionId}/deny`, {
      method: 'POST',
    });
    setPermissionSessions((prev) => prev.map((s) => (s.id === sessionId ? res.session : s)));
    setRobotState(voiceLoopActive ? 'listening' : 'idle');
  };

  const handleCreateTaskFromMessage = async (msg: ChatMessageItem) => {
    await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: msg.content.split('\n')[0].replace(/[#*`]/g, '').slice(0, 90) || 'Follow-up from chat',
        description: msg.content.slice(0, 1800),
        priority: 'Medium',
        agentType: 'Personal Assistant Agent',
      }),
    });
    onTasksChanged();
    flashRobotState('completed', 1800);
  };

  const handleRegenerate = (emotionOverride?: EmotionSignal) => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    sendMessage(lastUser.content, routingMode, { regenerateLast: true, emotionOverride });
  };

  const pinnedConvs = conversations.filter((c) => c.pinned);
  const regularConvs = conversations.filter((c) => !c.pinned);
  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const hasConversation = messages.length > 0 || isStreaming || permissionSessions.length > 0;

  const renderConvRow = (c: ConversationItem) => {
    const isActive = c.id === activeConvId;
    return (
      <div
        key={c.id}
        className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs transition-colors ${
          isActive
            ? 'bg-violet-500/15 text-white border border-violet-500/25'
            : 'text-slate-300 hover:bg-white/5 border border-transparent'
        }`}
      >
        {renamingId === c.id ? (
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveRename(c.id)}
              autoFocus
              className="flex-1 min-w-0 bg-[#090A14] border border-violet-500/40 rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
            />
            <button onClick={() => handleSaveRename(c.id)} className="p-1 text-emerald-400 cursor-pointer">
              <Check className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => {
              setActiveConvId(c.id);
              setPermissionSessions([]);
              setShowHistoryDrawer(false);
            }}
            className="flex-1 min-w-0 text-left truncate cursor-pointer"
          >
            {c.title}
          </button>
        )}

        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          <button onClick={() => handleTogglePin(c)} className="p-1 text-slate-400 hover:text-violet-300 cursor-pointer">
            {c.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
          </button>
          <button
            onClick={() => {
              setRenamingId(c.id);
              setRenameValue(c.title);
            }}
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button onClick={() => handleDeleteConv(c.id)} className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer">
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#090A14] flex flex-col relative">
      {/* Slide-out Chat History Drawer */}
      {showHistoryDrawer && (
        <div className="fixed inset-0 z-50 flex">
          <div className="w-76 bg-[#101222] border-r border-white/10 h-full flex flex-col">
            <div className="p-4 border-b border-white/8 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img src="/assets/milo-logo.svg" alt="MILO" className="w-6 h-6" />
                <span className="text-sm font-semibold text-white">Conversations</span>
              </div>
              <button onClick={() => setShowHistoryDrawer(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-white/8 space-y-2.5">
              <button
                onClick={handleNewChat}
                className="w-full milo-gradient-bg text-white text-xs font-medium py-2.5 px-3 rounded-lg flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>New Conversation</span>
              </button>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
              {pinnedConvs.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">Pinned</div>
                  <div className="space-y-0.5">{pinnedConvs.map(renderConvRow)}</div>
                </div>
              )}
              <div>
                <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">Recent</div>
                {regularConvs.length === 0 && pinnedConvs.length === 0 ? (
                  <p className="px-2 py-4 text-xs text-slate-500">No saved conversations yet.</p>
                ) : (
                  <div className="space-y-0.5">{regularConvs.map(renderConvRow)}</div>
                )}
              </div>
            </div>
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setShowHistoryDrawer(false)} />
        </div>
      )}

      {/* Minimal Top Bar */}
      <header className="h-14 shrink-0 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-white/6 bg-[#090A14]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setShowHistoryDrawer(true)}
            className="p-2 rounded-lg text-slate-300 hover:bg-white/6 hover:text-white cursor-pointer shrink-0"
            title="Conversation History"
          >
            <History className="w-4 h-4" />
          </button>
          <button
            onClick={handleNewChat}
            className="p-2 rounded-lg text-slate-300 hover:bg-white/6 hover:text-white cursor-pointer shrink-0"
            title="New Chat"
          >
            <Plus className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2.5 ml-1 min-w-0">
            <img src="/assets/milo-logo.svg" alt="MILO" className="w-6 h-6 shrink-0" />
            <span className="text-sm font-semibold text-white tracking-tight truncate">
              {activeConv ? activeConv.title : 'MILO'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {voiceLoopActive && (
            <div className="inline-flex items-center gap-1">
              <button
                onClick={toggleVoiceConversation}
                className="px-2.5 py-1.5 rounded-lg bg-blue-500/15 border border-blue-500/35 text-xs text-blue-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{voicePaused ? 'MILO Paused' : 'Hey MILO Active'}</span>
              </button>
              <button
                onClick={toggleVoicePause}
                title={voicePaused ? 'Resume wake listener' : 'Pause wake listener'}
                className="p-1.5 rounded-lg bg-[#101222] border border-white/10 hover:border-blue-500/40 text-xs text-slate-200 cursor-pointer"
              >
                {voicePaused ? <Play className="w-3.5 h-3.5 text-emerald-300" /> : <Pause className="w-3.5 h-3.5 text-amber-300" />}
              </button>
            </div>
          )}

          {pendingApprovalsCount > 0 && (
            <button
              onClick={() => onOpenControlCenter('workspace')}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-200 cursor-pointer whitespace-nowrap"
            >
              {pendingApprovalsCount} Approval
            </button>
          )}

          <button
            onClick={() => onOpenControlCenter('memory')}
            className="px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 hover:border-violet-500/40 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Menu className="w-3.5 h-3.5 text-violet-300" />
            <span>Control Center</span>
          </button>
        </div>
      </header>

      {/* Main Centered Stage */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6">
        {!hasConversation ? (
          <div className="min-h-full flex flex-col items-center justify-center py-6 max-w-2xl mx-auto text-center">
            {/* Ambient radial glow behind the 3D robot canvas */}
            <div className="relative w-64 h-64 sm:w-76 sm:h-76 flex items-center justify-center">
              <div
                className="absolute inset-4 rounded-full pointer-events-none"
                style={{
                  background:
                    robotState === 'listening'
                      ? 'radial-gradient(circle, rgba(59,130,246,0.28) 0%, rgba(124,58,237,0.12) 48%, transparent 72%)'
                      : robotState === 'waiting_permission' || robotState === 'problem_detected'
                        ? 'radial-gradient(circle, rgba(245,158,11,0.25) 0%, transparent 70%)'
                        : robotState === 'recovering'
                          ? 'radial-gradient(circle, rgba(6,182,212,0.26) 0%, transparent 70%)'
                          : robotState === 'error'
                            ? 'radial-gradient(circle, rgba(244,63,94,0.24) 0%, transparent 70%)'
                            : 'radial-gradient(circle, rgba(124,58,237,0.25) 0%, rgba(59,130,246,0.12) 48%, transparent 72%)',
                }}
              />
              <MiloRobot3D
                state={robotState}
                audioLevel={audioLevel}
                className="w-full h-full relative z-10"
                onClick={toggleVoiceConversation}
              />
            </div>

            <div className="space-y-1.5 -mt-2">
              <div className="text-xs font-medium text-violet-300 tracking-wide">
                {voiceBanner || STATE_CAPTIONS[robotState]}
              </div>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                Hi {ownerName}, how can I help today?
              </h1>
              <p className="text-xs sm:text-sm text-slate-400">
                Your AI Life Partner · Speak, say &quot;Hello MILO&quot;, &quot;Hey MILO&quot;, or &quot;MILO&quot;, or type below.
              </p>
            </div>

            {discovery?.status === 'not_started' && (
              <div className="mt-5 p-4 rounded-2xl bg-[#101222] border border-violet-500/30 max-w-lg w-full text-left space-y-2.5">
                <div className="text-xs font-medium text-violet-300">Personal Discovery (Optional)</div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Would you like me to ask a few quick questions—one at a time—to understand your goals, routine, and preferences?
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={async () => {
                      const res = await apiFetch<{ discovery: DiscoveryState }>('/api/discovery/start', { method: 'POST' });
                      onDiscoveryChanged?.(res.discovery);
                      await sendMessage('Yes, please get to know me one question at a time.');
                    }}
                    className="px-3.5 py-1.5 rounded-lg milo-gradient-bg text-white text-xs font-medium cursor-pointer"
                  >
                    Yes, get to know me
                  </button>
                  <button
                    onClick={async () => {
                      const res = await apiFetch<{ discovery: DiscoveryState }>('/api/discovery/skip', { method: 'POST' });
                      onDiscoveryChanged?.(res.discovery);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-slate-300 cursor-pointer"
                  >
                    Skip for now
                  </button>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2 max-w-xl">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  onClick={() => sendMessage(p)}
                  className="px-3.5 py-2 rounded-xl bg-[#101222] border border-white/8 hover:border-violet-500/40 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto py-5 space-y-6">
            {/* Compact Docked Live 3D Robot Presence */}
            <div className="flex items-center justify-center gap-3 pb-2 border-b border-white/6">
              <div className="w-20 h-20 shrink-0 relative">
                <div
                  className="absolute inset-1 rounded-full pointer-events-none"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(124,58,237,0.24) 0%, rgba(59,130,246,0.08) 55%, transparent 75%)',
                  }}
                />
                <MiloRobot3D state={robotState} audioLevel={audioLevel} compact className="w-full h-full relative z-10" />
              </div>
              <div className="text-left min-w-0">
                <div className="text-xs font-semibold text-white">MILO</div>
                <div className="text-xs text-violet-300 truncate">
                  {voiceBanner || streamStage || STATE_CAPTIONS[robotState]}
                </div>
              </div>
            </div>

            {/* Conversation Stream */}
            {messages.map((msg, index) => {
              const isLastAssistant = msg.role === 'assistant' && index === messages.length - 1;
              return (
                <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
                  {msg.role === 'user' ? (
                    <div className="max-w-[84%] rounded-2xl px-4 py-3 bg-[#16182D] border border-violet-500/20 text-slate-100 text-[15px]">
                      {msg.attachments.length > 0 && (
                        <div className="text-xs text-slate-400 mb-1">
                          Attached: {msg.attachments.map((a) => a.name).join(', ')}
                        </div>
                      )}
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <MarkdownText content={msg.content} />

                      {msg.council && msg.council.length > 0 && (
                        <div className="border border-white/10 rounded-xl bg-[#101222] overflow-hidden">
                          <button
                            onClick={() =>
                              setExpandedCouncilIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                            className="w-full px-3.5 py-2 flex items-center justify-between text-xs text-slate-300 hover:text-white cursor-pointer"
                          >
                            <span>AI Council Perspectives ({msg.council.length})</span>
                            {expandedCouncilIds[msg.id] ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>
                          {expandedCouncilIds[msg.id] && (
                            <div className="px-3.5 pb-3 space-y-2.5 border-t border-white/8 pt-2.5">
                              {msg.council.map((p, idx) => (
                                <div key={idx} className="space-y-1">
                                  <div className="text-xs font-medium text-violet-300">
                                    {p.role} · <span className="font-mono text-slate-400">{p.model}</span>
                                  </div>
                                  <p className="text-xs text-slate-300 whitespace-pre-wrap">{p.summary}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {msg.citations && msg.citations.length > 0 && (
                        <div className="pt-1 flex flex-col gap-1">
                          <div className="text-xs font-medium text-slate-400">Sources</div>
                          {msg.citations.map((c, cIdx) => (
                            <a
                              key={cIdx}
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{c.title}</span>
                            </a>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-500">
                        {msg.modelUsed && <span className="font-mono">{msg.modelUsed}</span>}
                        <button
                          onClick={() =>
                            speakingMsgId === msg.id ? handleStopSpeaking() : speakReply(msg.content, msg.id)
                          }
                          className="inline-flex items-center gap-1 hover:text-slate-200 cursor-pointer"
                        >
                          {speakingMsgId === msg.id ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-violet-300" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>Speak</span>
                            </>
                          )}
                        </button>
                        <button
                          onClick={() => handleCreateTaskFromMessage(msg)}
                          className="inline-flex items-center gap-1 hover:text-slate-200 cursor-pointer"
                        >
                          <CheckSquare className="w-3.5 h-3.5" />
                          <span>Save as Task</span>
                        </button>
                        {isLastAssistant && !isStreaming && (
                          <button
                            onClick={() => handleRegenerate()}
                            className="inline-flex items-center gap-1 hover:text-slate-200 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Inline Browser Permission Cards */}
            {permissionSessions.map((sess) => (
              <div key={sess.id} className="p-4 rounded-xl bg-[#101222] border border-amber-500/30 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <div className="font-medium text-white">Permission Required · Browser Action</div>
                    <div className="text-slate-300">{sess.permissionPrompt}</div>
                    <div className="font-mono text-slate-400 truncate">{sess.url}</div>
                  </div>
                </div>

                {sess.status === 'waiting_approval' && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleAllowBrowser(sess.id)}
                      disabled={runningBrowserId === sess.id}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{runningBrowserId === sess.id ? 'Executing...' : 'Allow'}</span>
                    </button>
                    <button
                      onClick={() => handleDenyBrowser(sess.id)}
                      disabled={runningBrowserId === sess.id}
                      className="px-3.5 py-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Deny</span>
                    </button>
                  </div>
                )}

                {sess.status === 'denied' && (
                  <div className="text-xs text-slate-400">Denied by owner. No website was opened.</div>
                )}

                {sess.status === 'completed' && (
                  <div className="space-y-2 pt-2 border-t border-white/8">
                    <div className="text-xs text-emerald-400 font-medium">
                      Verified: {sess.pageTitle || sess.finalUrl}
                    </div>
                    {sess.extractedText && (
                      <pre className="p-2.5 rounded-lg bg-[#090A14] text-xs text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap">
                        {sess.extractedText}
                      </pre>
                    )}
                    {sess.screenshotBase64 && (
                      <img
                        src={`data:image/png;base64,${sess.screenshotBase64}`}
                        alt="Verified browser capture"
                        className="rounded-lg border border-white/10 max-w-sm w-full h-auto"
                      />
                    )}
                  </div>
                )}

                {sess.status === 'failed' && sess.errorMessage && (
                  <div className="text-xs text-rose-300">{sess.errorMessage}</div>
                )}
              </div>
            ))}

            {/* Inline Memory Confirmation Cards */}
            {pendingMemoryProposals.map((mem) => (
              <div key={mem.id} className="p-4 rounded-xl bg-[#101222] border border-violet-500/35 space-y-2.5">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-white">Remember this about you?</div>
                    <div className="text-slate-400 mt-0.5">
                      {mem.category} · Confidence {Math.round((mem.confidence ?? 0.85) * 100)}%
                    </div>
                  </div>
                </div>
                <p className="text-sm text-slate-200">{mem.content}</p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/memories/${mem.id}/confirm`, { method: 'POST' });
                      setPendingMemoryProposals((prev) => prev.filter((m) => m.id !== mem.id));
                      onMemoriesChanged();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Confirm &amp; Save</span>
                  </button>
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/memories/${mem.id}`, { method: 'DELETE' });
                      setPendingMemoryProposals((prev) => prev.filter((m) => m.id !== mem.id));
                      onMemoriesChanged();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-xs text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Dismiss</span>
                  </button>
                </div>
              </div>
            ))}

            {isStreaming && (
              <div className="space-y-2">
                <div className="text-xs text-violet-300 font-medium">MILO · {streamStage || 'Thinking...'}</div>
                {streamingText ? (
                  <MarkdownText content={streamingText} />
                ) : (
                  <div className="h-4 w-44 bg-white/5 rounded" />
                )}
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <div ref={endOfMessagesRef} />
          </div>
        )}
      </div>

      {/* Bottom ChatGPT-Simple Composer */}
      <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-[#090A14]">
        <div className="max-w-3xl mx-auto space-y-2">
          {errorMsg && !hasConversation && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 text-center">
              {errorMsg}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {attachments.map((att, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#101222] border border-white/10 text-slate-300"
                >
                  <span className="truncate max-w-[160px]">{att.name}</span>
                  <button
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showModes && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-[#101222] border border-white/8 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'fast', label: 'Fast' },
                    { id: 'deep', label: 'Deep' },
                    { id: 'research', label: 'Research' },
                    { id: 'council', label: 'Council' },
                  ] as Array<{ id: RoutingMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setRoutingMode(m.id)}
                    className={`px-2.5 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap ${
                      routingMode === m.id ? 'milo-gradient-bg text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {projects.length > 0 && activeConv && (
                <select
                  value={activeConv.projectId || ''}
                  onChange={async (e) => {
                    await apiFetch(`/api/conversations/${activeConv.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ projectId: e.target.value || null }),
                    });
                    await loadConversations(activeConv.id);
                  }}
                  className="bg-[#090A14] border border-white/10 rounded-md px-2 py-1 text-xs text-slate-300"
                >
                  <option value="">No Project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="flex items-end gap-1.5 bg-[#101222] border border-white/12 focus-within:border-violet-500/60 rounded-2xl p-2 shadow-lg">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.py,.pdf,image/*"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach file"
              className="p-2.5 text-slate-400 hover:text-white rounded-xl hover:bg-white/6 shrink-0 cursor-pointer"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={toggleMicCapture}
              title={isPushToTalkRecording ? 'Stop & send voice' : 'Microphone (Speech to Text)'}
              className={`p-2.5 rounded-xl shrink-0 cursor-pointer ${
                isPushToTalkRecording
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'text-slate-400 hover:text-white hover:bg-white/6'
              }`}
            >
              {isPushToTalkRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={toggleVoiceConversation}
              title={voiceLoopActive ? 'Stop Voice Conversation ("Hey MILO")' : 'Start Voice Conversation ("Hey MILO")'}
              className={`p-2.5 rounded-xl shrink-0 cursor-pointer ${
                voiceLoopActive
                  ? 'bg-blue-500/25 text-blue-200 border border-blue-500/40'
                  : 'text-slate-400 hover:text-white hover:bg-white/6'
              }`}
            >
              <AudioLines className="w-4 h-4" />
            </button>

            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder="Message MILO..."
              className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 resize-none py-2.5 px-2 focus:outline-none max-h-36"
            />

            <button
              type="button"
              onClick={() => setShowModes((v) => !v)}
              title="Model routing options"
              className={`p-2.5 rounded-xl shrink-0 cursor-pointer ${
                showModes ? 'text-violet-300 bg-white/6' : 'text-slate-400 hover:text-white hover:bg-white/6'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            {isSpeaking && (
              <button
                type="button"
                onClick={handleStopSpeaking}
                title="Stop speaking"
                className="px-3 py-2 rounded-xl bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Stop Speaking</span>
              </button>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setIsStreaming(false);
                  setStreamStage(null);
                  setRobotState('idle');
                }}
                className="p-2.5 rounded-xl bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 shrink-0 cursor-pointer"
                title="Stop generating"
              >
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={!input.trim()}
                className="p-2.5 rounded-xl milo-gradient-bg text-white hover:opacity-95 disabled:opacity-35 shrink-0 cursor-pointer"
                title="Send"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
