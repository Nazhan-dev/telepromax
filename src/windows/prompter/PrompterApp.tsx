import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import {
  EyeOff,
  FlipHorizontal2,
  GripHorizontal,
  Lock,
  Mic,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shield,
  SlidersHorizontal,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { parseScript } from '../../engine/scriptParser';
import { computeAutoScrollVelocity, stepScrollDriver } from '../../engine/scrollEngine';
import { VoiceController } from '../../engine/voiceController';
import { VoiceWaveBars } from '../../components/VoiceWaveBars';
import {
  getNativeState,
  setClickThrough,
  setStudioFullscreen,
  showEditorWindow,
  togglePrompterVisibility,
} from '../../lib/tauriCommands';
import type {
  FontFamilyOption,
  MirrorMode,
  NativeState,
  PlaybackCommand,
  PrompterProgress,
  SyncPayload,
  VoiceStatus,
} from '../../types/teleprompter';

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
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return false;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  // Relative luminance heuristic
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma > 165;
}

function getFontFamilyCss(opt: FontFamilyOption): string {
  switch (opt) {
    case 'serif':
      return '"Newsreader", Georgia, "Times New Roman", serif';
    case 'mono':
      return '"JetBrains Mono", "Cascadia Code", Consolas, monospace';
    case 'high-legibility':
      return 'Verdana, "Segoe UI", sans-serif';
    default:
      return '"Plus Jakarta Sans", "Segoe UI", Inter, system-ui, -apple-system, sans-serif';
  }
}

function getMirrorTransform(mode: MirrorMode): string {
  switch (mode) {
    case 'horizontal':
      return 'scaleX(-1)';
    case 'vertical':
      return 'scaleY(-1)';
    case 'both':
      return 'scale(-1, -1)';
    default:
      return 'none';
  }
}

