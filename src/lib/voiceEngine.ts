import { apiFetch } from './api';

export interface WakeWordMatch {
  triggered: boolean;
  command: string;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string; confidence: number };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function getVoiceCapabilities() {
  const hasSpeechRec = Boolean(getSpeechRecognitionCtor());
  const hasMediaRecorder = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
  const hasSpeechSynthesis = typeof window !== 'undefined' && 'speechSynthesis' in window;
  return {
    speechRecognitionSupported: hasSpeechRec,
    mediaRecorderSupported: hasMediaRecorder,
    speechSynthesisSupported: hasSpeechSynthesis,
    wakeWordMode: hasSpeechRec ? 'foreground-tab' : 'manual-fallback',
    note: hasSpeechRec
      ? 'Foreground "Hello MILO" / "Hey MILO" wake-word & continuous conversation ready while this tab is open. Always-on OS background wake word requires a native desktop/mobile companion.'
      : 'Browser SpeechRecognition is unavailable in this browser; use the Microphone button (Gemini STT) for voice commands.',
  };
}

const WAKE_REGEX = /\b(?:hello|hey|hi|ok|okay|suno)\s+milo\b[:,.\s-]*(.*)/i;
const DIRECT_MILO_WAKE_REGEX = /^milo(?:\s*[,:.!-]\s*|\s+)(.*)$/i;
const BARE_MILO_WAKE_REGEX = /^milo[.!?]*$/i;
const HINDI_WAKE_REGEX = /(?:हे|हाय|हेलो|सुनो)?\s*मिलो[:,.\s-]*(.*)/i;
const STOP_REGEX = /\b(?:stop speaking|stop milo|be quiet|chup|ruko|shut up|pause milo)\b/i;

export function parseWakePhrase(transcript: string): WakeWordMatch {
  const clean = transcript.trim();
  if (!clean) return { triggered: false, command: '' };
  if (STOP_REGEX.test(clean)) {
    return { triggered: false, command: clean };
  }
  const en = clean.match(WAKE_REGEX);
  if (en) {
    return { triggered: true, command: (en[1] || '').trim() };
  }
  const direct = clean.match(DIRECT_MILO_WAKE_REGEX);
  if (direct) {
    return { triggered: true, command: (direct[1] || '').trim() };
  }
  if (BARE_MILO_WAKE_REGEX.test(clean)) {
    return { triggered: true, command: '' };
  }
  const hi = clean.match(HINDI_WAKE_REGEX);
  if (hi) {
    return { triggered: true, command: (hi[1] || '').trim() };
  }
  return { triggered: false, command: clean };
}

export function isStopSpeechCommand(transcript: string): boolean {
  return STOP_REGEX.test(transcript.trim());
}

export function languageToBcp47(lang: string): string {
  const l = lang.toLowerCase();
  if (l.includes('hindi')) return 'hi-IN';
  if (l.includes('punjabi')) return 'pa-IN';
  return 'en-IN';
}

