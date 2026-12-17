import { organizeScriptWithAi } from '../lib/tauriCommands';
import type { AiOrganizeStyle, AiSettings } from '../types/teleprompter';

export interface OrganizeParams {
  title: string;
  content: string;
  wpm: number;
  ai: AiSettings;
  customPrompt?: string;
}

export interface OrganizeOutcome {
  organizedContent: string;
  suggestedTitle?: string | null;
  usedProvider: 'offline' | 'gemini' | 'groq';
}

function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  // Split after . ! ? followed by whitespace
  const parts = normalized.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[*#])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Break overly long sentences at natural spoken pause boundaries so eyes
 * sweep minimally when reading from a teleprompter.
 */
function splitLongSentence(sentence: string, maxWords: number): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [sentence];

  // Try splitting at clause punctuation (semicolon, em-dash, comma) near the midpoint
  const clauseRegex = /(?:[;—]|,\s+(?:and|but|so|because|which|while|though|yet)\b|,\s+)/gi;
  const matches = [...sentence.matchAll(clauseRegex)];

  if (matches.length > 0) {
    const midChar = sentence.length / 2;
    let bestMatch: RegExpMatchArray | null = null;
    let bestDist = Infinity;
    for (const m of matches) {
      const idx = m.index ?? 0;
      const dist = Math.abs(idx - midChar);
      if (idx > 18 && idx < sentence.length - 18 && dist < bestDist) {
        bestDist = dist;
        bestMatch = m;
      }
    }
    if (bestMatch && bestMatch.index !== undefined) {
      const splitAt = bestMatch.index + bestMatch[0].length;
      const left = sentence.slice(0, splitAt).trim();
      const right = sentence.slice(splitAt).trim();
      if (left && right) {
        return [
          ...splitLongSentence(left, maxWords),
          ...splitLongSentence(right, maxWords),
        ];
      }
    }
  }

  return [sentence];
}

