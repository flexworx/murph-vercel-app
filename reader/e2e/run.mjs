// End-to-end test in real Chromium against the built app (npm run build first) and the stand-in server.
// Covers: TXT/MD/DOCX/120-page PDF import, play/pause/resume, live speed change, seek by click, highlights,
// notes, persistence across reload, voice commands (fake microphone → Whisper stand-in), Qwen fallback,
// page navigation, reminders, exports, and the switch to device voices when the voice server is down.
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { start } from './mock-server.mjs';

// Playwright comes from the machine (pre-installed browser), or from devDependencies if you add it.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f) => path.join(here, 'fixtures', f);
const shots = process.env.SHOTS ?? path.join(here, 'screenshots');
mkdirSync(shots, { recursive: true });
// APP_URL lets the same test run through the real nginx config (see e2e/nginx-check.sh).
const BASE = process.env.APP_URL ?? 'http://127.0.0.1:8787';
const MOCK = 'http://127.0.0.1:8787';
let passed = 0;
const failures = [];
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); passed++; console.log(`  ✓ ${name} (${Date.now() - t} ms)`); }
  catch (err) { failures.push(name); console.log(`  ✗ ${name}\n      ${err.message.split('\n').slice(0, 3).join('\n      ')}`); }
}
const assert = (c, msg) => { if (!c) throw new Error(msg); };
const post = (p, b) => fetch(MOCK + p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());

