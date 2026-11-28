// PDF text extraction with pdf.js. Pages are read one at a time with a pause between them, so a 500-page
// file never freezes the screen. Lines are rebuilt from text positions; bigger-than-body text becomes headings.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { linesToBlocks, type Line } from './pdf-layout';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export async function blocksFromPdf(data: ArrayBuffer, onProgress?: (page: number, total: number) => void, signal?: AbortSignal) {
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const pdf = await task.promise;
  const lines: Line[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      // Positions are taken in the page's displayed orientation (rotation and crop box applied), with y
      // measured up from the bottom, so rotated pages group into lines and margins correctly.
      const viewport = page.getViewport({ scale: 1 });
      const pageHeight = viewport.height;
      let cur: Line | null = null;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const [, vy] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const y = Math.round(pageHeight - vy);
        const h = Math.abs(item.height || Math.hypot(item.transform[2], item.transform[3])) || 10;
        if (!cur || Math.abs(cur.y - y) > h * 0.4) {
          if (cur && cur.text.trim()) lines.push(cur);
          cur = { y, height: h, text: item.str, page: p, pageHeight };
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

