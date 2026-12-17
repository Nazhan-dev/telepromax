import { create } from 'zustand';
import { emit } from '@tauri-apps/api/event';
import { load } from '@tauri-apps/plugin-store';
import { getAiKeyStatus, saveAiApiKey } from '../lib/tauriCommands';
import type {
  AiKeyStatus,
  AiSettings,
  AppearanceSettings,
  MonitorInfo,
  NativeState,
  PlaybackCommand,
  PlaybackSettings,
  PrompterProgress,
  ScriptFolder,
  ScriptItem,
  SyncPayload,
  VoiceModelInfo,
  VoiceSettings,
  VoiceStatus,
} from '../types/teleprompter';

const STORE_FILENAME = 'telepromax-settings.json';

const WELCOME_SCRIPT: ScriptItem = {
  id: 'welcome-script',
  title: 'Welcome to TeleproMax',
  updatedAt: Date.now(),
  content: `# Intro — Look Into the Lens
Welcome to **TeleproMax**, your native Windows teleprompter. [SMILE]

This floating overlay sits right below your webcam so your eyes stay locked on the camera naturally. [PAUSE]

# Stealth & Click-Through Demo
Right now, **Stealth Mode** is active — meaning this teleprompter is **completely invisible** on Zoom, Microsoft Teams, OBS Studio, and Windows screenshots.

Press **Ctrl + Shift + Space** anytime to play or pause while using another app. [BREATHE]

Press **Ctrl + Shift + T** to lock click-through mode so your mouse clicks pass straight through this text to your slides or browser underneath.

# Studio Beam-Splitter Mode
Need a physical teleprompter rig? Open the **Studio & Mirror** controls in the Editor window, pick your second monitor, and enable **Horizontal Mirror** for instant beam-splitter reflection. [PAUSE]

Happy recording!`,
};

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  fontSize: 36,
  lineHeight: 1.5,
  horizontalPadding: 10,
  fontFamily: 'sans',
  textColor: '#fbf5eb',
  accentColor: '#e88554',
  bgColor: '#1b1410',
  bgOpacity: 0.82,
  textOpacity: 0.98,
  mirrorMode: 'none',
  showReadingGuide: true,
  readingGuidePosition: 28,
  showEdgeFade: true,
  showProgressBar: true,
  highlightSpokenWords: true,
  overlayWidth: 760,
  overlayHeight: 260,
};

export const DEFAULT_VOICE: VoiceSettings = {
  engine: 'vad',
  deviceId: '',
  vadThreshold: 0.022,
  silenceHoldMs: 900,
  lookaheadWords: 24,
};

export const DEFAULT_VOICE_STATUS: VoiceStatus = {
  active: false,
  engine: 'vad',
  listening: false,
  isSpeaking: false,
  audioLevel: 0,
  activeWordIndex: -1,
  lastTranscript: '',
  modelLoading: false,
  error: null,
};

export const DEFAULT_VOICE_MODEL: VoiceModelInfo = {
  installed: false,
  path: '',
  sizeBytes: 0,
  modelName: 'vosk-model-small-en-us-0.15.tar.gz',
};

export const DEFAULT_AI: AiSettings = {
  provider: 'offline',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  groqApiKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  style: 'preserve',
  addChapters: true,
  addCues: false,
  addEmphasis: false,
  targetMinutes: 0,
};

export const DEFAULT_AI_KEY_STATUS: AiKeyStatus = {
  geminiSaved: false,
  geminiMasked: '',
  groqSaved: false,
  groqMasked: '',
};

interface UndoOrganizeSnapshot {
  scriptId: string;
  title: string;
  content: string;
}

export const DEFAULT_PLAYBACK: PlaybackSettings = {
  wpm: 145,
  countdownSeconds: 3,
  scrollMode: 'auto',
};

export const DEFAULT_NATIVE_STATE: NativeState = {
  stealthEnabled: true,
  stealthMode: 'exclude_from_capture',
  clickThrough: false,
  studioFullscreen: false,
  studioMonitorIndex: 0,
  prompterVisible: true,
  alwaysOnTop: true,
};

