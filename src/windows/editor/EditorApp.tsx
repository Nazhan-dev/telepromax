import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import {
  Bookmark,
  Download,
  Eye,
  EyeOff,
  Gauge,
  Heading1,
  Heading2,
  Highlighter,
  Loader2,
  Lock,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shield,
  ShieldOff,
  Smile,
  Slash,
  Tag,
  Timer,
  Unlock,
  UserPlus,
  Wand2,
  Wind,
  X,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { estimateDurationSeconds, formatDuration, parseScript } from '../../engine/scriptParser';
import { organizeScriptSmart } from '../../engine/scriptOrganizer';
import {
  getNativeState,
  getVoiceModelInfo,
  listMonitors,
  setClickThrough,
  setStealthMode,
  togglePrompterVisibility,
} from '../../lib/tauriCommands';
import type { NativeState, PrompterProgress, VoiceStatus } from '../../types/teleprompter';
import { VoiceWaveBars } from '../../components/VoiceWaveBars';
import { ScriptSidebar } from './ScriptSidebar';
import { InspectorPanel } from './InspectorPanel';

interface SlashCommandItem {
  id: string;
  trigger: string;
  title: string;
  description: string;
  snippet: string;
  badgeColor: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'slide',
    trigger: '/slide',
    title: 'Slide / Chapter',
    description: 'Insert a major slide divider (#) for quick jumping',
    snippet: '\n# Slide — Title\n',
    badgeColor: 'bg-[#faeae2] text-[#c25934]',
    icon: Heading1,
  },
  {
    id: 'sub',
    trigger: '/sub',
    title: 'Sub-section Label',
    description: 'Add a non-spoken topic label (##) above a paragraph',
    snippet: '\n## Subtopic\n',
    badgeColor: 'bg-[#f4ece0] text-[#5e4d40]',
    icon: Heading2,
  },
  {
    id: 'pause',
    trigger: '/pause',
    title: 'Pause Cue',
    description: 'Insert a [PAUSE] badge to remind you to pause',
    snippet: ' [PAUSE] ',
    badgeColor: 'bg-[#fdf2dc] text-[#9c610b]',
    icon: Pause,
  },
  {
    id: 'smile',
    trigger: '/smile',
    title: 'Smile Cue',
    description: 'Insert a [SMILE] delivery reminder on screen',
    snippet: ' [SMILE] ',
    badgeColor: 'bg-[#fdf2dc] text-[#9c610b]',
    icon: Smile,
  },
  {
    id: 'breathe',
    trigger: '/breathe',
    title: 'Breathe Cue',
    description: 'Insert a [BREATHE] cue to pace your delivery',
    snippet: ' [BREATHE] ',
    badgeColor: 'bg-[#e3f2eb] text-[#25684b]',
    icon: Wind,
  },
  {
    id: 'bold',
    trigger: '/bold',
    title: 'Highlight Words',
    description: 'Emphasize key words (**text**) in accent color',
    snippet: ' **highlight** ',
    badgeColor: 'bg-[#faeae2] text-[#c25934]',
    icon: Highlighter,
  },
  {
    id: 'name',
    trigger: '/name',
    title: 'Name Placeholder',
    description: 'Insert a fillable Name 1 slot you can replace later',
    snippet: 'Name 1',
    badgeColor: 'bg-[#fdf2dc] text-[#8a5305]',
    icon: UserPlus,
  },
];

