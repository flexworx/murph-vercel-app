import { useState } from 'react';
import type { Block, Highlight, HighlightColor, Note, Reminder } from '../lib/types';

export type PanelTab = 'contents' | 'notes' | 'highlights' | 'reminders' | 'summary';

export function Panel(props: {
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  onClose: () => void;
  headings: { block: Block; blockIndex: number; firstId: string | null }[];
  notes: Note[];
  highlights: Highlight[];
  reminders: Reminder[];
  summary: { text: string; busy: boolean; forTitle: string } | null;
  onJump: (sentenceId: string) => void;
  onEditNote: (n: Note, text: string) => void;
  onDeleteNote: (id: string) => void;
  onDeleteHighlight: (id: string) => void;
  onAddReminder: (r: { message: string; dueAt: number; linkToPosition: boolean }) => void;
  onDeleteReminder: (id: string) => void;
  onIcs: (r: Reminder) => void;
  onJumpReminder: (r: Reminder) => void;
  onExport: (format: 'md' | 'txt') => void;
  onSummarize: () => void;
  canSummarize: boolean;
}) {
  const tabs: [PanelTab, string][] = [['contents', 'Contents'], ['notes', `Notes (${props.notes.length})`], ['highlights', `Highlights (${props.highlights.length})`], ['reminders', 'Reminders'], ['summary', 'Summary']];
  return (
    <aside className="panel" aria-label="Side panel">
      <div className="panel-head">
        <div role="tablist" aria-label="Panel sections" className="tabs">
          {tabs.map(([t, label]) => (
            <button key={t} role="tab" aria-selected={props.tab === t} className={props.tab === t ? 'tab active' : 'tab'} onClick={() => props.setTab(t)}>{label}</button>
          ))}
        </div>
        <button className="icon-btn" aria-label="Close panel" onClick={props.onClose}>×</button>
      </div>
      <div className="panel-body" role="tabpanel">
        {props.tab === 'contents' && (props.headings.length ? (
          <ol className="toc">
            {props.headings.map((h, i) => (
              <li key={h.blockIndex} style={{ paddingLeft: `${(Math.max(1, h.block.level) - 1) * 12}px` }}>
                <button className="link" disabled={!h.firstId} onClick={() => h.firstId && props.onJump(h.firstId)}>{i + 1}. {h.block.text}{h.block.page ? <span className="muted"> · p. {h.block.page}</span> : null}</button>
              </li>
            ))}
          </ol>
        ) : <p className="muted">No headings found in this document.</p>)}

        {props.tab === 'notes' && (
          <>
            {props.notes.length === 0 && <p className="muted">Select text and choose “Note”, or say “Reader, add note …”.</p>}
            <ul className="items">{props.notes.map((n) => <NoteItem key={n.id} note={n} onJump={props.onJump} onSave={props.onEditNote} onDelete={props.onDeleteNote} />)}</ul>
            <ExportRow onExport={props.onExport} disabled={!props.notes.length && !props.highlights.length} />
          </>
        )}

        {props.tab === 'highlights' && (
          <>
            {props.highlights.length === 0 && <p className="muted">Select text and pick a colour, or say “Reader, highlight that”.</p>}
            <ul className="items">
              {props.highlights.map((h) => (
                <li key={h.id} className={`item hl-${h.color}`}>
                  <button className="link quote" onClick={() => props.onJump(h.sentenceId)}>“{h.quote}”</button>
                  <button className="icon-btn small" aria-label="Remove highlight" onClick={() => props.onDeleteHighlight(h.id)}>×</button>
                </li>
              ))}
            </ul>
            <ExportRow onExport={props.onExport} disabled={!props.notes.length && !props.highlights.length} />
          </>
        )}

        {props.tab === 'reminders' && <Reminders {...props} />}

        {props.tab === 'summary' && (
          <div>
            <p className="muted">A short summary of the current section, written by Qwen on your Murph server.</p>
            <button className="primary" disabled={!props.canSummarize || props.summary?.busy} onClick={props.onSummarize}>{props.summary?.busy ? 'Summarizing…' : 'Summarize this section'}</button>
            {!props.canSummarize && <p className="muted">Summaries need the Murph server.</p>}
            {props.summary && !props.summary.busy && <div className="summary"><h3>{props.summary.forTitle}</h3><p style={{ whiteSpace: 'pre-wrap' }}>{props.summary.text}</p></div>}
          </div>
        )}
      </div>
    </aside>
  );
}

