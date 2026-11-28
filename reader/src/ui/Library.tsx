import { useRef, useState } from 'react';
import { ACCEPT } from '../parse';
import type { StoredDoc } from '../lib/types';

export function Library(props: {
  docs: StoredDoc[];
  progressById: Record<string, number>;
  busy: string | null;
  onFiles: (files: FileList | File[]) => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onCancelImport: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
    <main className="library" id="main">
      <section
        className={`dropzone${drag ? ' drag' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) props.onFiles(e.dataTransfer.files); }}
        aria-label="Open a document"
      >
        <h1>Murph Reader</h1>
        <p>Drop a PDF, Word (.docx), Markdown or text file here to have it read aloud.</p>
        <button className="primary" onClick={() => input.current?.click()} disabled={!!props.busy}>Choose a file</button>
        <input ref={input} type="file" accept={ACCEPT} hidden data-testid="file-input" onChange={(e) => { if (e.target.files?.length) props.onFiles(e.target.files); e.target.value = ''; }} />
        {props.busy && (
          <p className="busy" role="status">
            {props.busy} <button className="link" onClick={props.onCancelImport}>Cancel</button>
          </p>
        )}
      </section>
      <section aria-labelledby="recent-h">
        <h2 id="recent-h">Recent</h2>
        {props.docs.length === 0 ? <p className="muted">Nothing yet. Documents you open are kept on this device.</p> : (
          <ul className="doc-list">
            {props.docs.map((d) => (
              <li key={d.id}>
                <button className="doc-open" onClick={() => props.onOpen(d.id)}>
                  <span className="doc-title">{d.title}</span>
                  <span className="muted">{d.type.toUpperCase()} · {Math.round(props.progressById[d.id] ?? 0)}% read · opened {new Date(d.openedAt).toLocaleDateString()}</span>
                </button>
                <button className="icon-btn" aria-label={`Delete ${d.title}`} onClick={() => { if (confirm(`Delete “${d.title}” and its notes, highlights and reminders from this device?`)) props.onDelete(d.id); }}>🗑</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
