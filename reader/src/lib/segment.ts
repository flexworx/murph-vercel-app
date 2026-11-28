// Splits document blocks into sentences with stable ids. Pure and deterministic, so ids survive reloads.
import type { Block, Segmented, Sentence } from './types';

// Common abbreviations that end with a period but don't end a sentence.
const ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'inc', 'ltd', 'co', 'corp',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'no', 'fig', 'vol', 'p', 'pp', 'u.s', 'a.m', 'p.m',
]);

/** Longest piece sent to the speech engine at once. Longer sentences are split at commas or spaces. */
export const MAX_CHUNK = 280;

export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out: string[] = [];
  let start = 0;
  const re = /([.!?…]+)(["'”’)\]]*)\s+(?=["'“‘(\[]?[A-Z0-9À-ÖØ-Þ])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const end = m.index + m[1].length + m[2].length;
    const before = clean.slice(start, m.index);
    const lastWord = (before.split(' ').pop() ?? '').toLowerCase().replace(/^["'“‘(]/, '');
    if (m[1] === '.' && (ABBREV.has(lastWord) || /^[a-z]$/i.test(lastWord) || /^\d+$/.test(lastWord) && /^\d/.test(clean.slice(re.lastIndex)))) continue;
    out.push(clean.slice(start, end).trim());
    start = re.lastIndex;
  }
  const tail = clean.slice(start).trim();
  if (tail) out.push(tail);
  return out.flatMap(chunkLong);
}

/** Splits an over-long sentence into speakable chunks, preferring ; : , then spaces. */
export function chunkLong(s: string): string[] {
  if (s.length <= MAX_CHUNK) return [s];
  const parts: string[] = [];
  let rest = s;
  while (rest.length > MAX_CHUNK) {
    const window = rest.slice(0, MAX_CHUNK);
    let cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(', '));
    if (cut < MAX_CHUNK * 0.4) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = MAX_CHUNK - 1;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function segment(blocks: Block[]): Segmented {
  const sentences: Sentence[] = [];
  const byBlock: string[][] = [];
  blocks.forEach((b, bi) => {
    const ids: string[] = [];
    splitSentences(b.text).forEach((text, si) => {
      const id = `b${bi}s${si}`;
      ids.push(id);
      sentences.push({ id, blockIndex: bi, index: sentences.length, text });
    });
    byBlock.push(ids);
  });
  return { blocks, sentences, byBlock };
}

/** Plain-text blocks: blank lines separate paragraphs; a short line in Title or UPPER case followed by text is a heading. */
export function blocksFromPlainText(text: string): Block[] {
  const paras = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return paras.map((p) => {
    const oneLine = !p.includes('\n');
    const looksHeading = oneLine && p.length <= 80 && !/[.!?,;:]$/.test(p) && (/^[A-Z0-9][^a-z]*$/.test(p) || /^(chapter|section|part)\b/i.test(p));
    return looksHeading ? { kind: 'heading', level: 2, text: p } : { kind: 'paragraph', level: 0, text: p.replace(/-\n(\w)/g, '$1').replace(/\n/g, ' ') };
  });
}
