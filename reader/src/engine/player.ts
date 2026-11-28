// The speech engine: one interface over both providers.
// play / pause / resume / stop / seek(sentenceId) / setRate / setVoice, plus sentence and word events.
import type { Segmented } from '../lib/types';
import { clampRate, PaceTracker } from '../lib/time';
import { BrowserProvider, isServerError, KokoroProvider, type SpeechProvider, type Utterance } from './providers';

export type PlayState = 'idle' | 'loading' | 'playing' | 'paused';

export interface PlayerEvents {
  sentence: (id: string) => void;
  boundary: (id: string, charIndex: number, length: number) => void;
  state: (s: PlayState) => void;
  rate: (r: number) => void;
  end: () => void;
  /** A recoverable problem worth telling the user about (e.g. switched to browser voices). */
  notice: (msg: string, kind: 'info' | 'error') => void;
  fallback: (to: 'browser') => void;
}

const PREFETCH_AHEAD = 2;

export class Player {
  readonly kokoro: KokoroProvider;
  readonly browser = new BrowserProvider();
  readonly pace = new PaceTracker();
  private provider: SpeechProvider;
  private doc: Segmented | null = null;
  private index = 0;
  private utt: Utterance | null = null;
  private _state: PlayState = 'idle';
  private _rate = 1;
  private voices = { kokoro: 'af_heart', browser: '' };
  private listeners: { [K in keyof PlayerEvents]?: Set<PlayerEvents[K]> } = {};
  private generation = 0;

  constructor(opts: { audio?: HTMLAudioElement; engine?: 'kokoro' | 'browser' } = {}) {
    this.kokoro = new KokoroProvider(opts.audio);
    this.provider = opts.engine === 'browser' ? this.browser : this.kokoro;
  }

  on<K extends keyof PlayerEvents>(k: K, fn: PlayerEvents[K]): () => void {
    ((this.listeners[k] ??= new Set() as never) as Set<PlayerEvents[K]>).add(fn);
    return () => (this.listeners[k] as Set<PlayerEvents[K]>).delete(fn);
  }
  private emit<K extends keyof PlayerEvents>(k: K, ...args: Parameters<PlayerEvents[K]>): void {
    for (const fn of (this.listeners[k] ?? []) as Set<(...a: unknown[]) => void>) {
      try { fn(...args); } catch (err) { console.error('Player.emit: listener failed', { event: k, message: (err as Error).message }); }
    }
  }

  get state(): PlayState { return this._state; }
  get rate(): number { return this._rate; }
  get engine(): 'kokoro' | 'browser' { return this.provider.name; }
  get voice(): string { return this.voices[this.provider.name]; }
  get currentIndex(): number { return this.index; }
  get currentId(): string | null { return this.doc?.sentences[this.index]?.id ?? null; }
  get charsUsed(): number { return this.kokoro.charsThisSession; }

  private setState(s: PlayState) { if (s !== this._state) { this._state = s; this.emit('state', s); } }

  load(doc: Segmented, startId?: string | null): void {
    this.stop();
    this.doc = doc;
    const i = startId ? doc.sentences.findIndex((s) => s.id === startId) : 0;
    this.index = Math.max(0, i);
    this.emit('sentence', this.currentId ?? '');
  }

  setVoice(engine: 'kokoro' | 'browser', voice: string): void {
    this.voices[engine] = voice;
    if (engine === this.provider.name && this._state === 'playing') this.restartCurrent();
  }

  setEngine(engine: 'kokoro' | 'browser'): void {
    if (engine === this.provider.name) return;
    const wasPlaying = this._state === 'playing' || this._state === 'loading';
    this.cancelUtterance();
    this.provider = engine === 'kokoro' ? this.kokoro : this.browser;
    if (wasPlaying) this.speakCurrent(); else if (this._state !== 'idle') this.setState('paused');
  }

  setRate(rate: number): void {
    this._rate = clampRate(rate);
    this.utt?.setRate(this._rate); // Kokoro: live playbackRate. Browser: restarts the sentence at the new rate.
    this.emit('rate', this._rate);
  }

  /** Call from a tap/click handler before play/seek, so iPhones allow the audio. */
  unlockAudio(): void { if (this.provider.name === 'kokoro') this.kokoro.unlock(); }

  play(): void {
    if (!this.doc || !this.doc.sentences.length) return;
    if (this.announcing) this.cancelUtterance(); // Play during an announcement: stop it and read
    if (this._state === 'paused' && this.utt) { this.utt.resume(); this.setState('playing'); return; }
    if (this._state === 'playing' || this._state === 'loading') return;
    this.speakCurrent();
  }
  pause(): void {
    if (this._state !== 'playing' && this._state !== 'loading') return;
    this.utt?.pause();
    this.setState('paused');
  }
  toggle(): void { if (this._state === 'playing' || this._state === 'loading') this.pause(); else this.play(); }
  stop(): void { this.cancelUtterance(); this.setState('idle'); }

