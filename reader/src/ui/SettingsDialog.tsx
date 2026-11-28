import { useEffect, useRef } from 'react';
import type { KokoroVoice } from '../lib/api';
import type { Settings } from './settings';

export function SettingsDialog(props: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  kokoroVoices: KokoroVoice[];
  kokoroOnline: boolean;
  browserVoices: SpeechSynthesisVoice[];
  charsUsed: number;
  cachedSentences: number;
  onPreview: () => void;
  onClearCache: () => void;
  onRecheckServer: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) d.showModal();
    if (!props.open && d.open) d.close();
  }, [props.open]);
  const s = props.settings;
  const langs = [...new Set(props.kokoroVoices.map((v) => v.lang))];
  return (
    <dialog ref={ref} className="settings" onClose={props.onClose} aria-labelledby="settings-h">
      <form method="dialog" className="settings-form" onSubmit={(e) => e.preventDefault()}>
        <div className="panel-head"><h2 id="settings-h">Settings</h2><button className="icon-btn" aria-label="Close settings" onClick={props.onClose}>×</button></div>

        <fieldset>
          <legend>Voice</legend>
          <label className="check"><input type="radio" name="engine" checked={s.engine === 'kokoro'} disabled={!props.kokoroOnline} onChange={() => props.update({ engine: 'kokoro' })} /> Murph voices (natural, free, from your server){!props.kokoroOnline && ' · offline'}</label>
          <label className="check"><input type="radio" name="engine" checked={s.engine === 'browser'} onChange={() => props.update({ engine: 'browser' })} /> This device's voices (works offline)</label>
          {!props.kokoroOnline && <button type="button" className="link" onClick={props.onRecheckServer}>Check the Murph server again</button>}
          {s.engine === 'kokoro' ? (
            <label>Voice
              <select value={s.kokoroVoice} onChange={(e) => props.update({ kokoroVoice: e.target.value })}>
                {langs.map((l) => <optgroup key={l} label={l}>{props.kokoroVoices.filter((v) => v.lang === l).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</optgroup>)}
              </select>
            </label>
          ) : (
            <>
              <label>Voice
                <select value={s.browserVoice} onChange={(e) => props.update({ browserVoice: e.target.value })}>
                  <option value="">Default</option>
                  {props.browserVoices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
                </select>
              </label>
              <label>Pitch {s.pitch.toFixed(1)}<input type="range" min={0.5} max={2} step={0.1} value={s.pitch} onChange={(e) => props.update({ pitch: Number(e.target.value) })} /></label>
              <label>Volume {Math.round(s.volume * 100)}%<input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => props.update({ volume: Number(e.target.value) })} /></label>
            </>
          )}
          <button type="button" onClick={props.onPreview}>▶ Preview voice</button>
        </fieldset>

        <fieldset>
          <legend>Reading</legend>
          <label>Text size {s.fontSize}px<input type="range" min={14} max={34} step={1} value={s.fontSize} onChange={(e) => props.update({ fontSize: Number(e.target.value) })} /></label>
          <label>Line spacing {s.lineHeight.toFixed(1)}<input type="range" min={1.2} max={2.4} step={0.1} value={s.lineHeight} onChange={(e) => props.update({ lineHeight: Number(e.target.value) })} /></label>
          <div className="row" role="radiogroup" aria-label="Theme">
            {(['light', 'sepia', 'dark'] as const).map((t) => <label key={t} className="check"><input type="radio" name="theme" checked={s.theme === t} onChange={() => props.update({ theme: t })} /> {t[0].toUpperCase() + t.slice(1)}</label>)}
          </div>
          <label className="check"><input type="checkbox" checked={s.autoScroll} onChange={(e) => props.update({ autoScroll: e.target.checked })} /> Scroll to follow the voice</label>
        </fieldset>

        <fieldset>
          <legend>Voice commands</legend>
          <label className="check"><input type="radio" name="wake" checked={s.wakeWord === 'whilePlaying'} onChange={() => props.update({ wakeWord: 'whilePlaying' })} /> Say “Reader …” first only while it's reading (recommended)</label>
          <label className="check"><input type="radio" name="wake" checked={s.wakeWord === 'always'} onChange={() => props.update({ wakeWord: 'always' })} /> Always say “Reader …” first</label>
          <label className="check"><input type="checkbox" checked={s.useQwen} onChange={(e) => props.update({ useQwen: e.target.checked })} /> Let Qwen understand looser phrasing</label>
        </fieldset>

        <fieldset>
          <legend>This session</legend>
          <p>Characters spoken by Murph voices: <strong>{props.charsUsed.toLocaleString()}</strong> (free: no per-minute charges)</p>
          <p>Saved audio: {props.cachedSentences.toLocaleString()} sentences <button type="button" onClick={props.onClearCache}>Clear</button></p>
        </fieldset>
      </form>
    </dialog>
  );
}
