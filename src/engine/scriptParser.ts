export interface SpokenWordToken {
  index: number;
  raw: string;
  norm: string;
}

export interface RenderedWordPart {
  text: string;
  wordIndex: number | null; // null for pure whitespace/punctuation
}

export type InlineSegment =
  | { kind: 'text'; text: string; parts: RenderedWordPart[] }
  | { kind: 'emphasis'; text: string; parts: RenderedWordPart[] }
  | { kind: 'cue'; text: string };

export type ScriptBlock =
  | { kind: 'section'; id: string; title: string; startWordIndex: number }
  | { kind: 'paragraph'; id: string; segments: InlineSegment[] }
  | { kind: 'spacer'; id: string };

export interface SectionMarker {
  id: string;
  title: string;
  startWordIndex: number;
}

export interface ParsedScript {
  blocks: ScriptBlock[];
  sections: SectionMarker[];
  spokenWords: SpokenWordToken[];
  spokenWordCount: number;
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|\[[^\]]+\])/g;
const WORD_SPLIT_RE = /(\S+|\s+)/g;

export function normalizeWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\u00c0-\u024f]/gi, '');
}

function tokenizeParts(
  text: string,
  spokenWords: SpokenWordToken[]
): RenderedWordPart[] {
  const matches = text.match(WORD_SPLIT_RE);
  if (!matches) return [{ text, wordIndex: null }];

  return matches.map((chunk) => {
    if (!chunk.trim()) {
      return { text: chunk, wordIndex: null };
    }
    const norm = normalizeWord(chunk);
    if (!norm) {
      return { text: chunk, wordIndex: null };
    }
    const index = spokenWords.length;
    spokenWords.push({ index, raw: chunk, norm });
    return { text: chunk, wordIndex: index };
  });
}

function parseInline(
  line: string,
  spokenWords: SpokenWordToken[]
): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let lastIdx = 0;

  for (const match of line.matchAll(INLINE_TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIdx) {
      const slice = line.slice(lastIdx, idx);
      segments.push({
        kind: 'text',
        text: slice,
        parts: tokenizeParts(slice, spokenWords),
      });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      segments.push({
        kind: 'emphasis',
        text: inner,
        parts: tokenizeParts(inner, spokenWords),
      });
    } else if (token.startsWith('[') && token.endsWith(']')) {
      segments.push({ kind: 'cue', text: token.slice(1, -1).trim() });
    }
    lastIdx = idx + token.length;
  }

  if (lastIdx < line.length) {
    const slice = line.slice(lastIdx);
    segments.push({
      kind: 'text',
      text: slice,
      parts: tokenizeParts(slice, spokenWords),
    });
  }

  if (segments.length === 0) {
    return [{ kind: 'text', text: line, parts: tokenizeParts(line, spokenWords) }];
  }

  return segments;
}

export function parseScript(content: string): ParsedScript {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ScriptBlock[] = [];
  const sections: SectionMarker[] = [];
  const spokenWords: SpokenWordToken[] = [];
  let sectionIdx = 0;

  lines.forEach((rawLine, i) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      blocks.push({ kind: 'spacer', id: `sp-${i}` });
      return;
    }

    if (trimmed.startsWith('#')) {
      const title = trimmed.replace(/^#+\s*/, '').trim();
      if (title) {
        const id = `sec-${sectionIdx++}`;
        const startWordIndex = spokenWords.length;
        sections.push({ id, title, startWordIndex });
        blocks.push({ kind: 'section', id, title, startWordIndex });
        return;
      }
    }

    const segments = parseInline(rawLine, spokenWords);
    blocks.push({
      kind: 'paragraph',
      id: `p-${i}`,
      segments,
    });
  });

  return {
    blocks,
    sections,
    spokenWords,
    spokenWordCount: spokenWords.length,
  };
}

export function estimateDurationSeconds(spokenWordCount: number, wpm: number): number {
  if (spokenWordCount <= 0 || wpm <= 0) return 0;
  return (spokenWordCount / wpm) * 60;
}

export function formatDuration(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
