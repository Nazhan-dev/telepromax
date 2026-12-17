import React, { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Keyboard,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Tv,
  Wand2,
  Waves,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import {
  clearAiApiKey,
  deleteVoiceModel,
  downloadVoiceModel,
  getVoiceModelInfo,
  importVoiceModel,
  listAiModels,
  listMonitors,
  saveAiApiKey,
  setAlwaysOnTop,
  setClickThrough,
  setStealthMode,
  setStudioFullscreen,
  snapPrompterToWebcam,
} from '../../lib/tauriCommands';
import { listAudioInputDevices } from '../../engine/voiceController';
import { organizeScriptSmart } from '../../engine/scriptOrganizer';
import { parseScript } from '../../engine/scriptParser';
import { VoiceWaveBars } from '../../components/VoiceWaveBars';
import type {
  AiOrganizeStyle,
  AiProvider,
  FontFamilyOption,
  MirrorMode,
  VoiceModelProgress,
  WebcamAnchor,
} from '../../types/teleprompter';

type InspectorTab = 'window' | 'look' | 'voice' | 'ai' | 'hotkeys';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(27, 20, 16, ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

function getPreviewFontCss(opt: FontFamilyOption): string {
  switch (opt) {
    case 'serif':
      return 'Georgia, "Times New Roman", serif';
    case 'mono':
      return '"JetBrains Mono", "Cascadia Code", Consolas, monospace';
    case 'high-legibility':
      return 'Verdana, "Segoe UI", sans-serif';
    default:
      return '"Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
  }
}

export const InspectorPanel: React.FC = () => {
  const {
    scripts,
    activeScriptId,
    appearance,
    playback,
    voice,
    ai,
    aiKeyStatus,
    lastUndoSnapshot,
    voiceStatus,
    voiceModel,
    nativeState,
    monitors,
    updateAppearance,
    applyPreset,
    updatePlayback,
    updateVoice,
    updateAi,
    setAiKeyStatus,
    refreshAiKeyStatus,
    applyOrganizedScript,
    undoLastOrganize,
    setNativeState,
    setMonitors,
    setVoiceModel,
  } = useTeleprompterStore();

  const [tab, setTab] = useState<InspectorTab>('window');
  const [selectedMonitor, setSelectedMonitor] = useState<number>(nativeState.studioMonitorIndex);
  const [mics, setMics] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [downloading, setDownloading] = useState(false);
  const [dlProgress, setDlProgress] = useState<VoiceModelProgress | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);

  // AI Script Organizer local state
  const [organizing, setOrganizing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<{ gemini: string[]; groq: string[] }>({
    gemini: [],
    groq: [],
  });
  const [loadingModels, setLoadingModels] = useState(false);

  useEffect(() => {
    void listAudioInputDevices().then(setMics);
    void getVoiceModelInfo()
      .then(setVoiceModel)
      .catch(() => {});
    void refreshAiKeyStatus();

    let unsub: (() => void) | null = null;
    const unsubPromise = listen<VoiceModelProgress>('telepromax:voice-model-progress', (e) => {
      setDlProgress(e.payload);
    }).then((u) => {
      unsub = u;
    });
    void unsubPromise;

    return () => {
      if (unsub) unsub();
    };
  }, [refreshAiKeyStatus, setVoiceModel]);

  const refreshMics = async () => {
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const temp = await navigator.mediaDevices.getUserMedia({ audio: true });
        temp.getTracks().forEach((t) => t.stop());
      }
    } catch {
      // Ignore if denied
    }
    const list = await listAudioInputDevices();
    setMics(list);
  };

  const refreshMonitors = async () => {
    try {
      const list = await listMonitors();
      setMonitors(list);
      if (selectedMonitor >= list.length) {
        setSelectedMonitor(0);
      }
    } catch {
      // Ignore outside Tauri
    }
  };

  const handleSnap = async (anchor: WebcamAnchor) => {
    try {
      const ns = await snapPrompterToWebcam(
        anchor,
        appearance.overlayWidth,
        appearance.overlayHeight,
        selectedMonitor
      );
      setNativeState(ns);
    } catch {
      // Ignore outside Tauri
    }
  };

  const handleToggleStudio = async () => {
    try {
      const ns = await setStudioFullscreen(!nativeState.studioFullscreen, selectedMonitor);
      setNativeState(ns);
    } catch {
      // Ignore outside Tauri
    }
  };

  const handleDownloadModel = async () => {
    setModelError(null);
    setDownloading(true);
    setDlProgress({ downloadedBytes: 0, totalBytes: 41_205_931, percent: 0 });
    try {
      const info = await downloadVoiceModel();
      setVoiceModel(info);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  };

  const handleImportModel = async () => {
    setModelError(null);
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Vosk Model Archive (.tar.gz)', extensions: ['gz', 'tgz'] }],
      });
      if (!selected || Array.isArray(selected)) return;
      const info = await importVoiceModel(selected);
      setVoiceModel(info);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteModel = async () => {
    setModelError(null);
    try {
      const info = await deleteVoiceModel();
      setVoiceModel(info);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveVaultKey = async () => {
    if (ai.provider === 'offline') return;
    const trimmed = keyDraft.trim();
    if (!trimmed) {
      setAiError('Paste your API key before clicking Save Securely.');
      return;
    }
    setAiError(null);
    setSavingKey(true);
    try {
      const nextStatus = await saveAiApiKey(ai.provider, trimmed);
      setAiKeyStatus(nextStatus);
      setKeyDraft('');
      setShowApiKey(false);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearVaultKey = async () => {
    if (ai.provider === 'offline') return;
    setAiError(null);
    try {
      const nextStatus = await clearAiApiKey(ai.provider);
      setAiKeyStatus(nextStatus);
      setKeyDraft('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFetchModels = async () => {
    if (ai.provider === 'offline') return;
    const provider = ai.provider;
    setAiError(null);
    setLoadingModels(true);
    try {
      const list = await listAiModels(provider, keyDraft.trim());
      setFetchedModels((prev) => ({ ...prev, [provider]: list }));
      const current = provider === 'gemini' ? ai.geminiModel : ai.groqModel;
      if (list.length > 0 && !list.includes(current)) {
        updateAi(provider === 'gemini' ? { geminiModel: list[0] } : { groqModel: list[0] });
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const handleOrganizeScript = async () => {
    const active = scripts.find((s) => s.id === activeScriptId) ?? scripts[0];
    if (!active) return;

    setAiError(null);
    setAiSummary(null);
    setOrganizing(true);

    const beforeParsed = parseScript(active.content);

    try {
      const effectiveAi =
        ai.provider === 'gemini'
          ? { ...ai, geminiApiKey: keyDraft.trim() }
          : ai.provider === 'groq'
          ? { ...ai, groqApiKey: keyDraft.trim() }
          : ai;

      const outcome = await organizeScriptSmart({
        title: active.title,
        content: active.content,
        wpm: playback.wpm,
        ai: effectiveAi,
        customPrompt,
      });

      applyOrganizedScript(
        outcome.organizedContent,
        outcome.suggestedTitle,
        outcome.extractedPlaceholders
      );
      const afterParsed = parseScript(outcome.organizedContent);
      const providerLabel =
        outcome.usedProvider === 'offline'
          ? 'Offline'
          : outcome.usedProvider === 'gemini'
          ? 'Gemini'
          : 'Groq';
      setAiSummary(
        `Organized (${providerLabel}): ${beforeParsed.spokenWordCount} → ${afterParsed.spokenWordCount} words · ${afterParsed.sections.length} chapters`
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setOrganizing(false);
    }
  };

  const mirrorOptions: Array<{ id: MirrorMode; label: string; icon: React.ReactNode }> = [
    { id: 'none', label: 'Normal', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'horizontal', label: 'Mirror H', icon: <FlipHorizontal2 className="w-3.5 h-3.5" /> },
    { id: 'vertical', label: 'Flip V', icon: <FlipVertical2 className="w-3.5 h-3.5" /> },
    { id: 'both', label: '180°', icon: <RotateCw className="w-3.5 h-3.5" /> },
  ];

  const thresholdMeterPct = Math.min(100, Math.round((voice.vadThreshold / 0.12) * 100));

  const previewTransform =
    appearance.mirrorMode === 'horizontal'
      ? 'scaleX(-1)'
      : appearance.mirrorMode === 'vertical'
      ? 'scaleY(-1)'
      : appearance.mirrorMode === 'both'
      ? 'scale(-1, -1)'
      : 'none';

  return (
    <aside className="w-[360px] shrink-0 flex flex-col bg-[#f4ece0]/85 border-l border-[#e4d6c4]">
      {/* Inspector Tabs */}
      <div className="p-2.5 border-b border-[#e4d6c4]">
        <div className="grid grid-cols-5 p-1 gap-1 rounded-xl bg-[#ebe0d0] border border-[#dfcfb9]">
          {(
            [
              { id: 'window', label: 'Studio', icon: Monitor },
              { id: 'look', label: 'Display', icon: Palette },
              { id: 'voice', label: 'Voice', icon: Mic },
              { id: 'ai', label: 'AI', icon: Wand2 },
              { id: 'hotkeys', label: 'Keys', icon: Keyboard },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`btn-tactile flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                tab === id
                  ? 'bg-[#fffdf9] text-[#c25934] shadow-xs border border-[#e4d6c4]'
                  : 'text-[#5e4d40] hover:text-[#231a14]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 text-xs">
        <div key={tab} className="space-y-5 anim-tab">
          {tab === 'window' && (
            <>
              {/* Curated Warm Presets */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  <Sparkles className="w-3.5 h-3.5 text-[#c25934]" />
                  Overlay Presets
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      applyPreset('webcam-stealth');
                      void setStealthMode(true).then(setNativeState).catch(() => {});
                      void handleSnap('top-center');
                    }}
                    className="card-tactile text-left p-2.5 rounded-xl bg-[#fffdf9] hover:border-[#c25934]/50 border border-[#e4d6c4] shadow-[var(--shadow-paper)] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[#231a14] text-[11px]">
                        Warm Espresso
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#1b1410] border border-[#e4d6c4]" />
                        <span className="w-2.5 h-2.5 rounded-full bg-[#e88554]" />
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Stealth webcam glass</div>
                  </button>

                  <button
                    onClick={() => {
                      applyPreset('linen-cream');
                      void setStealthMode(true).then(setNativeState).catch(() => {});
                      void handleSnap('top-center');
                    }}
                    className="card-tactile text-left p-2.5 rounded-xl bg-[#fffdf9] hover:border-[#c25934]/50 border border-[#e4d6c4] shadow-[var(--shadow-paper)] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[#231a14] text-[11px]">
                        Linen Cream
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#fbf6ee] border border-[#d6c4ae]" />
                        <span className="w-2.5 h-2.5 rounded-full bg-[#c25934]" />
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Soft daylight paper</div>
                  </button>

                  <button
                    onClick={() => applyPreset('glass-studio')}
                    className="card-tactile text-left p-2.5 rounded-xl bg-[#fffdf9] hover:border-[#c25934]/50 border border-[#e4d6c4] shadow-[var(--shadow-paper)] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[#231a14] text-[11px]">
                        Glass Studio
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-black border border-[#e4d6c4]" />
                        <span className="w-2.5 h-2.5 rounded-full bg-[#f5b841]" />
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Mirrored beam-splitter</div>
                  </button>

                  <button
                    onClick={() => applyPreset('minimal-ghost')}
                    className="card-tactile text-left p-2.5 rounded-xl bg-[#fffdf9] hover:border-[#c25934]/50 border border-[#e4d6c4] shadow-[var(--shadow-paper)] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[#231a14] text-[11px]">
                        Minimal Ghost
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#161210]/50 border border-[#d6c4ae]" />
                        <span className="w-2.5 h-2.5 rounded-full bg-[#52b788]" />
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Ultra-sheer overlay</div>
                  </button>
                </div>
              </section>

              {/* Windows Stealth & Overlay Protection */}
              <section className="space-y-2.5 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#2e7d5b]">
                  <Shield className="w-3.5 h-3.5" />
                  Windows Overlay Controls
                </div>

                <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                  <div>
                    <div className="font-semibold text-[#231a14]">Hide from Screen Share</div>
                    <div className="text-[11px] text-[#8a7868]">
                      Invisible in OBS, Zoom, Teams ({nativeState.stealthMode})
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={nativeState.stealthEnabled}
                    onChange={(e) =>
                      void setStealthMode(e.target.checked).then(setNativeState).catch(() => {})
                    }
                    className="w-4 h-4 accent-[#2e7d5b] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer pt-2 border-t border-[#eee3d4]">
                  <div>
                    <div className="font-semibold text-[#231a14]">Click-Through Lock</div>
                    <div className="text-[11px] text-[#8a7868]">
                      Clicks pass through overlay (Ctrl+Shift+T)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={nativeState.clickThrough}
                    onChange={(e) =>
                      void setClickThrough(e.target.checked).then(setNativeState).catch(() => {})
                    }
                    className="w-4 h-4 accent-[#c47e17] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer pt-2 border-t border-[#eee3d4]">
                  <div>
                    <div className="font-semibold text-[#231a14]">Always on Top</div>
                    <div className="text-[11px] text-[#8a7868]">Pin prompter above all windows</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={nativeState.alwaysOnTop}
                    onChange={(e) =>
                      void setAlwaysOnTop(e.target.checked).then(setNativeState).catch(() => {})
                    }
                    className="w-4 h-4 accent-[#c25934] cursor-pointer"
                  />
                </label>
              </section>

              {/* Mirror / Beam-Splitter Flip */}
              <section className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Mirror / Beam-Splitter Flip
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {mirrorOptions.map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => updateAppearance({ mirrorMode: opt.id })}
                      className={`btn-tactile flex flex-col items-center gap-1 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer ${
                        appearance.mirrorMode === opt.id
                          ? 'bg-[#fdf2dc] border-[#c47e17]/55 text-[#9c610b] shadow-xs'
                          : 'bg-[#fffdf9] border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14]'
                      }`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Multi-Monitor Studio Fullscreen */}
              <section className="space-y-2.5 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                    <Tv className="w-3.5 h-3.5 text-[#c25934]" />
                    Monitor &amp; Studio Mode
                  </span>
                  <button
                    onClick={() => void refreshMonitors()}
                    className="btn-tactile p-1 rounded-lg hover:bg-[#f4ece0] text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                    title="Refresh monitors"
                    aria-label="Refresh connected monitors"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>

                <select
                  value={selectedMonitor}
                  onChange={(e) => setSelectedMonitor(Number(e.target.value))}
                  aria-label="Target studio display"
                  className="w-full px-2.5 py-2 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs font-medium text-[#231a14]"
                >
                  {monitors.length === 0 ? (
                    <option value={0}>Primary Display</option>
                  ) : (
                    monitors.map((m) => (
                      <option key={m.index} value={m.index}>
                        Display {m.index + 1} {m.isPrimary ? '(Primary)' : ''} — {m.width}×{m.height}
                      </option>
                    ))
                  )}
                </select>

                <button
                  onClick={() => void handleToggleStudio()}
                  className={`btn-tactile w-full py-2.5 rounded-xl font-semibold text-xs cursor-pointer ${
                    nativeState.studioFullscreen
                      ? 'bg-[#c47e17] hover:bg-[#ad6d12] text-[#fffdf9] shadow-sm'
                      : 'bg-[#faeae2] hover:bg-[#f6dcd0] text-[#c25934] border border-[#c25934]/35'
                  }`}
                >
                  {nativeState.studioFullscreen
                    ? 'Exit Studio Fullscreen (Return to Overlay)'
                    : 'Launch Studio Fullscreen on Display'}
                </button>
              </section>

              {/* Webcam Overlay Positioning & Dimensions */}
              <section className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Webcam Overlay Snap &amp; Size
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['top-center', 'Top-Center (Webcam)'],
                      ['top-left', 'Top-Left'],
                      ['top-right', 'Top-Right'],
                      ['center', 'Center Screen'],
                    ] as const
                  ).map(([anchor, label]) => (
                    <button
                      key={anchor}
                      onClick={() => void handleSnap(anchor)}
                      className="btn-tactile py-2 px-2 rounded-xl bg-[#fffdf9] hover:bg-[#faeae2] border border-[#e4d6c4] hover:border-[#c25934]/40 text-[#5e4d40] hover:text-[#c25934] text-[11px] font-semibold cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="p-3 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] space-y-3">
                  <div>
                    <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                      <span className="font-medium">Overlay Width</span>
                      <span className="font-mono-num font-semibold text-[#c25934]">
                        {appearance.overlayWidth}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={360}
                      max={1400}
                      step={20}
                      value={appearance.overlayWidth}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        updateAppearance({ overlayWidth: w });
                      }}
                      onMouseUp={() => void handleSnap('top-center')}
                      className="warm-slider w-full"
                      aria-label="Overlay width"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                      <span className="font-medium">Overlay Height</span>
                      <span className="font-mono-num font-semibold text-[#c25934]">
                        {appearance.overlayHeight}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={140}
                      max={640}
                      step={10}
                      value={appearance.overlayHeight}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        updateAppearance({ overlayHeight: h });
                      }}
                      onMouseUp={() => void handleSnap('top-center')}
                      className="warm-slider w-full"
                      aria-label="Overlay height"
                    />
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'look' && (
            <>
              {/* Live Mini Prompter Preview */}
              <section className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Live Prompter Preview
                </div>
                <div
                  className="relative rounded-2xl border border-[#d9c4ad] overflow-hidden p-3.5 shadow-[var(--shadow-paper)]"
                  style={{
                    backgroundColor: hexToRgba(appearance.bgColor, appearance.bgOpacity),
                    backgroundImage:
                      appearance.bgOpacity < 0.95
                        ? 'radial-gradient(circle at 80% 20%, rgba(194,89,52,0.12), transparent 60%)'
                        : undefined,
                  }}
                >
                  <div
                    style={{
                      transform: previewTransform,
                      fontFamily: getPreviewFontCss(appearance.fontFamily),
                      color: appearance.textColor,
                      opacity: appearance.textOpacity,
                    }}
                    className="text-sm font-medium leading-relaxed text-center"
                  >
                    Look right into the{' '}
                    <span className="font-bold" style={{ color: appearance.accentColor }}>
                      camera lens
                    </span>{' '}
                    <span
                      className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider align-middle"
                      style={{
                        backgroundColor: 'rgba(245, 184, 65, 0.22)',
                        color: '#f5b841',
                        border: '1px solid rgba(245, 184, 65, 0.45)',
                      }}
                    >
                      PAUSE
                    </span>
                  </div>
                </div>
              </section>

              <section className="p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Typography &amp; Eye Sweep
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Font Size</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {appearance.fontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={96}
                    value={appearance.fontSize}
                    onChange={(e) => updateAppearance({ fontSize: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Prompter font size"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Line Height</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {appearance.lineHeight.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.15}
                    max={2.2}
                    step={0.05}
                    value={appearance.lineHeight}
                    onChange={(e) => updateAppearance({ lineHeight: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Prompter line height"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Side Margins (Less Eye Sweep)</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {appearance.horizontalPadding}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={34}
                    value={appearance.horizontalPadding}
                    onChange={(e) =>
                      updateAppearance({ horizontalPadding: Number(e.target.value) })
                    }
                    className="warm-slider w-full"
                    aria-label="Prompter side margins"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5e4d40] mb-1">
                    Font Family
                  </label>
                  <select
                    value={appearance.fontFamily}
                    onChange={(e) =>
                      updateAppearance({ fontFamily: e.target.value as FontFamilyOption })
                    }
                    className="w-full px-2.5 py-2 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs font-medium text-[#231a14]"
                  >
                    <option value="sans">Clean Sans (Plus Jakarta / Segoe)</option>
                    <option value="high-legibility">High Legibility (Verdana)</option>
                    <option value="serif">Editorial Serif (Newsreader / Georgia)</option>
                    <option value="mono">Monospace (JetBrains / Consolas)</option>
                  </select>
                </div>
              </section>

              <section className="p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Opacity &amp; Colors
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Background Opacity</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {Math.round(appearance.bgOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={appearance.bgOpacity}
                    onChange={(e) => updateAppearance({ bgOpacity: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Background opacity"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Text Opacity</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {Math.round(appearance.textOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.35}
                    max={1}
                    step={0.02}
                    value={appearance.textOpacity}
                    onChange={(e) => updateAppearance({ textOpacity: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Text opacity"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <label className="flex flex-col gap-1 text-[11px] font-medium text-[#5e4d40]">
                    Text
                    <input
                      type="color"
                      value={appearance.textColor}
                      onChange={(e) => updateAppearance({ textColor: e.target.value })}
                      className="w-full h-8 rounded-lg bg-[#fbf6ee] border border-[#e4d6c4] cursor-pointer"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-medium text-[#5e4d40]">
                    Accent
                    <input
                      type="color"
                      value={appearance.accentColor}
                      onChange={(e) => updateAppearance({ accentColor: e.target.value })}
                      className="w-full h-8 rounded-lg bg-[#fbf6ee] border border-[#e4d6c4] cursor-pointer"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-medium text-[#5e4d40]">
                    Backdrop
                    <input
                      type="color"
                      value={appearance.bgColor}
                      onChange={(e) => updateAppearance({ bgColor: e.target.value })}
                      className="w-full h-8 rounded-lg bg-[#fbf6ee] border border-[#e4d6c4] cursor-pointer"
                    />
                  </label>
                </div>
              </section>

              <section className="p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Reading Guides
                </div>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-[#231a14]">Show Eye-Line Guide</span>
                  <input
                    type="checkbox"
                    checked={appearance.showReadingGuide}
                    onChange={(e) => updateAppearance({ showReadingGuide: e.target.checked })}
                    className="w-4 h-4 accent-[#c25934]"
                  />
                </label>

                {appearance.showReadingGuide && (
                  <div className="pt-1">
                    <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                      <span>Eye-Line Vertical Position</span>
                      <span className="font-mono-num font-semibold text-[#c25934]">
                        {appearance.readingGuidePosition}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={55}
                      value={appearance.readingGuidePosition}
                      onChange={(e) =>
                        updateAppearance({ readingGuidePosition: Number(e.target.value) })
                      }
                      className="warm-slider w-full"
                      aria-label="Eye-line vertical position"
                    />
                  </div>
                )}

                <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-[#eee3d4]">
                  <span className="font-medium text-[#231a14]">Soft Top/Bottom Edge Fade</span>
                  <input
                    type="checkbox"
                    checked={appearance.showEdgeFade}
                    onChange={(e) => updateAppearance({ showEdgeFade: e.target.checked })}
                    className="w-4 h-4 accent-[#c25934]"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-[#eee3d4]">
                  <span className="font-medium text-[#231a14]">Show Top Progress Hairline</span>
                  <input
                    type="checkbox"
                    checked={appearance.showProgressBar}
                    onChange={(e) => updateAppearance({ showProgressBar: e.target.checked })}
                    className="w-4 h-4 accent-[#c25934]"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-[#eee3d4]">
                  <span className="font-medium text-[#231a14]">Highlight Spoken Words</span>
                  <input
                    type="checkbox"
                    checked={appearance.highlightSpokenWords}
                    onChange={(e) => updateAppearance({ highlightSpokenWords: e.target.checked })}
                    className="w-4 h-4 accent-[#2e7d5b]"
                  />
                </label>
              </section>
            </>
          )}

          {tab === 'voice' && (
            <>
              {/* Scroll Mode Quick Switch */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                    <Waves className="w-3.5 h-3.5 text-[#2e7d5b]" />
                    Voice-Activated Scrolling
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      playback.scrollMode === 'voice'
                        ? 'bg-[#e3f2eb] text-[#25684b] border border-[#2e7d5b]/35'
                        : 'bg-[#fffdf9] text-[#8a7868] border border-[#e4d6c4]'
                    }`}
                  >
                    {playback.scrollMode === 'voice' ? 'Voice Active' : 'Auto WPM'}
                  </span>
                </div>

                <button
                  onClick={() =>
                    updatePlayback({
                      scrollMode: playback.scrollMode === 'voice' ? 'auto' : 'voice',
                    })
                  }
                  className={`btn-tactile w-full py-2.5 rounded-xl font-semibold text-xs cursor-pointer ${
                    playback.scrollMode === 'voice'
                      ? 'bg-[#2e7d5b] hover:bg-[#25684b] text-[#fffdf9] shadow-[var(--shadow-sage)]'
                      : 'bg-[#fffdf9] hover:bg-[#e3f2eb] text-[#25684b] border border-[#2e7d5b]/40'
                  }`}
                >
                  {playback.scrollMode === 'voice'
                    ? 'Voice-Follow Enabled (Switch to Timed Auto)'
                    : 'Enable Voice-Activated Scrolling'}
                </button>
              </section>

              {/* Engine Selection */}
              <section className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Voice Engine
                </div>
                <div className="space-y-2">
                  <button
                    onClick={() => {
                      updateVoice({ engine: 'vad' });
                      updatePlayback({ scrollMode: 'voice' });
                    }}
                    className={`card-tactile w-full text-left p-3 rounded-2xl border cursor-pointer ${
                      voice.engine === 'vad'
                        ? 'bg-[#fffdf9] border-[#2e7d5b] shadow-[var(--shadow-paper)]'
                        : 'bg-[#fffdf9]/60 border-[#e4d6c4] hover:bg-[#fffdf9]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs text-[#231a14]">
                        Voice-Flow (Instant VAD)
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#e3f2eb] text-[#25684b]">
                        Any Language
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5e4d40] mt-1 leading-relaxed">
                      Zero download. Scrolls smoothly when you speak and pauses cleanly whenever you
                      breathe or stop.
                    </p>
                  </button>

                  <button
                    onClick={() => {
                      updateVoice({ engine: 'word-sync' });
                      updatePlayback({ scrollMode: 'voice' });
                    }}
                    className={`card-tactile w-full text-left p-3 rounded-2xl border cursor-pointer ${
                      voice.engine === 'word-sync'
                        ? 'bg-[#fffdf9] border-[#c25934] shadow-[var(--shadow-paper)]'
                        : 'bg-[#fffdf9]/60 border-[#e4d6c4] hover:bg-[#fffdf9]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs text-[#231a14]">
                        Word-Sync AI (Offline ASR)
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#faeae2] text-[#c25934]">
                        Word Tracking
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5e4d40] mt-1 leading-relaxed">
                      100% offline Vosk speech recognition with fuzzy word alignment &amp; live
                      spoken word highlighting.
                    </p>
                  </button>
                </div>
              </section>

              {/* Microphone & Live Level Meter */}
              <section className="space-y-3 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                    Microphone &amp; Level
                    {voiceStatus.listening && (
                      <VoiceWaveBars
                        level={voiceStatus.audioLevel}
                        speaking={voiceStatus.isSpeaking}
                      />
                    )}
                  </span>
                  <button
                    onClick={() => void refreshMics()}
                    className="btn-tactile p-1 rounded-lg hover:bg-[#f4ece0] text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                    title="Refresh microphone list"
                    aria-label="Refresh microphone list"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>

                <select
                  value={voice.deviceId}
                  onChange={(e) => updateVoice({ deviceId: e.target.value })}
                  aria-label="Select microphone"
                  className="w-full px-2.5 py-2 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs font-medium text-[#231a14]"
                >
                  <option value="">System Default Microphone</option>
                  {mics.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>

                {/* Live VU meter with honey threshold line */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-[#5e4d40]">
                    <span className="font-medium">
                      {voiceStatus.listening
                        ? voiceStatus.isSpeaking
                          ? 'Speaking detected'
                          : 'Listening (quiet)'
                        : 'Press Voice Start to test mic'}
                    </span>
                    <span className="font-mono-num font-semibold">
                      {Math.round(voiceStatus.audioLevel * 100)}%
                    </span>
                  </div>
                  <div className="relative h-2.5 w-full rounded-full bg-[#f4ece0] border border-[#e4d6c4] overflow-hidden">
                    <div
                      className={`h-full transition-[width] duration-75 ${
                        voiceStatus.isSpeaking ? 'bg-[#2e7d5b]' : 'bg-[#c25934]/65'
                      }`}
                      style={{ width: `${Math.round(voiceStatus.audioLevel * 100)}%` }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-[2.5px] bg-[#c47e17]"
                      style={{ left: `${thresholdMeterPct}%` }}
                      title="Voice trigger threshold"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Voice Gate Threshold</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {thresholdMeterPct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.005}
                    max={0.1}
                    step={0.002}
                    value={voice.vadThreshold}
                    onChange={(e) => updateVoice({ vadThreshold: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Voice gate threshold"
                  />
                </div>

                {voice.engine === 'vad' ? (
                  <div>
                    <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                      <span className="font-medium">Pause Hold After Silence</span>
                      <span className="font-mono-num font-semibold text-[#c25934]">
                        {(voice.silenceHoldMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={350}
                      max={2500}
                      step={50}
                      value={voice.silenceHoldMs}
                      onChange={(e) => updateVoice({ silenceHoldMs: Number(e.target.value) })}
                      className="warm-slider w-full"
                      aria-label="Silence pause delay"
                    />
                  </div>
                ) : (
                  <div>
                    <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                      <span className="font-medium">Word Lookahead Window</span>
                      <span className="font-mono-num font-semibold text-[#c25934]">
                        {voice.lookaheadWords} words
                      </span>
                    </div>
                    <input
                      type="range"
                      min={12}
                      max={36}
                      step={2}
                      value={voice.lookaheadWords}
                      onChange={(e) => updateVoice({ lookaheadWords: Number(e.target.value) })}
                      className="warm-slider w-full"
                      aria-label="Word lookahead window"
                    />
                  </div>
                )}
              </section>

              {/* Offline Word-Sync AI Model Manager */}
              <section className="space-y-2.5 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                    Offline Word-Sync Model
                  </span>
                  {voiceModel.installed ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#25684b] font-semibold">
                      <CheckCircle2 className="w-3 h-3" />
                      Ready ({(voiceModel.sizeBytes / (1024 * 1024)).toFixed(1)} MB)
                    </span>
                  ) : (
                    <span className="text-[10px] text-[#8a7868]">Not installed</span>
                  )}
                </div>

                <p className="text-[11px] text-[#5e4d40] leading-relaxed">
                  Runs 100% locally via WebAssembly (Vosk English ~40 MB). You can also import any
                  other Vosk <code className="text-[#c25934] font-semibold">.tar.gz</code> model.
                </p>

                {downloading && dlProgress && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] text-[#c25934] font-semibold">
                      <span className="flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Downloading model...
                      </span>
                      <span className="font-mono-num">{dlProgress.percent}%</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#f4ece0] overflow-hidden">
                      <div
                        className="h-full bg-[#c25934] transition-[width] duration-200"
                        style={{ width: `${dlProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {(modelError || voiceStatus.error) && (
                  <div className="flex items-start gap-1.5 p-2.5 rounded-xl bg-[#fbe8e8] border border-[#ba3b3b]/30 text-[11px] text-[#8f2626]">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{modelError || voiceStatus.error}</span>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  {!voiceModel.installed ? (
                    <button
                      disabled={downloading}
                      onClick={() => void handleDownloadModel()}
                      className="btn-tactile flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[#c25934] hover:bg-[#a94a28] disabled:opacity-50 text-[#fffdf9] font-semibold text-xs cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {downloading ? 'Downloading...' : 'Download English (~40 MB)'}
                    </button>
                  ) : (
                    <button
                      onClick={() => void handleDeleteModel()}
                      className="btn-tactile flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[#fbf6ee] hover:bg-[#fbe8e8] border border-[#e4d6c4] hover:border-[#ba3b3b]/35 text-[#5e4d40] hover:text-[#ba3b3b] text-[11px] font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}

                  <button
                    disabled={downloading}
                    onClick={() => void handleImportModel()}
                    className="btn-tactile flex items-center justify-center gap-1 py-2 px-3 rounded-xl bg-[#fbf6ee] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] font-semibold text-[11px] cursor-pointer"
                    title="Import custom Vosk .tar.gz language model"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Import
                  </button>
                </div>
              </section>

              {/* Live Transcript Feed (Word-Sync) */}
              {voice.engine === 'word-sync' && voiceStatus.lastTranscript && (
                <section className="p-3 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a7868]">
                    Live Heard Transcript
                  </div>
                  <p className="text-xs text-[#c25934] font-mono-num leading-relaxed break-words">
                    &ldquo;{voiceStatus.lastTranscript}&rdquo;
                  </p>
                </section>
              )}
            </>
          )}

          {tab === 'ai' && (
            <>
              {/* Engine Picker: Combo 1 (Offline) + Combo 2 (Free Gemini / Groq BYOK) */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                    <Wand2 className="w-3.5 h-3.5 text-[#c25934]" />
                    AI Script Organizer
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#e3f2eb] text-[#25684b] border border-[#2e7d5b]/30">
                    Free Options
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'offline', label: 'Instant', sub: 'Offline · $0' },
                      { id: 'gemini', label: 'Gemini', sub: 'Free Key' },
                      { id: 'groq', label: 'Groq', sub: 'Free Key' },
                    ] as Array<{ id: AiProvider; label: string; sub: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => {
                        setAiError(null);
                        updateAi({ provider: opt.id });
                      }}
                      className={`card-tactile text-left p-2 rounded-xl border cursor-pointer ${
                        ai.provider === opt.id
                          ? 'bg-[#fffdf9] border-[#c25934] shadow-[var(--shadow-paper)]'
                          : 'bg-[#fffdf9]/60 border-[#e4d6c4] hover:bg-[#fffdf9]'
                      }`}
                    >
                      <div className="font-bold text-[11px] text-[#231a14]">{opt.label}</div>
                      <div className="text-[10px] text-[#8a7868] mt-0.5">{opt.sub}</div>
                    </button>
                  ))}
                </div>
              </section>

              {/* BYOK Key Card (Windows DPAPI Encrypted Vault) */}
              {ai.provider !== 'offline' && (() => {
                const isGemini = ai.provider === 'gemini';
                const keySaved = isGemini ? aiKeyStatus.geminiSaved : aiKeyStatus.groqSaved;
                const keyMasked = isGemini ? aiKeyStatus.geminiMasked : aiKeyStatus.groqMasked;

                return (
                  <section className="space-y-2.5 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                        <KeyRound className="w-3.5 h-3.5 text-[#c25934]" />
                        {isGemini ? 'Google AI Studio Key' : 'Groq Console Key'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          keySaved
                            ? 'bg-[#e3f2eb] text-[#25684b] border border-[#2e7d5b]/30'
                            : 'bg-[#f4ece0] text-[#8a7868]'
                        }`}
                        title="Encrypted with Windows DPAPI tied to your Windows account"
                      >
                        <Lock className="w-2.5 h-2.5" />
                        {keySaved ? 'DPAPI Encrypted' : 'Not Saved'}
                      </span>
                    </div>

                    {keySaved && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#e3f2eb]/65 border border-[#2e7d5b]/25">
                        <span className="font-mono-num text-[11px] font-semibold text-[#25684b]">
                          {keyMasked}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleClearVaultKey()}
                          className="text-[10px] font-semibold text-[#ba3b3b] hover:underline cursor-pointer"
                        >
                          Remove Key
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1 flex items-center">
                        <input
                          type={showApiKey ? 'text' : 'password'}
                          value={keyDraft}
                          onChange={(e) => setKeyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveVaultKey();
                          }}
                          placeholder={
                            keySaved
                              ? 'Paste new key to replace...'
                              : isGemini
                              ? 'Paste free AIza... Gemini key'
                              : 'Paste free gsk_... Groq key'
                          }
                          aria-label="Free API Key"
                          className="w-full pl-2.5 pr-8 py-2 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs font-mono-num text-[#231a14] placeholder-[#9c8b7a]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowApiKey((v) => !v)}
                          className="absolute right-2 p-1 text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                          aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                        >
                          {showApiKey ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={savingKey || !keyDraft.trim()}
                        onClick={() => void handleSaveVaultKey()}
                        className="btn-tactile px-2.5 py-2 rounded-xl bg-[#2e7d5b] hover:bg-[#25684b] disabled:opacity-45 text-[#fffdf9] text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        {savingKey ? 'Saving...' : 'Save'}
                      </button>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-[#5e4d40]">
                          Model
                        </label>
                        <button
                          type="button"
                          disabled={loadingModels}
                          onClick={() => void handleFetchModels()}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#c25934] hover:underline disabled:opacity-50 cursor-pointer"
                          title="Fetch live available models from your API key"
                        >
                          <RefreshCw className={`w-2.5 h-2.5 ${loadingModels ? 'animate-spin' : ''}`} />
                          {loadingModels ? 'Checking...' : 'Refresh Models'}
                        </button>
                      </div>
                      {(() => {
                        const defaultOptions = isGemini
                          ? ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash']
                          : ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b'];
                        const liveList = isGemini ? fetchedModels.gemini : fetchedModels.groq;
                        const activeModel = isGemini ? ai.geminiModel : ai.groqModel;
                        const options = Array.from(
                          new Set([...(liveList.length > 0 ? liveList : defaultOptions), activeModel].filter(Boolean))
                        );

                        return (
                          <select
                            value={activeModel}
                            onChange={(e) =>
                              updateAi(
                                isGemini
                                  ? { geminiModel: e.target.value }
                                  : { groqModel: e.target.value }
                              )
                            }
                            aria-label="AI model"
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs font-medium text-[#231a14]"
                          >
                            {options.map((m) => (
                              <option key={m} value={m}>
                                {m === 'gemini-3.5-flash-lite' || m === 'llama-3.3-70b-versatile'
                                  ? `${m} (Recommended)`
                                  : m}
                              </option>
                            ))}
                          </select>
                        );
                      })()}
                    </div>

                    <p className="text-[10px] text-[#8a7868] leading-relaxed">
                      {isGemini
                        ? 'Free key from aistudio.google.com · Encrypted on disk using Windows DPAPI.'
                        : 'Free key from console.groq.com · Encrypted on disk using Windows DPAPI.'}
                    </p>
                  </section>
                );
              })()}

              {/* Style & Formatting Options */}
              <section className="space-y-3 p-3.5 rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                  Delivery Style &amp; Cues
                </div>

                <button
                  onClick={() => updateAi({ style: 'preserve' })}
                  className={`card-tactile w-full text-left p-2.5 rounded-xl border cursor-pointer ${
                    ai.style === 'preserve'
                      ? 'bg-[#faeae2] border-[#c25934] shadow-xs'
                      : 'bg-[#fbf6ee] border-[#e4d6c4] hover:bg-[#fffdf9]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[11px] font-bold ${
                        ai.style === 'preserve' ? 'text-[#c25934]' : 'text-[#231a14]'
                      }`}
                    >
                      Exact Words (Preserve)
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#e3f2eb] text-[#25684b]">
                      Verbatim
                    </span>
                  </div>
                  <p className="text-[10px] text-[#5e4d40] mt-0.5 leading-snug">
                    Separates Slides (#) &amp; Subtopics (##), cleans brackets, and flags placeholders without changing your words.
                  </p>
                </button>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'clean', label: 'Clean & Clear' },
                      { id: 'conversational', label: 'Conversational' },
                      { id: 'punchy', label: 'Short & Punchy' },
                      { id: 'formal', label: 'Keynote / Formal' },
                    ] as Array<{ id: AiOrganizeStyle; label: string }>
                  ).map((st) => (
                    <button
                      key={st.id}
                      onClick={() => updateAi({ style: st.id })}
                      className={`btn-tactile py-2 px-2 rounded-xl border text-[11px] font-semibold cursor-pointer ${
                        ai.style === st.id
                          ? 'bg-[#faeae2] border-[#c25934]/50 text-[#c25934]'
                          : 'bg-[#fbf6ee] border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 pt-1 border-t border-[#eee3d4]">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-medium text-[#231a14]">Auto-group # Chapters</span>
                    <input
                      type="checkbox"
                      checked={ai.addChapters}
                      onChange={(e) => updateAi({ addChapters: e.target.checked })}
                      className="w-4 h-4 accent-[#c25934]"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-medium text-[#231a14]">Add [PAUSE] &amp; [SMILE] cues</span>
                    <input
                      type="checkbox"
                      checked={ai.addCues}
                      onChange={(e) => updateAi({ addCues: e.target.checked })}
                      className="w-4 h-4 accent-[#c25934]"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-medium text-[#231a14]">Highlight **key words**</span>
                    <input
                      type="checkbox"
                      checked={ai.addEmphasis}
                      onChange={(e) => updateAi({ addEmphasis: e.target.checked })}
                      className="w-4 h-4 accent-[#c25934]"
                    />
                  </label>
                </div>

                <div className="pt-1 border-t border-[#eee3d4]">
                  <div className="flex justify-between text-[11px] text-[#5e4d40] mb-1.5">
                    <span className="font-medium">Target Length</span>
                    <span className="font-mono-num font-semibold text-[#c25934]">
                      {ai.targetMinutes === 0
                        ? 'Auto (Keep full)'
                        : `${ai.targetMinutes} min (~${ai.targetMinutes * playback.wpm}w)`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={ai.targetMinutes}
                    onChange={(e) => updateAi({ targetMinutes: Number(e.target.value) })}
                    className="warm-slider w-full"
                    aria-label="Target speaking length in minutes"
                  />
                </div>

                {ai.provider !== 'offline' && (
                  <div className="pt-1 border-t border-[#eee3d4]">
                    <label className="block text-[11px] font-medium text-[#5e4d40] mb-1">
                      Extra Instructions (Optional)
                    </label>
                    <input
                      type="text"
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      placeholder="e.g. Make intro hook stronger, add Malay greeting..."
                      className="w-full px-2.5 py-2 rounded-xl bg-[#fbf6ee] border border-[#e4d6c4] text-xs text-[#231a14] placeholder-[#9c8b7a]"
                    />
                  </div>
                )}
              </section>

              {/* Status & Action Buttons */}
              {aiError && (
                <div className="flex items-start gap-1.5 p-2.5 rounded-xl bg-[#fbe8e8] border border-[#ba3b3b]/30 text-[11px] text-[#8f2626]">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{aiError}</span>
                </div>
              )}

              {aiSummary && (
                <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-[#e3f2eb] border border-[#2e7d5b]/35 text-[11px] font-medium text-[#25684b]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{aiSummary}</span>
                </div>
              )}

              <div className="space-y-2">
                <button
                  disabled={organizing}
                  onClick={() => void handleOrganizeScript()}
                  className="btn-tactile w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#c25934] hover:bg-[#a94a28] disabled:opacity-60 text-[#fffdf9] font-semibold text-xs shadow-[var(--shadow-accent)] cursor-pointer"
                >
                  {organizing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Organizing Script...
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-4 h-4" />
                      Organize Active Script
                    </>
                  )}
                </button>

                {lastUndoSnapshot && lastUndoSnapshot.scriptId === activeScriptId && (
                  <button
                    onClick={() => {
                      undoLastOrganize();
                      setAiSummary(null);
                    }}
                    className="btn-tactile w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#fffdf9] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] font-semibold text-[11px] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Undo &amp; Restore Original Script
                  </button>
                )}
              </div>
            </>
          )}

          {tab === 'hotkeys' && (
            <section className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
                Global Windows Hotkeys
              </div>
              <p className="text-[11px] text-[#8a7868] leading-relaxed">
                These shortcuts work even when Zoom, PowerPoint, or OBS is focused.
              </p>

              <div className="space-y-2 pt-1">
                {[
                  ['Play / Pause / Voice Mic', 'Ctrl + Shift + Space'],
                  ['Speed Up (+10 WPM)', 'Ctrl + Shift + ↑'],
                  ['Slow Down (-10 WPM)', 'Ctrl + Shift + ↓'],
                  ['Toggle Click-Through', 'Ctrl + Shift + T'],
                  ['Show / Hide Prompter', 'Ctrl + Shift + H'],
                  ['Reset Script to Top', 'Ctrl + Shift + R'],
                ].map(([action, keys]) => (
                  <div
                    key={action}
                    className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)]"
                  >
                    <span className="font-medium text-[#231a14]">{action}</span>
                    <kbd className="px-2 py-0.5 rounded-lg bg-[#fbf6ee] border border-[#e4d6c4] border-b-2 border-b-[#d4c2ad] font-mono-num text-[10px] font-semibold text-[#c25934]">
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
};
