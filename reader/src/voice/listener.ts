// Voice commands. Listens on the microphone, detects when someone speaks (simple volume-based detection),
// records just that phrase and sends it to Whisper on the R7625. Audio never leaves your own server.
// While the app itself is speaking, a phrase only counts if it starts with the wake word "reader"
// (and the mic uses echo cancellation), so the app doesn't hear its own voice as a command.
import { serverConfig, transcribe } from '../lib/api';

export type ListenerState = 'off' | 'starting' | 'listening' | 'hearing' | 'thinking' | 'error';

export interface ListenerOptions {
  onState: (s: ListenerState) => void;
  onText: (text: string) => void;
  onError: (msg: string) => void;
  /** Level above which sound counts as speech (0-1 RMS). */
  threshold?: number;
}

const MIN_SPEECH_MS = 250;
const END_SILENCE_MS = 900;
const MAX_PHRASE_MS = 10_000;
const PREROLL_MS = 300;

export function micSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined';
}

function pickMime(): string {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

export class VoiceListener {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private raf = 0;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private state: ListenerState = 'off';
  private enabled = false;
  private busy = false;
  /** Bumped by every start/stop, so late results from an older session are thrown away. */
  private session = 0;
  constructor(private opts: ListenerOptions) {}

  private set(s: ListenerState) { if (s !== this.state) { this.state = s; this.opts.onState(s); } }

  async start(): Promise<void> {
    if (this.enabled) return;
    if (!micSupported()) { this.opts.onError('Voice commands need a browser with microphone recording (Chrome, Edge, Safari 15+ or Firefox).'); this.set('error'); return; }
    if (!window.isSecureContext) { this.opts.onError('The microphone only works over HTTPS. Open the app at its https:// address (see the setup guide).'); this.set('error'); return; }
    this.enabled = true;
    const session = ++this.session;
    this.set('starting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (err) {
      if (session !== this.session) return;
      this.enabled = false;
      const e = err as DOMException;
      console.error('VoiceListener.start: microphone refused', { name: e.name, message: e.message });
      this.opts.onError(e.name === 'NotAllowedError' ? 'Microphone permission was refused. Allow it in the browser’s site settings to use voice commands.' : `Couldn't open the microphone: ${e.message}`);
      this.set('error');
      return;
    }
    if (session !== this.session || !this.enabled) {
      // Voice commands were switched off while the permission prompt was open: release the mic at once.
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    this.ctx = new AudioContext();
    const src = this.ctx.createMediaStreamSource(this.stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    // Restart automatically if the device goes away (e.g. headphones unplugged) while still enabled.
    for (const t of this.stream.getAudioTracks()) t.onended = () => { if (this.enabled) { console.warn('VoiceListener: mic track ended, restarting'); this.restart(); } };
    this.loop(analyser);
    this.set('listening');
  }

  stop(): void {
    this.enabled = false;
    this.session++;
    cancelAnimationFrame(this.raf);
    try { if (this.recorder?.state === 'recording') this.recorder.stop(); } catch (err) { console.warn('VoiceListener.stop: recorder stop failed', { message: (err as Error).message }); }
    this.recorder = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.ctx?.close().catch((err) => console.warn('VoiceListener.stop: audio context close failed', { message: (err as Error).message }));
    this.ctx = null;
    this.set('off');
  }

  private async restart() {
    this.stop();
    const session = this.session;
    await new Promise((r) => setTimeout(r, 500));
    if (session === this.session) await this.start(); // not if the user stopped or restarted meanwhile
  }

  private loop(analyser: AnalyserNode) {
    const buf = new Float32Array(analyser.fftSize);
    const threshold = this.opts.threshold ?? 0.035;
    let speakingSince = 0;
    let lastLoud = 0;
    let recordingSince = 0;
    const tick = () => {
      if (!this.enabled) return;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const now = performance.now();
      const loud = rms > threshold;
      if (loud) lastLoud = now;
      if (!this.recorder && !this.busy) {
        if (loud) {
          if (!speakingSince) speakingSince = now;
          // Start recording as soon as there is sound; drop it later if it was too short to be a word.
          this.beginRecording();
          recordingSince = now - PREROLL_MS;
        } else speakingSince = 0;
      } else if (this.recorder) {
        const silentFor = now - lastLoud;
        const spokeFor = lastLoud - (recordingSince + PREROLL_MS); // speech only, not the silence after it
        const longEnough = spokeFor >= MIN_SPEECH_MS;
        if ((silentFor > END_SILENCE_MS && longEnough) || now - recordingSince > MAX_PHRASE_MS) {
          this.endRecording(spokeFor);
          speakingSince = 0;
        } else if (silentFor > END_SILENCE_MS && !longEnough) {
          this.discardRecording();
          speakingSince = 0;
        }
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private beginRecording() {
    if (!this.stream) return;
    const mime = pickMime();
    this.chunks = [];
    try {
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    } catch (err) {
      console.error('VoiceListener.beginRecording: MediaRecorder failed', { message: (err as Error).message });
      this.opts.onError('This browser cannot record audio for voice commands.');
      this.stop();
      return;
    }
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.start();
    this.set('hearing');
  }

  private discardRecording() {
    const r = this.recorder;
    this.recorder = null;
    if (r) { r.ondataavailable = null; r.onstop = null; try { r.stop(); } catch { /* already stopped */ } }
    if (this.enabled) this.set('listening');
  }

  private endRecording(ms: number) {
    const r = this.recorder;
    this.recorder = null;
    if (!r) return;
    this.busy = true;
    this.set('thinking');
    const session = this.session;
    r.onstop = async () => {
      const blob = new Blob(this.chunks, { type: r.mimeType || 'audio/webm' });
      this.chunks = [];
      try {
        const { sttModel } = await serverConfig();
        // No prompt: Whisper can echo a prompt back on near-silence, which would look like a command.
        const text = await transcribe(blob, sttModel);
        // Voice commands were switched off while Whisper was working: drop the result.
        if (session === this.session && text && !/^\W*$/.test(text)) this.opts.onText(text);
      } catch (err) {
        if (session !== this.session) return;
        console.error('VoiceListener.endRecording: transcription failed', { ms: Math.round(ms), bytes: blob.size, message: (err as Error).message });
        this.opts.onError("Couldn't understand that: the speech-to-text service didn't answer.");
      } finally {
        this.busy = false;
        if (this.enabled && session === this.session) this.set('listening');
      }
    };
    try { r.stop(); } catch (err) { console.warn('VoiceListener.endRecording: stop failed', { message: (err as Error).message }); this.busy = false; }
  }
}
