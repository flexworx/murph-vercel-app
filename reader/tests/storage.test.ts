import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { audioCache, audioKey, contentId, docs, exportAnnotations, highlights, notes, progress, reminders, resetDbForTests, DB_NAME } from '../src/lib/storage';
import type { StoredDoc } from '../src/lib/types';

const doc = (id: string, openedAt: number): StoredDoc => ({ id, title: id, type: 'txt', blocks: [{ kind: 'paragraph', level: 0, text: 'Hi.' }], createdAt: 1, openedAt, charCount: 3 });

beforeEach(async () => {
  await resetDbForTests();
  await new Promise<void>((res, rej) => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
});

describe('storage', () => {
  it('lists recent documents newest first', async () => {
    await docs.put(doc('a', 1));
    await docs.put(doc('b', 3));
    await docs.put(doc('c', 2));
    expect((await docs.recent()).map((d) => d.id)).toEqual(['b', 'c', 'a']);
  });
  it('remembers position, voice and speed', async () => {
    await progress.put({ docId: 'a', sentenceId: 'b4s2', rate: 1.4, voice: 'af_heart', engine: 'kokoro', updatedAt: 5 });
    expect(await progress.get('a')).toMatchObject({ sentenceId: 'b4s2', rate: 1.4, voice: 'af_heart' });
  });
  it('keeps notes, highlights and reminders per document, and removes them with it', async () => {
    await docs.put(doc('a', 1));
    await docs.put(doc('b', 1));
    await notes.put({ id: 'n1', docId: 'a', sentenceId: 'b0s0', endSentenceId: 'b0s0', quote: 'Hi.', text: 'note', createdAt: 1, updatedAt: 1 });
    await highlights.put({ id: 'h1', docId: 'a', sentenceId: 'b0s0', endSentenceId: 'b0s0', quote: 'Hi.', color: 'green', createdAt: 1 });
    await reminders.put({ id: 'r1', docId: 'a', sentenceId: null, message: 'm', dueAt: 10, fired: false, createdAt: 1 });
    await notes.put({ id: 'n2', docId: 'b', sentenceId: 'b0s0', endSentenceId: 'b0s0', quote: 'Hi.', text: 'other', createdAt: 1, updatedAt: 1 });
    // Pair: before removal, doc a's items ARE listed (positive control) ...
    expect((await notes.list('a')).map((n) => n.id)).toEqual(['n1']);
    expect((await highlights.list('a')).length).toBe(1);
    expect((await reminders.due(20)).map((r) => r.id)).toEqual(['r1']);
    await docs.remove('a');
    // ... and after removal they are NOT, while doc b's note survives.
    expect(await docs.get('a')).toBeUndefined();
    expect(await notes.list('a')).toEqual([]);
    expect(await highlights.list('a')).toEqual([]);
    expect(await reminders.due(20)).toEqual([]);
    expect((await notes.list('b')).map((n) => n.id)).toEqual(['n2']);
  });
  it('only returns reminders that are due and not yet fired', async () => {
    await reminders.put({ id: 'r1', docId: null, sentenceId: null, message: 'm', dueAt: 10, fired: false, createdAt: 1 });
    await reminders.put({ id: 'r2', docId: null, sentenceId: null, message: 'm', dueAt: 10, fired: true, createdAt: 1 });
    await reminders.put({ id: 'r3', docId: null, sentenceId: null, message: 'm', dueAt: 99, fired: false, createdAt: 1 });
    expect((await reminders.due(50)).map((r) => r.id)).toEqual(['r1']);
  });
  it('caches audio by voice and text', async () => {
    const k1 = audioKey('af_heart', 'Hello.');
    expect(k1).toBe(audioKey('af_heart', 'Hello.'));
    expect(k1).not.toBe(audioKey('am_adam', 'Hello.'));
    expect(await audioCache.get(k1)).toBeNull();
    await audioCache.put(k1, new Blob(['x'.repeat(200)], { type: 'audio/mpeg' }), 6);
    expect((await audioCache.get(k1))?.size).toBe(200);
  });
  it('gives the same content the same id', async () => {
    expect(await contentId('abc')).toBe(await contentId('abc'));
    expect(await contentId('abc')).not.toBe(await contentId('abd'));
  });
  it('exports notes and highlights in reading order', () => {
    const order = new Map([['b0s0', 0], ['b2s0', 5]]);
    const md = exportAnnotations('Doc', {
      notes: [{ id: 'n', docId: 'd', sentenceId: 'b2s0', endSentenceId: 'b2s0', quote: 'Later.', text: 'why?', createdAt: 1, updatedAt: 1 }],
      highlights: [{ id: 'h', docId: 'd', sentenceId: 'b0s0', endSentenceId: 'b0s0', quote: 'First.', color: 'yellow', createdAt: 2 }],
    }, order, 'md');
    expect(md.indexOf('First.')).toBeLessThan(md.indexOf('Later.'));
    expect(md).toContain('**Note:** why?');
  });
});
