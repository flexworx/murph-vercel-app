// Talks to the Murph server on the R7625 (through nginx on the same address as the app):
//   /api/tts/*  → Kokoro-FastAPI (OpenAI-compatible text-to-speech)
//   /api/stt/*  → Speaches (OpenAI-compatible Whisper speech-to-text)
//   /api/llm/*  → Ollama (Qwen)
export const TTS_BASE = '/api/tts/v1';
export const STT_BASE = '/api/stt/v1';
export const LLM_BASE = '/api/llm/api';

/** Model names; the server's .env can change them, the app reads /api/config.json when present. */
export interface ServerConfig { sttModel: string; llmModel: string; defaultVoice: string }
export const DEFAULT_CONFIG: ServerConfig = {
  sttModel: 'deepdml/faster-whisper-large-v3-turbo-ct2',
  llmModel: 'qwen3:14b',
  defaultVoice: 'af_heart',
};

let configP: Promise<ServerConfig> | null = null;
export function serverConfig(): Promise<ServerConfig> {
  if (!configP) {
    configP = fetch('/api/config.json', { cache: 'no-store' })
      .then(async (r) => (r.ok ? { ...DEFAULT_CONFIG, ...(await r.json()) } : DEFAULT_CONFIG))
      .catch((err) => {
        console.warn('serverConfig: /api/config.json unavailable, using defaults', { message: (err as Error)?.message });
        return DEFAULT_CONFIG;
      });
  }
  return configP;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly service: 'tts' | 'stt' | 'llm') { super(message); }
}

/**
 * fetch with a deadline that also covers reading the body: `read` runs inside the protected window,
 * so a response whose body stalls still times out. An already-aborted caller signal aborts at once.
 */
export async function fetchWithTimeout<T>(url: string, init: RequestInit & { timeoutMs?: number }, read: (r: Response) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30_000);
  const outer = init.signal;
  const onAbort = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  else outer?.addEventListener('abort', onAbort);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    return await read(r);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

export interface KokoroVoice { id: string; label: string; lang: string }

const LANG: Record<string, string> = { a: 'American English', b: 'British English', e: 'Spanish', f: 'French', h: 'Hindi', i: 'Italian', j: 'Japanese', p: 'Portuguese', z: 'Chinese' };
export function describeVoice(id: string): KokoroVoice {
  const m = /^([a-z])([fm])_(.+)$/.exec(id);
  if (!m) return { id, label: id, lang: 'Other' };
  const name = m[3].replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { id, label: `${name} (${m[2] === 'f' ? 'female' : 'male'})`, lang: LANG[m[1]] ?? 'Other' };
}

export async function listKokoroVoices(): Promise<KokoroVoice[]> {
  const j = await fetchWithTimeout(`${TTS_BASE}/audio/voices`, { timeoutMs: 8000 }, async (r) => {
    if (!r.ok) throw new ApiError(`voices HTTP ${r.status}`, r.status, 'tts');
    return (await r.json()) as { voices?: string[] };
  });
  return (j.voices ?? []).filter((v) => typeof v === 'string').map(describeVoice);
}

export async function synthesize(text: string, voice: string, signal?: AbortSignal): Promise<Blob> {
  const blob = await fetchWithTimeout(`${TTS_BASE}/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'kokoro', input: text, voice, response_format: 'mp3', speed: 1, stream: false }),
    signal,
    timeoutMs: 45_000,
  }, async (r) => {
    if (!r.ok) throw new ApiError(`speech HTTP ${r.status}`, r.status, 'tts');
    return r.blob();
  });
  if (blob.size < 100) throw new ApiError(`speech returned ${blob.size} bytes`, 502, 'tts');
  return blob;
}

export async function transcribe(audio: Blob, model: string, prompt?: string): Promise<string> {
  const form = new FormData();
  const ext = audio.type.includes('ogg') ? 'ogg' : audio.type.includes('mp4') ? 'm4a' : audio.type.includes('wav') ? 'wav' : 'webm';
  form.append('file', audio, `speech.${ext}`);
  form.append('model', model);
  form.append('language', 'en');
  form.append('response_format', 'json');
  if (prompt) form.append('prompt', prompt);
  const j = await fetchWithTimeout(`${STT_BASE}/audio/transcriptions`, { method: 'POST', body: form, timeoutMs: 30_000 }, async (r) => {
    if (!r.ok) throw new ApiError(`transcription HTTP ${r.status}`, r.status, 'stt');
    return (await r.json()) as { text?: string };
  });
  return (j.text ?? '').trim();
}

export async function chat(model: string, system: string, user: string, json: boolean, timeoutMs = 30_000): Promise<string> {
  const j = await fetchWithTimeout(`${LLM_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, think: false, keep_alive: '30m', format: json ? 'json' : undefined, options: { temperature: 0 }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    timeoutMs,
  }, async (r) => {
    if (!r.ok) throw new ApiError(`chat HTTP ${r.status}`, r.status, 'llm');
    return (await r.json()) as { message?: { content?: string } };
  });
  return (j.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}
