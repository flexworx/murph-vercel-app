// Turns HTML (from Markdown or Word) into reading blocks: headings, paragraphs and list items.
import DOMPurify from 'dompurify';
import type { Block } from '../lib/types';

export function blocksFromHtml(html: string): Block[] {
  const safe = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
  const doc = new DOMParser().parseFromString(`<body>${safe}</body>`, 'text/html');
  const blocks: Block[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (/^h[1-6]$/.test(tag)) { if (text) blocks.push({ kind: 'heading', level: Number(tag[1]), text }); }
      else if (tag === 'p' || tag === 'blockquote' || tag === 'pre' || tag === 'figcaption' || tag === 'dt' || tag === 'dd') { if (text) blocks.push({ kind: 'paragraph', level: 0, text }); }
      else if (tag === 'li') {
        const nested = child.querySelector('ul,ol');
        const own = nested ? Array.from(child.childNodes).filter((n) => n !== nested).map((n) => n.textContent ?? '').join(' ').replace(/\s+/g, ' ').trim() : text;
        if (own) blocks.push({ kind: 'paragraph', level: 0, text: /[.!?:]$/.test(own) ? own : own + '.' });
        if (nested) walk(nested);
      }
      else if (tag === 'tr') { if (text) blocks.push({ kind: 'paragraph', level: 0, text: Array.from(child.children).map((c) => (c.textContent ?? '').trim()).filter(Boolean).join(', ') + '.' }); }
      else if (tag === 'hr' || tag === 'img' || tag === 'script' || tag === 'style') continue;
      else if (child.children.length) walk(child);
      else if (text) blocks.push({ kind: 'paragraph', level: 0, text });
    }
  };
  walk(doc.body);
  return blocks;
}
