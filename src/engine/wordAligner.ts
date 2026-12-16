import { normalizeWord, type SpokenWordToken } from './scriptParser';

export interface WordAlignResult {
  matched: boolean;
  wordIndex: number;
  confidence: number;
}

/**
 * Bounded Levenshtein edit distance for short spoken words.
 */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 3) return 4;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function wordSimilarity(spoken: string, script: string): number {
  if (!spoken || !script) return 0;
  if (spoken === script) return 1.0;

  const maxLen = Math.max(spoken.length, script.length);
  if (maxLen <= 2) return 0;

  // Prefix match helps when ASR cuts off word endings or plurals
  if (
    Math.min(spoken.length, script.length) >= 4 &&
    (spoken.startsWith(script) || script.startsWith(spoken))
  ) {
    return 0.86;
  }

  const dist = editDistance(spoken, script);
  if (dist === 1 && maxLen >= 4) return 0.82;
  if (dist === 2 && maxLen >= 7) return 0.72;
  return 0;
}

/**
 * Monotonic sliding-window fuzzy word aligner.
 * Tracks the speaker's live position in the script, tolerating minor ASR errors,
 * repetitions, skipped phrases, and brief off-script ad-libs.
 */
export class MonotonicWordAligner {
  private words: SpokenWordToken[] = [];
  private cursor = 0;
  private lastTranscriptNorm = '';

  setScriptWords(words: SpokenWordToken[]) {
    this.words = words;
    this.cursor = Math.min(this.cursor, Math.max(0, words.length - 1));
    this.lastTranscriptNorm = '';
  }

  setCursor(wordIndex: number) {
    if (this.words.length === 0) {
      this.cursor = 0;
      return;
    }
    this.cursor = Math.max(0, Math.min(this.words.length - 1, wordIndex));
    this.lastTranscriptNorm = '';
  }

  reset() {
    this.cursor = 0;
    this.lastTranscriptNorm = '';
  }

  getCursor(): number {
    return this.cursor;
  }

  /**
   * Feed either a streaming partial transcript or a finalized utterance.
   * Returns the updated active word index when a confident alignment is found.
   */
  feedTranscript(rawText: string, lookahead = 24): WordAlignResult {
    const total = this.words.length;
    if (total === 0) {
      return { matched: false, wordIndex: -1, confidence: 0 };
    }

    const spokenTokens = rawText
      .split(/\s+/)
      .map(normalizeWord)
      .filter(Boolean);

    if (spokenTokens.length === 0) {
      return { matched: false, wordIndex: this.cursor, confidence: 0 };
    }

    const key = spokenTokens.slice(-6).join(' ');
    if (key === this.lastTranscriptNorm) {
      return { matched: false, wordIndex: this.cursor, confidence: 0 };
    }
    this.lastTranscriptNorm = key;

    // Focus on the most recent 1..4 spoken words so long Vosk partials stay snappy
    const tail = spokenTokens.slice(-4);
    const tailLen = tail.length;

    const minSearch = Math.max(0, this.cursor - 2);
    const maxSearch = Math.min(total - 1, this.cursor + Math.max(10, lookahead));

    let bestIndex = -1;
    let bestScore = 0;

    // 1) Multi-word phrase alignment (high confidence, allows jumping ahead over skipped words)
    if (tailLen >= 2) {
      const span = Math.min(3, tailLen);
      const query = tail.slice(-span);

      for (let endPos = minSearch; endPos <= maxSearch; endPos++) {
        // Align query's last token at endPos, allowing up to 1 skipped word between query tokens
        const lastSim = wordSimilarity(query[span - 1], this.words[endPos].norm);
        if (lastSim < 0.72) continue;

        let matchedCount = 1;
        let simSum = lastSim;
        let scanPos = endPos - 1;

        for (let qIdx = span - 2; qIdx >= 0 && scanPos >= Math.max(0, minSearch - 3); qIdx--) {
          let localBest = 0;
          let localBestPos = -1;
          for (let back = 0; back <= 2 && scanPos - back >= 0; back++) {
            const p = scanPos - back;
            const s = wordSimilarity(query[qIdx], this.words[p].norm);
            if (s > localBest) {
              localBest = s;
              localBestPos = p;
            }
          }
          if (localBest >= 0.72 && localBestPos >= 0) {
            matchedCount++;
            simSum += localBest;
            scanPos = localBestPos - 1;
          }
        }

        if (matchedCount >= 2) {
          const avgSim = simSum / matchedCount;
          // Locality bonus prefers advancing smoothly forward instead of jumping far on repeated words
          const delta = endPos - this.cursor;
          const distPenalty = delta < 0 ? 0.08 * Math.abs(delta) : 0.012 * Math.max(0, delta - 1);
          const score = avgSim * (matchedCount / span + 0.35) - distPenalty;

          if (score > bestScore) {
            bestScore = score;
            bestIndex = endPos;
          }
        }
      }
    }

    // 2) Short-range single-word advancement (ultra-low latency word-by-word flow within next 5 words)
    if (bestIndex === -1) {
      const lastWord = tail[tailLen - 1];
      if (lastWord.length >= 3) {
        const shortMax = Math.min(total - 1, this.cursor + 5);
        for (let pos = this.cursor; pos <= shortMax; pos++) {
          const sim = wordSimilarity(lastWord, this.words[pos].norm);
          if (sim >= 0.82) {
            const score = sim - 0.03 * (pos - this.cursor);
            if (score > bestScore) {
              bestScore = score;
              bestIndex = pos;
            }
          }
        }
      }
    }

    if (bestIndex !== -1 && bestScore >= 0.72) {
      // Prevent backward jitter unless it's a deliberate multi-word re-read
      if (bestIndex >= this.cursor || (tailLen >= 2 && bestScore > 1.05)) {
        this.cursor = bestIndex;
        return {
          matched: true,
          wordIndex: bestIndex,
          confidence: Math.min(1, bestScore),
        };
      }
    }

    return { matched: false, wordIndex: this.cursor, confidence: 0 };
  }
}
