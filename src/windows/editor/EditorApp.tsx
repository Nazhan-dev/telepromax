import React, { useEffect, useMemo, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import {
  Bookmark,
  Download,
  Eye,
  EyeOff,
  Gauge,
  Lock,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shield,
  ShieldOff,
  Timer,
  Unlock,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { estimateDurationSeconds, formatDuration, parseScript } from '../../engine/scriptParser';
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

export const EditorApp: React.FC = () => {
  const {
    hydrated,
    scripts,
    activeScriptId,
    playback,
    voice,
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
    updatePlayback,
    adjustWpm,
    sendPlaybackCommand,
  } = useTeleprompterStore();

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeScript = useMemo(
    () => scripts.find((s) => s.id === activeScriptId) ?? scripts[0] ?? null,
    [scripts, activeScriptId]
  );

  const parsed = useMemo(
    () => parseScript(activeScript?.content ?? ''),
    [activeScript?.content]
  );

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

  const insertSnippet = (snippet: string) => {
    const ta = textareaRef.current;
    if (!ta || !activeScript) return;
    const start = ta.selectionStart ?? activeScript.content.length;
    const end = ta.selectionEnd ?? activeScript.content.length;
    const next =
      activeScript.content.slice(0, start) + snippet + activeScript.content.slice(end);
    updateActiveScript({ content: next });
    requestAnimationFrame(() => {
      ta.focus();
      const pos = start + snippet.length;
      ta.setSelectionRange(pos, pos);
    });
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
          <div className="flex-1 min-h-0 flex flex-col rounded-2xl bg-[#fffdf9] border border-[#e4d6c4] shadow-[var(--shadow-paper)] overflow-hidden">
            {/* Script Title & Cue Helpers */}
            <div className="px-6 py-4 border-b border-[#eee3d4] flex flex-wrap items-center justify-between gap-3 bg-[#fffdf9]">
              <input
                type="text"
                value={activeScript?.title ?? ''}
                onChange={(e) => updateActiveScript({ title: e.target.value })}
                placeholder="Untitled Script..."
                aria-label="Script title"
                className="flex-1 min-w-[200px] bg-transparent font-editorial text-2xl font-semibold tracking-tight text-[#231a14] placeholder-[#b9a896] focus:outline-none"
              />

              <div className="flex items-center gap-1.5 text-[11px] font-medium">
                <button
                  onClick={() => insertSnippet('\n# New Section\n')}
                  className="btn-tactile px-2.5 py-1.5 rounded-lg bg-[#f6efe4] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#c25934] cursor-pointer"
                >
                  + # Section
                </button>
                <button
                  onClick={() => insertSnippet(' [PAUSE] ')}
                  className="btn-tactile px-2.5 py-1.5 rounded-lg bg-[#fdf2dc] hover:bg-[#fbe8c2] border border-[#e9cf9c] text-[#9c610b] cursor-pointer"
                >
                  + [PAUSE]
                </button>
                <button
                  onClick={() => insertSnippet(' **emphasis** ')}
                  className="btn-tactile px-2.5 py-1.5 rounded-lg bg-[#f6efe4] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#231a14] font-semibold cursor-pointer"
                >
                  + **Bold**
                </button>
                <button
                  onClick={() => void handleExport()}
                  className="btn-tactile p-1.5 rounded-lg bg-[#f6efe4] hover:bg-[#ebe0d0] border border-[#e4d6c4] text-[#5e4d40] hover:text-[#231a14] cursor-pointer"
                  title="Export script as .md"
                  aria-label="Export script as Markdown"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Quick-Jump Section Markers */}
            {parsed.sections.length > 0 && (
              <div className="px-6 py-2.5 border-b border-[#eee3d4] bg-[#fbf6ee]/65 flex items-center gap-1.5 overflow-x-auto">
                <Bookmark className="w-3.5 h-3.5 text-[#c25934] shrink-0" />
                <span className="text-[11px] font-medium text-[#8a7868] mr-1 shrink-0">
                  Chapters:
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

            {/* Script Textarea */}
            <div className="flex-1 min-h-0 px-6 py-5 flex flex-col">
              <textarea
                ref={textareaRef}
                value={activeScript?.content ?? ''}
                onChange={(e) => updateActiveScript({ content: e.target.value })}
                placeholder="Write or paste your script here... Use # for chapters, [PAUSE] for stage cues, and **text** for emphasis."
                spellCheck
                aria-label="Script content"
                className="flex-1 w-full resize-none bg-transparent text-[15px] leading-8 text-[#231a14] placeholder-[#b9a896] focus:outline-none select-text"
              />
            </div>

            {/* Editor Footer Stats */}
            <footer className="shrink-0 h-9 px-6 flex items-center justify-between border-t border-[#eee3d4] bg-[#fbf6ee]/75 text-[11px] text-[#8a7868]">
              <div className="flex items-center gap-4 font-medium">
                <span>
                  <strong className="text-[#231a14] font-semibold">{parsed.spokenWordCount}</strong>{' '}
                  spoken words
                </span>
                <span>
                  <strong className="text-[#231a14] font-semibold">{parsed.sections.length}</strong>{' '}
                  chapters
                </span>
                <span>
                  Est. read time:{' '}
                  <strong className="text-[#c25934] font-mono-num">
                    {formatDuration(totalEstSeconds)}
                  </strong>{' '}
                  @ {playback.wpm} WPM
                </span>
              </div>
              <span className="text-[#2e7d5b] font-medium">Auto-saved locally</span>
            </footer>
          </div>
        </main>

        <InspectorPanel />
      </div>
    </div>
  );
};
