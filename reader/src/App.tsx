import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayState } from './engine/player';
import { loadBrowserVoices } from './engine/providers';
import { describeVoice, listKokoroVoices, type KokoroVoice } from './lib/api';
import { describeCommand, parseCommand, stripWakeWord, type Command } from './lib/commands';
import { buildIcs } from './lib/ics';
import { interpretCommand, summarize } from './lib/llm';
import { segment } from './lib/segment';
import { audioCache, contentId, docs, exportAnnotations, highlights as hlStore, newId, notes as noteStore, progress as progressStore, reminders as remStore } from './lib/storage';
import { clampRate, formatDuration } from './lib/time';
import type { Highlight, HighlightColor, Note, Reminder, Segmented, StoredDoc } from './lib/types';
import { parseFile, titleFromName, UnsupportedFileError } from './parse';
import { download } from './ui/download';
import { DocumentView, type SentenceMarks } from './ui/DocumentView';
import { Library } from './ui/Library';
import { HIGHLIGHT_COLORS, Panel, type PanelTab } from './ui/Panel';
import { useSettings } from './ui/settings';
import { SettingsDialog } from './ui/SettingsDialog';
import { Toasts, useToasts } from './ui/toast';
import { micSupported, VoiceListener, type ListenerState } from './voice/listener';

const SLEEP_OPTIONS = [0, 5, 10, 15, 30, 45, 60, 90];

