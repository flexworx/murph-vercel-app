import { describe, expect, it } from 'vitest';
import { linesToBlocks, type Line } from '../src/parse/pdf-layout';

const H = 792; // US Letter height in points
const page = (p: number, body: string[], extra: Partial<Line>[] = []): Line[] => [
  { y: 760, height: 9, text: 'ACME Quarterly Report', page: p, pageHeight: H }, // running header (top margin)
  ...body.map((t, i) => ({ y: 700 - i * 15, height: 11, text: t, page: p, pageHeight: H })),
  ...extra.map((e) => ({ y: 400, height: 11, text: '', page: p, pageHeight: H, ...e })),
  { y: 40, height: 9, text: `Page ${p}`, page: p, pageHeight: H }, // footer (bottom margin)
];

describe('linesToBlocks', () => {
  const lines = [1, 2, 3, 4, 5].flatMap((p) => page(p, [`Body text on page ${p}.`], [{ y: 400, text: 'Do not touch the wires.' }]));
  const text = linesToBlocks(lines).map((b) => b.text).join(' | ');
  // Pair: repeated text in the page margins is removed (negative) ...
  it('drops running headers and page footers', () => {
    expect(text).not.toContain('ACME Quarterly Report');
    expect(text).not.toMatch(/Page \d/);
  });
  // ... while the same short line repeated in the body is kept on every page (positive control).
  it('keeps repeated text in the body', () => {
    expect(text.match(/Do not touch the wires\./g)?.length).toBe(5);
    expect(text).toContain('Body text on page 5.');
  });
  it('turns larger text into headings', () => {
    const blocks = linesToBlocks([
      { y: 700, height: 22, text: 'Chapter 1', page: 1, pageHeight: H },
      { y: 660, height: 11, text: 'First line of text', page: 1, pageHeight: H },
      { y: 645, height: 11, text: 'continues here.', page: 1, pageHeight: H },
    ]);
    expect(blocks.map((b) => [b.kind, b.text])).toEqual([['heading', 'Chapter 1'], ['paragraph', 'First line of text continues here.']]);
  });
});

describe('linesToBlocks: body text near the top of the page', () => {
  it('keeps a first body line that repeats with a different number on every page', () => {
    const lines: Line[] = [1, 2, 3, 4, 5, 6].flatMap((p) => [
      { y: 720, height: 11, text: `This is page ${p}, paragraph 1. The quick brown fox jumps over the dog.`, page: p, pageHeight: H },
      { y: 40, height: 9, text: String(p), page: p, pageHeight: H },
    ]);
    const blocks = linesToBlocks(lines);
    expect(blocks.length).toBe(6);
    expect(blocks.map((b) => b.text).join(' ')).not.toMatch(/(^| )\d( |$)/); // page numbers still gone
  });
});
