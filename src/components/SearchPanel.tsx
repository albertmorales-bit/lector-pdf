// Buscador dentro del libro: recorre las páginas poco a poco (sin congelar la pantalla)
// y muestra cada coincidencia con su contexto y número de página.
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pageTextItems } from '../lib/pdf';
import { buildIndex, findMatches, normalizeQuery, snippet, type TextIndex } from '../lib/textSearch';
import { Icon } from './Icon';

export interface SearchResult {
  page: number;
  indexInPage: number;
  before: string;
  match: string;
  after: string;
}

interface Props {
  doc: PDFDocumentProxy;
  /** Caché de textos ya indexados, compartida mientras el libro esté abierto. */
  cache: Map<number, TextIndex>;
  onQuery: (normalized: string) => void;
  onSelect: (result: SearchResult) => void;
  onClose: () => void;
  /** La pestaña está visible: al activarse, el cursor va al cuadro de búsqueda. */
  visible: boolean;
}

const MAX_RESULTS = 1000;

export function SearchPanel({ doc, cache, onQuery, onSelect, onClose, visible }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [progress, setProgress] = useState(1);
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!visible) return;
    input.current?.focus();
    input.current?.select();
  }, [visible]);

  useEffect(() => {
    const q = normalizeQuery(text);
    const job = { cancelled: false };
    setResults([]);
    setActive(-1);
    if (q.length < 2) {
      onQuery('');
      setProgress(1);
      return;
    }
    const timer = window.setTimeout(async () => {
      onQuery(q);
      const found: SearchResult[] = [];
      const n = doc.numPages;
      let lastFlush = performance.now();
      for (let p = 0; p < n && found.length < MAX_RESULTS; p++) {
        if (job.cancelled) return;
        let idx = cache.get(p);
        if (!idx) {
          try {
            idx = buildIndex(await pageTextItems(doc, p));
          } catch {
            idx = buildIndex([]);
          }
          cache.set(p, idx);
        }
        findMatches(idx, q, MAX_RESULTS - found.length).forEach(([s, e], i) => {
          found.push({ page: p, indexInPage: i, ...snippet(idx, s, e) });
        });
        if (performance.now() - lastFlush > 120 || p === n - 1) {
          if (job.cancelled) return;
          setResults(found.slice());
          setProgress((p + 1) / n);
          lastFlush = performance.now();
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (!job.cancelled) {
        setResults(found.slice());
        setProgress(1);
      }
    }, 220);
    return () => {
      job.cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, doc, cache, onQuery]);

  const choose = (i: number) => {
    if (!results.length) return;
    const k = ((i % results.length) + results.length) % results.length;
    setActive(k);
    onSelect(results[k]);
    listRef.current?.querySelector(`[data-i="${k}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      choose(e.shiftKey ? active - 1 : active + 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const searching = progress < 1;
  const q = normalizeQuery(text);

  return (
    <div className="search-panel">
      <div className="search-box">
        <Icon name="search" size={16} />
        <input
          ref={input}
          type="search"
          placeholder="Palabra o frase"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          aria-label="Texto a buscar"
          spellCheck={false}
        />
        <button className="icon-btn small" onClick={() => choose(active - 1)} disabled={!results.length} aria-label="Anterior" title="Anterior (Mayús + Intro)">
          <Icon name="up" size={16} />
        </button>
        <button className="icon-btn small" onClick={() => choose(active + 1)} disabled={!results.length} aria-label="Siguiente" title="Siguiente (Intro)">
          <Icon name="down" size={16} />
        </button>
      </div>
      <p className="search-status muted" aria-live="polite">
        {q.length < 2
          ? 'Escribe al menos 2 letras. No distingue mayúsculas ni tildes.'
          : results.length === 0 && !searching
            ? 'Sin resultados.'
            : `${active >= 0 ? active + 1 + ' de ' : ''}${results.length}${results.length >= MAX_RESULTS ? '+' : ''} resultado${results.length === 1 ? '' : 's'}${searching ? ` · buscando ${Math.round(progress * 100)} %` : ''}`}
      </p>
      {searching && <div className="search-progress" style={{ transform: `scaleX(${progress})` }} />}
      <ol className="search-results" ref={listRef}>
        {results.map((r, i) => (
          <li key={i} data-i={i}>
            <button className={'search-hit' + (i === active ? ' is-active' : '')} onClick={() => choose(i)}>
              <span className="search-page">p. {r.page + 1}</span>
              <span className="search-snippet">
                {r.before}
                <mark>{r.match}</mark>
                {r.after}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
