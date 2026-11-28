// PDF text extraction with pdf.js. Pages are read one at a time with a pause between them, so a 500-page
// file never freezes the screen. Lines are rebuilt from text positions; bigger-than-body text becomes headings.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Block } from '../lib/types';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface Line { y: number; height: number; text: string; page: number }

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export async function blocksFromPdf(data: ArrayBuffer, onProgress?: (page: number, total: number) => void, signal?: AbortSignal): Promise<Block[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const pdf = await task.promise;
  const lines: Line[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let cur: Line | null = null;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const y = Math.round(item.transform[5]);
        const h = Math.abs(item.height || item.transform[3]) || 10;
        if (!cur || Math.abs(cur.y - y) > h * 0.4) {
          if (cur && cur.text.trim()) lines.push(cur);
          cur = { y, height: h, text: item.str, page: p };
        } else {
          const needsSpace = cur.text && !cur.text.endsWith(' ') && !item.str.startsWith(' ');
          cur.text += (needsSpace ? ' ' : '') + item.str;
          cur.height = Math.max(cur.height, h);
        }
        if (item.hasEOL && cur) { if (cur.text.trim()) lines.push(cur); cur = null; }
      }
      if (cur && cur.text.trim()) lines.push(cur);
      page.cleanup();
      onProgress?.(p, pdf.numPages);
      if (p % 2 === 0) await yieldToUi();
    }
  } finally {
    await task.destroy();
  }
  return linesToBlocks(lines);
}

/** Exported for tests: groups positioned lines into headings and paragraphs. */
export function linesToBlocks(lines: Line[]): Block[] {
  if (!lines.length) return [];
  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const body = heights[Math.floor(heights.length / 2)];
  // Drop page numbers and repeated running headers/footers.
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l.text.trim(), (counts.get(l.text.trim()) ?? 0) + 1);
  const pages = new Set(lines.map((l) => l.page)).size;
  const keep = lines.filter((l) => {
    const t = l.text.trim();
    if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(t)) return false;
    return !(pages >= 4 && (counts.get(t) ?? 0) >= Math.max(3, pages * 0.5) && t.length < 80);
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