function ExportRow({ onExport, disabled }: { onExport: (f: 'md' | 'txt') => void; disabled: boolean }) {
  return <div className="row"><span className="muted">Export notes and highlights:</span><button disabled={disabled} onClick={() => onExport('md')}>Markdown</button><button disabled={disabled} onClick={() => onExport('txt')}>Text</button></div>;
}

function NoteItem({ note, onJump, onSave, onDelete }: { note: Note; onJump: (id: string) => void; onSave: (n: Note, t: string) => void; onDelete: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.text);
  return (
    <li className="item note">
      <button className="link quote" onClick={() => onJump(note.sentenceId)}>“{note.quote.length > 140 ? note.quote.slice(0, 140) + '…' : note.quote}”</button>
      {editing ? (
        <>
          <label className="sr-only" htmlFor={`n-${note.id}`}>Note text</label>
          <textarea id={`n-${note.id}`} value={text} onChange={(e) => setText(e.target.value)} rows={3} autoFocus />
          <div className="row"><button className="primary" onClick={() => { onSave(note, text.trim()); setEditing(false); }}>Save</button><button onClick={() => { setText(note.text); setEditing(false); }}>Cancel</button></div>
        </>
      ) : (
        <>
          <p className="note-text">{note.text || <span className="muted">(empty note)</span>}</p>
          <div className="row"><button onClick={() => setEditing(true)}>Edit</button><button onClick={() => { if (confirm('Delete this note?')) onDelete(note.id); }}>Delete</button></div>
        </>
      )}
    </li>
  );
}

function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function Reminders(props: Parameters<typeof Panel>[0]) {
  const [message, setMessage] = useState('');
  const [when, setWhen] = useState(toLocalInput(Date.now() + 30 * 60_000));
  const [link, setLink] = useState(true);
  const upcoming = props.reminders.filter((r) => !r.fired).sort((a, b) => a.dueAt - b.dueAt);
  const past = props.reminders.filter((r) => r.fired).sort((a, b) => b.dueAt - a.dueAt).slice(0, 10);
  return (
    <div>
      <form className="reminder-form" onSubmit={(e) => {
        e.preventDefault();
        const dueAt = new Date(when).getTime();
        if (!(dueAt > Date.now())) { alert('Pick a time in the future.'); return; }
        props.onAddReminder({ message: message.trim() || 'Reminder from Murph Reader', dueAt, linkToPosition: link });
        setMessage('');
      }}>
        <label>Message<input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Finish chapter 3" /></label>
        <label>When<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required /></label>
        <label className="check"><input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} /> Link to my current place in this document</label>
        <button className="primary" type="submit">Add reminder</button>
      </form>
      <p className="muted small">Reminders pop up while the app is open. To be reminded when it's closed, add the reminder to your calendar with “.ics”.</p>
      <ul className="items">
        {upcoming.map((r) => (
          <li key={r.id} className="item">
            <div><strong>{new Date(r.dueAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</strong> {r.message}</div>
            <div className="row">
              {r.sentenceId && <button onClick={() => props.onJumpReminder(r)}>Go to place</button>}
              <button onClick={() => props.onIcs(r)}>.ics</button>
              <button onClick={() => props.onDeleteReminder(r.id)}>Delete</button>
            </div>
          </li>
        ))}
        {past.length > 0 && <li className="muted small">Earlier</li>}
        {past.map((r) => <li key={r.id} className="item muted">{new Date(r.dueAt).toLocaleString()} {r.message} <button className="icon-btn small" aria-label="Delete reminder" onClick={() => props.onDeleteReminder(r.id)}>×</button></li>)}
      </ul>
    </div>
  );
}

export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink'];