function cleanBulletOrPrefix(line: string): { isHeading: boolean; text: string } {
  const trimmed = line.trim();
  if (!trimmed) return { isHeading: false, text: '' };

  if (/^#{1,6}\s+/.test(trimmed)) {
    return { isHeading: true, text: `# ${trimmed.replace(/^#+\s*/, '').trim()}` };
  }

  // Convert markdown bullets or numbered list prefixes into clean spoken lines
  const deBulleted = trimmed
    .replace(/^[-*•+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();

  // Capitalize first letter if bullet was lowercase
  if (!deBulleted) return { isHeading: false, text: '' };
  const polished =
    /^[a-z]/.test(deBulleted)
      ? deBulleted[0].toUpperCase() + deBulleted.slice(1)
      : deBulleted;

  // Ensure terminal punctuation on bullet items so pacing reads naturally
  const punctuated = /[.!?\]]$/.test(polished) ? polished : `${polished}.`;
  return { isHeading: false, text: punctuated };
}

function applySafeEmphasis(line: string): string {
  // Skip lines that already have **bold** or # headings
  if (line.includes('**') || line.trim().startsWith('#')) return line;

  // Emphasize strong numbers/percentages/currencies (e.g. 40%, $100, 3x)
  let updated = line.replace(
    /(^|[\s(])(\d+(?:\.\d+)?%|\$\d+(?:,\d{3})*(?:\.\d+)?|\d+x)(?=$|[\s.,!?;:)])/g,
    '$1**$2**'
  );
  if (updated !== line) return updated;

  // Otherwise highlight a strong phrase right after a colon or leading imperative if concise
  const colonMatch = updated.match(/^([A-Z][^:]{2,28}:)\s+/);
  if (colonMatch) {
    updated = `**${colonMatch[1]}** ${updated.slice(colonMatch[0].length)}`;
  }
  return updated;
}

/**
 * Built-in Offline Smart Organizer (Rule-based, $0, zero setup).
 * Cleans messy notes, converts bullets into spoken beats, breaks long lines,
 * and adds # Chapter markers, [PAUSE]/[BREATHE] cues, and **emphasis**.
 */
export function organizeScriptOffline(
  content: string,
  options: {
    style: AiOrganizeStyle;
    addChapters: boolean;
    addCues: boolean;
    addEmphasis: boolean;
    wpm: number;
    targetMinutes: number;
  }
): string {
  const rawLines = content.replace(/\r\n/g, '\n').split('\n');

  interface Beat {
    kind: 'heading' | 'beat';
    text: string;
  }

  const rawBeats: Beat[] = [];
  let paragraphBuffer: string[] = [];

  const flushParagraphBuffer = () => {
    if (paragraphBuffer.length === 0) return;
    const joined = paragraphBuffer.join(' ');
    paragraphBuffer = [];
    const sentences = splitIntoSentences(joined);
    const maxWordsPerLine =
      options.style === 'punchy' ? 14 : options.style === 'conversational' ? 18 : 22;

    for (const sentence of sentences) {
      const capped =
        /^[a-z]/.test(sentence) ? sentence[0].toUpperCase() + sentence.slice(1) : sentence;
      const chunks = splitLongSentence(capped, maxWordsPerLine);
      for (const chunk of chunks) {
        rawBeats.push({ kind: 'beat', text: chunk });
      }
    }
  };

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraphBuffer();
      continue;
    }

    const isBullet = /^([-*•+]|\d+[.)])\s+/.test(trimmed);
    const cleaned = cleanBulletOrPrefix(trimmed);
    if (!cleaned.text) continue;

    if (cleaned.isHeading) {
      flushParagraphBuffer();
      rawBeats.push({ kind: 'heading', text: cleaned.text });
    } else if (isBullet) {
      flushParagraphBuffer();
      const maxWords = options.style === 'punchy' ? 14 : 20;
      for (const chunk of splitLongSentence(cleaned.text, maxWords)) {
        rawBeats.push({ kind: 'beat', text: chunk });
      }
    } else {
      paragraphBuffer.push(trimmed);
    }
  }
  flushParagraphBuffer();

  if (rawBeats.length === 0) return content.trim();

  // Optional target reading time trimming when user specifies > 0 minutes
  let workingBeats = rawBeats;
  if (options.targetMinutes > 0 && options.wpm > 0) {
    const wordBudget = options.targetMinutes * options.wpm;
    let runningWords = 0;
    const kept: Beat[] = [];
    for (const b of rawBeats) {
      if (b.kind === 'heading') {
        kept.push(b);
        continue;
      }
      const count = b.text.split(/\s+/).filter(Boolean).length;
      if (runningWords + count <= wordBudget || kept.length === 0) {
        kept.push(b);
        runningWords += count;
      } else {
        break;
      }
    }
    workingBeats = kept;
  }

  const hasExistingHeadings = workingBeats.some((b) => b.kind === 'heading');
  const beatOnlyCount = workingBeats.filter((b) => b.kind === 'beat').length;

  // Group into # Opening / # Main Points / # Wrap-Up if no chapters exist yet
  const outputLines: string[] = [];
  let beatCounter = 0;
  const openEnd = 1;
  const wrapStart = Math.max(2, beatOnlyCount - 1);

  for (let i = 0; i < workingBeats.length; i++) {
    const item = workingBeats[i];
    if (item.kind === 'heading') {
      if (outputLines.length > 0) outputLines.push('');
      outputLines.push(item.text);
      continue;
    }

    if (options.addChapters && !hasExistingHeadings && beatOnlyCount >= 4) {
      if (beatCounter === 0) {
        outputLines.push('# Opening');
      } else if (beatCounter === openEnd) {
        outputLines.push('');
        outputLines.push('# Key Points');
      } else if (beatCounter === wrapStart) {
        outputLines.push('');
        outputLines.push('# Wrap-Up');
      }
    }

    let lineText = item.text;
    if (options.addEmphasis) {
      lineText = applySafeEmphasis(lineText);
    }

    // Add natural stage cues sparingly without duplicating existing cues
    const alreadyHasCue = /\[[A-Z0-9 _-]+\]/.test(lineText);
    if (options.addCues && !alreadyHasCue) {
      if (beatCounter === 0 && !lineText.includes('[SMILE]')) {
        lineText = `${lineText} [SMILE]`;
      } else if (
        lineText.endsWith('?') ||
        (beatCounter > 0 && beatCounter % 3 === 0)
      ) {
        lineText = `${lineText} [PAUSE]`;
      } else if (options.style === 'conversational' && beatCounter === wrapStart) {
        lineText = `[BREATHE] ${lineText}`;
      }
    }

    outputLines.push(lineText);
    if (options.style === 'punchy' || beatCounter % 2 === 1) {
      outputLines.push('');
    }
    beatCounter++;
  }

  return outputLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function organizeScriptSmart(
  params: OrganizeParams
): Promise<OrganizeOutcome> {
  const { title, content, wpm, ai, customPrompt = '' } = params;
  if (!content.trim()) {
    throw new Error('Your script is empty — write or paste some text first.');
  }

  if (ai.provider === 'offline') {
    const organizedContent = organizeScriptOffline(content, {
      style: ai.style,
      addChapters: ai.addChapters,
      addCues: ai.addCues,
      addEmphasis: ai.addEmphasis,
      wpm,
      targetMinutes: ai.targetMinutes,
    });
    return {
      organizedContent,
      usedProvider: 'offline',
    };
  }

  const apiKey = ai.provider === 'gemini' ? ai.geminiApiKey : ai.groqApiKey;
  const model = ai.provider === 'gemini' ? ai.geminiModel : ai.groqModel;

  const res = await organizeScriptWithAi({
    provider: ai.provider,
    apiKey,
    model,
    title,
    content,
    style: ai.style,
    wpm,
    targetMinutes: ai.targetMinutes,
    addChapters: ai.addChapters,
    addCues: ai.addCues,
    addEmphasis: ai.addEmphasis,
    customPrompt,
  });

  return {
    organizedContent: res.organizedContent,
    suggestedTitle: res.suggestedTitle,
    usedProvider: ai.provider,
  };
}
