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
  extractedPlaceholders: string[];
  usedProvider: 'offline' | 'gemini' | 'groq';
}

const KNOWN_STAGE_CUES = new Set([
  'PAUSE',
  'BREATHE',
  'SMILE',
  'SLOW DOWN',
  'BEAT',
  'CLICK',
  'NEXT SLIDE',
  'LOOK AT CAMERA',
  'NOD',
  'EYES UP',
]);

function toSmartTitleCase(text: string): string {
  const letters = text.replace(/[^A-Za-z]/g, '');
  const isAllUpper = letters.length >= 4 && letters === letters.toUpperCase();
  if (!isAllUpper) return text.trim();

  const minorWords = new Set(['and', 'or', 'of', 'the', 'in', 'on', 'at', 'to', 'for', 'a', 'an']);
  return text
    .trim()
    .split(/\s+/)
    .map((word, idx) => {
      if (/\d/.test(word) && /[A-Z]/.test(word)) return word;
      const lower = word.toLowerCase();
      if (idx > 0 && minorWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Detect slide or major presentation section headers such as:
 * - `[SLIDE 1 — COVER SLIDE | 0:00–0:38]`
 * - `[SLIDE 2 — INTRODUCTION & BACKGROUND | 0:38–2:25]`
 * - `SLIDE 3 - Methodology`
 * - `Part 2: Findings` / `Section 1 — Intro`
 */
function parseSlideHeaderLine(trimmed: string): { slideNum: number | null; heading: string } | null {
  if (/^#\s+/.test(trimmed)) {
    const title = trimmed.replace(/^#\s+/, '').trim();
    const numMatch = title.match(/\b(?:slide|part|section)\s+(\d+)\b/i);
    return {
      slideNum: numMatch ? Number(numMatch[1]) : null,
      heading: `# ${title}`,
    };
  }

  let inner = trimmed;
  const isBracketed = inner.startsWith('[') && inner.endsWith(']');
  if (isBracketed) {
    inner = inner.slice(1, -1).trim();
  }

  const headerMatch = inner.match(
    /^(slide|part|section)\s+(\d+)(?:\s*([—–:\-|]+)\s*(.+))?$/i
  );
  if (!headerMatch) return null;

  const label = headerMatch[1].charAt(0).toUpperCase() + headerMatch[1].slice(1).toLowerCase();
  const slideNum = Number(headerMatch[2]);
  let rest = (headerMatch[4] ?? '').trim();

  let timeSuffix = '';
  const pipeIdx = rest.indexOf('|');
  if (pipeIdx !== -1) {
    const afterPipe = rest.slice(pipeIdx + 1).trim();
    rest = rest.slice(0, pipeIdx).trim();
    if (afterPipe) {
      timeSuffix = ` (${afterPipe})`;
    }
  }

  const formattedRest = rest ? ` — ${toSmartTitleCase(rest)}` : '';
  return {
    slideNum,
    heading: `# ${label} ${slideNum}${formattedRest}${timeSuffix}`,
  };
}

/**
 * Detect standalone sub-section labels on their own line, such as:
 * - `(Why Sleep Matters)` -> `## Why Sleep Matters`
 * - `(Classroom Impact)` -> `## Classroom Impact`
 * Never touches inline citations like `As Izadi et al. (2026) highlight...`.
 */
function parseSubsectionLine(trimmed: string): string | null {
  if (/^#{2,6}\s+/.test(trimmed)) {
    const title = trimmed.replace(/^#+\s*/, '').trim();
    return title ? `## ${title}` : null;
  }

  if (trimmed.startsWith('(') && trimmed.endsWith(')') && !trimmed.slice(1, -1).includes('(')) {
    const inner = trimmed.slice(1, -1).trim();
    const words = inner.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 9 && !/[.!?]$/.test(inner)) {
      return `## ${toSmartTitleCase(inner)}`;
    }
  }
  return null;
}

/**
 * Option 2 cleaner:
 * - Preserves real stage cues like `[PAUSE]`, `[SMILE]`, `[BREATHE]`.
 * - Strips disturbing brackets from inline placeholders (`[Name 1]` -> `Name 1`,
 *   `[Member 2’s Name]` -> `Member 2’s Name`, `{Topic}` -> `Topic`) so spoken prose
 *   reads cleanly with zero bracket clutter, while tracking every placeholder name.
 */
export function extractAndCleanPlaceholders(line: string): {
  cleaned: string;
  found: string[];
} {
  const found: string[] = [];
  const seen = new Set<string>();

  const record = (name: string) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
  };

  let cleaned = line.replace(/\[([^\]]+)\]/g, (_full, rawInner: string) => {
    const inner = rawInner.trim();
    const upper = inner.toUpperCase();
    if (KNOWN_STAGE_CUES.has(upper)) {
      return `[${upper}]`;
    }
    record(inner);
    return inner;
  });

  cleaned = cleaned.replace(/\{([^}]+)\}/g, (_full, rawInner: string) => {
    const inner = rawInner.trim();
    record(inner);
    return inner;
  });

  return { cleaned, found };
}

export function scanRawBracketPlaceholders(content: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const lines = content.replace(/\r\n/g, '\n').split('\n');

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || parseSlideHeaderLine(trimmed)) continue;
    const { found: lineFound } = extractAndCleanPlaceholders(trimmed);
    for (const item of lineFound) {
      if (!seen.has(item)) {
        seen.add(item);
        found.push(item);
      }
    }
  }
  return found;
}

