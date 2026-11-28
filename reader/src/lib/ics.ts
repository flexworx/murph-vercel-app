// Builds a calendar file (.ics) for a reminder, so it still fires when the app is closed.
function pad(n: number): string { return String(n).padStart(2, '0'); }
export function icsDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
export function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
}
/** Folds lines longer than 75 octets, as RFC 5545 requires. */
export function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 75;
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 75) cut--;
    const c = rest.charCodeAt(cut - 1);
    if (c >= 0xd800 && c <= 0xdbff) cut--; // don't split an emoji or other surrogate pair
    out.push(rest.slice(0, cut));
    rest = ' ' + rest.slice(cut);
  }
  out.push(rest);
  return out.join('\r\n');
}
export function buildIcs(r: { id: string; message: string; dueAt: number; docTitle?: string }, now = Date.now()): string {
  const desc = r.docTitle ? `From Murph Reader: ${r.docTitle}` : 'From Murph Reader';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Murph Reader//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${r.id}@murph-reader`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(r.dueAt)}`,
    `DTEND:${icsDate(r.dueAt + 15 * 60_000)}`,
    `SUMMARY:${icsEscape(r.message)}`,
    `DESCRIPTION:${icsEscape(desc)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(r.message)}`, 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
