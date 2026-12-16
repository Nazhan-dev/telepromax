import type { ScrollMode } from '../types/teleprompter';

/**
 * Pluggable ScrollDriver abstraction so Phase 2 voice-activated tracking
 * can drop in cleanly alongside auto-scroll and manual control.
 */
export interface ScrollDriverInput {
  dtSeconds: number;
  currentY: number;
  maxScrollY: number;
  wpm: number;
  spokenWordCount: number;
  fontSize: number;
  lineHeight: number;
  isPlaying: boolean;
  /** Velocity ramp factor 0..1 for silky broadcast start/stop easing */
  rampFactor: number;
  /** Optional Phase 2 voice target Y coordinate (Word-Sync mode) */
  voiceTargetY?: number | null;
  /** Phase 2 Voice-Flow VAD speaking gate */
  voiceSpeaking?: boolean;
}

export interface ScrollDriverResult {
  nextY: number;
  velocityPxPerSec: number;
  reachedEnd: boolean;
}

export function computeAutoScrollVelocity(
  maxScrollY: number,
  spokenWordCount: number,
  wpm: number,
  fontSize: number,
  lineHeight: number
): number {
  if (wpm <= 0) return 0;

  // Calibrate px/sec directly to rendered scrollable height and spoken words so WPM
  // stays accurate regardless of font size, margins, or window width.
  if (spokenWordCount >= 12 && maxScrollY > 40) {
    const totalSeconds = (spokenWordCount / wpm) * 60;
    const calibrated = maxScrollY / Math.max(1, totalSeconds);
    return Math.max(12, Math.min(calibrated, 900));
  }

  // Fallback for very short scripts
  const linePx = fontSize * lineHeight;
  return Math.max(15, (wpm / 140) * linePx * 0.7);
}

export function stepScrollDriver(
  mode: ScrollMode,
  input: ScrollDriverInput
): ScrollDriverResult {
  const {
    dtSeconds,
    currentY,
    maxScrollY,
    wpm,
    spokenWordCount,
    fontSize,
    lineHeight,
    isPlaying,
    rampFactor,
    voiceTargetY,
    voiceSpeaking,
  } = input;

  if (maxScrollY <= 0) {
    return { nextY: 0, velocityPxPerSec: 0, reachedEnd: false };
  }

  if (!isPlaying || mode === 'manual') {
    return {
      nextY: Math.max(0, Math.min(currentY, maxScrollY)),
      velocityPxPerSec: 0,
      reachedEnd: currentY >= maxScrollY,
    };
  }

  // Phase 2: Voice-activated scrolling
  if (mode === 'voice') {
    // Word-Sync AI: smoothly spring-ease toward the spoken word's exact Y coordinate
    if (typeof voiceTargetY === 'number') {
      const clampedTarget = Math.max(0, Math.min(voiceTargetY, maxScrollY));
      const diff = clampedTarget - currentY;
      if (Math.abs(diff) < 0.25) {
        return {
          nextY: clampedTarget,
          velocityPxPerSec: 0,
          reachedEnd: clampedTarget >= maxScrollY - 0.5,
        };
      }
      const alpha = 1 - Math.exp(-5.5 * dtSeconds);
      const nextY = currentY + diff * alpha;
      return {
        nextY,
        velocityPxPerSec: diff / Math.max(dtSeconds, 0.001),
        reachedEnd: nextY >= maxScrollY - 0.5,
      };
    }

    // Voice-Flow (VAD): scroll smoothly at calibrated WPM while speaking, hold when silent
    if (!voiceSpeaking) {
      return {
        nextY: Math.max(0, Math.min(currentY, maxScrollY)),
        velocityPxPerSec: 0,
        reachedEnd: currentY >= maxScrollY,
      };
    }
  }

  // Default: Broadcast sub-pixel auto-scroll
  const baseVelocity = computeAutoScrollVelocity(
    maxScrollY,
    spokenWordCount,
    wpm,
    fontSize,
    lineHeight
  );
  const velocity = baseVelocity * Math.max(0.05, Math.min(1, rampFactor));
  const rawNext = currentY + velocity * dtSeconds;
  const reachedEnd = rawNext >= maxScrollY;

  return {
    nextY: reachedEnd ? maxScrollY : rawNext,
    velocityPxPerSec: velocity,
    reachedEnd,
  };
}