export const EditorApp: React.FC = () => {
  const {
    hydrated,
    scripts,
    activeScriptId,
    playback,
    voice,
    ai,
    lastUndoSnapshot,
    voiceStatus,
    nativeState,
    progress,
    isPlaying,
    hydrate,
    broadcastSync,
    setNativeState,
    setMonitors,
    setProgress,
    setVoiceStatus,
    setVoiceModel,
    updateActiveScript,
    applyOrganizedScript,
    undoLastOrganize,
    replacePlaceholder,
    updatePlayback,
    adjustWpm,
    sendPlaybackCommand,
  } = useTeleprompterStore();

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement | null>(null);

  const [quickOrganizing, setQuickOrganizing] = useState(false);
  const [quickOrgError, setQuickOrgError] = useState<string | null>(null);
  const [editingPlaceholder, setEditingPlaceholder] = useState<string | null>(null);
  const [placeholderValue, setPlaceholderValue] = useState('');

  // Notion-style "/" command menu state
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashStartIdx, setSlashStartIdx] = useState<number | null>(null);
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);

  const activeScript = useMemo(
    () => scripts.find((s) => s.id === activeScriptId) ?? scripts[0] ?? null,
    [scripts, activeScriptId]
  );

  const parsed = useMemo(
    () => parseScript(activeScript?.content ?? ''),
    [activeScript?.content]
  );

  // Merge plain-text / curly placeholders + extracted Organize placeholders still present in text
  const activePlaceholders = useMemo(() => {
    const content = activeScript?.content ?? '';
    const merged: string[] = [];
    const seen = new Set<string>();

    for (const p of parsed.placeholders) {
      if (!seen.has(p)) {
        seen.add(p);
        merged.push(p);
      }
    }
    for (const p of activeScript?.detectedPlaceholders ?? []) {
      if (!seen.has(p) && content.includes(p)) {
        seen.add(p);
        merged.push(p);
      }
    }
    return merged;
  }, [activeScript?.content, activeScript?.detectedPlaceholders, parsed.placeholders]);

  const filteredSlashCommands = useMemo(() => {
    const q = slashQuery.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (c) =>
        c.trigger.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
  }, [slashQuery]);

  const totalEstSeconds = useMemo(
    () => estimateDurationSeconds(parsed.spokenWordCount, playback.wpm),
    [parsed.spokenWordCount, playback.wpm]
  );

  useEffect(() => {
    void hydrate().then(() => broadcastSync());
    void getNativeState().then(setNativeState).catch(() => {});
    void listMonitors().then(setMonitors).catch(() => {});
    void getVoiceModelInfo().then(setVoiceModel).catch(() => {});

    const unsubs: Array<() => void> = [];
    const bind = async () => {
      unsubs.push(
        await listen('telepromax:request-sync', () => {
          void useTeleprompterStore.getState().broadcastSync();
        })
      );
      unsubs.push(
        await listen<NativeState>('telepromax:native-state', (e) => {
          setNativeState(e.payload);
        })
      );
      unsubs.push(
        await listen<PrompterProgress>('telepromax:progress', (e) => {
          setProgress(e.payload);
        })
      );
      unsubs.push(
        await listen<VoiceStatus>('telepromax:voice-status', (e) => {
          setVoiceStatus(e.payload);
        })
      );
      unsubs.push(
        await listen<string>('telepromax:action', (e) => {
          if (e.payload === 'speed-up') {
            useTeleprompterStore.getState().adjustWpm(10);
          } else if (e.payload === 'speed-down') {
            useTeleprompterStore.getState().adjustWpm(-10);
          }
        })
      );
    };

    void bind();
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [broadcastSync, hydrate, setMonitors, setNativeState, setProgress, setVoiceModel, setVoiceStatus]);

  // Close slash menu on outside click
  useEffect(() => {
    if (!slashOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (slashMenuRef.current && !slashMenuRef.current.contains(e.target as Node)) {
        setSlashOpen(false);
        setSlashStartIdx(null);
        setSlashQuery('');
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [slashOpen]);

  const applySlashCommand = (cmd: SlashCommandItem) => {
    const ta = textareaRef.current;
    if (!activeScript) return;

    const cursorPos = ta?.selectionStart ?? activeScript.content.length;
    const replaceStart = slashStartIdx !== null ? slashStartIdx : cursorPos;
    const replaceEnd = slashStartIdx !== null ? cursorPos : ta?.selectionEnd ?? cursorPos;

    const next =
      activeScript.content.slice(0, replaceStart) +
      cmd.snippet +
      activeScript.content.slice(replaceEnd);

    updateActiveScript({ content: next });
    setSlashOpen(false);
    setSlashStartIdx(null);
    setSlashQuery('');
    setSlashSelectedIdx(0);

    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      const pos = replaceStart + cmd.snippet.length;
      ta.setSelectionRange(pos, pos);
    });
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const cursor = e.target.selectionStart ?? val.length;
    updateActiveScript({ content: val });

    // Detect Notion-style "/command" typed right at start of line or after whitespace
    const beforeCursor = val.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|\s)(\/[a-z]*)$/i);
    if (match) {
      const slashToken = match[1];
      const tokenStart = cursor - slashToken.length;
      setSlashOpen(true);
      setSlashStartIdx(tokenStart);
      setSlashQuery(slashToken.slice(1));
      setSlashSelectedIdx(0);
    } else if (slashOpen && slashStartIdx !== null) {
      setSlashOpen(false);
      setSlashStartIdx(null);
      setSlashQuery('');
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!slashOpen) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      setSlashOpen(false);
      setSlashStartIdx(null);
      setSlashQuery('');
      return;
    }

    if (filteredSlashCommands.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSlashSelectedIdx((idx) => (idx + 1) % filteredSlashCommands.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSlashSelectedIdx(
        (idx) => (idx - 1 + filteredSlashCommands.length) % filteredSlashCommands.length
      );
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const chosen = filteredSlashCommands[slashSelectedIdx] ?? filteredSlashCommands[0];
      if (chosen) applySlashCommand(chosen);
    }
  };

  const handleExport = async () => {
    if (!activeScript) return;
    try {
      const path = await save({
        defaultPath: `${activeScript.title.replace(/[^a-z0-9-_ ]/gi, '_') || 'script'}.md`,
        filters: [{ name: 'Markdown / Text', extensions: ['md', 'txt'] }],
      });
      if (!path) return;
      await writeTextFile(path, activeScript.content);
    } catch {
      // Cancelled
    }
  };

  const handleQuickOrganize = async () => {
    if (!activeScript) return;
    setQuickOrgError(null);
    setQuickOrganizing(true);
    try {
      const outcome = await organizeScriptSmart({
        title: activeScript.title,
        content: activeScript.content,
        wpm: playback.wpm,
        ai,
      });
      applyOrganizedScript(
        outcome.organizedContent,
        outcome.suggestedTitle,
        outcome.extractedPlaceholders
      );
    } catch (err) {
      setQuickOrgError(err instanceof Error ? err.message : String(err));
    } finally {
      setQuickOrganizing(false);
    }
  };

  const applyPlaceholderFill = () => {
    if (!editingPlaceholder || !placeholderValue.trim()) return;
    replacePlaceholder(editingPlaceholder, placeholderValue.trim());
    setEditingPlaceholder(null);
    setPlaceholderValue('');
  };

  if (!hydrated) {
    return (
      <div className="w-full h-full flex items-center justify-center atelier-canvas text-[#5e4d40] text-sm">
        Loading TeleproMax...
      </div>
    );
  }

  const isVoiceMode = playback.scrollMode === 'voice';
  const statusLabel = isPlaying
    ? isVoiceMode
      ? voiceStatus.isSpeaking
        ? 'Voice Tracking'
        : 'Mic Listening'
      : 'On Air'
    : nativeState.studioFullscreen
    ? 'Studio Fullscreen'
    : 'Webcam Overlay';

  return (
    <div className="w-full h-full flex flex-col atelier-canvas text-[#231a14] select-none anim-rise">
      {/* Top Transport & Native Status Bar */}
      <header className="shrink-0 h-15 px-4 flex items-center justify-between gap-4 bg-[#fffdf9]/92 backdrop-blur-md border-b border-[#e4d6c4]">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#c25934] to-[#de7b4b] flex items-center justify-center font-editorial font-bold text-[#fffdf9] text-sm tracking-tight shadow-[var(--shadow-accent)]">
            TM
          </div>
          <div>
            <div className="font-editorial text-[17px] font-bold tracking-tight text-[#231a14] leading-none">
              TeleproMax
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[#8a7868] mt-1 font-medium">
              <span
                className={`w-1.5 h-1.5 rounded-full transition-colors ${
                  isPlaying
                    ? isVoiceMode
                      ? 'bg-[#2e7d5b]'
                      : 'bg-[#c25934]'
                    : 'bg-[#cbbba6]'
                }`}
              />
              <span>{statusLabel}</span>
            </div>
          </div>
        </div>

        {/* Center Live Playback Transport */}
        <div className="flex items-center gap-2 flex-1 max-w-3xl justify-center">
          {/* Auto vs Voice Mode Segmented Switch */}
          <div className="flex items-center p-0.5 rounded-xl bg-[#f4ece0] border border-[#e4d6c4] text-[11px]">
            <button
              onClick={() => updatePlayback({ scrollMode: 'auto' })}
              className={`btn-tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] font-semibold cursor-pointer ${
                !isVoiceMode
                  ? 'bg-[#fffdf9] text-[#c25934] shadow-xs border border-[#e4d6c4]/80'
                  : 'text-[#5e4d40] hover:text-[#231a14]'
              }`}
              title="Timed WPM auto-scroll"
              aria-label="Timed Auto Scroll Mode"
            >
              <Gauge className="w-3.5 h-3.5" />
              Auto
            </button>
            <button
              onClick={() => updatePlayback({ scrollMode: 'voice' })}
              className={`btn-tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] font-semibold cursor-pointer ${
                isVoiceMode
                  ? 'bg-[#fffdf9] text-[#2e7d5b] shadow-xs border border-[#2e7d5b]/30'
                  : 'text-[#5e4d40] hover:text-[#231a14]'
              }`}
              title={`Voice-activated scroll (${voice.engine === 'word-sync' ? 'Word-Sync AI' : 'Voice-Flow VAD'})`}
              aria-label="Voice Activated Scroll Mode"
            >
              <Mic className="w-3.5 h-3.5" />
              Voice
            </button>
          </div>

          <button
            onClick={() => void sendPlaybackCommand({ type: 'toggle-play' })}
            className={`btn-tactile flex items-center gap-2 px-4 py-2 rounded-xl font-semibold text-xs cursor-pointer ${
              isVoiceMode
                ? isPlaying
                  ? 'bg-[#25684b] hover:bg-[#1e573e] text-[#fffdf9] shadow-[var(--shadow-sage)] pulse-sage'
                  : 'bg-[#2e7d5b] hover:bg-[#25684b] text-[#fffdf9] shadow-[var(--shadow-sage)]'
                : isPlaying || progress.countdownRemaining > 0
                ? 'bg-[#c47e17] hover:bg-[#ad6d12] text-[#fffdf9] shadow-md pulse-terracotta'
                : 'bg-[#c25934] hover:bg-[#a94a28] text-[#fffdf9] shadow-[var(--shadow-accent)]'
            }`}
            title="Play / Pause (Ctrl+Shift+Space)"
            aria-label={isPlaying ? 'Pause Teleprompter' : 'Start Teleprompter'}
          >
            {isVoiceMode ? (
              isPlaying ? (
                <VoiceWaveBars
                  level={voiceStatus.audioLevel}
                  speaking={voiceStatus.isSpeaking}
                  light
                />
              ) : (
                <Mic className="w-4 h-4" />
              )
            ) : isPlaying ? (
              <Pause className="w-4 h-4" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            <span>
              {isVoiceMode
                ? voiceStatus.modelLoading
                  ? 'Loading AI...'
                  : isPlaying
                  ? voiceStatus.isSpeaking
                    ? 'Listening'
                    : 'Stop Mic'
                  : 'Voice Start'
                : progress.countdownRemaining > 0
                ? `Starting in ${progress.countdownRemaining}...`
                : isPlaying
                ? 'Pause'
                : 'Start'}
            </span>
          </button>

          <button
            onClick={() => void sendPlaybackCommand({ type: 'reset' })}
            className="btn-tactile p-2 rounded-xl bg-[#f4ece0] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14] cursor-pointer"
            title="Reset to top (Ctrl+Shift+R)"
            aria-label="Reset script to top"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* WPM Speed Control */}
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#f4ece0] border border-[#e4d6c4]">
            <button
              onClick={() => adjustWpm(-10)}
              className="btn-tactile p-0.5 rounded hover:bg-[#ebe0d0] text-[#5e4d40] cursor-pointer"
              title="Slow down (-10 WPM)"
              aria-label="Slow down 10 words per minute"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={60}
              max={280}
              step={5}
              value={playback.wpm}
              onChange={(e) => updatePlayback({ wpm: Number(e.target.value) })}
              className="warm-slider w-24"
              aria-label="Reading speed in words per minute"
            />
            <button
              onClick={() => adjustWpm(10)}
              className="btn-tactile p-0.5 rounded hover:bg-[#ebe0d0] text-[#5e4d40] cursor-pointer"
              title="Speed up (+10 WPM)"
              aria-label="Speed up 10 words per minute"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono-num text-xs font-semibold text-[#c25934] w-16 text-right">
              {playback.wpm} WPM
            </span>
          </div>

          {/* Countdown Selector */}
          <div
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#f4ece0] border border-[#e4d6c4] text-xs"
            title="Countdown before scroll starts"
          >
            <Timer className="w-3.5 h-3.5 text-[#8a7868]" />
            <select
              value={playback.countdownSeconds}
              onChange={(e) => updatePlayback({ countdownSeconds: Number(e.target.value) })}
              className="bg-transparent text-[#231a14] font-medium focus:outline-none cursor-pointer"
              aria-label="Countdown seconds"
            >
              <option value={0} className="bg-[#fffdf9] text-[#231a14]">
                0s
              </option>
              <option value={3} className="bg-[#fffdf9] text-[#231a14]">
                3s
              </option>
              <option value={5} className="bg-[#fffdf9] text-[#231a14]">
                5s
              </option>
            </select>
          </div>
        </div>

        {/* Right Quick Native Status Toggles */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() =>
              void setStealthMode(!nativeState.stealthEnabled).then(setNativeState).catch(() => {})
            }
            className={`btn-tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              nativeState.stealthEnabled
                ? 'bg-[#e3f2eb] border-[#2e7d5b]/40 text-[#25684b]'
                : 'bg-[#f4ece0] border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14]'
            }`}
            title="Toggle Hide from OBS / Zoom / Teams screen capture"
            aria-label="Toggle Stealth Mode"
          >
            {nativeState.stealthEnabled ? (
              <Shield className="w-3.5 h-3.5" />
            ) : (
              <ShieldOff className="w-3.5 h-3.5" />
            )}
            <span>{nativeState.stealthEnabled ? 'Stealth ON' : 'Stealth OFF'}</span>
          </button>

          <button
            onClick={() =>
              void setClickThrough(!nativeState.clickThrough).then(setNativeState).catch(() => {})
            }
            className={`btn-tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              nativeState.clickThrough
                ? 'bg-[#fdf2dc] border-[#c47e17]/45 text-[#9c610b]'
                : 'bg-[#f4ece0] border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14]'
            }`}
            title="Toggle Click-Through Lock (Ctrl+Shift+T)"
            aria-label="Toggle Click-Through Lock"
          >
            {nativeState.clickThrough ? (
              <Lock className="w-3.5 h-3.5" />
            ) : (
              <Unlock className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">
              {nativeState.clickThrough ? 'Click-Thru' : 'Interactive'}
            </span>
          </button>

          <button
            onClick={() =>
              void togglePrompterVisibility().then(setNativeState).catch(() => {})
            }
            className={`btn-tactile p-2 rounded-xl border cursor-pointer ${
              nativeState.prompterVisible
                ? 'bg-[#faeae2] border-[#c25934]/40 text-[#c25934]'
                : 'bg-[#f4ece0] border-[#e4d6c4] text-[#8a7868] hover:text-[#231a14]'
            }`}
            title="Show / Hide Prompter Window (Ctrl+Shift+H)"
            aria-label={nativeState.prompterVisible ? 'Hide Prompter Window' : 'Show Prompter Window'}
          >
            {nativeState.prompterVisible ? (
              <Eye className="w-4 h-4" />
            ) : (
              <EyeOff className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Live Scrubbable Progress Strip */}
      <div className="shrink-0 h-8 px-4 flex items-center gap-3 bg-[#f7efe4]/80 border-b border-[#e4d6c4] text-[11px] text-[#5e4d40]">
        <span className="font-mono-num font-semibold text-[#c25934] w-11">
          {Math.round(progress.progress * 100)}%
        </span>
        <div className="relative flex-1 flex items-center">
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(progress.progress * 1000)}
            onChange={(e) =>
              void sendPlaybackCommand({
                type: 'seek-progress',
                progress: Number(e.target.value) / 1000,
              })
            }
            className="warm-slider w-full"
            title="Scrub teleprompter position"
            aria-label="Scrub teleprompter reading progress"
          />
        </div>
        <span className="font-mono-num font-medium text-[#5e4d40]">
          {progress.maxScrollY > 0
            ? `${formatDuration(progress.remainingSeconds)} left`
            : `Est. ${formatDuration(totalEstSeconds)}`}
        </span>
      </div>

      {/* Main 3-Column Atelier Body */}
      <div className="flex-1 min-h-0 flex">
        <ScriptSidebar />

        {/* Center Floating Paper Script Canvas */}
        <main className="flex-1 min-w-0 flex flex-col p-4 overflow-hidden">
          <div className="relative flex-1 min-h-0 flex flex-col rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] overflow-hidden">
            {/* Clean Script Title Bar + Notion-style "/ Commands" + Export */}
            <div className="px-6 py-3.5 border-b border-[#eee3d4] flex items-center justify-between gap-3 bg-[#fffdf9]">
              <input
                type="text"
                value={activeScript?.title ?? ''}
                onChange={(e) => updateActiveScript({ title: e.target.value })}
                placeholder="Untitled Script..."
                aria-label="Script title"
                className="flex-1 min-w-[200px] bg-transparent font-editorial text-2xl font-semibold tracking-tight text-[#231a14] placeholder-[#b9a896] focus:outline-none"
              />

              <div className="relative flex items-center gap-1.5 text-xs font-medium">
                <button
                  onClick={() => {
                    setSlashStartIdx(null);
                    setSlashQuery('');
                    setSlashSelectedIdx(0);
                    setSlashOpen((o) => !o);
                  }}
                  className={`btn-tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer ${
                    slashOpen
                      ? 'bg-[#faeae2] border-[#c25934]/50 text-[#c25934]'
                      : 'bg-[#f6efe4] hover:bg-[#ebe0d0] border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14]'
                  }`}
                  title="Insert slides, cues, highlights, or placeholders (or type / in the editor)"
                >
                  <Slash className="w-3.5 h-3.5 text-[#c25934]" />
                  <span>Commands</span>
                </button>

                <button
                  onClick={() => void handleExport()}
                  className="btn-tactile p-1.5 rounded-xl bg-[#f6efe4] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14] cursor-pointer"
                  title="Export script as .md"
                  aria-label="Export script as Markdown"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>

                {/* Notion-style "/" Slash Command Popover */}
                {slashOpen && (
                  <div
                    ref={slashMenuRef}
                    role="menu"
                    className="anim-dropdown absolute right-0 top-full mt-2 w-80 p-1.5 rounded-2xl bg-[#fffdf9] border border-[#d9c4ad] shadow-[var(--shadow-lift)] z-50"
                  >
                    <div className="px-2.5 py-1.5 flex items-center justify-between border-b border-[#eee3d4] mb-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#8a7868]">
                        {slashQuery ? `Commands matching "/${slashQuery}"` : 'Insert Command'}
                      </span>
                      <span className="text-[10px] text-[#8a7868] font-mono-num">
                        ↑↓ · Enter
                      </span>
                    </div>

                    {filteredSlashCommands.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-[#8a7868] text-center">
                        No matching command
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto space-y-0.5">
                        {filteredSlashCommands.map((cmd, idx) => {
                          const Icon = cmd.icon;
                          const isSelected = idx === slashSelectedIdx;
                          return (
                            <button
                              key={cmd.id}
                              role="menuitem"
                              onMouseEnter={() => setSlashSelectedIdx(idx)}
                              onClick={() => applySlashCommand(cmd)}
                              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                                isSelected
                                  ? 'bg-[#faeae2]/85 ring-1 ring-[#c25934]/35'
                                  : 'hover:bg-[#f6efe4]'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${cmd.badgeColor}`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </span>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[#231a14]">
                                    {cmd.title}
                                  </span>
                                  <kbd className="px-1.5 py-0.5 rounded bg-[#fbf6ee] border border-[#e4d6c4] font-mono-num text-[10px] font-semibold text-[#c25934]">
                                    {cmd.trigger}
                                  </kbd>
                                </div>
                                <div className="text-[10px] text-[#5e4d40] truncate mt-0.5">
                                  {cmd.description}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {quickOrgError && (
              <div className="px-6 py-2 bg-[#fbe8e8] border-b border-[#ba3b3b]/25 flex items-center justify-between text-xs text-[#8f2626]">
                <span>{quickOrgError}</span>
                <button
                  onClick={() => setQuickOrgError(null)}
                  className="p-0.5 hover:bg-[#ba3b3b]/15 rounded cursor-pointer"
                  aria-label="Dismiss error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Quick-Jump Section Markers */}
            {parsed.sections.length > 0 && (
              <div className="px-6 py-2.5 border-b border-[#eee3d4] bg-[#fbf6ee]/65 flex items-center gap-1.5 overflow-x-auto">
                <Bookmark className="w-3.5 h-3.5 text-[#c25934] shrink-0" />
                <span className="text-[11px] font-medium text-[#8a7868] mr-1 shrink-0">
                  Slides / Chapters:
                </span>
                {parsed.sections.map((sec) => (
                  <button
                    key={sec.id}
                    onClick={() =>
                      void sendPlaybackCommand({ type: 'jump-section', sectionId: sec.id })
                    }
                    className="btn-tactile px-2.5 py-1 rounded-full bg-[#fffdf9] hover:bg-[#faeae2] border border-[#e4d6c4] hover:border-[#c25934]/45 text-[11px] font-medium text-[#5e4d40] hover:text-[#c25934] shrink-0 cursor-pointer"
                  >
                    {sec.title}
                  </button>
                ))}
              </div>
            )}

            {/* Quick-Fill Placeholders Bar (Name 1, Member 2's Name, etc.) */}
            {activePlaceholders.length > 0 && (
              <div className="px-6 py-2 border-b border-[#eee3d4] bg-[#fdf2dc]/45 flex flex-wrap items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#9c610b] shrink-0" />
                <span className="text-[11px] font-medium text-[#8a5305] mr-1 shrink-0">
                  Fill Placeholders ({activePlaceholders.length}):
                </span>
                {activePlaceholders.map((ph) =>
                  editingPlaceholder === ph ? (
                    <div
                      key={ph}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#fffdf9] border border-[#c25934]"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={placeholderValue}
                        onChange={(e) => setPlaceholderValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyPlaceholderFill();
                          if (e.key === 'Escape') {
                            setEditingPlaceholder(null);
                            setPlaceholderValue('');
                          }
                        }}
                        placeholder={`Replace "${ph}"...`}
                        className="w-32 bg-transparent text-[11px] text-[#231a14] focus:outline-none"
                      />
                      <button
                        onClick={applyPlaceholderFill}
                        className="px-1.5 py-0.5 rounded-full bg-[#c25934] text-[#fffdf9] text-[10px] font-semibold cursor-pointer"
                      >
                        Apply
                      </button>
                      <button
                        onClick={() => {
                          setEditingPlaceholder(null);
                          setPlaceholderValue('');
                        }}
                        className="text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                        aria-label="Cancel placeholder fill"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      key={ph}
                      onClick={() => {
                        setEditingPlaceholder(ph);
                        setPlaceholderValue('');
                      }}
                      className="btn-tactile px-2.5 py-0.5 rounded-full bg-[#fffdf9] hover:bg-[#fdf2dc] border border-dashed border-[#c47e17]/55 text-[11px] font-medium text-[#8a5305] cursor-pointer"
                      title={`Click to replace "${ph}" across this script`}
                    >
                      {ph}
                    </button>
                  )
                )}
              </div>
            )}

            {/* Script Textarea */}
            <div className="flex-1 min-h-0 px-6 py-5 flex flex-col">
              <textarea
                ref={textareaRef}
                value={activeScript?.content ?? ''}
                onChange={handleTextareaChange}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Write or paste your script here... Type / anytime for slides, cues, highlights, or placeholders."
                spellCheck
                aria-label="Script content"
                className="flex-1 w-full resize-none bg-transparent text-[15px] leading-8 text-[#231a14] placeholder-[#b9a896] focus:outline-none select-text"
              />
            </div>

            {/* Bottom Action & Stats Bar (with Organize Script below) */}
            <footer className="shrink-0 h-12 px-6 flex items-center justify-between gap-3 border-t border-[#eee3d4] bg-[#fbf6ee]/85 text-[11px] text-[#8a7868]">
              <div className="flex items-center gap-3.5 font-medium truncate">
                <span>
                  <strong className="text-[#231a14] font-semibold">{parsed.spokenWordCount}</strong>{' '}
                  spoken words
                </span>
                <span>
                  <strong className="text-[#231a14] font-semibold">{parsed.sections.length}</strong>{' '}
                  slides
                </span>
                <span>
                  Est.{' '}
                  <strong className="text-[#c25934] font-mono-num">
                    {formatDuration(totalEstSeconds)}
                  </strong>{' '}
                  @ {playback.wpm} WPM
                </span>
                <span className="hidden xl:inline text-[#a08f7e]">· Type / for commands</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {lastUndoSnapshot && lastUndoSnapshot.scriptId === activeScriptId && (
                  <button
                    onClick={() => undoLastOrganize()}
                    className="btn-tactile flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#fffdf9] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] font-semibold cursor-pointer"
                    title="Restore original script before Organize"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Undo
                  </button>
                )}

                <button
                  disabled={quickOrganizing}
                  onClick={() => void handleQuickOrganize()}
                  className="btn-tactile flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#c25934] hover:bg-[#a94a28] disabled:opacity-60 text-[#fffdf9] font-semibold text-xs shadow-[var(--shadow-accent)] cursor-pointer"
                  title={`Clean & separate slides, subtopics, and placeholders (${ai.provider === 'offline' ? 'Instant Offline' : ai.provider.toUpperCase()} · ${ai.style})`}
                >
                  {quickOrganizing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>{quickOrganizing ? 'Organizing...' : 'Organize Script'}</span>
                </button>
              </div>
            </footer>
          </div>
        </main>

        <InspectorPanel />
      </div>
    </div>
  );
};
