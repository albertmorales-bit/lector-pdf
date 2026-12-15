// Mi vocabulario: las palabras que guardas al traducir, con su frase del libro,
// y un repaso con tarjetas (la palabra → piensas → ves la traducción → ¿la sabías?).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listVocab, removeVocab, updateVocab } from '../lib/db';
import { leerEnVozAlta, vozDisponible } from '../lib/voz';
import { Icon } from './Icon';
import { dueEntries, dueLabel, MAX_BOX, review, splitAround, vocabToCsv, type VocabEntry } from '../lib/vocab';

interface Props {
  /** Cambia cada vez que se guarda una palabra, para volver a leer la lista. */
  version: number;
  bookId: string;
  bookTitle: string;
  visible: boolean;
  onGo: (page: number) => void;
}

type Filter = 'libro' | 'todos';

interface Session {
  queue: string[];
  index: number;
  revealed: boolean;
  /** Palabras que has fallado al menos una vez en este repaso. */
  missed: string[];
  total: number;
}

function Sentence({ text, word }: { text: string; word: string }) {
  if (!text) return null;
  const p = splitAround(text, word);
  return (
    <p className="vocab-ctx" lang="en">
      {p.before}
      {p.match && <mark>{p.match}</mark>}
      {p.after}
    </p>
  );
}

