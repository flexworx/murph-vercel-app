import { describe, expect, it } from 'vitest';
import { parseCommand, parseNumber, parseReminder, stripWakeWord, validateCommand } from '../src/lib/commands';

const NOW = new Date(2026, 10, 28, 14, 30, 0); // Sat 28 Nov 2026, 14:30 local

describe('parseNumber', () => {
  it('reads digits and words', () => {
    expect(parseNumber('1.5')).toBe(1.5);
    expect(parseNumber('one point five')).toBe(1.5);
    expect(parseNumber('twenty three')).toBe(23);
    expect(parseNumber('two')).toBe(2);
    expect(parseNumber('banana')).toBeNull();
  });
});

describe('parseCommand: basic controls', () => {
  it.each([
    ['pause', 'pause'], ['Pause.', 'pause'], ['please pause', 'pause'], ['hold on', 'pause'],
    ['stop', 'stop'],
    ['resume', 'resume'], ['play', 'resume'], ['continue', 'resume'], ['keep going', 'resume'],
    ['faster', 'faster'], ['speed up', 'faster'], ['slower', 'slower'], ['slow down', 'slower'],
    ['next', 'next'], ['back', 'previous'], ['previous', 'previous'], ['go back', 'previous'],
    ['next paragraph', 'nextParagraph'], ['previous paragraph', 'previousParagraph'],
    ['highlight that', 'highlight'], ['read from the beginning', 'fromBeginning'], ['start over', 'fromBeginning'],
    ['what page am I on?', 'whereAmI'], ['summarize this section', 'summarize'],
  ])('"%s" → %s', (said, type) => {
    expect(parseCommand(said, NOW)?.type).toBe(type);
  });
  it('reads speeds in digits and words, within 0.5-3', () => {
    expect(parseCommand('speed 1.5')).toEqual({ type: 'speed', value: 1.5 });
    expect(parseCommand('speed one point two five')).toEqual({ type: 'speed', value: 1.3 });
    expect(parseCommand('set speed to 2')).toEqual({ type: 'speed', value: 2 });
    expect(parseCommand('speed 9')).toBeNull();
  });
  it('goes to pages and sections', () => {
    expect(parseCommand('go to page 12')).toEqual({ type: 'goToPage', page: 12 });
    expect(parseCommand('page five')).toEqual({ type: 'goToPage', page: 5 });
    expect(parseCommand('go to section 3')).toEqual({ type: 'goToSection', section: 3 });
    expect(parseCommand('jump to chapter two')).toEqual({ type: 'goToSection', section: 2 });
  });
  it('keeps the dictated note text as said', () => {
    expect(parseCommand('Add note Check the Q3 numbers with Sam.')).toEqual({ type: 'addNote', text: 'Check the Q3 numbers with Sam' });
    expect(parseCommand('add a note: call Dana')).toEqual({ type: 'addNote', text: 'call Dana' });
  });
  // Pair: unrelated speech is NOT a command (negative) / the real command phrases above ARE (positive).
  it('ignores ordinary sentences, such as the book being read aloud', () => {
    expect(parseCommand('It was the best of times, it was the worst of times')).toBeNull();
    expect(parseCommand('')).toBeNull();
  });
});

describe('reminders', () => {
  it('"in N minutes" with and without a message', () => {
    expect(parseCommand('remind me in 10 minutes', NOW)).toEqual({ type: 'remind', dueAt: NOW.getTime() + 600_000, message: 'Reminder from Murph Reader' });
    expect(parseReminder('remind me in two hours to call the clinic', NOW)).toEqual({ dueAt: NOW.getTime() + 7_200_000, message: 'call the clinic' });
  });
  it('"tomorrow at 9" is 09:00 the next day', () => {
    const r = parseReminder('remind me tomorrow at 9', NOW)!;
    const d = new Date(r.dueAt);
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([29, 9, 0]);
  });
  it('"at 5 pm to stretch" today; a time already past rolls to tomorrow', () => {
    const r = parseReminder('remind me at 5 pm to stretch', NOW)!;
    expect([new Date(r.dueAt).getDate(), new Date(r.dueAt).getHours(), r.message]).toEqual([28, 17, 'stretch']);
    const past = parseReminder('remind me at 9:15 am', NOW)!;
    expect([new Date(past.dueAt).getDate(), new Date(past.dueAt).getHours(), new Date(past.dueAt).getMinutes()]).toEqual([29, 9, 15]);
  });
  it('rejects nonsense times', () => {
    expect(parseReminder('remind me at 27', NOW)).toBeNull();
    expect(parseReminder('remind me in zero minutes', NOW)).toBeNull();
  });
});

describe('wake word', () => {
  it('strips "reader" and requires it only when asked', () => {
    expect(stripWakeWord('Reader, pause', true)).toBe('pause');
    expect(stripWakeWord('hey reader next', true)).toBe('next');
    expect(stripWakeWord('pause', true)).toBeNull();
    expect(stripWakeWord('pause', false)).toBe('pause');
  });
});

describe('validateCommand (model replies)', () => {
  it('accepts only known commands with valid fields', () => {
    expect(validateCommand({ type: 'pause' })).toEqual({ type: 'pause' });
    expect(validateCommand({ type: 'speed', value: 1.25 })).toEqual({ type: 'speed', value: 1.3 });
    expect(validateCommand({ type: 'remind', minutesFromNow: 5, message: 'tea' }, NOW)).toEqual({ type: 'remind', dueAt: NOW.getTime() + 300_000, message: 'tea' });
    expect(validateCommand({ type: 'none' })).toBeNull();
    expect(validateCommand({ type: 'speed', value: 10 })).toBeNull();
    expect(validateCommand({ type: 'rm -rf' })).toBeNull();
    expect(validateCommand('pause')).toBeNull();
  });
});

describe('reminder wording', () => {
  it('"half an hour" is 30 minutes and "an hour" is 60', () => {
    expect(parseReminder('remind me in half an hour', NOW)?.dueAt).toBe(NOW.getTime() + 30 * 60_000);
    expect(parseReminder('remind me in an hour to stretch', NOW)).toEqual({ dueAt: NOW.getTime() + 60 * 60_000, message: 'stretch' });
  });
});
