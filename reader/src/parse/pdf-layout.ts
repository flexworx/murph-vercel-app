// Turns positioned PDF text lines into headings and paragraphs. Pure (no pdf.js), so it can be unit-tested.
import type { Block } from '../lib/types';

export interface Line { y: number; height: number; text: string; page: number; pageHeight: number }

/** Top and bottom share of the page where running headers, footers and page numbers live. */
// About 0.55 inch on Letter: running headers and footers sit here, while body text (usually 1 inch from the
// edge) does not.
export const MARGIN = 0.07;

/** Short lines like "Page 3 of 10" match across pages with their numbers ignored; longer lines must match exactly. */
function footerKey(text: string): string {
  const t = text.trim();
  return t.length <= 30 ? t.replace(/\d+/g, '#') : t;
}

/** Groups positioned lines into headings and paragraphs. */
export function linesToBlocks(lines: Line[]): Block[] {
  if (!lines.length) return [];
  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const body = heights[Math.floor(heights.length / 2)];
  // Drop page numbers and running headers/footers, but only in the top or bottom margin of a page,
  // so the same short line repeated in the body (e.g. a warning) is kept.
  const inMargin = (l: Line) => l.y > l.pageHeight * (1 - MARGIN) || l.y < l.pageHeight * MARGIN;
  const pagesWith = new Map<string, Set<number>>();
  for (const l of lines) if (inMargin(l)) {
    const key = footerKey(l.text);
    (pagesWith.get(key) ?? pagesWith.set(key, new Set()).get(key)!).add(l.page);
  }
  const pages = new Set(lines.map((l) => l.page)).size;
  const keep = lines.filter((l) => {
    if (!inMargin(l)) return true;
    const t = l.text.trim();
    if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(t)) return false;
    const n = pagesWith.get(footerKey(t))?.size ?? 0;
    return !(pages >= 4 && n >= Math.max(3, pages * 0.5) && t.length < 80);
  });
  const blocks: Block[] = [];
  let para: Line[] = [];
  const flush = () => {
    if (!para.length) return;
    const text = para.map((l) => l.text.trim()).reduce((acc, t) => (acc.endsWith('-') && /^[a-z]/.test(t) ? acc.slice(0, -1) + t : acc ? `${acc} ${t}` : t), '');
    blocks.push({ kind: 'paragraph', level: 0, text, page: para[0].page });
    para = [];
  };
  for (let i = 0; i < keep.length; i++) {
    const l = keep[i];
    const t = l.text.trim();
    const isHeading = l.height >= body * 1.25 && t.length <= 120 && !/[.,;]$/.test(t);
    if (isHeading) {
      flush();
      const prev = blocks[blocks.length - 1];
      // A heading that wraps onto two lines arrives as two lines of the same size.
      if (prev && prev.kind === 'heading' && prev.page === l.page && i > 0 && keep[i - 1].height === l.height) prev.text += ` ${t}`;
      else blocks.push({ kind: 'heading', level: l.height >= body * 1.8 ? 1 : l.height >= body * 1.45 ? 2 : 3, text: t, page: l.page });
      continue;
    }
    const prev = para[para.length - 1];
    const gap = prev ? prev.y - l.y : 0;
    const newPara = prev && (l.page !== prev.page ? /[.!?:]["”']?$/.test(prev.text.trim()) : gap > prev.height * 1.7 || gap < 0);
    if (newPara) flush();
    para.push(l);
  }
  flush();
  return blocks;
}