export default function App() {
  const [settings, update] = useSettings();
  const { toasts, show, dismiss } = useToasts();
  const playerRef = useRef<Player | null>(null);
  const [, force] = useState(0);
  if (!playerRef.current) playerRef.current = new Player({ engine: settings.engine });
  const player = playerRef.current;

  // Library
  const [library, setLibrary] = useState<StoredDoc[]>([]);
  const [progressById, setProgressById] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const importAbort = useRef<AbortController | null>(null);

  // Open document
  const [doc, setDoc] = useState<StoredDoc | null>(null);
  const docIdRef = useRef<string | null>(null); // the open document right now, for async results
  docIdRef.current = doc?.id ?? null;
  const summaryReq = useRef(0);
  const [seg, setSeg] = useState<Segmented | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [word, setWord] = useState<{ charIndex: number; length: number } | null>(null);
  const [playState, setPlayState] = useState<PlayState>('idle');
  const [rate, setRateState] = useState(settings.rate);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [selection, setSelection] = useState<{ startId: string; endId: string; text: string } | null>(null);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [summary, setSummary] = useState<{ text: string; busy: boolean; forTitle: string } | null>(null);
  const [search, setSearch] = useState('');
  const [hitIndex, setHitIndex] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sleepAt, setSleepAt] = useState<number | null>(null);

  // Server
  const [kokoroVoices, setKokoroVoices] = useState<KokoroVoice[]>([]);
  const [kokoroOnline, setKokoroOnline] = useState(false);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [cached, setCached] = useState(0);

  // Voice commands
  const [micState, setMicState] = useState<ListenerState>('off');
  const listenerRef = useRef<VoiceListener | null>(null);

  const refreshLibrary = useCallback(async () => {
    try {
      const list = await docs.recent();
      setLibrary(list);
      const entries = await Promise.all(list.map(async (d) => {
        const p = await progressStore.get(d.id);
        if (!p) return [d.id, 0] as const;
        const m = /^b(\d+)s/.exec(p.sentenceId);
        return [d.id, m ? (Number(m[1]) / Math.max(1, d.blocks.length)) * 100 : 0] as const;
      }));
      setProgressById(Object.fromEntries(entries));
    } catch (err) {
      console.error('App.refreshLibrary: failed', { message: (err as Error).message });
      show('Could not read your library on this device (storage may be blocked in private browsing).', 'error');
    }
  }, [show]);

  const checkServer = useCallback(async () => {
    try {
      const v = await listKokoroVoices();
      setKokoroVoices(v.length ? v : [describeVoice('af_heart')]);
      setKokoroOnline(true);
      return true;
    } catch (err) {
      console.warn('App.checkServer: Murph voice server unreachable', { message: (err as Error).message });
      setKokoroOnline(false);
      return false;
    }
  }, []);

  // Start-up
  useEffect(() => {
    refreshLibrary();
    loadBrowserVoices().then(setBrowserVoices);
    audioCache.count().then(setCached).catch((err) => console.warn('App: cache count failed', { message: (err as Error).message }));
    checkServer().then((ok) => {
      if (!ok && settings.engine === 'kokoro') {
        update({ engine: 'browser' });
        show("The Murph voice server isn't reachable, so this device's voices will be used.", 'error', { label: 'Retry', run: () => checkServer().then((o) => o && update({ engine: 'kokoro' })) });
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Player wiring
  useEffect(() => {
    const offs = [
      player.on('sentence', (id) => { setActiveId(id); setWord(null); }),
      player.on('boundary', (_id, charIndex, length) => setWord({ charIndex, length })),
      player.on('state', setPlayState),
      player.on('rate', setRateState),
      player.on('notice', (msg, kind) => show(msg, kind)),
      player.on('fallback', () => update({ engine: 'browser' })),
      player.on('end', () => show('Finished reading.', 'success')),
    ];
    return () => offs.forEach((f) => f());
  }, [player, show, update]);

  useEffect(() => { player.setEngine(settings.engine); }, [settings.engine, player]);
  useEffect(() => { player.setVoice('kokoro', settings.kokoroVoice); }, [settings.kokoroVoice, player]);
  useEffect(() => { player.setVoice('browser', settings.browserVoice); }, [settings.browserVoice, player]);
  useEffect(() => { player.browser.pitch = settings.pitch; player.browser.volume = settings.volume; if (player.kokoro.audio) player.kokoro.audio.volume = settings.volume; }, [settings.pitch, settings.volume, player]);
  useEffect(() => { player.setRate(settings.rate); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the reading position (debounced) whenever it moves.
  useEffect(() => {
    if (!doc || !activeId) return;
    const t = setTimeout(() => {
      progressStore.put({ docId: doc.id, sentenceId: activeId, rate, voice: player.voice, engine: player.engine, updatedAt: Date.now() })
        .catch((err) => console.error('App: saving position failed', { docId: doc.id, message: (err as Error).message }));
    }, 600);
    return () => clearTimeout(t);
  }, [doc, activeId, rate, player]);

  // Media keys / lock screen controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !doc) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: doc.title, artist: 'Murph Reader' });
    const h: [MediaSessionAction, () => void][] = [['play', () => player.play()], ['pause', () => player.pause()], ['nexttrack', () => player.nextSentence()], ['previoustrack', () => player.previousSentence()], ['stop', () => player.stop()]];
    for (const [a, fn] of h) { try { navigator.mediaSession.setActionHandler(a, fn); } catch { /* action not supported here */ } }
    navigator.mediaSession.playbackState = playState === 'playing' ? 'playing' : playState === 'paused' ? 'paused' : 'none';
  }, [doc, playState, player]);

  const loadAnnotations = useCallback(async (docId: string) => {
    const [n, h, r] = await Promise.all([noteStore.list(docId), hlStore.list(docId), remStore.all()]);
    setNotes(n); setHighlights(h); setReminders(r);
  }, []);

  const openDoc = useCallback(async (id: string, startSentenceId?: string) => {
    try {
      const d = await docs.get(id);
      if (!d) { show('That document is no longer on this device.', 'error'); return refreshLibrary(); }
      const s = segment(d.blocks);
      const p = await progressStore.get(id);
      summaryReq.current++;
      docIdRef.current = d.id;
      setDoc(d); setSeg(s); setSummary(null); setSearch(''); setSelection(null);
      const start = startSentenceId ?? p?.sentenceId ?? null;
      player.load(s, start);
      if (p) {
        player.setRate(p.rate); update({ rate: p.rate });
        if (p.engine === 'kokoro' && kokoroOnline && p.voice) update({ engine: 'kokoro', kokoroVoice: p.voice });
        if (p.engine === 'browser') update({ engine: 'browser', browserVoice: p.voice });
      }
      await loadAnnotations(id);
      await docs.touch(id);
      document.title = `${d.title} · Murph Reader`;
      window.scrollTo(0, 0);
      if (start) setTimeout(() => document.querySelector(`[data-sid="${start}"]`)?.scrollIntoView({ block: 'center' }), 50);
    } catch (err) {
      console.error('App.openDoc: failed', { docId: id, message: (err as Error).message });
      show("Couldn't open that document.", 'error');
    }
  }, [player, kokoroOnline, update, loadAnnotations, refreshLibrary, show]);

  /** "Go to place" on a reminder: open its document (if another one is open) at the linked sentence. */
  const goToReminder = useCallback((r: Reminder) => {
    if (!r.docId || !r.sentenceId) return;
    if (docIdRef.current === r.docId) { player.seek(r.sentenceId, false); document.querySelector(`[data-sid="${r.sentenceId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    else openDoc(r.docId, r.sentenceId);
  }, [player, openDoc]);
  const goToReminderRef = useRef(goToReminder);
  goToReminderRef.current = goToReminder;

  const closeDoc = useCallback(() => {
    player.stop();
    setDoc(null); setSeg(null); setActiveId(null); setPanel(null);
    document.title = 'Murph Reader';
    refreshLibrary();
  }, [player, refreshLibrary]);

  const importFiles = useCallback(async (files: FileList | File[]) => {
    const file = Array.from(files)[0];
    if (!file) return;
    importAbort.current = new AbortController();
    setBusy(`Opening ${file.name}…`);
    try {
      const { type, blocks } = await parseFile(file, setBusy, importAbort.current.signal);
      importAbort.current?.signal.throwIfAborted(); // Cancel also stops Word, Markdown and text imports
      const text = blocks.map((b) => b.text).join('\n');
      const id = await contentId(text);
      const existing = await docs.get(id);
      const now = Date.now();
      await docs.put({ id, title: existing?.title ?? titleFromName(file.name), type, blocks, createdAt: existing?.createdAt ?? now, openedAt: now, charCount: text.length });
      await openDoc(id);
      if (existing) show('Welcome back: picking up where you left off.', 'info');
    } catch (err) {
      const e = err as Error;
      if (e.name === 'AbortError') show('Import cancelled.', 'info');
      else if (err instanceof UnsupportedFileError) show(e.message, 'error');
      else { console.error('App.importFiles: failed', { name: file.name, bytes: file.size, message: e.message }); show(`Couldn't read ${file.name}. It may be damaged or password-protected.`, 'error'); }
    } finally {
      setBusy(null);
      importAbort.current = null;
    }
  }, [openDoc, show]);

  // ----- Derived data
  const order = useMemo(() => new Map(seg?.sentences.map((s) => [s.id, s.index]) ?? []), [seg]);
  const headings = useMemo(() => (seg ? seg.blocks.map((block, blockIndex) => ({ block, blockIndex })).filter((x) => x.block.kind === 'heading').map((x) => ({
    ...x, firstId: seg.sentences.find((s) => s.blockIndex >= x.blockIndex)?.id ?? null,
  })) : []), [seg]);
  const hits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!seg || q.length < 2) return [] as string[];
    return seg.sentences.filter((s) => s.text.toLowerCase().includes(q)).map((s) => s.id);
  }, [seg, search]);
  const marks = useMemo(() => {
    const m: Record<string, SentenceMarks> = {};
    if (!seg) return m;
    const range = (a: string, b: string, fn: (id: string) => void) => {
      const i = order.get(a) ?? -1, j = order.get(b) ?? i;
      for (let k = i; k <= j && k >= 0; k++) fn(seg.sentences[k].id);
    };
    for (const h of highlights) range(h.sentenceId, h.endSentenceId, (id) => { (m[id] ??= {}).highlight = h.color; });
    for (const n of notes) range(n.sentenceId, n.endSentenceId, (id) => { (m[id] ??= {}).note = true; });
    for (const id of hits) (m[id] ??= {}).hit = true;
    return m;
  }, [seg, highlights, notes, hits, order]);

  const percent = seg && activeId ? ((order.get(activeId) ?? 0) / Math.max(1, seg.sentences.length - 1)) * 100 : 0;
  const remaining = seg ? player.pace.remaining(player.remainingChars(), rate) : 0;
  const currentPage = useMemo(() => {
    if (!seg || !activeId) return null;
    const b = seg.sentences[order.get(activeId) ?? 0]?.blockIndex ?? 0;
    for (let i = b; i >= 0; i--) if (seg.blocks[i].page) return seg.blocks[i].page!;
    return null;
  }, [seg, activeId, order]);
  const currentSection = useMemo(() => {
    if (!seg || !activeId) return null;
    const b = seg.sentences[order.get(activeId) ?? 0]?.blockIndex ?? 0;
    let found: { title: string; number: number; start: number; end: number } | null = null;
    headings.forEach((h, i) => { if (h.blockIndex <= b) found = { title: h.block.text, number: i + 1, start: h.blockIndex, end: headings[i + 1]?.blockIndex ?? seg.blocks.length }; });
    return found as { title: string; number: number; start: number; end: number } | null;
  }, [seg, activeId, order, headings]);

  // ----- Actions
  const setRate = useCallback((r: number) => { const v = clampRate(r); player.setRate(v); update({ rate: v }); }, [player, update]);
  const onSentence = useCallback((id: string) => { player.unlockAudio(); player.seek(id, true); }, [player]);

  const addHighlight = useCallback(async (color: HighlightColor, range?: { startId: string; endId: string; text: string }) => {
    if (!doc || !seg) return;
    const r = range ?? (activeId ? { startId: activeId, endId: activeId, text: seg.sentences[order.get(activeId) ?? 0].text } : null);
    if (!r) return;
    const h: Highlight = { id: newId('hl'), docId: doc.id, sentenceId: r.startId, endSentenceId: r.endId, quote: r.text, color, createdAt: Date.now() };
    try { await hlStore.put(h); if (docIdRef.current === h.docId) setHighlights((x) => [...x, h]); window.getSelection()?.removeAllRanges(); setSelection(null); }
    catch (err) { console.error('App.addHighlight: save failed', { message: (err as Error).message }); show('Could not save the highlight.', 'error'); }
  }, [doc, seg, activeId, order, show]);

  const addNote = useCallback(async (text: string, range?: { startId: string; endId: string; text: string }) => {
    if (!doc || !seg) return;
    const r = range ?? (activeId ? { startId: activeId, endId: activeId, text: seg.sentences[order.get(activeId) ?? 0].text } : null);
    if (!r) return;
    const n: Note = { id: newId('note'), docId: doc.id, sentenceId: r.startId, endSentenceId: r.endId, quote: r.text, text, createdAt: Date.now(), updatedAt: Date.now() };
    try { await noteStore.put(n); if (docIdRef.current === n.docId) setNotes((x) => [...x, n]); window.getSelection()?.removeAllRanges(); setSelection(null); }
    catch (err) { console.error('App.addNote: save failed', { message: (err as Error).message }); show('Could not save the note.', 'error'); }
  }, [doc, seg, activeId, order, show]);

  const addReminder = useCallback(async (message: string, dueAt: number, link: boolean) => {
    const r: Reminder = { id: newId('rem'), docId: doc?.id ?? null, sentenceId: link ? activeId : null, message, dueAt, fired: false, createdAt: Date.now() };
    try {
      await remStore.put(r);
      setReminders((x) => [...x, r]);
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => undefined);
      show(`Reminder set for ${new Date(dueAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`, 'success', { label: 'Add to calendar (.ics)', run: () => download(`reminder-${new Date(dueAt).toISOString().slice(0, 10)}.ics`, buildIcs({ ...r, docTitle: doc?.title }), 'text/calendar') }, 8000);
    } catch (err) { console.error('App.addReminder: save failed', { message: (err as Error).message }); show('Could not save the reminder.', 'error'); }
  }, [doc, activeId, show]);

  // Reminders fire while the app is open.
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        for (const r of await remStore.due()) {
          await remStore.put({ ...r, fired: true });
          setReminders((x) => x.map((y) => (y.id === r.id ? { ...y, fired: true } : y)));
          const jump = r.docId && r.sentenceId ? () => goToReminderRef.current(r) : undefined;
          show(`⏰ ${r.message}`, 'info', jump ? { label: 'Go to place', run: jump } : undefined, 0);
          if ('Notification' in window && Notification.permission === 'granted') {
            try { new Notification('Murph Reader', { body: r.message, tag: r.id }); } catch (err) { console.warn('App: notification failed', { message: (err as Error).message }); }
          }
        }
      } catch (err) { console.error('App: reminder check failed', { message: (err as Error).message }); }
    }, 10_000);
    return () => clearInterval(t);
  }, [show]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sleep timer
  useEffect(() => {
    if (!sleepAt) return;
    const t = setTimeout(() => { player.pause(); setSleepAt(null); show('Sleep timer: paused.', 'info'); }, Math.max(0, sleepAt - Date.now()));
    return () => clearTimeout(t);
  }, [sleepAt, player, show]);

  const goToPage = useCallback((page: number) => {
    if (!seg) return false;
    const bi = seg.blocks.findIndex((b) => (b.page ?? 0) >= page);
    const s = bi >= 0 ? seg.sentences.find((x) => x.blockIndex >= bi) : null;
    if (!s) return false;
    player.seek(s.id);
    return true;
  }, [seg, player]);

  const runSummary = useCallback(async () => {
    if (!seg || !doc) return;
    const start = currentSection?.start ?? 0;
    const end = currentSection?.end ?? seg.blocks.length;
    const text = seg.blocks.slice(start, end).map((b) => b.text).join('\n');
    const forTitle = currentSection?.title ?? doc.title;
    const req = ++summaryReq.current; // a newer request or another document makes this one stale
    setPanel('summary');
    setSummary({ text: '', busy: true, forTitle });
    try {
      const out = await summarize(doc.title, text);
      if (req === summaryReq.current && docIdRef.current === doc.id) setSummary({ text: out, busy: false, forTitle });
    } catch (err) {
      console.error('App.runSummary: failed', { chars: text.length, message: (err as Error).message });
      if (req !== summaryReq.current) return;
      setSummary(null); show("Couldn't get a summary from Qwen on the Murph server.", 'error');
    }
  }, [seg, doc, currentSection, show]);

  const execute = useCallback(async (c: Command) => {
    switch (c.type) {
      case 'pause': case 'stop': player.pause(); break;
      case 'resume': player.play(); break;
      case 'faster': setRate(rate + 0.1); break;
      case 'slower': setRate(rate - 0.1); break;
      case 'speed': setRate(c.value); break;
      case 'next': player.nextSentence(); break;
      case 'previous': player.previousSentence(); break;
      case 'nextParagraph': player.nextParagraph(); break;
      case 'previousParagraph': player.previousParagraph(); break;
      case 'goToPage': if (!goToPage(c.page)) { show(seg?.blocks.some((b) => b.page) ? `There is no page ${c.page}.` : 'This document has no page numbers. Try “go to section 2”.', 'error'); return; } break;
      case 'goToSection': { const h = headings[c.section - 1]; if (!h?.firstId) { show(`There is no section ${c.section}.`, 'error'); return; } player.seek(h.firstId); break; }
      case 'addNote': await addNote(c.text || '(voice note)'); break;
      case 'highlight': await addHighlight('yellow'); break;
      case 'remind': await addReminder(c.message, c.dueAt, true); return;
      case 'fromBeginning': if (seg) player.seekIndex(0, true); break;
      case 'whereAmI': {
        const where = currentPage ? `You're on page ${currentPage}` : currentSection ? `You're in section ${currentSection.number}, ${currentSection.title}` : "You're";
        const msg = `${where}, ${Math.round(percent)} percent through.`;
        show(msg, 'info');
        await player.announce(msg);
        return;
      }
      case 'summarize': await runSummary(); return;
    }
    show(describeCommand(c), 'success', undefined, 2000);
  }, [player, rate, setRate, goToPage, headings, addNote, addHighlight, addReminder, seg, currentPage, currentSection, percent, runSummary, show]);

  // Voice input → command
  const onHeard = useCallback(async (heard: string) => {
    const reading = player.state === 'playing' || player.state === 'loading';
    const body = stripWakeWord(heard, settings.wakeWord === 'always' || reading);
    if (body === null) return; // the book being read aloud, or background talk
    let c = parseCommand(body);
    if (!c && settings.useQwen && body.split(/\s+/).length <= 25) {
      try { c = await interpretCommand(body); } catch (err) { console.warn('App.onHeard: Qwen unavailable', { message: (err as Error).message }); }
    }
    if (c) await execute(c);
    else show(`Heard “${body.slice(0, 80)}” but it's not a command I know.`, 'info');
  }, [player, settings.wakeWord, settings.useQwen, execute, show]);
  const onHeardRef = useRef(onHeard);
  onHeardRef.current = onHeard;

  const toggleMic = useCallback(() => {
    if (listenerRef.current) { listenerRef.current.stop(); listenerRef.current = null; return; }
    const l = new VoiceListener({
      onState: setMicState,
      onText: (t) => onHeardRef.current(t),
      onError: (m) => show(m, 'error'),
    });
    listenerRef.current = l;
    l.start();
  }, [show]);
  useEffect(() => () => listenerRef.current?.stop(), []);

  const preview = useCallback(() => {
    const was = player.state;
    player.announce('Hello! This is how I will sound reading your documents.').then(() => { if (was !== 'playing') force((x) => x + 1); });
  }, [player]);

  const exportNotes = useCallback((format: 'md' | 'txt') => {
    if (!doc) return;
    download(`${doc.title} notes.${format}`, exportAnnotations(doc.title, { notes, highlights }, order, format), format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8');
  }, [doc, notes, highlights, order]);

  const exportMp3 = useCallback(async () => {
    if (!doc || !seg) return;
    if (!kokoroOnline) { show('Exporting audio needs the Murph voice server.', 'error'); return; }
    if (!confirm(`Make an MP3 of “${doc.title}” with the current Murph voice? Parts already listened to are reused; the rest is generated now (free).`)) return;
    const parts: Blob[] = [];
    const voice = settings.kokoroVoice;
    try {
      for (let i = 0; i < seg.sentences.length; i++) {
        setBusy(`Making MP3: ${i + 1} of ${seg.sentences.length} sentences…`);
        parts.push(await player.kokoro.getAudio(seg.sentences[i].text, voice));
      }
      download(`${doc.title}.mp3`, new Blob(parts, { type: 'audio/mpeg' }));
      show('MP3 ready.', 'success');
    } catch (err) {
      console.error('App.exportMp3: failed', { done: parts.length, message: (err as Error).message });
      show(`MP3 export stopped after ${parts.length} sentences: the voice server didn't answer.`, 'error');
    } finally { setBusy(null); audioCache.count().then(setCached).catch(() => undefined); }
  }, [doc, seg, kokoroOnline, settings.kokoroVoice, player, show]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"], dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!seg) return;
      if (e.key === ' ' && !(t instanceof HTMLButtonElement)) { e.preventDefault(); player.unlockAudio(); player.toggle(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (e.shiftKey) player.nextParagraph(); else player.nextSentence(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.shiftKey) player.previousParagraph(); else player.previousSentence(); }
      else if (e.key === '+' || e.key === '=') setRate(player.rate + 0.1);
      else if (e.key === '-' || e.key === '_') setRate(player.rate - 0.1);
      else if (e.key === '/') { e.preventDefault(); document.getElementById('search')?.focus(); }
      else if (e.key.toLowerCase() === 'm') toggleMic();
      else if (e.key === 'Escape') setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seg, player, setRate, toggleMic]);

  const jumpHit = (dir: 1 | -1) => {
    if (!hits.length) return;
    const i = (hitIndex + dir + hits.length) % hits.length;
    setHitIndex(i);
    player.seek(hits[i]);
    document.querySelector(`[data-sid="${hits[i]}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const playing = playState === 'playing' || playState === 'loading';
  const micLabel: Record<ListenerState, string> = { off: 'Voice commands off', starting: 'Starting microphone…', listening: 'Listening', hearing: 'Hearing you…', thinking: 'Understanding…', error: 'Microphone problem' };

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        {doc ? <button className="icon-btn" aria-label="Back to library" onClick={closeDoc}>←</button> : <span className="brand">Murph Reader</span>}
        {doc && <h1 className="doc-name" title={doc.title}>{doc.title}</h1>}
        {doc && (
          <div className="search" role="search">
            <label className="sr-only" htmlFor="search">Search in document</label>
            <input id="search" type="search" placeholder="Search (/)" value={search} onChange={(e) => { setSearch(e.target.value); setHitIndex(-1); }} onKeyDown={(e) => { if (e.key === 'Enter') jumpHit(e.shiftKey ? -1 : 1); }} />
            {search.trim().length >= 2 && <span className="muted small" aria-live="polite">{hits.length} found</span>}
            {hits.length > 0 && <><button className="icon-btn small" aria-label="Previous match" onClick={() => jumpHit(-1)}>↑</button><button className="icon-btn small" aria-label="Next match" onClick={() => jumpHit(1)}>↓</button></>}
          </div>
        )}
        <div className="spacer" />
        {doc && <button onClick={() => setPanel(panel ? null : 'contents')} aria-expanded={!!panel} aria-label="Panel">☰<span className="btn-label"> Panel</span></button>}
        {doc && <button onClick={exportMp3} disabled={!kokoroOnline || !!busy} title="Download the narration as MP3" aria-label="Download MP3">⬇<span className="btn-label"> MP3</span></button>}
        <button className="icon-btn" aria-label="Settings" onClick={() => setSettingsOpen(true)}>⚙</button>
      </header>

      {!kokoroOnline && <div className="banner" role="note">Murph voice server not reachable: using this device's voices. <button className="link" onClick={() => checkServer().then((ok) => { if (ok) { update({ engine: 'kokoro' }); show('Connected to the Murph voice server.', 'success'); } else show('Still not reachable. Is Tailscale on?', 'error'); })}>Retry</button></div>}

      {!doc || !seg ? (
        <Library docs={library} progressById={progressById} busy={busy} onFiles={importFiles} onOpen={openDoc} onDelete={async (id) => { await docs.remove(id); refreshLibrary(); }} onCancelImport={() => importAbort.current?.abort()} />
      ) : (
        <div className={`reader${panel ? ' with-panel' : ''}`}>
          <main id="main" className="reading-area">
            <DocumentView title={doc.title} seg={seg} activeId={activeId} word={word} marks={marks} autoScroll={settings.autoScroll} onSentence={onSentence} onSelectionChange={setSelection} />
            {selection && (
              <div className="selection-bar" role="toolbar" aria-label="Selected text">
                {HIGHLIGHT_COLORS.map((c) => <button key={c} className={`swatch hl-${c}`} aria-label={`Highlight ${c}`} onClick={() => addHighlight(c, selection)} />)}
                <button onClick={() => { const t = prompt('Note:'); if (t !== null) addNote(t.trim(), selection); }}>✎ Note</button>
                <button onClick={() => { player.unlockAudio(); player.seek(selection.startId, true); setSelection(null); }}>▶ Read from here</button>
              </div>
            )}
          </main>
          {panel && (
            <Panel tab={panel} setTab={setPanel} onClose={() => setPanel(null)} headings={headings} notes={notes} highlights={highlights} reminders={reminders} summary={summary}
              onJump={(id) => { player.seek(id); document.querySelector(`[data-sid="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }}
              onEditNote={async (n, text) => { const u = { ...n, text, updatedAt: Date.now() }; await noteStore.put(u); setNotes((x) => x.map((y) => (y.id === n.id ? u : y))); }}
              onDeleteNote={async (id) => { await noteStore.remove(id); setNotes((x) => x.filter((y) => y.id !== id)); }}
              onDeleteHighlight={async (id) => { await hlStore.remove(id); setHighlights((x) => x.filter((y) => y.id !== id)); }}
              onAddReminder={(r) => addReminder(r.message, r.dueAt, r.linkToPosition)}
              onDeleteReminder={async (id) => { await remStore.remove(id); setReminders((x) => x.filter((y) => y.id !== id)); }}
              onJumpReminder={goToReminder}
              onIcs={(r) => download(`reminder-${new Date(r.dueAt).toISOString().slice(0, 10)}.ics`, buildIcs({ ...r, docTitle: doc.title }), 'text/calendar')}
              onExport={exportNotes} onSummarize={runSummary} canSummarize={kokoroOnline} />
          )}
        </div>
      )}

      {doc && seg && (
        <footer className="controls" aria-label="Playback controls">
          <div className="progress" title={`${percent.toFixed(0)}%`}>
            <input type="range" aria-label="Position in document" min={0} max={Math.max(0, seg.sentences.length - 1)} value={order.get(activeId ?? '') ?? 0} onChange={(e) => player.seekIndex(Number(e.target.value))} />
          </div>
          <div className="controls-row">
            <span className="stat" aria-live="off">{percent.toFixed(0)}% · {formatDuration(remaining)} left{currentPage ? ` · p. ${currentPage}` : ''}</span>
            <div className="transport">
              <button className="icon-btn" aria-label="Previous paragraph (Shift+←)" onClick={() => player.previousParagraph()}>⏮</button>
              <button className="icon-btn" aria-label="Previous sentence (←)" onClick={() => player.previousSentence()}>◀</button>
              <button className="play" aria-label={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => { player.unlockAudio(); player.toggle(); }} data-testid="play">{playState === 'loading' ? '…' : playing ? '❚❚' : '▶'}</button>
              <button className="icon-btn" aria-label="Next sentence (→)" onClick={() => player.nextSentence()}>▶</button>
              <button className="icon-btn" aria-label="Next paragraph (Shift+→)" onClick={() => player.nextParagraph()}>⏭</button>
              <button className="icon-btn" aria-label="Stop" onClick={() => player.stop()}>■</button>
            </div>
            <label className="speed">Speed <strong data-testid="rate">{rate.toFixed(1)}×</strong>
              <input type="range" min={0.5} max={3} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Reading speed" />
            </label>
            <label className="sleep">Sleep
              <select value={sleepAt ? 'on' : '0'} onChange={(e) => { const m = Number(e.target.value); setSleepAt(m ? Date.now() + m * 60_000 : null); if (m) show(`Will pause in ${m} minutes.`, 'info'); }} aria-label="Sleep timer">
                {sleepAt && <option value="on">{formatDuration((sleepAt - Date.now()) / 1000)}</option>}
                {SLEEP_OPTIONS.map((m) => <option key={m} value={m}>{m ? `${m} min` : 'Off'}</option>)}
              </select>
            </label>
            <button className={`mic mic-${micState}`} aria-pressed={micState !== 'off' && micState !== 'error'} onClick={toggleMic} disabled={!micSupported()} title={micSupported() ? 'Voice commands (M)' : 'Voice commands are not supported in this browser'} data-testid="mic">
              🎙 <span className="mic-label">{micSupported() ? micLabel[micState] : 'No mic support'}</span>
            </button>
          </div>
        </footer>
      )}

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} update={update} kokoroVoices={kokoroVoices} kokoroOnline={kokoroOnline} browserVoices={browserVoices}
        charsUsed={player.charsUsed} cachedSentences={cached} onPreview={preview}
        onClearCache={async () => { await audioCache.clear(); setCached(0); show('Saved audio cleared.', 'info'); }}
        onRecheckServer={() => checkServer().then((ok) => show(ok ? 'Connected to the Murph voice server.' : 'Still not reachable.', ok ? 'success' : 'error'))} />
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
