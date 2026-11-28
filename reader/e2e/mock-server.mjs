// Stand-in for the R7625 services, for tests and local development. Speaks the same API as the real stack:
//   /api/tts/v1/audio/voices, /api/tts/v1/audio/speech        (Kokoro-FastAPI)
//   /api/stt/v1/audio/transcriptions                           (Speaches / Whisper)
//   /api/llm/api/chat                                          (Ollama / Qwen)
// "Speech" is a short tone whose length follows the text. Test hooks: POST /mock/stt (queue transcripts),
// POST /mock/tts-down (make TTS fail), GET /mock/log.
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sttQueue = [];
const log = { tts: 0, ttsChars: 0, stt: 0, llm: 0 };
let ttsDown = false;

function wav(seconds) {
  const rate = 8000, n = Math.max(1, Math.round(rate * seconds)), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 2000), 44 + i * 2);
  return buf;
}
const body = (req) => new Promise((res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => res(Buffer.concat(c))); });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export function start(port = Number(process.env.PORT ?? 8787)) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    // Behind the real nginx config the prefixes are stripped (upstream paths), so accept both forms.
    const raw = { '/v1/audio/voices': '/api/tts/v1/audio/voices', '/v1/audio/speech': '/api/tts/v1/audio/speech', '/v1/audio/transcriptions': '/api/stt/v1/audio/transcriptions', '/api/chat': '/api/llm/api/chat' };
    if (raw[url.pathname]) url.pathname = raw[url.pathname];
    try {
      if (url.pathname === '/api/tts/v1/audio/voices') return json(res, { voices: ['af_heart', 'af_bella', 'am_adam', 'bf_emma', 'bm_george'] });
      if (url.pathname === '/api/tts/v1/audio/speech' && req.method === 'POST') {
        const j = JSON.parse((await body(req)).toString());
        if (ttsDown) { res.writeHead(503); return res.end('down'); }
        log.tts++; log.ttsChars += j.input.length;
        res.writeHead(200, { 'Content-Type': 'audio/wav' });
        return res.end(wav(Math.min(4, 0.25 + j.input.length * 0.012)));
      }
      if (url.pathname === '/api/stt/v1/audio/transcriptions' && req.method === 'POST') {
        await body(req); log.stt++;
        return json(res, { text: sttQueue.shift() ?? '' });
      }
      if (url.pathname === '/api/llm/api/chat' && req.method === 'POST') {
        const j = JSON.parse((await body(req)).toString()); log.llm++;
        const user = j.messages.at(-1).content;
        const content = j.format === 'json' ? (/hush|quiet down/i.test(user) ? '{"type":"pause"}' : '{"type":"none"}') : '- A short test summary.\n- Second point.';
        return json(res, { message: { role: 'assistant', content } });
      }
      if (url.pathname === '/mock/stt' && req.method === 'POST') { sttQueue.push(...JSON.parse((await body(req)).toString())); return json(res, { queued: sttQueue.length }); }
      if (url.pathname === '/mock/tts-down' && req.method === 'POST') { ttsDown = JSON.parse((await body(req)).toString()); return json(res, { ttsDown }); }
      if (url.pathname === '/mock/log') return json(res, log);
      if (url.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
      const file = path.join(root, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
      const data = await readFile(file).catch(() => readFile(path.join(root, 'index.html')));
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? (file.endsWith('index.html') ? 'text/html' : 'application/octet-stream') });
      res.end(data);
    } catch (err) {
      console.error('mock-server: request failed', { path: url.pathname, message: err.message });
      res.writeHead(500); res.end();
    }
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}
function json(res, o) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) start().then(() => console.log('mock Murph server on http://127.0.0.1:8787'));