export const PrompterApp: React.FC = () => {
  const {
    scripts,
    activeScriptId,
    appearance,
    playback,
    voice,
    nativeState,
    hydrate,
    applyRemoteSync,
    setNativeState,
  } = useTeleprompterStore();

  const activeScript = useMemo(
    () => scripts.find((s) => s.id === activeScriptId) ?? scripts[0] ?? null,
    [scripts, activeScriptId]
  );

  const parsed = useMemo(
    () => parseScript(activeScript?.content ?? ''),
    [activeScript?.content]
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [countdownRemaining, setCountdownRemaining] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [hudHovered, setHudHovered] = useState(false);

  // Phase 2 voice state
  const [activeWordIndex, setActiveWordIndex] = useState(-1);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceModelLoading, setVoiceModelLoading] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const scrollYRef = useRef(0);
  const maxScrollYRef = useRef(0);
  const isPlayingRef = useRef(false);
  const countdownRef = useRef(0);
  const rampStartRef = useRef<number>(0);
  const lastEmitRef = useRef<number>(0);
  const lastVoiceEmitRef = useRef<number>(0);

  const voiceTargetYRef = useRef<number | null>(null);
  const voiceSpeakingRef = useRef(false);
  const voiceStatusRef = useRef<VoiceStatus>({
    active: false,
    engine: voice.engine,
    listening: false,
    isSpeaking: false,
    audioLevel: 0,
    activeWordIndex: -1,
    lastTranscript: '',
    modelLoading: false,
    error: null,
  });
  const voiceCtrlRef = useRef<VoiceController | null>(null);

  const appearanceRef = useRef(appearance);
  const playbackRef = useRef(playback);
  const voiceRef = useRef(voice);
  const parsedRef = useRef(parsed);

  useEffect(() => {
    appearanceRef.current = appearance;
  }, [appearance]);

  useEffect(() => {
    playbackRef.current = playback;
  }, [playback]);

  useEffect(() => {
    voiceRef.current = voice;
    voiceCtrlRef.current?.updateSettings(voice);
  }, [voice]);

  useEffect(() => {
    parsedRef.current = parsed;
    voiceCtrlRef.current?.setScriptWords(parsed.spokenWords);
  }, [parsed]);

  const emitVoiceStatus = useCallback((patch: Partial<VoiceStatus>, force = false) => {
    voiceStatusRef.current = { ...voiceStatusRef.current, ...patch };
    const now = performance.now();
    if (!force && now - lastVoiceEmitRef.current < 80) return;
    lastVoiceEmitRef.current = now;
    void emit('telepromax:voice-status', voiceStatusRef.current);
  }, []);

  const computeWordTargetY = useCallback((wordIdx: number): number | null => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content || wordIdx < 0) return null;
    const el = content.querySelector(`[data-word-idx="${wordIdx}"]`) as HTMLElement | null;
    if (!el) return null;
    const guideOffset = (appearanceRef.current.readingGuidePosition / 100) * vp.clientHeight;
    return Math.max(0, Math.min(maxScrollYRef.current, el.offsetTop - guideOffset));
  }, []);

  const syncVoiceCursorToScrollPosition = useCallback(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content || !voiceCtrlRef.current) return;
    const guideY =
      scrollYRef.current + (appearanceRef.current.readingGuidePosition / 100) * vp.clientHeight;
    const spans = content.querySelectorAll<HTMLElement>('[data-word-idx]');
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i];
      const dist = Math.abs(span.offsetTop - guideY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = Number(span.dataset.wordIdx ?? 0);
      } else if (span.offsetTop > guideY + 200) {
        break;
      }
    }
    voiceCtrlRef.current.setCursor(bestIdx);
    setActiveWordIndex(bestIdx);
    voiceTargetYRef.current = null;
  }, []);

  const applyTransform = useCallback((y: number) => {
    if (contentRef.current) {
      contentRef.current.style.transform = `translate3d(0, ${-y}px, 0)`;
    }
  }, []);

  const measureBounds = useCallback(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content) return;
    const maxY = Math.max(0, content.scrollHeight - vp.clientHeight);
    maxScrollYRef.current = maxY;
    if (scrollYRef.current > maxY) {
      scrollYRef.current = maxY;
      applyTransform(maxY);
    }
  }, [applyTransform]);

  const emitProgressSnapshot = useCallback((force = false) => {
    const now = performance.now();
    if (!force && now - lastEmitRef.current < 100) return;
    lastEmitRef.current = now;

    const maxY = maxScrollYRef.current;
    const curY = scrollYRef.current;
    const prog = maxY > 0 ? Math.max(0, Math.min(1, curY / maxY)) : 0;
    const vel = computeAutoScrollVelocity(
      maxY,
      parsedRef.current.spokenWordCount,
      playbackRef.current.wpm,
      appearanceRef.current.fontSize,
      appearanceRef.current.lineHeight
    );
    const remainingSeconds = vel > 0 ? Math.max(0, (maxY - curY) / vel) : 0;

    setProgressPct(prog);

    const payload: PrompterProgress = {
      progress: prog,
      scrollY: curY,
      maxScrollY: maxY,
      remainingSeconds,
      isPlaying: isPlayingRef.current,
      countdownRemaining: countdownRef.current,
    };
    void emit('telepromax:progress', payload);
  }, []);

  const stopPlayback = useCallback(() => {
    isPlayingRef.current = false;
    countdownRef.current = 0;
    setIsPlaying(false);
    setCountdownRemaining(0);
    voiceTargetYRef.current = null;
    emitProgressSnapshot(true);
  }, [emitProgressSnapshot]);

  const startPlayback = useCallback(() => {
    measureBounds();
    if (maxScrollYRef.current > 0 && scrollYRef.current >= maxScrollYRef.current - 2) {
      scrollYRef.current = 0;
      applyTransform(0);
      voiceCtrlRef.current?.resetCursor();
      setActiveWordIndex(-1);
    }

    const cd = playbackRef.current.countdownSeconds;
    if (cd > 0 && scrollYRef.current < 4 && playbackRef.current.scrollMode !== 'voice') {
      countdownRef.current = cd;
      setCountdownRemaining(cd);
      isPlayingRef.current = false;
      setIsPlaying(false);
      emitProgressSnapshot(true);
    } else {
      countdownRef.current = 0;
      setCountdownRemaining(0);
      isPlayingRef.current = true;
      rampStartRef.current = performance.now();
      setIsPlaying(true);
      emitProgressSnapshot(true);
    }
  }, [applyTransform, emitProgressSnapshot, measureBounds]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current || countdownRef.current > 0) {
      stopPlayback();
    } else {
      startPlayback();
    }
  }, [startPlayback, stopPlayback]);

  const resetScroll = useCallback(() => {
    stopPlayback();
    scrollYRef.current = 0;
    voiceTargetYRef.current = null;
    voiceCtrlRef.current?.resetCursor();
    setActiveWordIndex(-1);
    applyTransform(0);
    emitProgressSnapshot(true);
    emitVoiceStatus({ activeWordIndex: -1, lastTranscript: '' }, true);
  }, [applyTransform, emitProgressSnapshot, emitVoiceStatus, stopPlayback]);

  const nudgeScroll = useCallback(
    (deltaPx: number) => {
      measureBounds();
      const next = Math.max(0, Math.min(maxScrollYRef.current, scrollYRef.current + deltaPx));
      scrollYRef.current = next;
      applyTransform(next);
      if (playbackRef.current.scrollMode === 'voice') {
        syncVoiceCursorToScrollPosition();
      }
      emitProgressSnapshot(true);
    },
    [applyTransform, emitProgressSnapshot, measureBounds, syncVoiceCursorToScrollPosition]
  );

  const seekProgress = useCallback(
    (progress: number) => {
      measureBounds();
      const clamped = Math.max(0, Math.min(1, progress));
      const next = clamped * maxScrollYRef.current;
      scrollYRef.current = next;
      applyTransform(next);
      if (playbackRef.current.scrollMode === 'voice') {
        syncVoiceCursorToScrollPosition();
      }
      emitProgressSnapshot(true);
    },
    [applyTransform, emitProgressSnapshot, measureBounds, syncVoiceCursorToScrollPosition]
  );

  const jumpToSection = useCallback(
    (sectionId: string) => {
      measureBounds();
      const el = contentRef.current?.querySelector(`[data-section-id="${sectionId}"]`) as
        | HTMLElement
        | null;
      const vp = viewportRef.current;
      if (!el || !vp) return;
      const guideOffset = (appearanceRef.current.readingGuidePosition / 100) * vp.clientHeight;
      const target = Math.max(0, Math.min(maxScrollYRef.current, el.offsetTop - guideOffset));
      scrollYRef.current = target;
      applyTransform(target);

      const sec = parsedRef.current.sections.find((s) => s.id === sectionId);
      if (sec && voiceCtrlRef.current) {
        voiceCtrlRef.current.setCursor(sec.startWordIndex);
        setActiveWordIndex(sec.startWordIndex);
        voiceTargetYRef.current = null;
      }

      emitProgressSnapshot(true);
    },
    [applyTransform, emitProgressSnapshot, measureBounds]
  );

  // Initialize VoiceController
  useEffect(() => {
    const ctrl = new VoiceController({
      onAudioLevel: (level, speaking) => {
        setVoiceLevel(level);
        if (voiceSpeakingRef.current !== speaking) {
          voiceSpeakingRef.current = speaking;
          setVoiceSpeaking(speaking);
          if (speaking) {
            rampStartRef.current = performance.now();
          }
        }
        emitVoiceStatus({ audioLevel: level, isSpeaking: speaking }, false);
      },
      onWordMatch: (wordIndex, transcript) => {
        setActiveWordIndex(wordIndex);
        const y = computeWordTargetY(wordIndex);
        if (y !== null) {
          voiceTargetYRef.current = y;
        }
        emitVoiceStatus({ activeWordIndex: wordIndex, lastTranscript: transcript }, true);
      },
      onTranscript: (transcript) => {
        emitVoiceStatus({ lastTranscript: transcript }, false);
      },
      onModelLoading: (loading) => {
        setVoiceModelLoading(loading);
        emitVoiceStatus({ modelLoading: loading }, true);
      },
      onError: (err) => {
        emitVoiceStatus({ error: err, listening: err ? false : voiceStatusRef.current.listening }, true);
        if (err) {
          stopPlayback();
        }
      },
    });
    ctrl.setScriptWords(parsedRef.current.spokenWords);
    voiceCtrlRef.current = ctrl;

    return () => {
      ctrl.stop();
      voiceCtrlRef.current = null;
    };
  }, [computeWordTargetY, emitVoiceStatus, stopPlayback]);

  // Arm or disarm microphone cleanly
  useEffect(() => {
    const ctrl = voiceCtrlRef.current;
    if (!ctrl) return;

    const shouldListen = isPlaying && playback.scrollMode === 'voice';
    if (!shouldListen) {
      ctrl.stop();
      voiceSpeakingRef.current = false;
      setVoiceSpeaking(false);
      setVoiceLevel(0);
      voiceTargetYRef.current = null;
      emitVoiceStatus(
        {
          active: playback.scrollMode === 'voice',
          engine: voice.engine,
          listening: false,
          isSpeaking: false,
          audioLevel: 0,
        },
        true
      );
      return;
    }

    let cancelled = false;
    emitVoiceStatus(
      {
        active: true,
        engine: voice.engine,
        listening: false,
        error: null,
      },
      true
    );

    void ctrl.start(voiceRef.current).then((ok) => {
      if (cancelled) {
        ctrl.stop();
        return;
      }
      if (ok) {
        if (voiceRef.current.engine === 'word-sync') {
          syncVoiceCursorToScrollPosition();
        }
        emitVoiceStatus({ active: true, engine: voiceRef.current.engine, listening: true }, true);
      } else {
        emitVoiceStatus({ active: false, listening: false }, true);
      }
    });

    return () => {
      cancelled = true;
      ctrl.stop();
    };
  }, [
    emitVoiceStatus,
    isPlaying,
    playback.scrollMode,
    syncVoiceCursorToScrollPosition,
    voice.deviceId,
    voice.engine,
  ]);

  // Countdown tick timer
  useEffect(() => {
    if (countdownRemaining <= 0) return;
    const timer = setTimeout(() => {
      const next = countdownRemaining - 1;
      countdownRef.current = next;
      setCountdownRemaining(next);
      if (next <= 0) {
        isPlayingRef.current = true;
        rampStartRef.current = performance.now();
        setIsPlaying(true);
      }
      emitProgressSnapshot(true);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdownRemaining, emitProgressSnapshot]);

  // High-precision 60-144 FPS sub-pixel scroll loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dtSeconds = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (isPlayingRef.current) {
        const rampFactor = Math.min(1, (now - rampStartRef.current) / 240);
        const isWordSync =
          playbackRef.current.scrollMode === 'voice' && voiceRef.current.engine === 'word-sync';

        const res = stepScrollDriver(playbackRef.current.scrollMode, {
          dtSeconds,
          currentY: scrollYRef.current,
          maxScrollY: maxScrollYRef.current,
          wpm: playbackRef.current.wpm,
          spokenWordCount: parsedRef.current.spokenWordCount,
          fontSize: appearanceRef.current.fontSize,
          lineHeight: appearanceRef.current.lineHeight,
          isPlaying: true,
          rampFactor,
          voiceTargetY: isWordSync ? voiceTargetYRef.current : null,
          voiceSpeaking: voiceSpeakingRef.current,
        });

        scrollYRef.current = res.nextY;
        applyTransform(res.nextY);

        if (res.reachedEnd && playbackRef.current.scrollMode !== 'voice') {
          stopPlayback();
        } else {
          emitProgressSnapshot(false);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [applyTransform, emitProgressSnapshot, stopPlayback]);

  // Measure bounds when content, font, or window size changes
  useEffect(() => {
    measureBounds();
    const ro = new ResizeObserver(() => measureBounds());
    if (viewportRef.current) ro.observe(viewportRef.current);
    if (contentRef.current) ro.observe(contentRef.current);
    return () => ro.disconnect();
  }, [measureBounds, parsed, appearance]);

  // Initial hydrate, native state fetch, and Tauri cross-window listeners
  useEffect(() => {
    void hydrate();
    void getNativeState()
      .then((ns) => setNativeState(ns))
      .catch(() => {});
    void emit('telepromax:request-sync');

    const unsubs: Array<() => void> = [];

    const setupListeners = async () => {
      unsubs.push(
        await listen<SyncPayload>('telepromax:sync-state', (e) => {
          applyRemoteSync(e.payload);
        })
      );

      unsubs.push(
        await listen<NativeState>('telepromax:native-state', (e) => {
          setNativeState(e.payload);
        })
      );

      unsubs.push(
        await listen<PlaybackCommand>('telepromax:playback-cmd', (e) => {
          const cmd = e.payload;
          switch (cmd.type) {
            case 'play':
              startPlayback();
              break;
            case 'pause':
              stopPlayback();
              break;
            case 'toggle-play':
              togglePlay();
              break;
            case 'reset':
              resetScroll();
              break;
            case 'nudge':
              nudgeScroll(cmd.deltaPx);
              break;
            case 'seek-progress':
              seekProgress(cmd.progress);
              break;
            case 'jump-section':
              jumpToSection(cmd.sectionId);
              break;
          }
        })
      );

      unsubs.push(
        await listen<string>('telepromax:action', (e) => {
          switch (e.payload) {
            case 'toggle-play':
              togglePlay();
              break;
            case 'reset-scroll':
              resetScroll();
              break;
          }
        })
      );
    };

    void setupListeners();
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    applyRemoteSync,
    hydrate,
    jumpToSection,
    nudgeScroll,
    resetScroll,
    seekProgress,
    setNativeState,
    startPlayback,
    stopPlayback,
    togglePlay,
  ]);

  // Local keyboard shortcuts when Prompter window is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        void emit('telepromax:action', 'speed-up');
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        void emit('telepromax:action', 'speed-down');
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        resetScroll();
      } else if (e.code === 'Escape' && nativeState.studioFullscreen) {
        e.preventDefault();
        void setStudioFullscreen(false, nativeState.studioMonitorIndex);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nativeState.studioFullscreen, nativeState.studioMonitorIndex, resetScroll, togglePlay]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    nudgeScroll(e.deltaY * 0.8);
  };

  const bgRgba = hexToRgba(
    appearance.bgColor,
    nativeState.studioFullscreen ? 1 : appearance.bgOpacity
  );
  const lightSurface = !nativeState.studioFullscreen && isLightHex(appearance.bgColor);
  const mirrorTransform = getMirrorTransform(appearance.mirrorMode);
  const showHud = !nativeState.clickThrough && (hudHovered || !isPlaying);
  const isVoiceMode = playback.scrollMode === 'voice';
  const showWordHighlights =
    isVoiceMode &&
    voice.engine === 'word-sync' &&
    appearance.highlightSpokenWords &&
    activeWordIndex >= 0;

  return (
    <div
      className={`relative w-full h-full select-none overflow-hidden transition-colors duration-200 ${
        nativeState.studioFullscreen
          ? 'rounded-none border-0'
          : lightSurface
          ? 'rounded-2xl border border-[#231a14]/15'
          : 'rounded-2xl border border-[#fbf6ee]/18'
      }`}
      style={{ backgroundColor: bgRgba }}
      onMouseEnter={() => setHudHovered(true)}
      onMouseLeave={() => setHudHovered(false)}
      onWheel={handleWheel}
    >
      {/* Top Progress Hairline */}
      {appearance.showProgressBar && (
        <div
          className={`absolute top-0 left-0 right-0 h-[3px] z-30 pointer-events-none ${
            lightSurface ? 'bg-[#231a14]/10' : 'bg-[#fbf6ee]/12'
          }`}
        >
          <div
            className="h-full transition-[width] duration-100"
            style={{
              width: `${Math.round(progressPct * 100)}%`,
              backgroundColor: appearance.accentColor,
            }}
          />
        </div>
      )}

      {/* Eye-Line Reading Guide */}
      {appearance.showReadingGuide && (
        <div
          className="absolute left-0 right-0 z-20 pointer-events-none flex items-center justify-between px-2"
          style={{
            top: `${appearance.readingGuidePosition}%`,
            transform: 'translateY(-50%)',
          }}
        >
          <div
            className="w-0 h-0 border-y-[7px] border-y-transparent border-l-[10px]"
            style={{ borderLeftColor: appearance.accentColor, opacity: 0.92 }}
          />
          <div
            className="flex-1 mx-2 border-y"
            style={{
              height: `${Math.round(appearance.fontSize * appearance.lineHeight * 1.15)}px`,
              borderColor: `${appearance.accentColor}2e`,
              backgroundColor: `${appearance.accentColor}0e`,
            }}
          />
          <div
            className="w-0 h-0 border-y-[7px] border-y-transparent border-r-[10px]"
            style={{ borderRightColor: appearance.accentColor, opacity: 0.92 }}
          />
        </div>
      )}

      {/* Minimal live Voice indicator pill when playing in Voice Mode */}
      {isVoiceMode && isPlaying && (
        <div className="absolute bottom-2.5 left-3 z-20 flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#1f1712]/85 backdrop-blur-md border border-[#f5e8d8]/15 text-[10px] font-medium text-[#fbf5eb] pointer-events-none">
          <VoiceWaveBars level={voiceLevel} speaking={voiceSpeaking} light />
          <span>
            {voiceModelLoading
              ? 'Loading offline AI...'
              : voice.engine === 'word-sync'
              ? voiceSpeaking
                ? 'Word-Sync · Tracking'
                : 'Word-Sync · Listening'
              : voiceSpeaking
              ? 'Voice-Flow · Speaking'
              : 'Voice-Flow · Waiting'}
          </span>
        </div>
      )}

      {/* Floating Control HUD (hidden automatically in Click-Through mode) */}
      <div
        className={`absolute top-2.5 left-2.5 right-2.5 z-30 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#1f1712]/90 backdrop-blur-md border border-[#f5e8d8]/15 text-[#fbf5eb] shadow-lg transition-opacity duration-200 ${
          showHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Drag handle */}
        <div
          data-tauri-drag-region
          className="flex items-center gap-1.5 cursor-move pr-2 text-xs font-editorial font-semibold tracking-tight text-[#e88554]"
          title="Drag to position near webcam"
        >
          <GripHorizontal className="w-4 h-4 pointer-events-none" />
          <span className="pointer-events-none hidden sm:inline">TeleproMax</span>
        </div>

        {/* Center playback controls */}
        <div className="flex items-center gap-1">
          <button
            onClick={togglePlay}
            className={`btn-tactile flex items-center gap-1.5 px-3 py-1 rounded-lg font-semibold text-xs cursor-pointer ${
              isVoiceMode
                ? isPlaying
                  ? 'bg-[#25684b] hover:bg-[#1e573e] text-[#fffdf9]'
                  : 'bg-[#2e7d5b] hover:bg-[#25684b] text-[#fffdf9]'
                : 'bg-[#c25934] hover:bg-[#a94a28] text-[#fffdf9]'
            }`}
            title="Play / Pause (Ctrl+Shift+Space)"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isVoiceMode ? (
              isPlaying ? (
                <VoiceWaveBars level={voiceLevel} speaking={voiceSpeaking} light />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )
            ) : isPlaying ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>
              {isVoiceMode ? (isPlaying ? 'Stop Mic' : 'Voice Go') : isPlaying ? 'Pause' : 'Play'}
            </span>
          </button>

          <button
            onClick={resetScroll}
            className="btn-tactile p-1.5 rounded-lg hover:bg-white/10 text-[#e6d8c5] cursor-pointer"
            title="Reset to top (Ctrl+Shift+R)"
            aria-label="Reset script to top"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded-lg bg-white/8 border border-white/10 text-xs">
            <button
              onClick={() => void emit('telepromax:action', 'speed-down')}
              className="p-0.5 hover:text-[#e88554] cursor-pointer"
              title="Slower (Ctrl+Shift+Down)"
              aria-label="Slower speed"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="px-1 font-mono-num text-[11px]">{playback.wpm} WPM</span>
            <button
              onClick={() => void emit('telepromax:action', 'speed-up')}
              className="p-0.5 hover:text-[#e88554] cursor-pointer"
              title="Faster (Ctrl+Shift+Up)"
              aria-label="Faster speed"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Right utility actions */}
        <div className="flex items-center gap-1">
          {nativeState.stealthEnabled && (
            <span
              className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#2e7d5b]/25 text-[#8ce0b8] border border-[#2e7d5b]/45 text-[10px] font-medium"
              title="Invisible to OBS, Zoom, Teams & screenshots"
            >
              <Shield className="w-3 h-3" />
              Stealth
            </span>
          )}

          {appearance.mirrorMode !== 'none' && (
            <span
              className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#c47e17]/25 text-[#f5c977] border border-[#c47e17]/45 text-[10px] font-medium"
              title={`Mirror mode: ${appearance.mirrorMode}`}
            >
              <FlipHorizontal2 className="w-3 h-3" />
              Mirror
            </span>
          )}

          <button
            onClick={() => void setClickThrough(true)}
            className="btn-tactile p-1.5 rounded-lg hover:bg-white/10 text-[#e6d8c5] cursor-pointer"
            title="Enable Click-Through Lock (Ctrl+Shift+T to unlock)"
            aria-label="Lock click-through"
          >
            <Lock className="w-3.5 h-3.5" />
          </button>

          {nativeState.studioFullscreen && (
            <button
              onClick={() => void setStudioFullscreen(false, nativeState.studioMonitorIndex)}
              className="btn-tactile p-1.5 rounded-lg hover:bg-white/10 text-[#f5c977] cursor-pointer"
              title="Exit Studio Fullscreen (Esc)"
              aria-label="Exit Studio Fullscreen"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => void showEditorWindow()}
            className="btn-tactile p-1.5 rounded-lg hover:bg-white/10 text-[#e6d8c5] cursor-pointer"
            title="Open Editor & Settings"
            aria-label="Open Editor window"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => void togglePrompterVisibility()}
            className="btn-tactile p-1.5 rounded-lg hover:bg-white/10 text-[#cbbba6] hover:text-[#e88554] cursor-pointer"
            title="Hide Prompter (Ctrl+Shift+H)"
            aria-label="Hide Prompter"
          >
            <EyeOff className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Subtle pill when Click-Through is active */}
      {nativeState.clickThrough && !isPlaying && (
        <div className="absolute bottom-2.5 right-3 z-20 px-2.5 py-0.5 rounded-full bg-[#1f1712]/78 text-[10px] text-[#f4ece0] border border-[#f5e8d8]/15 pointer-events-none">
          Click-Through ON · Ctrl+Shift+T to unlock
        </div>
      )}

      {/* Countdown Overlay */}
      {countdownRemaining > 0 && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#1b1410]/60 backdrop-blur-xs pointer-events-none">
          <div
            className="w-24 h-24 rounded-full flex items-center justify-center font-editorial text-5xl font-bold shadow-2xl border-2"
            style={{
              color: appearance.accentColor,
              borderColor: appearance.accentColor,
              backgroundColor: 'rgba(27, 20, 16, 0.9)',
            }}
          >
            {countdownRemaining}
          </div>
        </div>
      )}

      {/* Main Scrolling Script Viewport */}
      <div
        ref={viewportRef}
        className={`w-full h-full overflow-hidden ${
          appearance.showEdgeFade ? 'prompter-fade-mask' : ''
        }`}
        style={{
          transform: mirrorTransform,
          transformOrigin: 'center center',
        }}
      >
        <div
          ref={contentRef}
          className="will-change-transform"
          style={{
            paddingLeft: `${appearance.horizontalPadding}%`,
            paddingRight: `${appearance.horizontalPadding}%`,
            paddingTop: `${appearance.readingGuidePosition}vh`,
            paddingBottom: `${Math.max(40, 100 - appearance.readingGuidePosition)}vh`,
            fontFamily: getFontFamilyCss(appearance.fontFamily),
            fontSize: `${appearance.fontSize}px`,
            lineHeight: appearance.lineHeight,
            color: appearance.textColor,
            opacity: appearance.textOpacity,
          }}
        >
          {parsed.blocks.map((block) => {
            if (block.kind === 'spacer') {
              return <div key={block.id} style={{ height: `${appearance.fontSize * 0.65}px` }} />;
            }

            if (block.kind === 'section') {
              return (
                <div
                  key={block.id}
                  data-section-id={block.id}
                  className="font-semibold uppercase tracking-widest mb-3 mt-5 px-3 py-1.5 rounded-lg border"
                  style={{
                    fontSize: `${Math.max(13, Math.round(appearance.fontSize * 0.4))}px`,
                    color: appearance.accentColor,
                    borderColor: `${appearance.accentColor}45`,
                    backgroundColor: `${appearance.accentColor}14`,
                  }}
                >
                  {block.title}
                </div>
              );
            }

            if (block.kind === 'subsection') {
              return (
                <div
                  key={block.id}
                  className="inline-block font-semibold uppercase tracking-wider mb-1.5 mt-4 px-2 py-0.5 rounded-md border"
                  style={{
                    fontSize: `${Math.max(11, Math.round(appearance.fontSize * 0.34))}px`,
                    color: appearance.textColor,
                    opacity: 0.68,
                    borderColor: lightSurface
                      ? 'rgba(35, 26, 20, 0.2)'
                      : 'rgba(251, 246, 238, 0.22)',
                    backgroundColor: lightSurface
                      ? 'rgba(35, 26, 20, 0.06)'
                      : 'rgba(251, 246, 238, 0.07)',
                  }}
                >
                  {block.title}
                </div>
              );
            }

            return (
              <p key={block.id} className="mb-3 font-medium tracking-tight">
                {block.segments.map((seg, idx) => {
                  if (seg.kind === 'cue') {
                    return (
                      <span
                        key={idx}
                        className="inline-block align-middle mx-1.5 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider"
                        style={{
                          fontSize: `${Math.max(12, Math.round(appearance.fontSize * 0.45))}px`,
                          backgroundColor: lightSurface
                            ? 'rgba(196, 126, 23, 0.16)'
                            : 'rgba(245, 184, 65, 0.2)',
                          color: lightSurface ? '#8a5305' : '#f5c977',
                          border: lightSurface
                            ? '1px solid rgba(196, 126, 23, 0.42)'
                            : '1px solid rgba(245, 184, 65, 0.45)',
                        }}
                      >
                        {seg.text}
                      </span>
                    );
                  }

                  const isEmphasis = seg.kind === 'emphasis';
                  const isPlaceholder = seg.kind === 'placeholder';
                  return (
                    <span
                      key={idx}
                      className={
                        isEmphasis
                          ? 'font-bold'
                          : isPlaceholder
                          ? 'inline-block px-1.5 mx-0.5 rounded-md border border-dashed font-semibold'
                          : undefined
                      }
                      style={
                        isEmphasis
                          ? { color: appearance.accentColor }
                          : isPlaceholder
                          ? {
                              color: appearance.accentColor,
                              borderColor: `${appearance.accentColor}75`,
                              backgroundColor: `${appearance.accentColor}16`,
                            }
                          : undefined
                      }
                    >
                      {seg.parts.map((part, pIdx) => {
                        if (part.wordIndex === null) {
                          return <React.Fragment key={pIdx}>{part.text}</React.Fragment>;
                        }
                        const isSpoken = showWordHighlights && part.wordIndex < activeWordIndex;
                        const isCurrent = showWordHighlights && part.wordIndex === activeWordIndex;
                        return (
                          <span
                            key={pIdx}
                            data-word-idx={part.wordIndex}
                            className="transition-opacity duration-150 rounded px-[1px]"
                            style={{
                              opacity: isSpoken ? 0.36 : 1,
                              backgroundColor: isCurrent
                                ? `${appearance.accentColor}38`
                                : undefined,
                            }}
                          >
                            {part.text}
                          </span>
                        );
                      })}
                    </span>
                  );
                })}
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
};