  /** Move to a sentence; keeps playing if it was playing. */
  seek(sentenceId: string, autoplay?: boolean): void {
    if (!this.doc) return;
    const i = this.doc.sentences.findIndex((s) => s.id === sentenceId);
    if (i < 0) return;
    this.seekIndex(i, autoplay);
  }
  seekIndex(i: number, autoplay?: boolean): void {
    if (!this.doc) return;
    const clamped = Math.min(Math.max(0, i), this.doc.sentences.length - 1);
    const keep = autoplay ?? (this._state === 'playing' || this._state === 'loading');
    this.cancelUtterance();
    this.index = clamped;
    this.emit('sentence', this.currentId ?? '');
    if (keep) this.speakCurrent(); else this.setState(this._state === 'idle' ? 'idle' : 'paused');
  }
  nextSentence(): void { this.seekIndex(this.index + 1); }
  previousSentence(): void { this.seekIndex(this.index - 1); }
  nextParagraph(): void {
    if (!this.doc) return;
    const b = this.doc.sentences[this.index].blockIndex;
    const i = this.doc.sentences.findIndex((s) => s.blockIndex > b);
    if (i >= 0) this.seekIndex(i);
  }
  previousParagraph(): void {
    if (!this.doc) return;
    const cur = this.doc.sentences[this.index];
    const startOfBlock = this.doc.sentences.findIndex((s) => s.blockIndex === cur.blockIndex);
    // Mid-paragraph: back to its start. At the start: the previous paragraph.
    if (startOfBlock < this.index) return this.seekIndex(startOfBlock);
    const prev = this.doc.sentences[startOfBlock - 1];
    if (!prev) return this.seekIndex(0);
    this.seekIndex(this.doc.sentences.findIndex((s) => s.blockIndex === prev.blockIndex));
  }

  /** Characters left from the current sentence to the end. */
  remainingChars(): number {
    if (!this.doc) return 0;
    let n = 0;
    for (let i = this.index; i < this.doc.sentences.length; i++) n += this.doc.sentences[i].text.length;
    return n;
  }

  /** Says a short message (e.g. "You're on page 4") without moving the reading position. */
  /** Id of the announcement currently speaking (0 = none). Each announcement only clears its own id. */
  private activeAnnouncement = 0;
  private announcementSeq = 0;
  private get announcing(): boolean { return this.activeAnnouncement !== 0; }
  async announce(text: string): Promise<void> {
    const id = ++this.announcementSeq;
    this.activeAnnouncement = id;
    try { await this.announceInner(text); } finally { if (this.activeAnnouncement === id) this.activeAnnouncement = 0; }
  }
  private async announceInner(text: string): Promise<void> {
    const wasPlaying = this._state === 'playing' || this._state === 'loading';
    if (wasPlaying) this.pause();
    this.cancelUtterance();
    const gen = ++this.generation; // anything that moves the reader (seek, play, stop) bumps this
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => { if (timer) clearTimeout(timer); timer = null; if (this.settleAnnouncement === done) this.settleAnnouncement = null; resolve(); };
      const u = this.provider.speak(text, this.voice, this._rate, {
        onStart: () => undefined, onBoundary: () => undefined,
        onEnd: () => done(),
        onError: (err) => { console.warn('Player.announce: failed', { message: err.message }); done(); },
      });
      this.utt = u; // so a seek or stop during the announcement cancels it like any utterance
      this.settleAnnouncement = done;
      timer = setTimeout(() => { if (this.utt === u) { u.cancel(); this.utt = null; } done(); }, 15_000);
    });
    if (gen !== this.generation) return; // the user moved on during the announcement
    this.utt = null;
    if (wasPlaying) this.speakCurrent(); else if (this._state !== 'idle') this.setState('paused');
  }

  /** Settles a running announcement at once when it is cancelled (so `announcing` never lingers). */
  private settleAnnouncement: (() => void) | null = null;
  private cancelUtterance() {
    this.generation++;
    this.utt?.cancel();
    this.utt = null;
    const settle = this.settleAnnouncement;
    this.settleAnnouncement = null;
    settle?.();
  }
  private restartCurrent() { this.cancelUtterance(); this.speakCurrent(); }

  private speakCurrent(): void {
    if (!this.doc) return;
    const s = this.doc.sentences[this.index];
    if (!s) { this.setState('idle'); this.emit('end'); return; }
    const gen = ++this.generation;
    this.setState('loading');
    this.emit('sentence', s.id);
    const upcoming = this.doc.sentences.slice(this.index + 1, this.index + 1 + PREFETCH_AHEAD).map((x) => x.text);
    this.provider.prefetch(upcoming, this.voice);
    const provider = this.provider;
    this.utt = provider.speak(s.text, this.voice, this._rate, {
      onStart: () => { if (gen === this.generation) this.setState('playing'); },
      onBoundary: (ci, len) => { if (gen === this.generation) this.emit('boundary', s.id, ci, len); },
      onEnd: (secs) => {
        if (gen !== this.generation) return;
        if (secs > 0) this.pace.record(s.text.length, secs);
        this.utt = null;
        if (this.index >= this.doc!.sentences.length - 1) { this.setState('idle'); this.emit('end'); return; }
        this.index++;
        this.speakCurrent();
      },
      onError: (err) => {
        if (gen !== this.generation) return;
        this.utt = null;
        if (err.name === 'NotAllowedError') { this.setState('paused'); this.emit('notice', 'Tap Play to start audio.', 'info'); return; }
        if (provider.name === 'kokoro' && isServerError(err)) {
          console.error('Player.speakCurrent: Kokoro failed, switching to browser voices', { sentence: s.id, message: err.message });
          this.provider = this.browser;
          this.emit('fallback', 'browser');
          this.emit('notice', "Couldn't reach the Murph voice server, so I switched to this device's voices. You can switch back in Settings.", 'error');
          this.speakCurrent();
          return;
        }
        console.error('Player.speakCurrent: speech failed', { engine: provider.name, sentence: s.id, message: err.message });
        this.setState('paused');
        this.emit('notice', `Speech stopped: ${err.message}`, 'error');
      },
    });
  }
}
