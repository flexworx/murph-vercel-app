// Opens a dropped or picked file and returns reading blocks.
import { marked } from 'marked';
import { blocksFromPlainText } from '../lib/segment';
import type { Block, DocType } from '../lib/types';
import { blocksFromHtml } from './html';

export const ACCEPT = '.pdf,.docx,.md,.markdown,.txt,.text,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain';
export const MAX_BYTES = 200 * 1024 * 1024;

export class UnsupportedFileError extends Error {}

export function detectType(file: { name: string; type: string }): DocType | null {
  const n = file.name.toLowerCase();
  if (n.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (n.endsWith('.docx') || file.type.includes('wordprocessingml')) return 'docx';
  if (n.endsWith('.md') || n.endsWith('.markdown') || file.type === 'text/markdown') return 'md';
  if (n.endsWith('.txt') || n.endsWith('.text') || file.type === 'text/plain') return 'txt';
  return null;
}

export function titleFromName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled';
}

export async function parseFile(file: File, onProgress?: (msg: string) => void, signal?: AbortSignal): Promise<{ type: DocType; blocks: Block[] }> {
  if (file.size > MAX_BYTES) throw new UnsupportedFileError(`This file is ${(file.size / 1048576).toFixed(0)} MB. The limit is 200 MB.`);
  const type = detectType(file);
  if (!type) {
    if (/\.(doc|rtf|pages|odt)$/i.test(file.name)) throw new UnsupportedFileError('Old Word (.doc), RTF and Pages files are not supported. Save it as .docx or PDF and try again.');
    throw new UnsupportedFileError('Unsupported file type. Use PDF, Word (.docx), Markdown (.md) or text (.txt).');
  }
  let blocks: Block[];
  if (type === 'pdf') {
    const { blocksFromPdf } = await import('./pdf');
    blocks = await blocksFromPdf(await file.arrayBuffer(), (p, n) => onProgress?.(`Reading page ${p} of ${n}…`), signal);
  } else if (type === 'docx') {
    onProgress?.('Reading Word document…');
    const mammoth = await import('mammoth');
    const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    blocks = blocksFromHtml(value);
  } else if (type === 'md') {
    blocks = blocksFromHtml(await marked.parse(await file.text(), { gfm: true }));
  } else {
    blocks = blocksFromPlainText(await file.text());
  }
  if (!blocks.some((b) => b.text.trim())) throw new UnsupportedFileError(type === 'pdf' ? 'No text found. This PDF may be scanned images; it needs text to read aloud.' : 'This file has no readable text.');
  return { type, blocks };
}
