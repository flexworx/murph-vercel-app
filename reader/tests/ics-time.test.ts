import { describe, expect, it } from 'vitest';
import { buildIcs, fold, icsEscape } from '../src/lib/ics';
import { clampRate, formatDuration, PaceTracker } from '../src/lib/time';

describe('ics', () => {
  it('builds a valid single event with an alarm at the due time', () => {
    const due = Date.UTC(2026, 10, 29, 17, 0, 0);
    const ics = buildIcs({ id: 'rem_1', message: 'Call Dana; bring notes, please', dueAt: due, docTitle: 'Q3 report' }, Date.UTC(2026, 10, 28));
    expect(ics).toContain('DTSTART:20261129T170000Z');
    expect(ics).toContain('SUMMARY:Call Dana\\; bring notes\\, please');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('escapes and folds', () => {
    expect(icsEscape('a\nb\\c')).toBe('a\\nb\\\\c');
    expect(fold('x'.repeat(160)).split('\r\n').map((l) => l.length)).toEqual([75, 75, 12]);
  });
});

describe('time', () => {
  it('uses a default pace, then learns the real one', () => {
    const p = new PaceTracker();
    expect(p.remaining(1500, 1)).toBe(100);
    expect(p.remaining(1500, 2)).toBe(50);
    p.record(200, 10); // 20 chars/s
    expect(p.charsPerSecond()).toBe(20);
  });
  it('formats and clamps', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(600)).toBe('10 min');
    expect(formatDuration(3720)).toBe('1 h 2 min');
    expect(clampRate(0.2)).toBe(0.5);
    expect(clampRate(3.7)).toBe(3);
    expect(clampRate(1.26)).toBe(1.3);
  });
});

describe('ics folding with emoji', () => {
  it('never splits a surrogate pair across lines', () => {
    const lines = fold('SUMMARY:' + '😀'.repeat(40)).split('\r\n');
    for (const l of lines) {
      const body = l.startsWith(' ') ? l.slice(1) : l;
      expect(/^[\uDC00-\uDFFF]/.test(body) || /[\uD800-\uDBFF]$/.test(body)).toBe(false);
      expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    }
  });
});
