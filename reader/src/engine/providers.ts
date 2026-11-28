// Two speech providers behind one interface:
//  - KokoroProvider: natural voices from the R7625 (Kokoro-FastAPI). One audio element, cached per sentence in
//    IndexedDB, the next sentences fetched ahead so there are no gaps. Speed uses playbackRate with pitch kept.
//  - BrowserProvider: the browser's own voices (speechSynthesis), one sentence per utterance. Used when the
//    server can't be reached, and offline.
import { ApiError, synthesize } from '../lib/api';
import { audioCache, audioKey } from '../lib/storage';

export interface SpeakCallbacks {
  onStart: () => void;
  /** charIndex within the sentence and an approximate word length. */
  onBoundary: (charIndex: number, length: number) => void;
  onEnd: (secondsAt1x: number) => void;
  onError: (err: Error) => void;
}

export interface Utterance { cancel(): void; pause(): void; resume(): void; setRate(rate: number): void }

export interface SpeechProvider {
  readonly name: 'kokoro' | 'browser';
  speak(text: string, voice: string, rate: number, cb: SpeakCallbacks): Utterance;
  /** Start fetching audio for upcoming sentences (no-op for browser voices). */
  prefetch(texts: string[], voice: string): void;
}

// ---------------------------------------------------------------- Kokoro

export class KokoroProvider implements SpeechProvider {
  readonly name = 'kokoro' as const;
  readonly audio: HTMLAudioElement;
  private inflight = new Map<string, Promise<Blob>>();
  charsThisSession = 0;

  constructor(audio?: HTMLAudioElement) {
    this.audio = audio ?? new Audio();
    this.audio.preload = 'auto';
    (this.audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
  }

  private unlocked = false;
  /**
   * iPhone/iPad Safari only lets an audio element play if its first play() happens inside a tap. Audio from the
   * server arrives a moment after the tap, so call this synchronously from the tap handler to unlock the element.
   */
  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    const a = this.audio;
    if (a.src) return; // already playing real audio, so it's unlocked
    a.src = silentWavUrl();
    a.play().catch((err: Error) => {
      this.unlocked = false;
      console.warn('KokoroProvider.unlock: audio not unlocked yet', { name: err.name });
    });
  }

  /** Cached audio, or a new synthesis (deduplicated while in flight). */
  getAudio(text: string, voice: string): Promise<Blob> {
    const key = audioKey(voice, text);
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const p = (async () => {
      const cached = await audioCache.get(key).catch((err) => {
        console.warn('KokoroProvider.getAudio: cache read failed', { message: (err as Error).message });
        return null;
      });
      if (cached) return cached;
      const blob = await synthesize(text, voice);
      this.charsThisSession += text.length;
      audioCache.put(key, blob, text.length).catch((err) => console.warn('KokoroProvider.getAudio: cache write failed', { message: (err as Error).message }));
      return blob;
    })();
    this.inflight.set(key, p);
    p.finally(() => this.inflight.delete(key)).catch(() => undefined);
    return p;
  }

  prefetch(texts: string[], voice: string): void {
    for (const t of texts) this.getAudio(t, voice).catch((err) => console.warn('KokoroProvider.prefetch: failed', { chars: t.length, message: (err as Error).message }));
  }

  speak(text: string, voice: string, rate: number, cb: SpeakCallbacks): Utterance {
    let cancelled = false;
    let paused = false;
    let ready = false;
    let curRate = rate;
    let url: string | null = null;
    let wordTimer: ReturnType<typeof setInterval> | null = null;
    const a = this.audio;
    const words = [...text.matchAll(/\S+/g)].map((m) => ({ i: m.index ?? 0, len: m[0].length }));
    const cleanup = () => {
      a.onended = a.onerror = a.onplaying = null;
      if (wordTimer) clearInterval(wordTimer);
      wordTimer = null;
      if (url) URL.revokeObjectURL(url);
      url = null;
    };
    const tickWords = () => {
      // Kokoro gives no word timings here, so the word highlight follows the audio position proportionally.
      if (!a.duration || !isFinite(a.duration) || !words.length) return;
      const frac = a.currentTime / a.duration;
      const chars = frac * text.length;
      let w = words[0];
      for (const x of words) { if (x.i <= chars) w = x; else break; }
      cb.onBoundary(w.i, w.len);
    };
    this.getAudio(text, voice).then((blob) => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      a.src = url;
      a.playbackRate = curRate; // the latest rate, even if it changed while the audio was loading
      a.onplaying = () => { cb.onStart(); if (!wordTimer) wordTimer = setInterval(tickWords, 120); };
      a.onended = () => { const d = a.duration; cleanup(); if (!cancelled) cb.onEnd(isFinite(d) ? d : 0); };
      a.onerror = () => { cleanup(); if (!cancelled) cb.onError(new Error(`audio element error ${a.error?.code ?? ''}`)); };
      ready = true;
      if (paused) return; // paused while loading: wait for resume()
      a.play().catch((err: Error) => {
        // pause() during play() rejects with AbortError: that's the user pausing, not a failure.
        if (cancelled || paused || err.name === 'AbortError') return;
        cleanup();
        // NotAllowedError: the browser wants a tap first (iPhone). Surface it so the UI shows a Play button.
        cb.onError(err);
      });
    }).catch((err: Error) => { if (!cancelled) cb.onError(err); });
    return {
      cancel: () => { cancelled = true; a.pause(); cleanup(); a.removeAttribute('src'); a.load(); },
      pause: () => { paused = true; a.pause(); },
      resume: () => { paused = false; if (ready) a.play().catch((err: Error) => { if (!cancelled && !paused && err.name !== 'AbortError') cb.onError(err); }); },
      setRate: (r) => { curRate = r; a.playbackRate = r; },
    };
  }
}

