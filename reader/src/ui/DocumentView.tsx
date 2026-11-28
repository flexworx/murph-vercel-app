// The reading view: blocks of text, every sentence clickable. Only the block holding the current sentence
// re-renders as reading moves, so very long documents stay smooth.
import { memo, useEffect, useMemo, useRef } from 'react';
import type { Block, HighlightColor, Segmented, Sentence } from '../lib/types';

export interface SentenceMarks { highlight?: HighlightColor; note?: boolean; hit?: boolean }

interface BlockProps {
  block: Block;
  index: number;
  sentences: Sentence[];
  activeId: string | null;
  word: { charIndex: number; length: number } | null;
  marks: Record<string, SentenceMarks> | null;
  onSentence: (id: string) => void;
}

const BlockView = memo(function BlockView({ block, index, sentences, activeId, word, marks, onSentence }: BlockProps) {
  const children = sentences.map((s) => {
    const m = marks?.[s.id];
    const cls = ['s', s.id === activeId ? 'current' : '', m?.highlight ? `hl-${m.highlight}` : '', m?.note ? 'has-note' : '', m?.hit ? 'hit' : ''].filter(Boolean).join(' ');
    let content: React.ReactNode = s.text;
    if (s.id === activeId && word && word.charIndex < s.text.length) {
      const a = s.text.slice(0, word.charIndex), w = s.text.slice(word.charIndex, word.charIndex + word.length), b = s.text.slice(word.charIndex + word.length);
      content = <>{a}<mark className="word">{w}</mark>{b}</>;
    }
    return (
      <span key={s.id} data-sid={s.id} className={cls} onClick={(e) => { if (!window.getSelection()?.toString()) { e.stopPropagation(); onSentence(s.id); } }}>
        {content}{' '}
      </span>
    );
  });
  if (block.kind === 'heading') {
    const Tag = `h${Math.min(6, Math.max(2, block.level + 1))}` as 'h2';
    return <Tag id={`blk-${index}`} className="doc-heading">{children}</Tag>;
  }
  return <p id={`blk-${index}`} data-page={block.page}>{children}</p>;
});

export function DocumentView(props: {
  title: string;
  seg: Segmented;
  activeId: string | null;
  word: { charIndex: number; length: number } | null;
  marks: Record<string, SentenceMarks>;
  autoScroll: boolean;
  onSentence: (id: string) => void;
  onSelectionChange: (sel: { startId: string; endId: string; text: string } | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastManualScroll = useRef(0);
  const programmaticUntil = useRef(0);
  const byIdIndex = useRef(new Map<string, number>());
  useEffect(() => {
    byIdIndex.current = new Map(props.seg.sentences.map((s) => [s.id, s.index]));
  }, [props.seg]);

  // Follow the current sentence, unless the reader scrolled away in the last few seconds.
  useEffect(() => {
    if (!props.autoScroll || !props.activeId) return;
    if (Date.now() - lastManualScroll.current < 5000) return;
    const el = ref.current?.querySelector(`[data-sid="${props.activeId}"]`);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 90 || r.bottom > window.innerHeight - 170) {
        programmaticUntil.current = Date.now() + 1200; // our own smooth scroll isn't the reader scrolling
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, [props.activeId, props.autoScroll]);

  useEffect(() => {
    const mark = () => { lastManualScroll.current = Date.now(); };
    // Any scroll we didn't start ourselves (wheel, touch, scrollbar, Page Down…) counts as the reader scrolling.
    const onScroll = () => { if (Date.now() > programmaticUntil.current) mark(); };
    window.addEventListener('wheel', mark, { passive: true });
    window.addEventListener('touchmove', mark, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    const onSel = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !ref.current) return props.onSelectionChange(null);
      const a = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest('[data-sid]');
      const f = (sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement)?.closest('[data-sid]');
      if (!a || !f || !ref.current.contains(a) || !ref.current.contains(f)) return props.onSelectionChange(null);
      let s = a.getAttribute('data-sid')!, e = f.getAttribute('data-sid')!;
      if ((byIdIndex.current.get(s) ?? 0) > (byIdIndex.current.get(e) ?? 0)) [s, e] = [e, s];
      props.onSelectionChange({ startId: s, endId: e, text: sel.toString().trim().slice(0, 1000) });
    };
    document.addEventListener('selectionchange', onSel);
    return () => { window.removeEventListener('wheel', mark); window.removeEventListener('touchmove', mark); window.removeEventListener('scroll', onScroll); document.removeEventListener('selectionchange', onSel); };
  }, [props.onSelectionChange]); // eslint-disable-line react-hooks/exhaustive-deps

  // Precomputed once per document / marks change, so each re-render is cheap and memoized blocks stay equal.
  const blockSentences = useMemo(() => {
    const byId = new Map(props.seg.sentences.map((s) => [s.id, s]));
    return props.seg.byBlock.map((ids) => ids.map((id) => byId.get(id)!));
  }, [props.seg]);
  const blockMarks = useMemo(() => props.seg.byBlock.map((ids) => {
    let m: Record<string, SentenceMarks> | null = null;
    for (const id of ids) if (props.marks[id]) (m ??= {})[id] = props.marks[id];
    return m;
  }), [props.seg, props.marks]);

  const activeBlock = props.activeId ? Number(/^b(\d+)s/.exec(props.activeId)?.[1]) : -1;
  return (
    <article className="document" ref={ref} aria-label={props.title} lang="en">
      {props.seg.blocks.map((b, bi) => {
        if (!blockSentences[bi].length) return null;
        return (
          <BlockView key={bi} block={b} index={bi} sentences={blockSentences[bi]} activeId={bi === activeBlock ? props.activeId : null}
            word={bi === activeBlock ? props.word : null} marks={blockMarks[bi]} onSentence={props.onSentence} />
        );
      })}
    </article>
  );
}
