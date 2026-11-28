import { describe, expect, it } from 'vitest';
import { blocksFromPlainText, chunkLong, MAX_CHUNK, segment, splitSentences } from '../src/lib/segment';

describe('splitSentences', () => {
  it('splits ordinary sentences', () => {
    expect(splitSentences('One. Two! Three? Four')).toEqual(['One.', 'Two!', 'Three?', 'Four']);
  });
  it('keeps abbreviations, initials and decimals together', () => {
    expect(splitSentences('Dr. Smith met Mr. J. Jones at 3.5 p.m. on Monday. Then he left.')).toEqual([
      'Dr. Smith met Mr. J. Jones at 3.5 p.m. on Monday.',
      'Then he left.',
    ]);
    expect(splitSentences('See e.g. Fig. 2 for details. Next part.')).toEqual(['See e.g. Fig. 2 for details.', 'Next part.']);
  });
  it('keeps closing quotes with their sentence', () => {
    expect(splitSentences('He said "Stop." Then "Go!" She left.')).toEqual(['He said "Stop."', 'Then "Go!"', 'She left.']);
  });
  it('does not split before a lowercase word', () => {
    expect(splitSentences('It costs approx. ten dollars. Fine.')).toEqual(['It costs approx. ten dollars.', 'Fine.']);
  });
  it('splits a year at the end of a sentence', () => {
    expect(splitSentences('It ended in 2025. The next one began.')).toEqual(['It ended in 2025.', 'The next one began.']);
  });
  it('collapses whitespace and ignores empty input', () => {
    expect(splitSentences('  a\n\n b  ')).toEqual(['a b']);
    expect(splitSentences('   ')).toEqual([]);
  });
  it('chunks over-long sentences at punctuation, never over the limit', () => {
    const long = Array.from({ length: 40 }, (_, i) => `clause number ${i}`).join(', ') + '.';
    const parts = chunkLong(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_CHUNK);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });
});

describe('segment', () => {
  it('gives stable ids per block and sentence', () => {
    const blocks = [
      { kind: 'heading' as const, level: 1, text: 'Title' },
      { kind: 'paragraph' as const, level: 0, text: 'First. Second.' },
    ];
    const a = segment(blocks);
    const b = segment(JSON.parse(JSON.stringify(blocks)));
    expect(a.sentences.map((s) => s.id)).toEqual(['b0s0', 'b1s0', 'b1s1']);
    expect(b.sentences.map((s) => s.id)).toEqual(a.sentences.map((s) => s.id));
    expect(a.byBlock).toEqual([['b0s0'], ['b1s0', 'b1s1']]);
    expect(a.sentences[2].index).toBe(2);
  });
});

describe('blocksFromPlainText', () => {
  it('finds paragraphs and simple headings', () => {
    const blocks = blocksFromPlainText('CHAPTER ONE\n\nIt was a dark\nand stormy night.\n\nChapter 2\n\nMore text.');
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'heading', 'paragraph']);
    expect(blocks[1].text).toBe('It was a dark and stormy night.');
  });
});