function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const parts = normalized.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[*#{])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function splitLongSentence(sentence: string, maxWords: number): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [sentence];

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
    return { isHeading: true, text: trimmed };
  }

  const deBulleted = trimmed
    .replace(/^[-*•+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();

  if (!deBulleted) return { isHeading: false, text: '' };
  const polished =
    /^[a-z]/.test(deBulleted)
      ? deBulleted[0].toUpperCase() + deBulleted.slice(1)
      : deBulleted;

  const punctuated = /[.!?\]}]$/.test(polished) ? polished : `${polished}.`;
  return { isHeading: false, text: punctuated };
}

function applySafeEmphasis(line: string): string {
  if (line.includes('**') || line.trim().startsWith('#')) return line;

  let updated = line.replace(
    /(^|[\s(])(\d+(?:\.\d+)?%|\$\d+(?:,\d{3})*(?:\.\d+)?|\d+x)(?=$|[\s.,!?;:)])/g,
    '$1**$2**'
  );
  if (updated !== line) return updated;

  const colonMatch = updated.match(/^([A-Z][^:]{2,28}:)\s+/);
  if (colonMatch) {
    updated = `**${colonMatch[1]}** ${updated.slice(colonMatch[0].length)}`;
  }
  return updated;
}

export function organizeScriptOfflineDetailed(
  content: string,
  options: {
    style: AiOrganizeStyle;
    addChapters: boolean;
    addCues: boolean;
    addEmphasis: boolean;
    wpm: number;
    targetMinutes: number;
  }
): { organizedContent: string; extractedPlaceholders: string[] } {
  const rawLines = content.replace(/\r\n/g, '\n').split('\n');

  interface Block {
    kind: 'slide' | 'subsection' | 'paragraph';
    slideNum?: number | null;
    text: string;
  }

  const blocks: Block[] = [];
  const extractedPlaceholders: string[] = [];
  const seenPlaceholders = new Set<string>();
  let paraLines: string[] = [];

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    const joined = paraLines.join(' ').replace(/\s+/g, ' ').trim();
    paraLines = [];
    if (!joined) return;
    const { cleaned, found } = extractAndCleanPlaceholders(joined);
    for (const p of found) {
      if (!seenPlaceholders.has(p)) {
        seenPlaceholders.add(p);
        extractedPlaceholders.push(p);
      }
    }
    blocks.push({ kind: 'paragraph', text: cleaned });
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const slideHeader = parseSlideHeaderLine(trimmed);
    if (slideHeader) {
      flushParagraph();
      blocks.push({
        kind: 'slide',
        slideNum: slideHeader.slideNum,
        text: slideHeader.heading,
      });
      continue;
    }

    const subHeader = parseSubsectionLine(trimmed);
    if (subHeader) {
      flushParagraph();
      blocks.push({ kind: 'subsection', text: subHeader });
      continue;
    }

    paraLines.push(trimmed);
  }
  flushParagraph();

  if (blocks.length === 0) {
    return { organizedContent: content.trim(), extractedPlaceholders };
  }

  // If opening spoken content precedes `# Slide 2` (or Slide N > 1), prepend `# Slide 1 — Opening & Introduction`
  if (options.addChapters) {
    const firstSlideIdx = blocks.findIndex((b) => b.kind === 'slide');
    const firstSlideNum = firstSlideIdx >= 0 ? blocks[firstSlideIdx].slideNum : null;
    const hasContentBeforeFirstSlide =
      firstSlideIdx > 0 && blocks.slice(0, firstSlideIdx).some((b) => b.kind === 'paragraph');

    if (
      hasContentBeforeFirstSlide &&
      (firstSlideNum === null || firstSlideNum === undefined || firstSlideNum > 1)
    ) {
      blocks.unshift({
        kind: 'slide',
        slideNum: 1,
        text: '# Slide 1 — Opening & Introduction',
      });
    }
  }

  // Option 2 Strict Verbatim Mode: preserves 100% of spoken words & order
  if (options.style === 'preserve') {
    const hasAnySlide = blocks.some((b) => b.kind === 'slide');
    const paraCount = blocks.filter((b) => b.kind === 'paragraph').length;

    const lines: string[] = [];
    let paraSeen = 0;

    for (const block of blocks) {
      if (block.kind === 'slide') {
        if (lines.length > 0) lines.push('');
        lines.push(block.text);
        lines.push('');
        continue;
      }

      if (block.kind === 'subsection') {
        lines.push(block.text);
        continue;
      }

      if (options.addChapters && !hasAnySlide && paraCount >= 4) {
        if (paraSeen === 0) {
          lines.push('# Opening');
          lines.push('');
        } else if (paraSeen === 1) {
          lines.push('');
          lines.push('# Main Points');
          lines.push('');
        } else if (paraSeen === paraCount - 1) {
          lines.push('');
          lines.push('# Wrap-Up');
          lines.push('');
        }
      }

      let text = block.text;
      if (options.addEmphasis) {
        text = applySafeEmphasis(text);
      }
      if (options.addCues && !/\[[A-Z0-9 _-]+\]/.test(text) && paraSeen > 0 && paraSeen % 2 === 0) {
        text = `${text} [PAUSE]`;
      }

      lines.push(text);
      lines.push('');
      paraSeen++;
    }

    return {
      organizedContent: lines
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
      extractedPlaceholders,
    };
  }

  // Editorial formatting styles (clean / conversational / punchy / formal)
  interface Beat {
    kind: 'slide' | 'subsection' | 'beat';
    text: string;
  }

  const rawBeats: Beat[] = [];
  const maxWordsPerLine =
    options.style === 'punchy' ? 14 : options.style === 'conversational' ? 18 : 22;

  for (const block of blocks) {
    if (block.kind === 'slide') {
      rawBeats.push({ kind: 'slide', text: block.text });
      continue;
    }
    if (block.kind === 'subsection') {
      rawBeats.push({ kind: 'subsection', text: block.text });
      continue;
    }

    const cleaned = cleanBulletOrPrefix(block.text);
    const sentences = splitIntoSentences(cleaned.text);
    for (const sentence of sentences) {
      const capped =
        /^[a-z]/.test(sentence) ? sentence[0].toUpperCase() + sentence.slice(1) : sentence;
      for (const chunk of splitLongSentence(capped, maxWordsPerLine)) {
        rawBeats.push({ kind: 'beat', text: chunk });
      }
    }
  }

  let workingBeats = rawBeats;
  if (options.targetMinutes > 0 && options.wpm > 0) {
    const wordBudget = options.targetMinutes * options.wpm;
    let runningWords = 0;
    const kept: Beat[] = [];
    for (const b of rawBeats) {
      if (b.kind !== 'beat') {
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

  const hasExistingSlides = workingBeats.some((b) => b.kind === 'slide');
  const beatOnlyCount = workingBeats.filter((b) => b.kind === 'beat').length;
  const outputLines: string[] = [];
  let beatCounter = 0;
  const wrapStart = Math.max(2, beatOnlyCount - 1);

  for (const item of workingBeats) {
    if (item.kind === 'slide') {
      if (outputLines.length > 0) outputLines.push('');
      outputLines.push(item.text);
      outputLines.push('');
      continue;
    }
    if (item.kind === 'subsection') {
      if (outputLines.length > 0) outputLines.push('');
      outputLines.push(item.text);
      continue;
    }

    if (options.addChapters && !hasExistingSlides && beatOnlyCount >= 4) {
      if (beatCounter === 0) {
        outputLines.push('# Opening');
        outputLines.push('');
      } else if (beatCounter === 1) {
        outputLines.push('');
        outputLines.push('# Key Points');
        outputLines.push('');
      } else if (beatCounter === wrapStart) {
        outputLines.push('');
        outputLines.push('# Wrap-Up');
        outputLines.push('');
      }
    }

    let lineText = item.text;
    if (options.addEmphasis) {
      lineText = applySafeEmphasis(lineText);
    }

    const alreadyHasCue = /\[[A-Z0-9 _-]+\]/.test(lineText);
    if (options.addCues && !alreadyHasCue) {
      if (beatCounter === 0) {
        lineText = `${lineText} [SMILE]`;
      } else if (lineText.endsWith('?') || (beatCounter > 0 && beatCounter % 3 === 0)) {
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

  return {
    organizedContent: outputLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    extractedPlaceholders,
  };
}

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
  return organizeScriptOfflineDetailed(content, options).organizedContent;
}

export async function organizeScriptSmart(
  params: OrganizeParams
): Promise<OrganizeOutcome> {
  const { title, content, wpm, ai, customPrompt = '' } = params;
  if (!content.trim()) {
    throw new Error('Your script is empty — write or paste some text first.');
  }

  if (ai.provider === 'offline') {
    const detailed = organizeScriptOfflineDetailed(content, {
      style: ai.style,
      addChapters: ai.addChapters,
      addCues: ai.addCues,
      addEmphasis: ai.addEmphasis,
      wpm,
      targetMinutes: ai.targetMinutes,
    });
    return {
      organizedContent: detailed.organizedContent,
      extractedPlaceholders: detailed.extractedPlaceholders,
      usedProvider: 'offline',
    };
  }

  const preExtracted = scanRawBracketPlaceholders(content);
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
    extractedPlaceholders: preExtracted,
    usedProvider: ai.provider,
  };
}