export const DEFAULT_PROGRESS: PrompterProgress = {
  progress: 0,
  scrollY: 0,
  maxScrollY: 0,
  remainingSeconds: 0,
  isPlaying: false,
  countdownRemaining: 0,
};

interface PersistedData {
  scripts: ScriptItem[];
  folders?: ScriptFolder[];
  activeScriptId: string;
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  voice?: VoiceSettings;
  ai?: AiSettings;
}

interface TeleprompterStore {
  hydrated: boolean;
  scripts: ScriptItem[];
  folders: ScriptFolder[];
  activeScriptId: string;
  appearance: AppearanceSettings;
  playback: PlaybackSettings;
  voice: VoiceSettings;
  ai: AiSettings;
  aiKeyStatus: AiKeyStatus;
  lastUndoSnapshot: UndoOrganizeSnapshot | null;
  voiceStatus: VoiceStatus;
  voiceModel: VoiceModelInfo;
  nativeState: NativeState;
  monitors: MonitorInfo[];
  progress: PrompterProgress;
  isPlaying: boolean;

  hydrate: () => Promise<void>;
  persist: () => Promise<void>;
  broadcastSync: () => Promise<void>;
  applyRemoteSync: (payload: SyncPayload) => void;

  setNativeState: (next: NativeState) => void;
  setMonitors: (monitors: MonitorInfo[]) => void;
  setProgress: (progress: PrompterProgress) => void;
  setVoiceStatus: (status: VoiceStatus) => void;
  setVoiceModel: (info: VoiceModelInfo) => void;
  setAiKeyStatus: (status: AiKeyStatus) => void;
  refreshAiKeyStatus: () => Promise<void>;

  selectScript: (id: string) => void;
  createScript: (title?: string, content?: string, folderId?: string | null) => string;
  updateActiveScript: (patch: Partial<Pick<ScriptItem, 'title' | 'content'>>) => void;
  duplicateScript: (id: string) => void;
  deleteScript: (id: string) => void;

  createFolder: (name: string) => string;
  renameFolder: (id: string, name: string) => void;
  toggleFolderCollapsed: (id: string) => void;
  deleteFolder: (id: string) => void;
  moveScriptToFolder: (scriptId: string, folderId: string | null) => void;

  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  applyPreset: (preset: 'webcam-stealth' | 'linen-cream' | 'glass-studio' | 'minimal-ghost') => void;
  updatePlayback: (patch: Partial<PlaybackSettings>) => void;
  updateVoice: (patch: Partial<VoiceSettings>) => void;
  updateAi: (patch: Partial<AiSettings>) => void;
  applyOrganizedScript: (
    newContent: string,
    newTitle?: string | null,
    extractedPlaceholders?: string[]
  ) => void;
  undoLastOrganize: () => void;
  replacePlaceholder: (placeholderName: string, replacement: string) => void;
  adjustWpm: (delta: number) => void;

  sendPlaybackCommand: (cmd: PlaybackCommand) => Promise<void>;
  setIsPlayingLocal: (playing: boolean) => void;
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersist(fn: () => Promise<void>) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void fn();
  }, 350);
}