let silentUrl: string | null = null;
/** A 50 ms silent WAV, built in memory. */
function silentWavUrl(): string {
  if (silentUrl) return silentUrl;
  const rate = 8000, n = 400, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o: number, str: string) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  silentUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return silentUrl;
}

export function isServerError(err: unknown): boolean {
  return err instanceof ApiError || (err instanceof TypeError) || (err instanceof DOMException && err.name === 'AbortError');
}

// ---------------------------------------------------------------- Browser voices

export function loadBrowserVoices(timeoutMs = 3000): Promise<SpeechSynthesisVoice[]> {
  if (typeof speechSynthesis === 'undefined') return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => { speechSynthesis.removeEventListener('voiceschanged', done); resolve(speechSynthesis.getVoices()); };
    speechSynthesis.addEventListener('voiceschanged', done);
    setTimeout(done, timeoutMs);
  });
}

export class BrowserProvider implements SpeechProvider {
  readonly name = 'browser' as const;
  pitch = 1;
  volume = 1;

  prefetch(): void { /* nothing to fetch */ }

  speak(text: string, voice: string, rate: number, cb: SpeakCallbacks): Utterance {
    if (typeof speechSynthesis === 'undefined') {
      setTimeout(() => cb.onError(new Error('This browser has no built-in voices')), 0);
      return { cancel() {}, pause() {}, resume() {}, setRate() {} };
    }
    let current: SpeechSynthesisUtterance | null = null;
    let cancelled = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let startedAt = 0;
    let curRate = rate;
    const start = () => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = speechSynthesis.getVoices().find((x) => x.voiceURI === voice || x.name === voice);
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = curRate;
      u.pitch = this.pitch;
      u.volume = this.volume;
      u.onstart = () => { startedAt = performance.now(); cb.onStart(); };
      u.onboundary = (e) => { if (e.name === 'word' || e.name === undefined) cb.onBoundary(e.charIndex, e.charLength || 1); };
      u.onend = () => { if (u !== current || cancelled) return; clear(); cb.onEnd(((performance.now() - startedAt) / 1000) * curRate); };
      u.onerror = (e) => {
        if (u !== current || cancelled || e.error === 'interrupted' || e.error === 'canceled') return;
        clear(); cb.onError(new Error(`speech synthesis error: ${e.error}`));
      };
      current = u;
      speechSynthesis.speak(u);
      // Some browsers (Chrome) occasionally never fire onend. Move on if a sentence runs far too long.
      clear();
      watchdog = setTimeout(() => { if (u === current && !cancelled) { console.warn('BrowserProvider: no end event, moving on', { chars: text.length }); cb.onEnd(0); } }, (text.length / 6 / curRate + 8) * 1000);
    };
    const clear = () => { if (watchdog) clearTimeout(watchdog); watchdog = null; };
    start();
    return {
      cancel: () => { cancelled = true; clear(); current = null; speechSynthesis.cancel(); },
      // speechSynthesis.pause() is unreliable in Chrome; cancel and restart the sentence on resume instead.
      pause: () => { clear(); current = null; speechSynthesis.cancel(); },
      resume: () => { if (!cancelled) start(); },
      // Changing rate mid-utterance does nothing, so restart the sentence at the new rate.
      setRate: (r) => { curRate = r; if (!cancelled && current) start(); },
    };
  }
}
