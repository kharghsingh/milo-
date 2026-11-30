import React, { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  ExternalLink,
  FolderKanban,
  Mic,
  MicOff,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Pencil,
  Check,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { apiFetch, streamChat } from '../lib/api';
import { MarkdownText } from './MarkdownText';
import type {
  AttachmentPayload,
  ChatMessageItem,
  ConversationItem,
  EmotionSignal,
  OwnerSettings,
  ProjectItem,
  RoutingMode,
} from '../types';

interface ChatViewProps {
  projects: ProjectItem[];
  settings: OwnerSettings;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  onTasksChanged: () => void;
  onMemoriesChanged: () => void;
}

const DEMO_SCENARIOS = [
  {
    label: '01. Personal Intelligence',
    prompt: 'Using my saved morning preference and communication style, plan my ideal first 90 minutes tomorrow.',
    mode: 'auto' as RoutingMode,
  },
  {
    label: '02. Research With Sources',
    prompt: 'Research the latest trends in local-first personal AI assistants in 2026 and compare trade-offs with sources.',
    mode: 'research' as RoutingMode,
  },
  {
    label: '03. Task Execution',
    prompt: 'Create a task for the Planning Agent to draft an investor demo checklist for MILO Core Platform.',
    mode: 'auto' as RoutingMode,
  },
  {
    label: '04. Hinglish Conversation',
    prompt: 'Hinglish mein batao ki aaj ke top 3 priorities kaise organize karun without stress.',
    mode: 'auto' as RoutingMode,
  },
  {
    label: '05. AI Council Decision',
    prompt: 'Should MILO prioritize mobile PWA offline sync or deeper desktop workspace integrations next? Analyze carefully.',
    mode: 'council' as RoutingMode,
  },
];

export const ChatView: React.FC<ChatViewProps> = ({
  projects,
  settings,
  pendingPrompt,
  onConsumePendingPrompt,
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
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStage, setStreamStage] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [expandedCouncilIds, setExpandedCouncilIds] = useState<Record<string, boolean>>({});
  const [emotionPickerId, setEmotionPickerId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endOfMessagesRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = async (selectId?: string) => {
    const q = searchQuery.trim() ? `?q=${encodeURIComponent(searchQuery.trim())}` : '';
    const data = await apiFetch<{ conversations: ConversationItem[] }>(`/api/conversations${q}`);
    setConversations(data.conversations);
    if (selectId) {
      setActiveConvId(selectId);
    } else if (!activeConvId && data.conversations.length > 0) {
      setActiveConvId(data.conversations[0].id);
    }
  };

  const loadMessages = async (convId: string) => {
    const data = await apiFetch<{ messages: ChatMessageItem[] }>(`/api/conversations/${convId}/messages`);
    setMessages(data.messages);
  };

  useEffect(() => {
    loadConversations().catch(() => {});
  }, [searchQuery]);

  useEffect(() => {
    if (activeConvId) {
      loadMessages(activeConvId).catch(() => {});
    } else {
      setMessages([]);
    }
  }, [activeConvId]);

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  useEffect(() => {
    if (pendingPrompt) {
      setInput(pendingPrompt);
      onConsumePendingPrompt();
    }
  }, [pendingPrompt, onConsumePendingPrompt]);

  const handleNewChat = async (projectId: string | null = null) => {
    const data = await apiFetch<{ conversation: ConversationItem }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title: 'New Conversation', projectId }),
    });
    await loadConversations(data.conversation.id);
    setMessages([]);
    setShowHistoryDrawer(false);
  };

  const handleDeleteConv = async (id: string) => {
    await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
    const remaining = conversations.filter((c) => c.id !== id);
    setConversations(remaining);
    if (activeConvId === id) {
      setActiveConvId(remaining[0]?.id || null);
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

  const handleAssignProject = async (convId: string, projectId: string | null) => {
    await apiFetch(`/api/conversations/${convId}`, {
      method: 'PATCH',
      body: JSON.stringify({ projectId }),
    });
    await loadConversations(convId);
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
    options?: { regenerateLast?: boolean; emotionOverride?: EmotionSignal }
  ) => {
    const text = (overrideText ?? input).trim();
    if (!text || isStreaming) return;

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
    setStreamStage('Connecting to MILO Brain');
    setStreamingText('');
    const controller = new AbortController();
    abortRef.current = controller;

    await streamChat(
      {
        conversationId: targetConvId,
        message: text,
        mode: overrideMode ?? routingMode,
        attachments: activeAttachments,
        regenerateLast: options?.regenerateLast,
        emotionOverride: options?.emotionOverride,
      },
      {
        onStage: (stage) => setStreamStage(stage),
        onToken: (chunk) => setStreamingText((prev) => prev + chunk),
        onDone: async () => {
          setIsStreaming(false);
          setStreamStage(null);
          setStreamingText('');
          await loadMessages(targetConvId!);
          await loadConversations(targetConvId!);
          onTasksChanged();
          onMemoriesChanged();
        },
        onError: (err) => {
          setIsStreaming(false);
          setStreamStage(null);
          setStreamingText('');
          setErrorMsg(err);
        },
      },
      controller.signal
    );
  };

  const handleRegenerate = (emotionOverride?: EmotionSignal) => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    setEmotionPickerId(null);
    sendMessage(lastUser.content, routingMode, { regenerateLast: true, emotionOverride });
  };

  const handleCreateTaskFromMessage = async (msg: ChatMessageItem) => {
    await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: msg.content.split('\n')[0].replace(/[#*`]/g, '').slice(0, 90) || 'Follow-up from chat',
        description: msg.content.slice(0, 1800),
        priority: 'Medium',
        agentType: 'Personal Assistant Agent',
        projectId: activeConv?.projectId || null,
      }),
    });
    onTasksChanged();
    setErrorMsg(null);
  };

  const handleSpeak = async (msg: ChatMessageItem) => {
    if (speakingMsgId === msg.id) {
      audioRef.current?.pause();
      window.speechSynthesis?.cancel();
      setSpeakingMsgId(null);
      return;
    }
    setSpeakingMsgId(msg.id);
    try {
      const res = await apiFetch<{ base64Wav: string; mimeType: string }>('/api/voice/speak', {
        method: 'POST',
        body: JSON.stringify({ text: msg.content, voiceName: settings.voiceName }),
      });
      const audio = new Audio(`data:${res.mimeType};base64,${res.base64Wav}`);
      audio.playbackRate = settings.speechSpeed || 1.0;
      audioRef.current = audio;
      audio.onended = () => setSpeakingMsgId(null);
      await audio.play();
    } catch {
      // Fallback to browser SpeechSynthesis if available
      if ('speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(msg.content.slice(0, 1200));
        utter.rate = settings.speechSpeed || 1.0;
        utter.onend = () => setSpeakingMsgId(null);
        window.speechSynthesis.speak(utter);
      } else {
        setSpeakingMsgId(null);
      }
    }
  };

  const toggleVoiceInput = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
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
            setStreamStage('Transcribing voice');
            const res = await apiFetch<{ transcript: string }>('/api/voice/transcribe', {
              method: 'POST',
              body: JSON.stringify({
                base64Audio,
                mimeType: blob.type || 'audio/webm',
                languageHint: settings.primaryLanguage,
              }),
            });
            if (res.transcript) {
              setInput((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
            }
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : 'Voice transcription failed.');
          } finally {
            setStreamStage(null);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
    }
  };

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const pinnedConvs = conversations.filter((c) => c.pinned);
  const regularConvs = conversations.filter((c) => !c.pinned);

  const renderHistoryList = () => (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-white/8 space-y-2.5">
        <button
          onClick={() => handleNewChat(null)}
          className="w-full milo-gradient-bg text-white text-xs font-medium py-2.5 px-3 rounded-lg flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>New Chat</span>
        </button>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        {pinnedConvs.length > 0 && (
          <div>
            <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">Pinned</div>
            <div className="space-y-0.5">
              {pinnedConvs.map((c) => renderConvRow(c))}
            </div>
          </div>
        )}

        <div>
          <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">History</div>
          {regularConvs.length === 0 && pinnedConvs.length === 0 ? (
            <p className="px-2 py-4 text-xs text-slate-500">No conversations yet.</p>
          ) : (
            <div className="space-y-0.5">{regularConvs.map((c) => renderConvRow(c))}</div>
          )}
        </div>
      </div>
    </div>
  );

  const renderConvRow = (c: ConversationItem) => {
    const isActive = c.id === activeConvId;
    return (
      <div
        key={c.id}
        className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs transition-colors ${
          isActive ? 'bg-violet-500/15 text-white border border-violet-500/25' : 'text-slate-300 hover:bg-white/5 border border-transparent'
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
            <button onClick={() => handleSaveRename(c.id)} className="p-1 text-emerald-400 hover:text-emerald-300 cursor-pointer">
              <Check className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => {
              setActiveConvId(c.id);
              setShowHistoryDrawer(false);
            }}
            className="flex-1 min-w-0 text-left truncate cursor-pointer"
          >
            {c.title}
          </button>
        )}

        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
          <button
            onClick={() => handleTogglePin(c)}
            title={c.pinned ? 'Unpin' : 'Pin'}
            className="p-1 text-slate-400 hover:text-violet-300 cursor-pointer"
          >
            {c.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
          </button>
          <button
            onClick={() => {
              setRenamingId(c.id);
              setRenameValue(c.title);
            }}
            title="Rename"
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            onClick={() => handleDeleteConv(c.id)}
            title="Delete"
            className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 bg-[#090A14]">
      {/* Desktop Chat History Column */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-white/8 bg-[#101222]/60">
        {renderHistoryList()}
      </aside>

      {/* Mobile History Drawer */}
      {showHistoryDrawer && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-72 bg-[#101222] border-r border-white/10 h-full flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/8">
              <span className="text-sm font-medium text-white">Conversations</span>
              <button onClick={() => setShowHistoryDrawer(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderHistoryList()}
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setShowHistoryDrawer(false)} />
        </div>
      )}

      {/* Main Chat Pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Conversation Toolbar */}
        <div className="px-4 py-2.5 border-b border-white/8 flex items-center justify-between gap-3 bg-[#101222]/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setShowHistoryDrawer(true)}
              className="lg:hidden px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 whitespace-nowrap"
            >
              History
            </button>
            <span className="text-sm font-medium text-white truncate">
              {activeConv ? activeConv.title : 'MILO Central Intelligence'}
            </span>
          </div>

          {activeConv && (
            <div className="flex items-center gap-2 shrink-0">
              <FolderKanban className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
              <select
                value={activeConv.projectId || ''}
                onChange={(e) => handleAssignProject(activeConv.id, e.target.value || null)}
                className="bg-[#090A14] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-slate-300 focus:outline-none focus:border-violet-500"
              >
                <option value="">No Project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
          {messages.length === 0 && !isStreaming ? (
            <div className="max-w-3xl mx-auto py-8 space-y-8">
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  Ready when you are.
                </h2>
                <p className="text-sm text-slate-400 max-w-xl">
                  MILO routes each request across reasoning, live web research, persistent memory, and your Digital Twin—or run an Investor Demo scenario below.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {DEMO_SCENARIOS.map((sc) => (
                  <button
                    key={sc.label}
                    onClick={() => {
                      setRoutingMode(sc.mode);
                      sendMessage(sc.prompt, sc.mode);
                    }}
                    className="text-left p-4 rounded-xl bg-[#101222] border border-white/8 hover:border-violet-500/40 transition-colors cursor-pointer group"
                  >
                    <div className="text-xs font-medium text-violet-300 mb-1">{sc.label}</div>
                    <div className="text-sm text-slate-200 group-hover:text-white line-clamp-2">{sc.prompt}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg, index) => {
                const isLastAssistant = msg.role === 'assistant' && index === messages.length - 1;
                return (
                  <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
                    {msg.role === 'user' ? (
                      <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-[#16182D] border border-violet-500/20 text-slate-100 text-[15px]">
                        {msg.attachments.length > 0 && (
                          <div className="text-xs text-slate-400 mb-1.5">
                            Attached: {msg.attachments.map((a) => a.name).join(', ')}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-medium text-violet-300">MILO</span>
                          {msg.agentUsed && (
                            <>
                              <span>·</span>
                              <span>{msg.agentUsed}</span>
                            </>
                          )}
                          {msg.providerUsed && (
                            <>
                              <span>·</span>
                              <span>{msg.providerUsed}</span>
                            </>
                          )}
                          {msg.modelUsed && (
                            <>
                              <span>·</span>
                              <span className="font-mono">{msg.modelUsed}</span>
                            </>
                          )}
                          {msg.latencyMs !== null && (
                            <>
                              <span>·</span>
                              <span className="font-mono tabular-nums">{msg.latencyMs}ms</span>
                            </>
                          )}
                          {msg.emotionSignal && msg.emotionSignal !== 'neutral' && (
                            <>
                              <span>·</span>
                              <button
                                onClick={() => setEmotionPickerId(emotionPickerId === msg.id ? null : msg.id)}
                                className="text-slate-300 hover:text-white underline underline-offset-2 cursor-pointer"
                              >
                                Tone detected: {msg.emotionSignal}
                              </button>
                            </>
                          )}
                        </div>

                        {emotionPickerId === msg.id && (
                          <div className="p-3 rounded-lg bg-[#101222] border border-white/10 text-xs flex flex-wrap items-center gap-2">
                            <span className="text-slate-400">Correct emotional context & regenerate:</span>
                            {(['neutral', 'frustrated', 'confused', 'stressed', 'urgent', 'excited'] as EmotionSignal[]).map(
                              (em) => (
                                <button
                                  key={em}
                                  onClick={() => handleRegenerate(em)}
                                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-violet-500/20 text-slate-200 cursor-pointer"
                                >
                                  {em}
                                </button>
                              )
                            )}
                          </div>
                        )}

                        <MarkdownText content={msg.content} />

                        {msg.council && msg.council.length > 0 && (
                          <div className="border border-white/10 rounded-xl bg-[#101222]/80 overflow-hidden">
                            <button
                              onClick={() =>
                                setExpandedCouncilIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                              }
                              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs text-slate-300 hover:text-white cursor-pointer"
                            >
                              <span>AI Council Deliberation ({msg.council.length} independent perspectives)</span>
                              {expandedCouncilIds[msg.id] ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                            {expandedCouncilIds[msg.id] && (
                              <div className="px-3.5 pb-3.5 space-y-3 border-t border-white/8 pt-3">
                                {msg.council.map((p, idx) => (
                                  <div key={idx} className="space-y-1">
                                    <div className="text-xs font-medium text-violet-300">
                                      {p.role} · <span className="font-mono text-slate-400">{p.model}</span>
                                    </div>
                                    <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">{p.summary}</p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {msg.citations && msg.citations.length > 0 && (
                          <div className="pt-1 space-y-1">
                            <div className="text-xs font-medium text-slate-400">Verified Sources</div>
                            <div className="flex flex-col gap-1">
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
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-400">
                          <button
                            onClick={() => handleSpeak(msg)}
                            className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                          >
                            {speakingMsgId === msg.id ? (
                              <>
                                <VolumeX className="w-3.5 h-3.5 text-violet-400" />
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
                            className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                            <span>Create Task</span>
                          </button>
                          {isLastAssistant && !isStreaming && (
                            <button
                              onClick={() => handleRegenerate()}
                              className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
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

              {isStreaming && (
                <div className="space-y-2.5">
                  <div className="text-xs text-violet-300 font-medium">
                    MILO · {streamStage || 'Thinking...'}
                  </div>
                  {streamingText ? (
                    <MarkdownText content={streamingText} />
                  ) : (
                    <div className="h-4 w-48 bg-white/5 rounded" />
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

        {/* Composer */}
        <div className="border-t border-white/8 bg-[#101222]/60 px-4 sm:px-8 py-3">
          <div className="max-w-3xl mx-auto space-y-2.5">
            {attachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#090A14] border border-white/10 text-slate-300"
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

            <div className="flex items-center justify-between gap-2 overflow-x-auto">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090A14] border border-white/8">
                {(
                  [
                    { id: 'auto', label: 'Auto Route' },
                    { id: 'fast', label: 'Fast' },
                    { id: 'deep', label: 'Deep Reasoning' },
                    { id: 'research', label: 'Web Research' },
                    { id: 'council', label: 'AI Council' },
                  ] as Array<{ id: RoutingMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setRoutingMode(m.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      routingMode === m.id
                        ? 'milo-gradient-bg text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {streamStage && !isStreaming && (
                <span className="text-xs text-violet-300 whitespace-nowrap">{streamStage}</span>
              )}
            </div>

            <div className="flex items-end gap-2 bg-[#090A14] border border-white/10 focus-within:border-violet-500/60 rounded-xl p-2">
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
                className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 shrink-0 cursor-pointer"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleVoiceInput}
                title={isRecording ? 'Stop recording' : 'Voice input'}
                className={`p-2 rounded-lg shrink-0 cursor-pointer ${
                  isRecording ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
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
                placeholder="Ask MILO anything in English, Hindi, Hinglish, or Punjabi..."
                className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 resize-none py-2 px-1 focus:outline-none max-h-36"
              />

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => {
                    abortRef.current?.abort();
                    setIsStreaming(false);
                    setStreamStage(null);
                  }}
                  className="p-2.5 rounded-lg bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 shrink-0 cursor-pointer"
                  title="Stop generation"
                >
                  <Square className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim()}
                  className="p-2.5 rounded-lg milo-gradient-bg text-white hover:opacity-95 disabled:opacity-40 shrink-0 cursor-pointer"
                  title="Send"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
