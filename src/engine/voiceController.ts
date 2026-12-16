import { convertFileSrc } from '@tauri-apps/api/core';
import type { KaldiRecognizer, Model } from 'vosk-browser/dist/model';
import type {
  RecognizerMessage,
  ServerMessagePartialResult,
  ServerMessageResult,
} from 'vosk-browser/dist/interfaces';
import { getVoiceModelInfo } from '../lib/tauriCommands';
import type { VoiceEngineMode, VoiceSettings } from '../types/teleprompter';
import type { SpokenWordToken } from './scriptParser';
import { MonotonicWordAligner } from './wordAligner';

export interface VoiceCallbacks {
  onAudioLevel: (level: number, isSpeaking: boolean) => void;
  onWordMatch: (wordIndex: number, transcript: string) => void;
  onTranscript: (transcript: string) => void;
  onModelLoading: (loading: boolean) => void;
  onError: (message: string | null) => void;
}

// Module-level cached Vosk model so re-arming mic or switching scripts is instantaneous
let cachedVoskModel: Model | null = null;
let cachedModelPath = '';

async function loadCachedVoskModel(modelPath: string): Promise<Model> {
  if (cachedVoskModel && cachedModelPath === modelPath) {
    return cachedVoskModel;
  }

  if (cachedVoskModel) {
    try {
      cachedVoskModel.terminate();
    } catch {
      // Ignore cleanup errors
    }
    cachedVoskModel = null;
  }

  const assetUrl = convertFileSrc(modelPath);
  const resp = await fetch(assetUrl);
  if (!resp.ok) {
    throw new Error(`Could not read local voice model (${resp.status}).`);
  }
  const blob = await resp.blob();
  const blobUrl = URL.createObjectURL(blob);

  try {
    const Vosk = await import('vosk-browser');
    const model = await Vosk.createModel(blobUrl, -1);
    cachedVoskModel = model;
    cachedModelPath = modelPath;
    return model;
  } finally {
    // Allow worker fetch to complete before revoking
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
  }
}

export async function listAudioInputDevices(): Promise<
  Array<{ deviceId: string; label: string }>
> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

export class VoiceController {
  private aligner = new MonotonicWordAligner();
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private recognizer: KaldiRecognizer | null = null;
  private meterTimer: ReturnType<typeof setInterval> | null = null;

  private active = false;
  private engine: VoiceEngineMode = 'vad';
  private settings: VoiceSettings = {
    engine: 'vad',
    deviceId: '',
    vadThreshold: 0.022,
    silenceHoldMs: 900,
    lookaheadWords: 24,
  };
  private lastVoiceAt = 0;
  private isSpeaking = false;
  private callbacks: VoiceCallbacks;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
  }

  setScriptWords(words: SpokenWordToken[]) {
    this.aligner.setScriptWords(words);
  }

  setCursor(wordIndex: number) {
    this.aligner.setCursor(wordIndex);
  }

  resetCursor() {
    this.aligner.reset();
  }

  getCursor(): number {
    return this.aligner.getCursor();
  }

  updateSettings(next: VoiceSettings) {
    this.settings = next;
  }

  isRunning(): boolean {
    return this.active;
  }

  async start(settings: VoiceSettings): Promise<boolean> {
    this.stop();
    this.settings = settings;
    this.engine = settings.engine;
    this.callbacks.onError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError('Microphone capture is unavailable in this environment.');
      return false;
    }

    try {
      // 1) If Word-Sync mode, verify and load the offline Vosk model first
      let voskModel: Model | null = null;
      if (this.engine === 'word-sync') {
        const info = await getVoiceModelInfo();
        if (!info.installed) {
          this.callbacks.onError(
            'Offline English Word-Sync model is not downloaded yet. Open the Voice tab to download (~40 MB), or switch to instant Voice-Flow (VAD) mode.'
          );
          return false;
        }
        this.callbacks.onModelLoading(true);
        try {
          voskModel = await loadCachedVoskModel(info.path);
        } finally {
          this.callbacks.onModelLoading(false);
        }
      }

      // 2) Open microphone stream
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };
      if (settings.deviceId) {
        audioConstraints.deviceId = { exact: settings.deviceId };
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtx({ sampleRate: 16000 });
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      const source = this.audioCtx.createMediaStreamSource(this.stream);

      // Speech-band filter (300Hz - 3400Hz) for clean VAD energy measurement
      const bandpass = this.audioCtx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 1400;
      bandpass.Q.value = 0.7;

      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.4;

      source.connect(bandpass);
      bandpass.connect(this.analyser);

      // 3) Wire streaming PCM into Vosk KaldiRecognizer for Word-Sync mode
      if (this.engine === 'word-sync' && voskModel) {
        const sampleRate = this.audioCtx.sampleRate;
        const rec = new voskModel.KaldiRecognizer(sampleRate);
        rec.setWords(true);

        const handleText = (text: string) => {
          const trimmed = text.trim();
          if (!trimmed) return;
          this.callbacks.onTranscript(trimmed);
          const match = this.aligner.feedTranscript(trimmed, this.settings.lookaheadWords);
          if (match.matched && match.wordIndex >= 0) {
            this.callbacks.onWordMatch(match.wordIndex, trimmed);
          }
        };

        rec.on('partialresult', (msg: RecognizerMessage) => {
          const partial = (msg as ServerMessagePartialResult).result?.partial;
          if (partial) handleText(partial);
        });

        rec.on('result', (msg: RecognizerMessage) => {
          const text = (msg as ServerMessageResult).result?.text;
          if (text) handleText(text);
        });

        this.recognizer = rec;

        // Pump Float32 PCM buffers into Vosk worker with muted output gain to avoid echo
        const processor = this.audioCtx.createScriptProcessor(2048, 1, 1);
        const silentGain = this.audioCtx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (event) => {
          if (!this.active || !this.recognizer) return;
          const channelData = event.inputBuffer.getChannelData(0);
          // Copy buffer before transferring to worker
          const copy = new Float32Array(channelData.length);
          copy.set(channelData);
          this.recognizer.acceptWaveformFloat(copy, sampleRate);
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(this.audioCtx.destination);
        this.processor = processor;
      }

      // 4) Start 25 Hz VAD + level meter loop
      const timeData = new Float32Array(this.analyser.fftSize);
      this.active = true;
      this.lastVoiceAt = 0;
      this.isSpeaking = false;

      this.meterTimer = setInterval(() => {
        if (!this.active || !this.analyser) return;
        this.analyser.getFloatTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = timeData[i];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const normalizedLevel = Math.min(1, rms / 0.12);
        const now = performance.now();

        if (rms >= this.settings.vadThreshold) {
          this.lastVoiceAt = now;
          this.isSpeaking = true;
        } else if (this.isSpeaking && now - this.lastVoiceAt > this.settings.silenceHoldMs) {
          this.isSpeaking = false;
        }

        this.callbacks.onAudioLevel(normalizedLevel, this.isSpeaking);
      }, 40);

      return true;
    } catch (err) {
      this.stop();
      const message =
        err instanceof Error ? err.message : 'Failed to start microphone voice tracking.';
      this.callbacks.onError(message);
      return false;
    }
  }

  stop() {
    this.active = false;
    this.isSpeaking = false;

    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.processor) {
      try {
        this.processor.disconnect();
      } catch {
        // Ignore
      }
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.recognizer) {
      try {
        this.recognizer.remove();
      } catch {
        // Ignore
      }
      this.recognizer = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    this.callbacks.onAudioLevel(0, false);
  }
}
