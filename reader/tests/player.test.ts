// Player behaviour with a scripted speech provider (no audio needed).
import { describe, expect, it } from 'vitest';
import { Player } from '../src/engine/player';
import type { SpeakCallbacks, SpeechProvider, Utterance } from '../src/engine/providers';
import { segment } from '../src/lib/segment';

class FakeProvider implements SpeechProvider {
  readonly name = 'kokoro' as const;
  spoken: { text: string; cb: SpeakCallbacks; cancelled: boolean; resumed: number }[] = [];
  prefetch(): void {}
  speak(text: string, _voice: string, _rate: number, cb: SpeakCallbacks): Utterance {
    const rec = { text, cb, cancelled: false, resumed: 0 };
    this.spoken.push(rec);
    queueMicrotask(() => { if (!rec.cancelled) cb.onStart(); });
    return { cancel: () => { rec.cancelled = true; }, pause() {}, resume: () => { rec.resumed++; }, setRate() {} };
  }
  last() { return this.spoken[this.spoken.length - 1]; }
}

function setup() {
  const fakeAudio = {} as HTMLAudioElement;
  const p = new Player({ audio: fakeAudio, engine: 'kokoro' });
  const fake = new FakeProvider();
  (p as unknown as { provider: SpeechProvider }).provider = fake;
  p.load(segment([{ kind: 'paragraph', level: 0, text: 'First sentence. Second sentence.' }]));
  return { p, fake };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Player announcements', () => {
  it('overlapping announcements: Play after a second preview reads the document, not the preview', async () => {
    const { p, fake } = setup();
    const a = p.announce('Preview one');
    await tick();
    const b = p.announce('Preview two'); // cancels and settles the first
    await a; // the first finishing must not clear the flag that belongs to the second
    await tick();
    expect(fake.last().text).toBe('Preview two');
    p.play();
    await tick();
    expect(fake.last().text).toBe('First sentence.'); // started reading
    expect(fake.spoken.find((s) => s.text === 'Preview two')!.resumed).toBe(0); // did not resume the preview
    expect(fake.spoken.find((s) => s.text === 'Preview two')!.cancelled).toBe(true);
    await b;
  });

  it('a cancelled announcement settles at once instead of after the 15 s timeout', async () => {
    const { p } = setup();
    let settled = false;
    p.announce('Hello').then(() => { settled = true; });
    await tick();
    p.seekIndex(1, false); // moving the reader cancels the announcement
    await tick();
    expect(settled).toBe(true);
  });

  // Pair: a finished announcement resumes reading if it interrupted reading (positive) ...
  it('resumes reading after an announcement that interrupted it', async () => {
    const { p, fake } = setup();
    p.play();
    await tick();
    const done = p.announce('Page one');
    await tick();
    fake.last().cb.onEnd(0.5);
    await done;
    expect(fake.last().text).toBe('First sentence.');
  });
  // ... and does not when the reader moved during it (negative).
  it('does not resume if the reader moved during the announcement', async () => {
    const { p, fake } = setup();
    p.play();
    await tick();
    const done = p.announce('Page one');
    await tick();
    p.stop();
    await done;
    expect(fake.last().text).toBe('Page one');
    expect(p.state).toBe('idle');
  });
});
