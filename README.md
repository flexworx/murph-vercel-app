# Murph Reader

Your documents, read aloud in natural voices, on your own server. There is **no per-minute cost** and nothing goes to an outside company.

- **Reads** PDF (including very large ones), Word (.docx), Markdown and text.
- **Voices:** [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0) runs on the Dell R7625's NVIDIA L40S. The browser's own voices are the automatic offline backup.
- **Voice commands:** Whisper on the server turns what you say into text; Qwen 3 interprets looser phrasing and writes section summaries.
- **Reading tools:** sentence and word highlighting, speed from 0.5× to 3× that changes instantly, click-to-seek, search, contents, notes, four-colour highlights, reminders (with calendar files), sleep timer, MP3 export, light/sepia/dark themes, keyboard shortcuts and screen-reader labels.
- **Access:** only your own devices, through Tailscale (private HTTPS).

## Guides
1. [Build the server VM (Proxmox + L40S)](docs/server-setup/01-proxmox-l40s-vm.md)
2. [Install Murph Reader on it](docs/server-setup/02-install-murph-reader.md)
3. [Using Murph Reader](docs/using-murph-reader.md)

## How it fits together
```
Phone / laptop browser ──Tailscale HTTPS──► murph-voice VM (R7625, L40S)
                                             └─ web (nginx: app + /api routes)
                                                 ├─ /api/tts → kokoro  (Kokoro-FastAPI, OpenAI-compatible)
                                                 ├─ /api/stt → whisper (Speaches, OpenAI-compatible)
                                                 └─ /api/llm → ollama  (Qwen3; chat endpoint only)
```
Documents, notes, highlights, reminders, reading positions and generated audio are kept in the browser (IndexedDB) on each device.

## Folders
| Folder | What |
|---|---|
| `reader/` | The app: React + TypeScript + Vite. `src/lib` (splitter, commands, storage, API), `src/engine` (speech engine), `src/voice` (microphone), `src/parse` (PDF/DOCX/MD/TXT), `src/ui` |
| `reader/tests/` | Unit tests: sentence splitter, command parser, reminders, calendar files, storage |
| `reader/e2e/` | Browser test (Playwright) with a stand-in server; `nginx-check.sh` runs it through the production nginx config |
| `deploy/` | Docker Compose stack, nginx config, `install.sh`, `smoke-test.sh` |
| `docs/` | Setup and user guides |

## Developing
```bash
cd reader
npm ci
npm run typecheck && npm test   # unit tests
npm run build

# Try it locally (two terminals):
node e2e/mock-server.mjs        # terminal 1: stand-in for the server, on :8787
npm run dev                     # terminal 2: app on :5173, /api proxied to the stand-in

# Full browser tests (stop the stand-in first; they start their own):
npm run e2e                     # needs Playwright + Chromium
./e2e/nginx-check.sh            # same test through deploy/nginx (needs nginx)
```

## Versions (pinned)
Kokoro-FastAPI `v0.10.0` · Speaches `0.8.3-cuda` · Ollama `0.40.16` · Qwen3 `14b` (switch to `32b` in `deploy/.env`) · nginx `1.30.6-alpine` · Node `22.23.5`. App libraries are pinned exactly in `reader/package.json`.

## Licences of what runs
Kokoro-82M weights: Apache-2.0 · Kokoro-FastAPI: Apache-2.0 · Speaches: MIT · Whisper large-v3-turbo: MIT · Ollama: MIT · Qwen3: Apache-2.0 · pdf.js: Apache-2.0 · mammoth: BSD-2-Clause · marked: MIT · DOMPurify: MPL-2.0 or Apache-2.0 · idb: ISC · React: MIT.
