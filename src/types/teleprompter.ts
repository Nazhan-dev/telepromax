export type MirrorMode = 'none' | 'horizontal' | 'vertical' | 'both';

export type ScrollMode = 'auto' | 'manual' | 'voice';

export type VoiceEngineMode = 'vad' | 'word-sync';

export type WebcamAnchor = 'top-center' | 'top-left' | 'top-right' | 'center';

export type FontFamilyOption = 'sans' | 'serif' | 'mono' | 'high-legibility';

export interface ScriptFolder {
  id: string;
  name: string;
  collapsed?: boolean;
}

export interface ScriptItem {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
  folderId?: string | null;
  detectedPlaceholders?: string[];
}

export type AiProvider = 'offline' | 'gemini' | 'groq';

export type AiOrganizeStyle = 'preserve' | 'clean' | 'conversational' | 'punchy' | 'formal';

export interface AiSettings {
  provider: AiProvider;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  style: AiOrganizeStyle;
  addChapters: boolean;
  addCues: boolean;
  addEmphasis: boolean;
  targetMinutes: number; // 0 = Auto (preserve length)
}

export interface AiOrganizeRequest {
  provider: 'gemini' | 'groq';
  apiKey: string;
  model: string;
  title: string;
  content: string;
  style: AiOrganizeStyle;
  wpm: number;
  targetMinutes: number;
  addChapters: boolean;
  addCues: boolean;
  addEmphasis: boolean;
  customPrompt: string;
}

export interface AiOrganizeResponse {
  organizedContent: string;
  suggestedTitle?: string | null;
}

export interface AiKeyStatus {
  geminiSaved: boolean;
  geminiMasked: string;
  groqSaved: boolean;
  groqMasked: string;
}

export interface AppearanceSettings {
  fontSize: number; // px (20 - 96)
  lineHeight: number; // 1.2 - 2.2
  horizontalPadding: number; // % (4 - 36)
  fontFamily: FontFamilyOption;
  textColor: string;
  accentColor: string;
  bgColor: string;
  bgOpacity: number; // 0 - 1
  textOpacity: number; // 0.35 - 1
  mirrorMode: MirrorMode;
  showReadingGuide: boolean;
  readingGuidePosition: number; // % from top (15 - 50)
  showEdgeFade: boolean;
  showProgressBar: boolean;
  highlightSpokenWords: boolean;
  overlayWidth: number;
  overlayHeight: number;
}

export interface VoiceSettings {
  engine: VoiceEngineMode;
  deviceId: string; // '' = default system microphone
  vadThreshold: number; // 0.005 - 0.12 RMS sensitivity
  silenceHoldMs: number; // 350 - 2500 ms before pausing in VAD mode
  lookaheadWords: number; // 12 - 36 words for Word-Sync window
}

export interface VoiceModelInfo {
  installed: boolean;
  path: string;
  sizeBytes: number;
  modelName: string;
}

export interface VoiceModelProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface VoiceStatus {
  active: boolean;
  engine: VoiceEngineMode;
  listening: boolean;
  isSpeaking: boolean;
  audioLevel: number; // 0 - 1 normalized mic meter
  activeWordIndex: number; // -1 when not tracking words
  lastTranscript: string;
  modelLoading: boolean;
  error: string | null;
}

export interface PlaybackSettings {
  wpm: number; // 60 - 280
  countdownSeconds: number; // 0 | 3 | 5
  scrollMode: ScrollMode;
}

export interface NativeState {
  stealthEnabled: boolean;
  stealthMode: string;
  clickThrough: boolean;
  studioFullscreen: boolean;
  studioMonitorIndex: number;
  prompterVisible: boolean;
  alwaysOnTop: boolean;
}

export interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export interface PrompterProgress {
  progress: number; // 0 - 1
  scrollY: number;
  maxScrollY: number;
  remainingSeconds: number;
  isPlaying: boolean;
  countdownRemaining: number;
}

export interface SyncPayload {
  activeScript: ScriptItem | null;
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  voice: VoiceSettings;
  isPlaying: boolean;
}

export type PlaybackCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'toggle-play' }
  | { type: 'reset' }
  | { type: 'nudge'; deltaPx: number }
  | { type: 'seek-progress'; progress: number }
  | { type: 'jump-section'; sectionId: string };
