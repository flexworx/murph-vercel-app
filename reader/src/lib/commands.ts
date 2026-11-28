// Voice command parser. Matches loosely: filler words are ignored and common mishearings are accepted.
// Anything it can't match is handed to Qwen (src/lib/llm.ts), which must answer with one of these same commands.

export type Command =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'faster' }
  | { type: 'slower' }
  | { type: 'speed'; value: number }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'nextParagraph' }
  | { type: 'previousParagraph' }
  | { type: 'goToPage'; page: number }
  | { type: 'goToSection'; section: number }
  | { type: 'addNote'; text: string }
  | { type: 'highlight' }
  | { type: 'remind'; dueAt: number; message: string }
  | { type: 'fromBeginning' }
  | { type: 'whereAmI' }
  | { type: 'summarize' };

export const WAKE_WORD = 'reader';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  a: 1, an: 1, half: 0.5,
};

/** "one point five" → 1.5, "twenty three" → 23, "1.5" → 1.5. Returns null when there is no number. */
export function parseNumber(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/[x×]$/, '');
  if (/^(a |an )?half( an?)?$/.test(t)) return 0.5; // "half an (hour)", "a half"
  if (/^an?$/.test(t)) return 1; // "an (hour)"
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const words = t.split(/[\s-]+/).filter(Boolean);
  if (!words.length) return null;
  const pointAt = words.indexOf('point');
  const intWords = pointAt >= 0 ? words.slice(0, pointAt) : words;
  let total = 0;
  let seen = false;
  for (const w of intWords) {
    if (/^\d+$/.test(w)) { total += Number(w); seen = true; continue; }
    const n = NUMBER_WORDS[w];
    if (n === undefined) return null;
    if (w === 'hundred') total = (total || 1) * 100; else total += n;
    seen = true;
  }
  if (pointAt >= 0) {
    const dec = words.slice(pointAt + 1).map((w) => (/^\d$/.test(w) ? w : String(NUMBER_WORDS[w] ?? ''))).join('');
    if (!/^\d+$/.test(dec)) return null;
    return Number(`${total}.${dec}`);
  }
  return seen ? total : null;
}

export function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.:'-]/gu, ' ')
    .replace(/\b(please|can you|could you|would you|hey|okay|ok|now|just|the|um|uh)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.]+$/, '')
    .trim();
}

/** Removes the wake word from the start. Returns null if it is required and missing. */
export function stripWakeWord(raw: string, required: boolean): string | null {
  const t = raw.trim();
  const m = /^\W*(hey\s+)?(reader|reeder|rita|leader)\b[\s,.:!-]*/i.exec(t);
  if (m) return t.slice(m[0].length);
  return required ? null : t;
}

/** Parses a reminder phrase. now is injectable for tests. */
export function parseReminder(text: string, now: Date = new Date()): { dueAt: number; message: string } | null {
  const t = text.trim();
  let m = /^remind me in (.+?) (second|seconds|minute|minutes|min|mins|hour|hours|day|days)\b(?:\s+(?:to|that|about)\s+(.*))?$/i.exec(t);
  if (m) {
    const n = parseNumber(m[1]);
    if (n === null || n <= 0) return null;
    const unit = m[2].toLowerCase();
    const ms = unit.startsWith('sec') ? 1000 : unit.startsWith('min') ? 60_000 : unit.startsWith('hour') ? 3_600_000 : 86_400_000;
    return { dueAt: now.getTime() + n * ms, message: (m[3] ?? '').trim() || 'Reminder from Murph Reader' };
  }
  m = /^remind me (today|tomorrow|tonight)?\s*(?:at\s+)?(\d{1,2}|[a-z]+)(?::(\d{2})| (\d{2}))?\s*(a\.?m\.?|p\.?m\.?|in the morning|in the evening|in the afternoon|tonight)?(?:\s+(?:to|that|about)\s+(.*))?$/i.exec(t);
  if (m && (m[1] || m[5] || /\bat\b/i.test(t))) {
    const hourN = parseNumber(m[2]);
    if (hourN === null || hourN < 0 || hourN > 23) return null;
    let hour = hourN;
    const minute = Number(m[3] ?? m[4] ?? 0);
    if (minute > 59) return null;
    const mer = (m[5] ?? '').toLowerCase();
    const pm = /^p|evening|afternoon|tonight/.test(mer) || m[1]?.toLowerCase() === 'tonight';
    if (pm && hour < 12) hour += 12;
    if (/^a|morning/.test(mer) && hour === 12) hour = 0;
    const due = new Date(now);
    due.setHours(hour, minute, 0, 0);
    const day = (m[1] ?? '').toLowerCase();
    if (day === 'tomorrow') due.setDate(due.getDate() + 1);
    else if (!day && due.getTime() <= now.getTime()) due.setDate(due.getDate() + 1); // "at 9" already passed today → tomorrow
    return { dueAt: due.getTime(), message: (m[6] ?? '').trim() || 'Reminder from Murph Reader' };
  }
  return null;
}