function cleanSpeechChunk(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code snippet provided on screen. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface StreamedSpeechSession {
  pushTextChunk: (delta: string) => void;
  finishStream: () => Promise<void>;
  cancel: () => void;
}

export class MiloVoiceController {
  private recognition: BrowserSpeechRecognition | null = null;
  private keepLoopActive = false;
  private listeningPaused = false;
  private awaitingFollowupCommand = false;
  private followupTimer: number | null = null;
  private isSpeakingNow = false;
  private speechGeneration = 0;
  private languageCode = 'en-IN';

  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private levelRaf: number | null = null;
  private fallbackSpeechTimer: number | null = null;

  private onAudioLevel?: (level: number) => void;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(callbacks?: {
    onAudioLevel?: (level: number) => void;
    onSpeakingChange?: (speaking: boolean) => void;
  }) {
    this.onAudioLevel = callbacks?.onAudioLevel;
    this.onSpeakingChange = callbacks?.onSpeakingChange;
  }

  public setLanguage(langLabel: string) {
    this.languageCode = languageToBcp47(langLabel);
    if (this.recognition) {
      this.recognition.lang = this.languageCode;
    }
  }

  public stopSpeaking() {
    this.speechGeneration++;
    if (this.levelRaf !== null) {
      cancelAnimationFrame(this.levelRaf);
      this.levelRaf = null;
    }
    if (this.fallbackSpeechTimer !== null) {
      window.clearInterval(this.fallbackSpeechTimer);
      this.fallbackSpeechTimer = null;
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
      this.audioEl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.isSpeakingNow = false;
    this.onAudioLevel?.(0);
    this.onSpeakingChange?.(false);
  }

  private async playAudioPayload(
    payload: { base64Wav: string; mimeType: string } | null,
    fallbackText: string,
    options: { speed: number; languageLabel?: string; generation: number; onStart?: () => void }
  ): Promise<void> {
    if (this.speechGeneration !== options.generation) return;

    if (payload) {
      const audio = new Audio(`data:${payload.mimeType};base64,${payload.base64Wav}`);
      audio.playbackRate = options.speed || 1.0;
      this.audioEl = audio;

      try {
        const Ctx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          if (!this.audioCtx) this.audioCtx = new Ctx();
          if (this.audioCtx.state === 'suspended') {
            await this.audioCtx.resume().catch(() => {});
          }
          const source = this.audioCtx.createMediaElementSource(audio);
          const analyser = this.audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyser.connect(this.audioCtx.destination);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const pump = () => {
            if (!this.isSpeakingNow || !this.audioEl || this.speechGeneration !== options.generation) return;
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            const avg = sum / (data.length * 255);
            this.onAudioLevel?.(Math.min(1, avg * 2.4));
            this.levelRaf = requestAnimationFrame(pump);
          };
          this.levelRaf = requestAnimationFrame(pump);
        }
      } catch {
        this.startSyntheticSpeechMeter();
      }

      await new Promise<void>((resolve) => {
        audio.onplay = () => options.onStart?.();
        audio.onended = () => {
          this.audioEl = null;
          resolve();
        };
        audio.onerror = () => {
          this.audioEl = null;
          resolve();
        };
        audio.play().catch(() => {
          this.audioEl = null;
          resolve();
        });
      });
      return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.startSyntheticSpeechMeter();
      await new Promise<void>((resolve) => {
        const utter = new SpeechSynthesisUtterance(fallbackText.slice(0, 1200));
        utter.lang = languageToBcp47(options.languageLabel || this.languageCode);
        utter.rate = options.speed || 1.0;
        utter.onstart = () => options.onStart?.();
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      });
    }
  }

  public async speakText(
    text: string,
    options: { voiceName: string; speed: number; styleHint?: string; languageLabel?: string; onFirstAudio?: () => void }
  ): Promise<void> {
    const clean = cleanSpeechChunk(text).slice(0, 2200);
    if (!clean) return;

    this.stopSpeaking();
    const generation = this.speechGeneration;
    this.isSpeakingNow = true;
    this.onSpeakingChange?.(true);

    let payload: { base64Wav: string; mimeType: string } | null = null;
    try {
      payload = await apiFetch<{ base64Wav: string; mimeType: string }>('/api/voice/speak', {
        method: 'POST',
        body: JSON.stringify({
          text: clean,
          voiceName: options.voiceName || 'Kore',
          styleHint: options.styleHint,
        }),
      });
    } catch {
      payload = null;
    }

    if (this.speechGeneration !== generation) return;
    await this.playAudioPayload(payload, clean, {
      speed: options.speed,
      languageLabel: options.languageLabel,
      generation,
      onStart: options.onFirstAudio,
    });
    if (this.speechGeneration === generation) {
      this.stopSpeaking();
    }
  }

  /**
   * Pipelined Sentence-Chunked Streaming TTS:
   * Extracts completed sentences during token streaming, pre-fetches upcoming TTS audio concurrently,
   * and starts audio playback as soon as the first sentence finishes streaming.
   */
  public startStreamedSpeech(options: {
    voiceName: string;
    speed: number;
    styleHint?: string;
    languageLabel?: string;
    onFirstAudio?: () => void;
  }): StreamedSpeechSession {
    this.stopSpeaking();
    const generation = this.speechGeneration;
    let buffer = '';
    let firstAudioNotified = false;
    let cancelled = false;

    interface QueuedSentence {
      text: string;
      audioPromise: Promise<{ base64Wav: string; mimeType: string } | null>;
    }

    const queue: QueuedSentence[] = [];
    let workerRunning = false;
    let streamFinished = false;
    let resolveAllDone: (() => void) | null = null;

    const prefetchSentence = (sentenceText: string): Promise<{ base64Wav: string; mimeType: string } | null> => {
      return apiFetch<{ base64Wav: string; mimeType: string }>('/api/voice/speak', {
        method: 'POST',
        body: JSON.stringify({
          text: sentenceText,
          voiceName: options.voiceName || 'Kore',
          styleHint: options.styleHint,
        }),
      }).catch(() => null);
    };

    const runQueue = async () => {
      if (workerRunning || cancelled || this.speechGeneration !== generation) return;
      workerRunning = true;
      this.isSpeakingNow = true;
      this.onSpeakingChange?.(true);

      while (queue.length > 0 && !cancelled && this.speechGeneration === generation) {
        const next = queue.shift()!;
        const audioPayload = await next.audioPromise;
        if (cancelled || this.speechGeneration !== generation) break;
        await this.playAudioPayload(audioPayload, next.text, {
          speed: options.speed,
          languageLabel: options.languageLabel,
          generation,
          onStart: () => {
            if (!firstAudioNotified) {
              firstAudioNotified = true;
              options.onFirstAudio?.();
            }
          },
        });
      }

      workerRunning = false;
      if (streamFinished && queue.length === 0) {
        if (this.speechGeneration === generation) {
          this.stopSpeaking();
        }
        resolveAllDone?.();
      }
    };

    const enqueueSentence = (raw: string) => {
      const cleaned = cleanSpeechChunk(raw).slice(0, 600);
      if (!cleaned || cancelled || this.speechGeneration !== generation) return;
      queue.push({
        text: cleaned,
        audioPromise: prefetchSentence(cleaned),
      });
      void runQueue();
    };

    const flushCompletedSentences = () => {
      // Match sentence boundaries when buffer has meaningful spoken content
      const boundaryRegex = /^([\s\S]{14,}?(?:[.!?।](?:\s|$)|\n{2,}))([\s\S]*)$/;
      let safety = 0;
      while (safety++ < 8) {
        const m = buffer.match(boundaryRegex);
        if (!m) break;
        const complete = m[1];
        buffer = m[2] || '';
        enqueueSentence(complete);
      }
    };

    return {
      pushTextChunk: (delta: string) => {
        if (cancelled || this.speechGeneration !== generation) return;
        buffer += delta;
        flushCompletedSentences();
      },
      finishStream: async () => {
        if (cancelled || this.speechGeneration !== generation) return;
        streamFinished = true;
        if (buffer.trim()) {
          const tail = buffer;
          buffer = '';
          enqueueSentence(tail);
        }
        if (!workerRunning && queue.length === 0) {
          if (this.speechGeneration === generation) this.stopSpeaking();
          return;
        }
        await new Promise<void>((resolve) => {
          resolveAllDone = resolve;
          if (!workerRunning && queue.length === 0) resolve();
        });
      },
      cancel: () => {
        cancelled = true;
        queue.length = 0;
        buffer = '';
        if (this.speechGeneration === generation) {
          this.stopSpeaking();
        }
        resolveAllDone?.();
      },
    };
  }

  private startSyntheticSpeechMeter() {
    if (this.fallbackSpeechTimer !== null) window.clearInterval(this.fallbackSpeechTimer);
    let t = 0;
    this.fallbackSpeechTimer = window.setInterval(() => {
      if (!this.isSpeakingNow) return;
      t += 0.35;
      const level = 0.25 + 0.55 * Math.abs(Math.sin(t) * Math.cos(t * 0.43));
      this.onAudioLevel?.(level);
    }, 60);
  }

  public async requestMicPermission(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) return false;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((tr) => tr.stop());
    return true;
  }

  public async startContinuousConversation(handlers: {
    languageLabel: string;
    requireWakeWordInitially?: boolean;
    onStateLabel: (label: string) => void;
    onWakeTriggered: () => void;
    onCommand: (commandText: string) => void;
    onStopSpeechRequested: () => void;
    onInterrupt?: () => void;
    onError: (err: string) => void;
  }): Promise<boolean> {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      handlers.onError(
        'Continuous SpeechRecognition is unavailable in this browser. Use the Microphone button for voice input.'
      );
      return false;
    }

    try {
      await this.requestMicPermission();
    } catch {
      handlers.onError('Microphone permission is required for "Hello MILO" / "Hey MILO" and voice conversation.');
      return false;
    }

    this.stopContinuousConversation();
    this.keepLoopActive = true;
    this.listeningPaused = false;
    this.awaitingFollowupCommand = !handlers.requireWakeWordInitially;
    this.languageCode = languageToBcp47(handlers.languageLabel);

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.languageCode;
    this.recognition = rec;

    const refreshFollowupWindow = () => {
      if (this.followupTimer !== null) window.clearTimeout(this.followupTimer);
      this.awaitingFollowupCommand = true;
      this.followupTimer = window.setTimeout(() => {
        if (this.keepLoopActive) {
          this.awaitingFollowupCommand = false;
          handlers.onStateLabel('Listening for "Hello MILO", "Hey MILO", or "MILO"...');
        }
      }, 24000);
    };

    rec.onresult = (event) => {
      if (this.listeningPaused) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = (result[0]?.transcript || '').trim();
        if (!transcript) continue;

        if (isStopSpeechCommand(transcript)) {
          const wasSpeaking = this.isSpeakingNow;
          this.stopSpeaking();
          if (wasSpeaking) handlers.onInterrupt?.();
          handlers.onStopSpeechRequested();
          return;
        }

        const wakeInterim = parseWakePhrase(transcript);
        if (!result.isFinal) {
          // Support mid-speech barge-in as soon as wake phrase starts
          if (wakeInterim.triggered && this.isSpeakingNow) {
            this.stopSpeaking();
            handlers.onInterrupt?.();
          }
          if (wakeInterim.triggered || this.awaitingFollowupCommand) {
            handlers.onStateLabel(`Hearing: "${transcript}"`);
          }
          continue;
        }

        const wake = parseWakePhrase(transcript);
        if (wake.triggered) {
          const wasSpeaking = this.isSpeakingNow;
          this.stopSpeaking();
          if (wasSpeaking) handlers.onInterrupt?.();
          handlers.onWakeTriggered();
          refreshFollowupWindow();
          if (wake.command) {
            handlers.onCommand(wake.command);
          } else {
            handlers.onStateLabel('Yes, listening...');
          }
        } else if (this.awaitingFollowupCommand && !this.isSpeakingNow) {
          refreshFollowupWindow();
          handlers.onCommand(transcript);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.keepLoopActive = false;
        handlers.onError('Microphone access was blocked by the browser.');
      }
    };

    rec.onend = () => {
      if (this.keepLoopActive) {
        try {
          rec.start();
        } catch {
          window.setTimeout(() => {
            if (this.keepLoopActive) {
              try {
                rec.start();
              } catch {
                // Ignore
              }
            }
          }, 350);
        }
      }
    };

    try {
      rec.start();
      handlers.onStateLabel(
        handlers.requireWakeWordInitially
          ? 'Listening for "Hello MILO" or "Hey MILO"...'
          : 'Voice conversation active — speak now'
      );
      return true;
    } catch {
      this.keepLoopActive = false;
      handlers.onError('Could not start browser speech recognition.');
      return false;
    }
  }

  public extendConversationWindow() {
    if (!this.keepLoopActive) return;
    this.awaitingFollowupCommand = true;
    if (this.followupTimer !== null) window.clearTimeout(this.followupTimer);
    this.followupTimer = window.setTimeout(() => {
      if (this.keepLoopActive) this.awaitingFollowupCommand = false;
    }, 24000);
  }

  public pauseListening() {
    this.listeningPaused = true;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }

  public resumeListening() {
    this.listeningPaused = false;
    if (this.keepLoopActive && this.recognition) {
      try {
        this.recognition.start();
      } catch {
        // Ignore if already active
      }
    }
  }

  public isPaused(): boolean {
    return this.listeningPaused;
  }

  public stopContinuousConversation() {
    this.keepLoopActive = false;
    this.listeningPaused = false;
    this.awaitingFollowupCommand = false;
    if (this.followupTimer !== null) {
      window.clearTimeout(this.followupTimer);
      this.followupTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
      this.recognition = null;
    }
  }
}
