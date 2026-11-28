// Turns HTML (from Markdown or Word) into reading blocks: headings, paragraphs and list items.
import DOMPurify from 'dompurify';
import type { Block } from '../lib/types';

const BLOCK_TAGS = new Set(['address', 'article', 'aside', 'blockquote', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'ul', 'img', 'script', 'style']);
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

export function blocksFromHtml(html: string): Block[] {
  const safe = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
  const doc = new DOMParser().parseFromString(`<body>${safe}</body>`, 'text/html');
  const blocks: Block[] = [];
  const para = (t: string) => { const c = clean(t); if (c) blocks.push({ kind: 'paragraph', level: 0, text: c }); };

  // Walks child NODES in order, so loose text and inline elements between blocks (e.g. "Read <b>this</b> first.")
  // are kept and flushed as a paragraph at the next block boundary.
  const walk = (el: Element) => {
    let inline = '';
    const flush = () => { para(inline); inline = ''; };
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) { inline += node.textContent ?? ''; continue; }
      if (!(node instanceof Element)) continue;
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') { inline += ' '; continue; }
      if (!BLOCK_TAGS.has(tag)) { inline += node.textContent ?? ''; continue; }
      flush();
      const text = clean(node.textContent ?? '');
      if (/^h[1-6]$/.test(tag)) { if (text) blocks.push({ kind: 'heading', level: Number(tag[1]), text }); }
      else if (tag === 'p' || tag === 'pre' || tag === 'figcaption' || tag === 'dt' || tag === 'dd') para(text);
      else if (tag === 'li') {
        const nested = Array.from(node.children).filter((c) => /^(ul|ol)$/i.test(c.tagName));
        const own = clean(Array.from(node.childNodes).filter((n) => !nested.includes(n as Element)).map((n) => n.textContent ?? '').join(' '));
        if (own) blocks.push({ kind: 'paragraph', level: 0, text: /[.!?:]$/.test(own) ? own : own + '.' });
        nested.forEach(walk);
      }
      else if (tag === 'tr') { const cells = Array.from(node.children).map((c) => clean(c.textContent ?? '')).filter(Boolean).join(', '); if (cells) para(cells + '.'); }
      else if (tag === 'hr' || tag === 'img' || tag === 'script' || tag === 'style') continue;
      else walk(node); // containers: blockquote, div, section, lists, tables…
    }
    flush();
  };
  walk(doc.body);
  return blocks;
}