/** Parses one spoken phrase into a command, or null. `now` is injectable for reminder tests. */
export function parseCommand(raw: string, now: Date = new Date()): Command | null {
  // Reminders and notes keep the user's own words, so match them before normalizing.
  const stripped = raw.trim().replace(/[.!?]+$/, '').replace(/^(?:please|can you|could you|okay|ok)[\s,]+/i, '');
  if (/^remind me\b/i.test(stripped)) {
    const r = parseReminder(stripped, now);
    return r ? { type: 'remind', ...r } : null;
  }
  const note = /^(?:add|make|take|new)\s+(?:a\s+)?note\b[\s,:.-]*(.*)$/i.exec(stripped);
  if (note) return { type: 'addNote', text: note[1].trim() };

  const t = normalize(raw);
  if (!t) return null;

  const speed = /^(?:speed|set speed(?: to)?|read at|play at|rate)\s+(.+?)(?:\s*(?:x|times|speed))?$/.exec(t);
  if (speed) {
    const v = parseNumber(speed[1]);
    if (v !== null) return v >= 0.5 && v <= 3 ? { type: 'speed', value: Math.round(v * 10) / 10 } : null;
    // Not a number ("speed up"): fall through to the phrases below.
  }
  const page = /^(?:go to|jump to|skip to|turn to)?\s*page\s+(.+)$/.exec(t);
  if (page) { const n = parseNumber(page[1]); return n !== null && n >= 1 ? { type: 'goToPage', page: Math.floor(n) } : null; }
  const section = /^(?:go to|jump to|skip to)?\s*(?:section|chapter|part)\s+(.+)$/.exec(t);
  if (section) { const n = parseNumber(section[1]); return n !== null && n >= 1 ? { type: 'goToSection', section: Math.floor(n) } : null; }

  if (/^(pause|hold on|wait|hold|paws|pose)$/.test(t)) return { type: 'pause' };
  if (/^(stop|stop reading|be quiet|quiet|silence|shut up)$/.test(t)) return { type: 'stop' };
  if (/^(resume|play|continue|go on|keep going|keep reading|start|start reading|read|go)$/.test(t)) return { type: 'resume' };
  if (/^(faster|speed up|go faster|quicker|read faster)$/.test(t)) return { type: 'faster' };
  if (/^(slower|slow down|go slower|read slower)$/.test(t)) return { type: 'slower' };
  if (/^(next paragraph|skip paragraph)$/.test(t)) return { type: 'nextParagraph' };
  if (/^(previous paragraph|last paragraph|back a paragraph|paragraph back)$/.test(t)) return { type: 'previousParagraph' };
  if (/^(next|next sentence|skip|forward|skip ahead)$/.test(t)) return { type: 'next' };
  if (/^(back|previous|go back|previous sentence|last sentence|repeat|again|say again)$/.test(t)) return { type: 'previous' };
  if (/^(highlight|highlight that|highlight this|mark that|mark this)$/.test(t)) return { type: 'highlight' };
  if (/^(read from beginning|start over|from beginning|start from beginning|restart|go to beginning|go to start|read from start)$/.test(t)) return { type: 'fromBeginning' };
  if (/^(what page am i on|which page am i on|what page is this|where am i|what page|page number)$/.test(t)) return { type: 'whereAmI' };
  if (/^(summarize|summarise|summary|summarize this|summarize section|summarize this section|sum up)$/.test(t)) return { type: 'summarize' };
  return null;
}

export function describeCommand(c: Command): string {
  switch (c.type) {
    case 'pause': return 'Paused';
    case 'resume': return 'Reading';
    case 'stop': return 'Stopped';
    case 'faster': return 'Faster';
    case 'slower': return 'Slower';
    case 'speed': return `Speed ${c.value}×`;
    case 'next': return 'Next sentence';
    case 'previous': return 'Previous sentence';
    case 'nextParagraph': return 'Next paragraph';
    case 'previousParagraph': return 'Previous paragraph';
    case 'goToPage': return `Page ${c.page}`;
    case 'goToSection': return `Section ${c.section}`;
    case 'addNote': return 'Note added';
    case 'highlight': return 'Highlighted';
    case 'remind': return `Reminder set for ${new Date(c.dueAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
    case 'fromBeginning': return 'From the beginning';
    case 'whereAmI': return 'Where am I';
    case 'summarize': return 'Summarizing';
  }
}

/** Validates a command object that came back from the language model. */
export function validateCommand(x: unknown, now: Date = new Date()): Command | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const simple = ['pause', 'resume', 'stop', 'faster', 'slower', 'next', 'previous', 'nextParagraph', 'previousParagraph', 'highlight', 'fromBeginning', 'whereAmI', 'summarize'];
  if (typeof o.type !== 'string') return null;
  if (simple.includes(o.type)) return { type: o.type } as Command;
  if (o.type === 'speed' && typeof o.value === 'number' && o.value >= 0.5 && o.value <= 3) return { type: 'speed', value: Math.round(o.value * 10) / 10 };
  if (o.type === 'goToPage' && Number.isInteger(o.page) && (o.page as number) >= 1) return { type: 'goToPage', page: o.page as number };
  if (o.type === 'goToSection' && Number.isInteger(o.section) && (o.section as number) >= 1) return { type: 'goToSection', section: o.section as number };
  if (o.type === 'addNote' && typeof o.text === 'string') return { type: 'addNote', text: o.text.slice(0, 2000) };
  if (o.type === 'remind' && typeof o.minutesFromNow === 'number' && o.minutesFromNow > 0 && o.minutesFromNow < 60 * 24 * 366) {
    return { type: 'remind', dueAt: now.getTime() + o.minutesFromNow * 60_000, message: typeof o.message === 'string' && o.message ? o.message.slice(0, 500) : 'Reminder from Murph Reader' };
  }
  return null;
}