export function VocabPanel({ version, bookId, bookTitle, visible, onGo }: Props) {
  const [list, setList] = useState<VocabEntry[] | null>(null);
  const [filter, setFilter] = useState<Filter>('libro');
  const [q, setQ] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);
  const revealRef = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(() => {
    listVocab()
      .then((l) => {
        setList(l);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    if (visible) refresh();
  }, [visible, version, refresh]);

  // Si en este libro aún no hay palabras pero sí en otros, se enseñan todas.
  const mine = useMemo(() => (list ?? []).filter((e) => e.bookId === bookId), [list, bookId]);
  const effective: Filter = filter === 'libro' && mine.length === 0 && (list?.length ?? 0) > 0 ? 'todos' : filter;
  const base = effective === 'libro' ? mine : (list ?? []);
  const shown = useMemo(() => {
    const t = q.trim().toLocaleLowerCase('es');
    const l = t ? base.filter((e) => e.word.toLocaleLowerCase('en').includes(t) || e.translation.toLocaleLowerCase('es').includes(t)) : base;
    return [...l].sort((a, b) => b.createdAt - a.createdAt);
  }, [base, q]);
  const due = useMemo(() => dueEntries(base), [base]);

  const start = (entries: VocabEntry[]) => {
    if (!entries.length) return;
    setSession({ queue: entries.map((e) => e.id), index: 0, revealed: false, missed: [], total: entries.length });
  };

  useEffect(() => {
    if (session && !session.revealed) revealRef.current?.focus();
  }, [session]);

  const byId = useMemo(() => new Map((list ?? []).map((e) => [e.id, e])), [list]);
  const current = session ? byId.get(session.queue[session.index]) : undefined;

  const answer = (knew: boolean) => {
    if (!session || !current) return;
    const next = review(current, knew);
    updateVocab(current.id, next).catch(() => setFailed(true));
    setList((l) => (l ?? []).map((e) => (e.id === current.id ? { ...e, ...next } : e)));
    setSession((s) => {
      if (!s) return s;
      // Si no la sabías, vuelve a salir al final de este mismo repaso.
      const queue = knew ? s.queue : [...s.queue, current.id];
      const missed = knew || s.missed.includes(current.id) ? s.missed : [...s.missed, current.id];
      return { ...s, queue, index: s.index + 1, revealed: false, missed };
    });
  };

  const remove = (e: VocabEntry) => {
    if (!window.confirm(`¿Quitar «${e.word}» de tu vocabulario?`)) return;
    removeVocab(e.id).catch(() => setFailed(true));
    setList((l) => (l ?? []).filter((x) => x.id !== e.id));
  };

  const downloadCsv = () => {
    const blob = new Blob([vocabToCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = effective === 'libro' ? `vocabulario - ${bookTitle.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60).trim()}.csv` : 'vocabulario - todos los libros.csv';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (failed && !list) return <p className="notice">No se ha podido leer tu vocabulario.</p>;
  if (!list) return <p className="muted">Cargando…</p>;

  // --- Repaso ---
  if (session) {
    const finished = session.index >= session.queue.length || !current;
    return (
      <div className="vocab">
        <div className="vocab-review-head">
          <span className="muted">{finished ? 'Repaso terminado' : `Tarjeta ${Math.min(session.index + 1, session.queue.length)} de ${session.queue.length}`}</span>
          <button className="link-btn" onClick={() => setSession(null)}>
            {finished ? 'Volver a la lista' : 'Salir del repaso'}
          </button>
        </div>
        {finished ? (
          <div className="vocab-card is-done">
            <p className="vocab-big">¡Hecho!</p>
            <p>
              {session.total} palabra{session.total === 1 ? '' : 's'} repasada{session.total === 1 ? '' : 's'}. Acertadas a la primera: {session.total - session.missed.length}
              {session.missed.length ? ` · para reforzar: ${session.missed.length}` : ''}.
            </p>
            <p className="muted">Las que sabes vuelven más tarde (mañana, en 3 días, en una semana…); las que no, mañana mismo.</p>
          </div>
        ) : (
          <div className="vocab-card">
            <p className="vocab-big" lang="en">
              {current.word}
              <Oir palabra={current.word} />
            </p>
            <Sentence text={current.context} word={current.word} />
            {!session.revealed ? (
              <button ref={revealRef} className="btn btn-ink vocab-reveal" onClick={() => setSession((s) => (s ? { ...s, revealed: true } : s))}>
                Ver la traducción
              </button>
            ) : (
              <>
                <p className="vocab-trans" lang="es">
                  {current.translation}
                </p>
                {current.notes.length > 0 && (
                  <ul className="vocab-notes">
                    {current.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
                <div className="vocab-answer">
                  <button className="btn" onClick={() => answer(false)} autoFocus>
                    No la sabía
                  </button>
                  <button className="btn btn-ink" onClick={() => answer(true)}>
                    La sabía
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  // --- Lista ---
  return (
    <div className="vocab">
      {list.length === 0 ? (
        <div className="vocab-empty">
          <p>
            <strong>Aún no has guardado palabras.</strong>
          </p>
          <p className="muted">Haz doble clic en una palabra del libro y pulsa «A mi vocabulario». Aquí podrás repasarlas con tarjetas.</p>
        </div>
      ) : (
        <>
          <div className="vocab-top">
            <button className="btn btn-ink" onClick={() => start(due)} disabled={!due.length}>
              {due.length ? `Repasar (${due.length})` : 'Nada que repasar hoy'}
            </button>
            {!due.length && base.length > 0 && (
              <button className="link-btn" onClick={() => start([...base].sort(() => Math.random() - 0.5).slice(0, 20))}>
                Repasar igualmente
              </button>
            )}
          </div>
          <div className="vocab-filters">
            <div className="vocab-seg" role="radiogroup" aria-label="Qué palabras ver">
              {(['libro', 'todos'] as Filter[]).map((f) => (
                <button
                  key={f}
                  role="radio"
                  aria-checked={effective === f}
                  className={'ask-mode-btn' + (effective === f ? ' is-on' : '')}
                  onClick={() => setFilter(f)}
                  disabled={f === 'libro' && mine.length === 0}
                >
                  {f === 'libro' ? `Este libro (${mine.length})` : `Todos (${list.length})`}
                </button>
              ))}
            </div>
            <input className="tr-select vocab-search" type="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en tu vocabulario" />
          </div>
          {shown.length === 0 ? (
            <p className="muted">Ninguna palabra coincide.</p>
          ) : (
            <ul className="vocab-list">
              {shown.map((e) => (
                <li key={e.id} className="vocab-row">
                  <div className="vocab-row-main">
                    <span className="vocab-word" lang="en">
                      {e.word}
                    </span>
                    <Oir palabra={e.word} />
                    <span className="vocab-row-trans">{e.translation}</span>
                    <Sentence text={e.context} word={e.word} />
                    <span className="vocab-meta muted">
                      <span className="vocab-level" title={`Nivel ${e.box} de ${MAX_BOX}`} aria-label={`Nivel ${e.box} de ${MAX_BOX}`}>
                        {Array.from({ length: MAX_BOX }, (_, i) => (
                          <i key={i} className={i < e.box ? 'on' : ''} />
                        ))}
                      </span>
                      {dueLabel(e.dueAt)}
                      {' · '}
                      {e.bookId === bookId && e.page !== null ? (
                        <button className="link-btn" onClick={() => onGo(e.page as number)}>
                          p. {e.page + 1}
                        </button>
                      ) : (
                        <span>{e.bookTitle || 'otro libro'}</span>
                      )}
                    </span>
                  </div>
                  <button className="icon-btn small vocab-del" onClick={() => remove(e)} aria-label={`Quitar ${e.word}`} title="Quitar de tu vocabulario">
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <footer className="notebook-foot muted">
            <span>
              {shown.length} palabra{shown.length === 1 ? '' : 's'}
            </span>
            <button className="link-btn" onClick={downloadCsv} title="Para abrirlo en Excel o importarlo en Anki">
              Descargar (.csv)
            </button>
          </footer>
        </>
      )}
      {failed && <p className="notice">No se ha podido guardar el último cambio.</p>}
    </div>
  );
}

/** Botón para oír cómo se pronuncia una palabra (voz del navegador, en inglés). */
function Oir({ palabra }: { palabra: string }) {
  if (!vozDisponible()) return null;
  return (
    <button className="icon-btn vocab-oir" onClick={() => void leerEnVozAlta(palabra, 'en')} aria-label={`Oír «${palabra}»`} title="Oír la pronunciación">
      <Icon name="speaker" size={16} />
    </button>
  );
}