export const useTeleprompterStore = create<TeleprompterStore>((set, get) => ({
  hydrated: false,
  scripts: [WELCOME_SCRIPT],
  folders: [],
  activeScriptId: WELCOME_SCRIPT.id,
  appearance: DEFAULT_APPEARANCE,
  playback: DEFAULT_PLAYBACK,
  voice: DEFAULT_VOICE,
  ai: DEFAULT_AI,
  aiKeyStatus: DEFAULT_AI_KEY_STATUS,
  lastUndoSnapshot: null,
  voiceStatus: DEFAULT_VOICE_STATUS,
  voiceModel: DEFAULT_VOICE_MODEL,
  nativeState: DEFAULT_NATIVE_STATE,
  monitors: [],
  progress: DEFAULT_PROGRESS,
  isPlaying: false,

  hydrate: async () => {
    try {
      const store = await load(STORE_FILENAME);
      const saved = await store.get<PersistedData>('telepromaxData');
      if (saved && Array.isArray(saved.scripts) && saved.scripts.length > 0) {
        const legacyGemini = saved.ai?.geminiApiKey?.trim() ?? '';
        const legacyGroq = saved.ai?.groqApiKey?.trim() ?? '';

        // Migrate any legacy plain-text keys into the DPAPI encrypted vault and wipe plain text
        if (legacyGemini) {
          await saveAiApiKey('gemini', legacyGemini).catch(() => {});
        }
        if (legacyGroq) {
          await saveAiApiKey('groq', legacyGroq).catch(() => {});
        }

        const savedModel = saved.ai?.geminiModel ?? '';
        const needsModelMigration =
          savedModel === 'gemini-2.5-flash' || savedModel === 'gemini-2.0-flash';

        const sanitizedAi: AiSettings = {
          ...DEFAULT_AI,
          ...(saved.ai ?? {}),
          geminiModel: needsModelMigration || !savedModel
            ? DEFAULT_AI.geminiModel
            : savedModel,
          geminiApiKey: '',
          groqApiKey: '',
        };

        set({
          scripts: saved.scripts,
          folders: Array.isArray(saved.folders) ? saved.folders : [],
          activeScriptId: saved.scripts.some((s) => s.id === saved.activeScriptId)
            ? saved.activeScriptId
            : saved.scripts[0].id,
          appearance: { ...DEFAULT_APPEARANCE, ...saved.appearance },
          playback: { ...DEFAULT_PLAYBACK, ...saved.playback },
          voice: { ...DEFAULT_VOICE, ...(saved.voice ?? {}) },
          ai: sanitizedAi,
          hydrated: true,
        });

        if (legacyGemini || legacyGroq || needsModelMigration) {
          void get().persist();
        }
        void get().refreshAiKeyStatus();
        return;
      }
    } catch {
      // Fallback gracefully if store plugin is unavailable
    }
    set({ hydrated: true });
    void get().refreshAiKeyStatus();
  },

  persist: async () => {
    const { scripts, folders, activeScriptId, appearance, playback, voice, ai } = get();
    try {
      const store = await load(STORE_FILENAME);
      // Never write plain-text API keys into telepromax-settings.json (stored in DPAPI vault instead)
      const sanitizedAi: AiSettings = {
        ...ai,
        geminiApiKey: '',
        groqApiKey: '',
      };
      await store.set('telepromaxData', {
        scripts,
        folders,
        activeScriptId,
        appearance,
        playback,
        voice,
        ai: sanitizedAi,
      } satisfies PersistedData);
      await store.save();
    } catch {
      // Ignore persistence errors in non-Tauri environments
    }
  },

  broadcastSync: async () => {
    const { scripts, activeScriptId, appearance, playback, voice, isPlaying } = get();
    const activeScript = scripts.find((s) => s.id === activeScriptId) ?? scripts[0] ?? null;
    const payload: SyncPayload = {
      activeScript,
      appearance,
      playback,
      voice,
      isPlaying,
    };
    try {
      await emit('telepromax:sync-state', payload);
    } catch {
      // Ignore outside Tauri
    }
  },

  applyRemoteSync: (payload) => {
    set((state) => {
      const nextScripts = payload.activeScript
        ? [
            payload.activeScript,
            ...state.scripts.filter((s) => s.id !== payload.activeScript!.id),
          ]
        : state.scripts;
      return {
        scripts: nextScripts,
        activeScriptId: payload.activeScript?.id ?? state.activeScriptId,
        appearance: payload.appearance,
        playback: payload.playback,
        voice: payload.voice ?? state.voice,
        isPlaying: payload.isPlaying,
      };
    });
  },

  setNativeState: (next) => set({ nativeState: next }),
  setMonitors: (monitors) => set({ monitors }),
  setProgress: (progress) => set({ progress, isPlaying: progress.isPlaying }),
  setVoiceStatus: (voiceStatus) => set({ voiceStatus }),
  setVoiceModel: (voiceModel) => set({ voiceModel }),
  setAiKeyStatus: (aiKeyStatus) => set({ aiKeyStatus }),
  refreshAiKeyStatus: async () => {
    try {
      const status = await getAiKeyStatus();
      set({ aiKeyStatus: status });
    } catch {
      // Ignore outside Tauri
    }
  },

  selectScript: (id) => {
    set({ activeScriptId: id, isPlaying: false });
    void get().broadcastSync();
    void get().sendPlaybackCommand({ type: 'reset' });
    schedulePersist(get().persist);
  },

  createScript: (
    title = 'Untitled Script',
    content = '# Opening\nWrite your script here...\n',
    folderId = null
  ) => {
    const id = `script-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: ScriptItem = {
      id,
      title,
      content,
      updatedAt: Date.now(),
      folderId,
    };
    set((s) => ({
      scripts: [newItem, ...s.scripts],
      activeScriptId: id,
      isPlaying: false,
    }));
    void get().broadcastSync();
    void get().sendPlaybackCommand({ type: 'reset' });
    schedulePersist(get().persist);
    return id;
  },

  updateActiveScript: (patch) => {
    const { activeScriptId } = get();
    set((s) => ({
      scripts: s.scripts.map((item) =>
        item.id === activeScriptId
          ? { ...item, ...patch, updatedAt: Date.now() }
          : item
      ),
    }));
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  duplicateScript: (id) => {
    const target = get().scripts.find((s) => s.id === id);
    if (!target) return;
    get().createScript(`${target.title} (Copy)`, target.content, target.folderId ?? null);
  },

  deleteScript: (id) => {
    const { scripts, activeScriptId } = get();
    if (scripts.length <= 1) return;
    const remaining = scripts.filter((s) => s.id !== id);
    const nextActive = activeScriptId === id ? remaining[0].id : activeScriptId;
    set({ scripts: remaining, activeScriptId: nextActive, isPlaying: false });
    void get().broadcastSync();
    void get().sendPlaybackCommand({ type: 'reset' });
    schedulePersist(get().persist);
  },

  createFolder: (name) => {
    const cleanName = name.trim() || 'New Folder';
    const id = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({
      folders: [...s.folders, { id, name: cleanName, collapsed: false }],
    }));
    schedulePersist(get().persist);
    return id;
  },

  renameFolder: (id, name) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    set((s) => ({
      folders: s.folders.map((f) => (f.id === id ? { ...f, name: cleanName } : f)),
    }));
    schedulePersist(get().persist);
  },

  toggleFolderCollapsed: (id) => {
    set((s) => ({
      folders: s.folders.map((f) =>
        f.id === id ? { ...f, collapsed: !f.collapsed } : f
      ),
    }));
    schedulePersist(get().persist);
  },

  deleteFolder: (id) => {
    set((s) => ({
      folders: s.folders.filter((f) => f.id !== id),
      scripts: s.scripts.map((sc) =>
        sc.folderId === id ? { ...sc, folderId: null } : sc
      ),
    }));
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  moveScriptToFolder: (scriptId, folderId) => {
    set((s) => ({
      scripts: s.scripts.map((sc) =>
        sc.id === scriptId ? { ...sc, folderId, updatedAt: Date.now() } : sc
      ),
      folders: folderId
        ? s.folders.map((f) => (f.id === folderId ? { ...f, collapsed: false } : f))
        : s.folders,
    }));
    schedulePersist(get().persist);
  },

  updateAppearance: (patch) => {
    set((s) => ({ appearance: { ...s.appearance, ...patch } }));
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  applyPreset: (preset) => {
    const patches: Record<typeof preset, Partial<AppearanceSettings>> = {
      'webcam-stealth': {
        fontSize: 34,
        lineHeight: 1.5,
        horizontalPadding: 10,
        bgColor: '#1b1410',
        bgOpacity: 0.82,
        textColor: '#fbf5eb',
        accentColor: '#e88554',
        textOpacity: 0.98,
        mirrorMode: 'none',
        showReadingGuide: true,
        showEdgeFade: true,
      },
      'linen-cream': {
        fontSize: 34,
        lineHeight: 1.5,
        horizontalPadding: 10,
        bgColor: '#fbf6ee',
        bgOpacity: 0.9,
        textColor: '#231a14',
        accentColor: '#c25934',
        textOpacity: 0.98,
        mirrorMode: 'none',
        showReadingGuide: true,
        showEdgeFade: true,
      },
      'glass-studio': {
        fontSize: 64,
        lineHeight: 1.4,
        horizontalPadding: 8,
        bgColor: '#000000',
        bgOpacity: 1,
        textColor: '#ffffff',
        accentColor: '#f5b841',
        textOpacity: 1,
        mirrorMode: 'horizontal',
        showReadingGuide: true,
        showEdgeFade: false,
      },
      'minimal-ghost': {
        fontSize: 32,
        lineHeight: 1.45,
        horizontalPadding: 14,
        bgColor: '#161210',
        bgOpacity: 0.36,
        textColor: '#fffaf2',
        accentColor: '#52b788',
        textOpacity: 0.94,
        mirrorMode: 'none',
        showReadingGuide: false,
        showEdgeFade: true,
      },
    };
    get().updateAppearance(patches[preset]);
  },

  updatePlayback: (patch) => {
    set((s) => ({ playback: { ...s.playback, ...patch } }));
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  updateVoice: (patch) => {
    set((s) => ({ voice: { ...s.voice, ...patch } }));
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  updateAi: (patch) => {
    set((s) => ({ ai: { ...s.ai, ...patch } }));
    schedulePersist(get().persist);
  },

  applyOrganizedScript: (newContent, newTitle, extractedPlaceholders) => {
    const { scripts, activeScriptId } = get();
    const current = scripts.find((s) => s.id === activeScriptId);
    if (!current) return;

    set({
      lastUndoSnapshot: {
        scriptId: current.id,
        title: current.title,
        content: current.content,
      },
      scripts: scripts.map((item) =>
        item.id === activeScriptId
          ? {
              ...item,
              content: newContent,
              title: newTitle && newTitle.trim() ? newTitle.trim() : item.title,
              detectedPlaceholders: extractedPlaceholders ?? item.detectedPlaceholders,
              updatedAt: Date.now(),
            }
          : item
      ),
    });
    void get().broadcastSync();
    void get().sendPlaybackCommand({ type: 'reset' });
    schedulePersist(get().persist);
  },

  undoLastOrganize: () => {
    const { lastUndoSnapshot, activeScriptId, scripts } = get();
    if (!lastUndoSnapshot || lastUndoSnapshot.scriptId !== activeScriptId) return;

    set({
      scripts: scripts.map((item) =>
        item.id === activeScriptId
          ? {
              ...item,
              title: lastUndoSnapshot.title,
              content: lastUndoSnapshot.content,
              detectedPlaceholders: undefined,
              updatedAt: Date.now(),
            }
          : item
      ),
      lastUndoSnapshot: null,
    });
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  replacePlaceholder: (placeholderName, replacement) => {
    const cleanReplacement = replacement.trim();
    if (!cleanReplacement) return;
    const { scripts, activeScriptId } = get();
    const current = scripts.find((s) => s.id === activeScriptId);
    if (!current) return;

    const escaped = placeholderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:\\{\\s*${escaped}\\s*\\}|\\[\\s*${escaped}\\s*\\]|\\b${escaped}\\b)`, 'g');
    const updatedContent = current.content.replace(regex, cleanReplacement);
    if (updatedContent === current.content) return;

    set({
      scripts: scripts.map((item) =>
        item.id === activeScriptId
          ? {
              ...item,
              content: updatedContent,
              detectedPlaceholders: (item.detectedPlaceholders ?? []).filter(
                (p) => p !== placeholderName
              ),
              updatedAt: Date.now(),
            }
          : item
      ),
    });
    void get().broadcastSync();
    schedulePersist(get().persist);
  },

  adjustWpm: (delta) => {
    const current = get().playback.wpm;
    const clamped = Math.max(60, Math.min(280, current + delta));
    get().updatePlayback({ wpm: clamped });
  },

  sendPlaybackCommand: async (cmd) => {
    try {
      await emit('telepromax:playback-cmd', cmd);
    } catch {
      // Ignore outside Tauri
    }
  },

  setIsPlayingLocal: (playing) => set({ isPlaying: playing }),
}));