const server = await start(8787);
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fx('speech.wav')}`, '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, permissions: ['microphone', 'notifications'] });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Test note from e2e' : undefined));
const current = () => page.locator('.s.current').first().getAttribute('data-sid');
const waitFor = async (fn, ms = 8000, msg = 'condition') => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await page.waitForTimeout(100); } throw new Error(`timed out waiting for ${msg}`); };
const open = async (file) => { await page.goto(BASE); await page.getByTestId('file-input').setInputFiles(fx(file)); await page.locator('.document .s').first().waitFor({ timeout: 30_000 }); };

console.log('Murph Reader end-to-end');
await step('TXT opens with headings and sentences', async () => {
  await open('sample.txt');
  assert(await page.locator('.document h3, .document h2').count() === 2, 'expected 2 headings');
  assert(await page.locator('.document .s').count() >= 9, 'expected at least 9 sentences');
});
await step('Play reads sentence after sentence with Murph voices', async () => {
  const first = await current();
  await page.getByTestId('play').click();
  await waitFor(async () => (await current()) !== first, 8000, 'next sentence');
  const log = await (await fetch(MOCK + '/mock/log')).json();
  assert(log.tts >= 2, `expected TTS calls, got ${log.tts}`);
});
await step('Speed changes immediately while playing (+ key and slider)', async () => {
  await page.keyboard.press('+'); await page.keyboard.press('+');
  assert((await page.getByTestId('rate').textContent()) === '1.2×', 'rate should be 1.2×');
  await page.keyboard.press('-');
  assert((await page.getByTestId('rate').textContent()) === '1.1×', 'rate should be 1.1×');
});
await step('Pause holds the position; resume continues', async () => {
  await page.keyboard.press(' ');
  await page.waitForTimeout(300);
  const held = await current();
  await page.waitForTimeout(1500);
  assert((await current()) === held, 'moved while paused');
  await page.keyboard.press(' ');
  await waitFor(async () => (await current()) !== held, 8000, 'resume to advance');
});
await step('Clicking a sentence reads from there; arrow keys step', async () => {
  const target = page.locator('.document .s').nth(6);
  const id = await target.getAttribute('data-sid');
  await target.click();
  await waitFor(async () => (await current()) === id, 3000, 'jump to clicked sentence');
  await page.keyboard.press(' '); // pause
  await page.keyboard.press('ArrowLeft');
  assert((await current()) !== id, 'ArrowLeft should move back');
});
await step('Highlight and note from a text selection', async () => {
  await page.locator('.document .s').nth(1).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await page.locator('.selection-bar').waitFor();
  await page.getByRole('button', { name: 'Highlight green' }).click();
  await page.locator('.s.hl-green').first().waitFor();
  await page.locator('.document .s').nth(2).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await page.getByRole('button', { name: '✎ Note' }).click();
  await page.locator('.s.has-note').first().waitFor();
});
await step('Reload: library, position, voice speed, highlight and note all persist', async () => {
  const pos = await current();
  await page.waitForTimeout(800); // position save is debounced
  await page.reload();
  await page.getByRole('button', { name: /sample/i }).first().click();
  await page.locator('.document .s').first().waitFor();
  assert((await current()) === pos, `position ${await current()} != ${pos}`);
  assert((await page.getByTestId('rate').textContent()) === '1.1×', 'speed not restored');
  assert(await page.locator('.s.hl-green').count() >= 1, 'highlight lost');
  assert(await page.locator('.s.has-note').count() >= 1, 'note lost');
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  await page.getByRole('tab', { name: /Notes/ }).click();
  assert(await page.getByText('Test note from e2e').count() === 1, 'note text missing in panel');
});
await step('Export notes and highlights as Markdown', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Markdown' }).click()]);
  assert(dl.suggestedFilename().endsWith('.md'), 'not a .md file');
  await page.getByRole('button', { name: 'Close panel' }).click();
});
await step('Voice command while reading needs the wake word: "reader pause"', async () => {
  await open('big.pdf'); // long enough that it is still reading when the command arrives
  await page.getByTestId('play').click();
  await waitFor(async () => (await page.getByTestId('play').getAttribute('aria-label')).startsWith('Pause'), 5000, 'playing');
  await post('/mock/stt', ['It was a dark and stormy night', 'reader pause']);
  await page.getByTestId('mic').click();
  await page.locator('.toast', { hasText: /^Paused/ }).waitFor({ timeout: 15_000 });
  assert((await page.getByTestId('play').getAttribute('aria-label')).startsWith('Play'), 'not paused');
});
await step('Without reading, plain commands work: "speed 1.5"', async () => {
  await post('/mock/stt', ['speed 1.5']);
  await waitFor(async () => (await page.getByTestId('rate').textContent()) === '1.5×', 15_000, 'speed 1.5 by voice');
});
await step('Qwen understands looser phrasing ("hush now" → pause)', async () => {
  await page.getByTestId('play').click();
  await waitFor(async () => (await page.getByTestId('play').getAttribute('aria-label')).startsWith('Pause'), 5000, 'playing');
  await post('/mock/stt', ['reader hush now']);
  await waitFor(async () => (await page.getByTestId('play').getAttribute('aria-label')).startsWith('Play'), 15_000, 'paused via Qwen');
  const log = await (await fetch(MOCK + '/mock/log')).json();
  assert(log.llm >= 1, 'Qwen was not asked');
  await page.getByTestId('mic').click(); // off
});
await step('Reminder fires in the app and offers a calendar file', async () => {
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  await page.getByRole('tab', { name: 'Reminders' }).click();
  await page.getByPlaceholder('e.g. Finish chapter 3').fill('E2E reminder');
  const soon = new Date(Date.now() + 61_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await page.locator('input[type="datetime-local"]').fill(soon);
  await page.getByRole('button', { name: 'Add reminder' }).click();
  await page.getByText(/Reminder set for/).waitFor();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '.ics' }).first().click()]);
  assert(dl.suggestedFilename().endsWith('.ics'), 'no .ics');
  // Make it due now instead of waiting a minute.
  await page.evaluate(async () => {
    const req = indexedDB.open('murph-reader');
    await new Promise((r) => { req.onsuccess = r; });
    const tx = req.result.transaction('reminders', 'readwrite');
    const st = tx.objectStore('reminders');
    const all = await new Promise((r) => { const g = st.getAll(); g.onsuccess = () => r(g.result); });
    for (const x of all) st.put({ ...x, dueAt: Date.now() - 1000 });
    await new Promise((r) => { tx.oncomplete = r; });
  });
  await page.getByText('⏰ E2E reminder').waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Close panel' }).click({ timeout: 3000 });
});
await step('Markdown opens with headings and list items', async () => {
  await open('sample.md');
  assert(await page.getByRole('heading', { name: 'Section One' }).count() === 1, 'missing Section One');
  assert(await page.getByText('Pack the blue bag.').count() === 1, 'list item not read');
});
await step('Word (.docx) opens with headings', async () => {
  await open('sample.docx');
  assert(await page.getByRole('heading', { name: 'Quarterly Plan' }).count() === 1, 'missing heading');
  assert(await page.getByText('Fuel costs are the main risk.').count() === 1, 'missing text');
});
await step('120-page PDF opens without freezing; 12 chapters in Contents', async () => {
  const t = Date.now();
  await open('big.pdf');
  console.log(`      (imported in ${Date.now() - t} ms)`);
  assert(await page.locator('.document .doc-heading').count() === 12, `headings: ${await page.locator('.document .doc-heading').count()}`);
  const last = await page.locator('.s', { hasText: 'Page 120 ends here' }).count();
  assert(last === 3, `last page sentence found ${last} times (the fixture says it 3 times per page)`);
  assert(await page.getByText(/^\s*57\s*$/).count() === 0, 'page numbers should be dropped');
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  assert(await page.locator('.toc li').count() === 12, 'contents should list 12 chapters');
  await page.getByRole('button', { name: 'Close panel' }).click();
});
await step('Rotated (landscape) PDF: lines in order, margins dropped, repeated body text kept', async () => {
  await open('rotated.pdf');
  const texts = await page.locator('.document .s').allTextContents();
  const all = texts.join(' ');
  assert(!all.includes('Landscape Field Manual'), 'running header should be dropped');
  assert(!/Page \d/.test(all), 'page footers should be dropped');
  assert(texts.filter((t) => t.includes('Keep this warning on every page.')).length === 6, `warning kept ${texts.filter((t) => t.includes('Keep this warning')).length}/6`);
  const i1 = texts.findIndex((t) => t.includes('Rotated page 3 begins here.'));
  const i2 = texts.findIndex((t) => t.includes('It keeps reading in order on page 3.'));
  assert(i1 >= 0 && i2 === i1 + 1, `lines out of order (${i1}, ${i2})`);
  await open('big.pdf');
});
await step('Voice: "go to page 50" and "what page am I on"', async () => {
  await post('/mock/stt', ['go to page 50']);
  await page.getByTestId('mic').click();
  await waitFor(async () => (await page.locator('.stat').textContent()).includes('p. 50'), 15_000, 'page 50');
  await post('/mock/stt', ['what page am I on']);
  await page.getByText(/You're on page 50/).waitFor({ timeout: 15_000 });
  await page.getByTestId('mic').click();
});
await step('Search finds matches and jumps to them', async () => {
  await page.locator('#search').fill('page 77');
  await page.getByText(/found/).waitFor();
  await page.locator('#search').press('Enter');
  await waitFor(async () => ((await page.locator('.s.current').first().textContent().catch(() => '')) ?? '').toLowerCase().includes('page 77'), 3000,
    `jump to match (current: ${await page.locator('.s.current').count()} × "${await page.locator('.s.current').first().textContent({ timeout: 500 }).catch(() => 'none')}", state ${await page.getByTestId('play').getAttribute('aria-label')})`);
});
await step('Export narration as MP3', async () => {
  await open('sample.md');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByRole('button', { name: 'Download MP3' }).click()]);
  assert(dl.suggestedFilename().endsWith('.mp3'), 'not mp3');
});
await step('Voice server down: switches to device voices and says so', async () => {
  await page.evaluate(() => indexedDB.deleteDatabase('murph-reader')); // fresh cache so audio must be fetched
  await post('/mock/tts-down', true);
  await page.goto(BASE);
  await page.getByTestId('file-input').setInputFiles(fx('sample.txt'));
  await page.locator('.document .s').first().waitFor();
  await page.getByTestId('play').click();
  await page.getByText(/switched to this device's voices/).waitFor({ timeout: 10_000 });
  await post('/mock/tts-down', false);
});
await step('Screenshots (desktop dark theme, phone)', async () => {
  await post('/mock/tts-down', false);
  await page.goto(BASE);
  await page.getByRole('button', { name: /Field Notes|sample/i }).first().click().catch(() => undefined);
  await page.evaluate(() => { localStorage.setItem('murph-reader.settings.v1', JSON.stringify({ theme: 'light' })); });
  await page.reload();
  await page.getByTestId('file-input').setInputFiles(fx('sample.txt'));
  await page.locator('.document .s').nth(4).click();
  await page.waitForTimeout(700);
  await page.keyboard.press(' ');
  await page.screenshot({ path: path.join(shots, 'desktop-light.png') });
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  await page.getByRole('tab', { name: /Notes/ }).click();
  await page.screenshot({ path: path.join(shots, 'desktop-panel.png') });
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  const p2 = await phone.newPage();
  await p2.goto(BASE);
  await p2.screenshot({ path: path.join(shots, 'phone-library.png') });
  await p2.getByTestId('file-input').setInputFiles(fx('sample.md'));
  await p2.locator('.document .s').first().waitFor();
  await p2.screenshot({ path: path.join(shots, 'phone-reader.png') });
  await phone.close();
});

await browser.close();
server.close();
// Expected noise: the device-voice fallback test has no voices in headless Chromium, and the stand-in server returns 503 there.
const unexpected = consoleErrors.filter((e) => !/switching to browser voices|speech (stopped|failed)|speechSynthesis|synthesis-failed|Failed to load resource|503|no voices/i.test(e));
console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join('; ')}` : ''}`);
if (unexpected.length) console.log('Console errors:\n  ' + unexpected.slice(0, 10).join('\n  '));
process.exit(failures.length ? 1 : 0);
