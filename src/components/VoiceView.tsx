import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, History, Mic, MicOff, Pause, Play, Square, Volume2 } from 'lucide-react';
import { apiFetch, streamChat } from '../lib/api';
import { getVoiceCapabilities, isStopSpeechCommand, MiloVoiceController } from '../lib/voiceEngine';
import { MarkdownText } from './MarkdownText';
import type { ConversationItem, OwnerSettings } from '../types';

interface VoiceViewProps {
  settings: OwnerSettings;
  onUpdateSettings: (patch: Partial<OwnerSettings>) => Promise<void>;
}

const VOICE_LANGUAGES = [
  { label: 'English (India)', code: 'en-IN', hint: 'English' },
  { label: 'Hinglish', code: 'en-IN', hint: 'Hinglish' },
  { label: 'Hindi (हिन्दी)', code: 'hi-IN', hint: 'Hindi' },
  { label: 'Punjabi (ਪੰਜਾਬੀ)', code: 'pa-IN', hint: 'Punjabi' },
];

const QUICK_COMMANDS = [
  'Hey MILO, summarize my active projects.',
  'Hinglish mein aaj ke top priorities batao.',
  'Read my pending reminders.',
  'Remember this: I prefer short bullet summaries during voice sessions.',
];

export const VoiceView: React.FC<VoiceViewProps> = ({ settings, onUpdateSettings }) => {
  const [language, setLanguage] = useState(VOICE_LANGUAGES[1]);
  const [isRecording, setIsRecording] = useState(false);
  const [wakeLoopActive, setWakeLoopActive] = useState(false);
  const [voicePaused, setVoicePaused] = useState(false);
  const [statusText, setStatusText] = useState('Ready for voice interaction');
  const [transcript, setTranscript] = useState('');
  const [replyText, setReplyText] = useState('');
  const [voiceHistory, setVoiceHistory] = useState<Array<{ text: string; time: string }>>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const voiceCtrlRef = useRef<MiloVoiceController | null>(null);
  const voiceCaps = getVoiceCapabilities();

  useEffect(() => {
    const ctrl = new MiloVoiceController({
      onSpeakingChange: (speaking) => setIsSpeaking(speaking),
    });
    voiceCtrlRef.current = ctrl;
    return () => {
      ctrl.stopContinuousConversation();
      ctrl.stopSpeaking();
    };
  }, []);

  const stopSpeaking = () => {
    voiceCtrlRef.current?.stopSpeaking();
    setIsSpeaking(false);
  };

  const speakResponse = async (text: string) => {
    if (!settings.voiceEnabled || !text.trim()) return;
    await voiceCtrlRef.current?.speakText(text, {
      voiceName: settings.voiceName,
      speed: settings.speechSpeed,
      styleHint: settings.personalityTone === 'friendly' ? 'Warm, friendly and natural' : 'Clear, warm personal assistant',
      languageLabel: language.hint,
    });
  };

  const processVoiceQuery = async (spokenText: string) => {
    if (!spokenText.trim()) return;
    if (isStopSpeechCommand(spokenText)) {
      stopSpeaking();
      setStatusText('Speech interrupted.');
      return;
    }
    setVoiceHistory((prev) => [{ text: spokenText, time: new Date().toLocaleTimeString() }, ...prev].slice(0, 6));
    setErrorMsg(null);
    setReplyText('');
    setStatusText('Thinking...');

    const convRes = await apiFetch<{ conversation: ConversationItem }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title: `Voice: ${spokenText.slice(0, 36)}` }),
    });

    let full = '';
    await streamChat(
      {
        conversationId: convRes.conversation.id,
        message: spokenText,
        mode: 'auto',
        isVoiceMode: true,
      },
      {
        onStage: (s) => setStatusText(s),
        onToken: (t) => {
          full += t;
          setReplyText(full);
        },
        onDone: async () => {
          setStatusText('Ready for voice interaction');
          if (settings.autoSpeak) {
            await speakResponse(full);
          }
          if (wakeLoopActive) {
            voiceCtrlRef.current?.extendConversationWindow();
          }
        },
        onError: (err) => {
          setStatusText('Error');
          setErrorMsg(err);
        },
      }
    );
  };

  const toggleWakeWordLoop = async () => {
    const ctrl = voiceCtrlRef.current;
    if (!ctrl) return;
    if (wakeLoopActive) {
      ctrl.stopContinuousConversation();
      setWakeLoopActive(false);
      setVoicePaused(false);
      setStatusText('Wake-word listener stopped');
      return;
    }
    setErrorMsg(null);
    const ok = await ctrl.startContinuousConversation({
      languageLabel: language.hint,
      requireWakeWordInitially: true,
      onStateLabel: (lbl) => setStatusText(lbl),
      onWakeTriggered: () => setStatusText('Hello / Hey / MILO detected — listening...'),
      onCommand: (cmd) => {
        setTranscript(cmd);
        processVoiceQuery(cmd);
      },
      onStopSpeechRequested: () => setStatusText('Speech interrupted.'),
      onError: (err) => {
        setErrorMsg(err);
        setWakeLoopActive(false);
        setVoicePaused(false);
      },
    });
    if (ok) {
      setWakeLoopActive(true);
      setVoicePaused(false);
    }
  };

  const togglePauseWakeLoop = () => {
    const ctrl = voiceCtrlRef.current;
    if (!ctrl || !wakeLoopActive) return;
    if (voicePaused) {
      ctrl.resumeListening();
      setVoicePaused(false);
      setStatusText('Listening resumed for "Hello MILO" / "Hey MILO" / "MILO"');
    } else {
      ctrl.pauseListening();
      setVoicePaused(true);
      setStatusText('Wake-word listener paused');
    }
  };

  const toggleRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    stopSpeaking();
    setErrorMsg(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setStatusText('Transcribing with Gemini...');
        const reader = new FileReader();
        reader.onload = async () => {
          const base64Audio = String(reader.result).split(',')[1] || '';
          try {
            const res = await apiFetch<{ transcript: string }>('/api/voice/transcribe', {
              method: 'POST',
              body: JSON.stringify({
                base64Audio,
                mimeType: blob.type || 'audio/webm',
                languageHint: language.hint,
              }),
            });
            setTranscript(res.transcript);
            await processVoiceQuery(res.transcript);
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : 'Transcription failed.');
            setStatusText('Ready for voice interaction');
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setStatusText(`Listening (${language.hint})... Click Stop when finished.`);
    } catch {
      setErrorMsg('Microphone permission was denied or no microphone device was found.');
    }
  };

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Voice Assistant &amp; &quot;Hello MILO&quot; / &quot;Hey MILO&quot; / &quot;MILO&quot; Wake-Word</h2>
        <p className="text-sm text-slate-400 mt-1">
          Multilingual voice conversation and natural TTS supporting English, Hindi, Hinglish, and Punjabi.
        </p>
      </div>

      {/* Controls Card */}
      <div className="p-6 rounded-2xl bg-[#101222] milo-glow-border space-y-6">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="space-y-1 text-center sm:text-left">
            <div className="text-sm font-medium text-white">{statusText}</div>
            <div className="text-xs text-slate-400">{voiceCaps.note}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {voiceCaps.speechRecognitionSupported && (
              <button
                onClick={toggleWakeWordLoop}
                className={`px-4 py-3 rounded-xl text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  wakeLoopActive
                    ? 'bg-blue-600 hover:bg-blue-500 text-white'
                    : 'bg-white/10 hover:bg-white/15 text-white'
                }`}
              >
                <AudioLines className="w-4 h-4" />
                <span>{wakeLoopActive ? 'Stop Wake Listener' : 'Enable "Hello / Hey MILO"'}</span>
              </button>
            )}

            {wakeLoopActive && (
              <button
                onClick={togglePauseWakeLoop}
                className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium text-white inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {voicePaused ? <Play className="w-4 h-4 text-emerald-300" /> : <Pause className="w-4 h-4 text-amber-300" />}
                <span>{voicePaused ? 'Resume Mic' : 'Pause Mic'}</span>
              </button>
            )}

            <button
              onClick={toggleRecording}
              className={`px-5 py-3 rounded-xl text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                isRecording
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'milo-gradient-bg text-white hover:opacity-95'
              }`}
            >
              {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{isRecording ? 'Stop & Send' : 'Speak to MILO'}</span>
            </button>

            {isSpeaking && (
              <button
                onClick={stopSpeaking}
                className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop Speaking</span>
              </button>
            )}
          </div>
        </div>

        {/* Settings Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-4 border-t border-white/8">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Recognition Language</label>
            <select
              value={language.hint}
              onChange={(e) => {
                const found = VOICE_LANGUAGES.find((l) => l.hint === e.target.value) || VOICE_LANGUAGES[0];
                setLanguage(found);
              }}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090A14] border border-white/10 text-xs text-white"
            >
              {VOICE_LANGUAGES.map((l) => (
                <option key={l.hint} value={l.hint}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Voice Persona</label>
            <select
              value={settings.voiceName}
              onChange={(e) => onUpdateSettings({ voiceName: e.target.value })}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090A14] border border-white/10 text-xs text-white"
            >
              {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Speed ({settings.speechSpeed.toFixed(1)}x)</label>
            <input
              type="range"
              min={0.8}
              max={1.4}
              step={0.1}
              value={settings.speechSpeed}
              onChange={(e) => onUpdateSettings({ speechSpeed: Number(e.target.value) })}
              className="w-full accent-violet-500 mt-1.5"
            />
          </div>

          <div className="flex items-end">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer pb-1.5">
              <input
                type="checkbox"
                checked={settings.autoSpeak}
                onChange={(e) => onUpdateSettings({ autoSpeak: e.target.checked })}
              />
              <span>Auto-play replies</span>
            </label>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">{errorMsg}</div>
      )}

      {/* Transcript & Reply */}
      {(transcript || replyText) && (
        <div className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-4">
          {transcript && (
            <div>
              <div className="text-xs text-slate-400 mb-1">You said</div>
              <p className="text-sm text-white">{transcript}</p>
            </div>
          )}
          {replyText && (
            <div className="pt-3 border-t border-white/8 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-violet-300 font-medium">MILO Response</span>
                <button
                  onClick={() => speakResponse(replyText)}
                  className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Play Audio</span>
                </button>
              </div>
              <MarkdownText content={replyText} />
            </div>
          )}
        </div>
      )}

      {/* Voice Command History */}
      {voiceHistory.length > 0 && (
        <div className="p-4 rounded-2xl bg-[#101222] border border-white/8 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
            <History className="w-3.5 h-3.5" />
            <span>Recent Voice Commands</span>
          </div>
          <div className="space-y-1.5">
            {voiceHistory.map((item, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 text-xs bg-[#090A14] px-3 py-2 rounded-lg border border-white/6">
                <span className="text-slate-200 truncate">{item.text}</span>
                <span className="text-slate-500 font-mono shrink-0">{item.time}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Voice Command Shortcuts */}
      <div className="space-y-2.5">
        <div className="text-xs font-medium text-slate-400">Test Voice Commands</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              onClick={() => {
                setTranscript(cmd);
                processVoiceQuery(cmd);
              }}
              className="text-left p-3 rounded-xl bg-[#101222] border border-white/8 hover:border-violet-500/35 text-xs text-slate-200 cursor-pointer"
            >
              "{cmd}"
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
