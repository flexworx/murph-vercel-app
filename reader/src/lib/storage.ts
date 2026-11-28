// Everything the reader remembers lives in IndexedDB in this browser: documents, positions, notes,
// highlights, reminders and generated audio. Nothing is sent anywhere.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Highlight, Note, Progress, Reminder, StoredDoc } from './types';

interface ReaderDB extends DBSchema {
  docs: { key: string; value: StoredDoc; indexes: { openedAt: number } };
  progress: { key: string; value: Progress };
  notes: { key: string; value: Note; indexes: { docId: string } };
  highlights: { key: string; value: Highlight; indexes: { docId: string } };
  reminders: { key: string; value: Reminder; indexes: { docId: string; dueAt: number } };
  audio: { key: string; value: { key: string; blob: Blob; chars: number; createdAt: number } };
}

export const DB_NAME = 'murph-reader';
let dbp: Promise<IDBPDatabase<ReaderDB>> | null = null;

export function db(): Promise<IDBPDatabase<ReaderDB>> {
  if (!dbp) {
    dbp = openDB<ReaderDB>(DB_NAME, 1, {
      upgrade(d) {
        d.createObjectStore('docs', { keyPath: 'id' }).createIndex('openedAt', 'openedAt');
        d.createObjectStore('progress', { keyPath: 'docId' });
        d.createObjectStore('notes', { keyPath: 'id' }).createIndex('docId', 'docId');
        d.createObjectStore('highlights', { keyPath: 'id' }).createIndex('docId', 'docId');
        const r = d.createObjectStore('reminders', { keyPath: 'id' });
        r.createIndex('docId', 'docId');
        r.createIndex('dueAt', 'dueAt');
        d.createObjectStore('audio', { keyPath: 'key' });
      },
    });
  }
  return dbp;
}

/** Tests only: forget the open connection. */
export async function resetDbForTests(): Promise<void> { if (dbp) (await dbp).close(); dbp = null; }

export function newId(prefix: string): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  return `${prefix}_${rnd}`;
}

/** Stable document id from its content, so re-importing the same file reopens it with its notes. */
export async function contentId(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return 'doc_' + [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const docs = {
  async put(d: StoredDoc) { await (await db()).put('docs', d); },
  async get(id: string) { return (await db()).get('docs', id); },
  async recent(limit = 50): Promise<StoredDoc[]> {
    const all = await (await db()).getAllFromIndex('docs', 'openedAt');
    return all.reverse().slice(0, limit);
  },
  /** Marks a document as just opened. One readwrite transaction, so a concurrent delete can't be undone. */
  async touch(id: string) {
    const tx = (await db()).transaction('docs', 'readwrite');
    const d = await tx.store.get(id);
    if (d) await tx.store.put({ ...d, openedAt: Date.now() });
    await tx.done;
  },
  /** Deletes a document and everything attached to it. */
  async remove(id: string) {
    const d = await db();
    const tx = d.transaction(['docs', 'progress', 'notes', 'highlights', 'reminders'], 'readwrite');
    await tx.objectStore('docs').delete(id);
    await tx.objectStore('progress').delete(id);
    for (const store of ['notes', 'highlights', 'reminders'] as const) {
      const s = tx.objectStore(store);
      for (const key of await s.index('docId').getAllKeys(id)) await s.delete(key);
    }
    await tx.done;
  },
};

export const progress = {
  async get(docId: string) { return (await db()).get('progress', docId); },
  async put(p: Progress) { await (await db()).put('progress', p); },
};

function byDoc<S extends 'notes' | 'highlights' | 'reminders'>(store: S) {
  return {
    async list(docId: string) {
      const items = await (await db()).getAllFromIndex(store as 'notes', 'docId', docId);
      return items.sort((a, b) => a.createdAt - b.createdAt) as ReaderDB[S]['value'][];
    },
    async put(item: ReaderDB[S]['value']) { await (await db()).put(store as 'notes', item as Note); },
    async remove(id: string) { await (await db()).delete(store as 'notes', id); },
  };
}
export const notes = byDoc('notes');
export const highlights = byDoc('highlights');
export const reminders = {
  ...byDoc('reminders'),
  async all(): Promise<Reminder[]> { return (await db()).getAllFromIndex('reminders', 'dueAt'); },
  async due(now = Date.now()): Promise<Reminder[]> {
    return (await reminders.all()).filter((r) => !r.fired && r.dueAt <= now);
  },
};

export const audioCache = {
  async get(key: string) { return (await (await db()).get('audio', key))?.blob ?? null; },
  async put(key: string, blob: Blob, chars: number) { await (await db()).put('audio', { key, blob, chars, createdAt: Date.now() }); },
  async clear() { await (await db()).clear('audio'); },
  async count() { return (await db()).count('audio'); },
};

export function audioKey(voice: string, text: string): string {
  // Short, stable key. FNV-1a over voice + text (collisions are harmless: worst case a wrong sentence is re-read).
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const s = `${voice}\u0000${text}`;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${voice}:${h1.toString(16)}${h2.toString(16)}:${s.length}`;
}

/** Notes and highlights as Markdown or plain text, in reading order. */
export function exportAnnotations(title: string, items: { notes: Note[]; highlights: Highlight[] }, order: Map<string, number>, format: 'md' | 'txt'): string {
  const rows = [
    ...items.highlights.map((h) => ({ at: order.get(h.sentenceId) ?? 0, md: `- ==${h.quote}== _(${h.color})_`, txt: `[${h.color.toUpperCase()}] "${h.quote}"` })),
    ...items.notes.map((n) => ({ at: order.get(n.sentenceId) ?? 0, md: `- > ${n.quote}\n  \n  **Note:** ${n.text}`, txt: `NOTE on "${n.quote}": ${n.text}` })),
  ].sort((a, b) => a.at - b.at);
  if (format === 'md') return `# ${title}: notes and highlights\n\n${rows.map((r) => r.md).join('\n')}\n`;
  return `${title}: notes and highlights\n${'='.repeat(40)}\n\n${rows.map((r) => r.txt).join('\n\n')}\n`;
}
