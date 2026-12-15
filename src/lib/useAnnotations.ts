// Estado de las anotaciones de un libro (subrayados, notas y cuaderno) con guardado
// automático: cada cambio se ve al instante y se escribe en el navegador poco después.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clampNote, unirCuadernos, type Highlight, type StickyNote } from './annotations';
import {
  loadAnnotations,
  loadChapterNotebooks,
  loadNotebook,
  putHighlight,
  putNote,
  removeHighlight,
  removeNote,
  saveChapterNotebook,
  saveNotebook,
} from './db';

const NOTE_SAVE_DELAY = 400;
const NOTEBOOK_SAVE_DELAY = 600;

/** Clave del cuaderno general del libro (las de capítulo llevan «|» y no chocan). */
export const GENERAL_NOTEBOOK = 'general';

export interface NotebookEntry {
  content: string;
  title: string;
  /** Página de inicio del capítulo (índice 0); -1 en el general. */
  from: number;
}

export interface NotebookMeta {
  title: string;
  from: number;
}

function groupByPage<T extends { page: number }>(items: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const it of items) {
    const list = m.get(it.page);
    if (list) list.push(it);
    else m.set(it.page, [it]);
  }
  return m;
}

export function useAnnotations(bookId: string, onError: (msg: string) => void) {
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<StickyNote[]>([]);
  const [notebooks, setNotebooks] = useState<Record<string, NotebookEntry>>({});
  const [notebookSaved, setNotebookSaved] = useState(true);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const noteTimers = useRef(new Map<string, number>());
  const notebookTimers = useRef(new Map<string, number>());
  const notebookValues = useRef<Record<string, NotebookEntry>>({});
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const fail = useCallback(() => errorRef.current('No se ha podido guardar el último cambio en el navegador.'), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadAnnotations(bookId), loadNotebook(bookId), loadChapterNotebooks(bookId)])
      .then(([a, nb, chapters]) => {
        if (cancelled) return;
        setHighlights(a.highlights);
        setNotes(a.notes.map((n) => clampNote(n)));
        const unido = unirCuadernos(nb, chapters);
        const all: Record<string, NotebookEntry> = { [GENERAL_NOTEBOOK]: { content: unido, title: '', from: -1 } };
        setNotebooks(all);
        notebookValues.current = all;
        // Primero se guarda el cuaderno unido y solo después se borran los de capítulo.
        if (chapters.length)
          saveNotebook(bookId, unido)
            .then(() => Promise.all(chapters.map((c) => saveChapterNotebook({ bookId, key: c.key, title: c.title, from: c.from, content: '' }))))
            .catch(fail);
      })
      .catch(() => errorRef.current('No se han podido cargar tus anotaciones.'));
    return () => {
      cancelled = true;
    };
  }, [bookId, fail]);

  const saveEntry = useCallback(
    (key: string, e: NotebookEntry) =>
      key === GENERAL_NOTEBOOK ? saveNotebook(bookId, e.content) : saveChapterNotebook({ bookId, key, title: e.title, from: e.from, content: e.content }),
    [bookId],
  );

  // Guarda lo pendiente al salir del libro o cerrar la pestaña.
  const flush = useCallback(() => {
    for (const [id, t] of noteTimers.current) {
      window.clearTimeout(t);
      const n = notesRef.current.find((x) => x.id === id);
      if (n) putNote(n).catch(() => {});
    }
    noteTimers.current.clear();
    for (const [key, t] of notebookTimers.current) {
      window.clearTimeout(t);
      const e = notebookValues.current[key];
      if (e) saveEntry(key, e).catch(() => {});
    }
    notebookTimers.current.clear();
  }, [saveEntry]);

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  // --- Subrayados ---
  const addHighlights = useCallback(
    (items: Highlight[]) => {
      if (!items.length) return;
      setHighlights((prev) => [...prev, ...items]);
      Promise.all(items.map(putHighlight)).catch(fail);
    },
    [fail],
  );

  const recolorHighlight = useCallback(
    (id: string, color: Highlight['color']) => {
      setHighlights((prev) =>
        prev.map((h) => {
          if (h.id !== id) return h;
          const next = { ...h, color };
          putHighlight(next).catch(fail);
          return next;
        }),
      );
    },
    [fail],
  );

  const deleteHighlight = useCallback(
    (id: string) => {
      setHighlights((prev) => prev.filter((h) => h.id !== id));
      removeHighlight(id).catch(fail);
    },
    [fail],
  );

  // --- Notas adhesivas ---
  const addNote = useCallback(
    (n: StickyNote) => {
      setNotes((prev) => [...prev, n]);
      putNote(n).catch(fail);
    },
    [fail],
  );

  const updateNote = useCallback(
    (id: string, patch: Partial<StickyNote>) => {
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== id) return n;
          const next = clampNote({ ...n, ...patch, updatedAt: Date.now() });
          const timers = noteTimers.current;
          window.clearTimeout(timers.get(id));
          timers.set(
            id,
            window.setTimeout(() => {
              timers.delete(id);
              putNote(next).catch(fail);
            }, NOTE_SAVE_DELAY),
          );
          return next;
        }),
      );
    },
    [fail],
  );

  const deleteNote = useCallback(
    (id: string) => {
      window.clearTimeout(noteTimers.current.get(id));
      noteTimers.current.delete(id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
      removeNote(id).catch(fail);
    },
    [fail],
  );

  // --- Cuaderno: uno por libro (clave GENERAL_NOTEBOOK) ---
  const setNotebook = useCallback(
    (key: string, value: string, meta?: NotebookMeta) => {
      const prev = notebookValues.current[key];
      const entry: NotebookEntry = {
        content: value,
        title: meta?.title ?? prev?.title ?? '',
        from: meta?.from ?? prev?.from ?? (key === GENERAL_NOTEBOOK ? -1 : 0),
      };
      notebookValues.current = { ...notebookValues.current, [key]: entry };
      setNotebooks(notebookValues.current);
      setNotebookSaved(false);
      const timers = notebookTimers.current;
      window.clearTimeout(timers.get(key));
      timers.set(
        key,
        window.setTimeout(() => {
          timers.delete(key);
          saveEntry(key, notebookValues.current[key] ?? entry)
            .then(() => {
              if (timers.size === 0) setNotebookSaved(true);
            })
            .catch(fail);
        }, NOTEBOOK_SAVE_DELAY),
      );
    },
    [saveEntry, fail],
  );

  const appendToNotebook = useCallback(
    (key: string, block: string, meta?: NotebookMeta) => {
      const cur = notebookValues.current[key]?.content ?? '';
      const sep = cur.trim() ? (cur.endsWith('\n\n') ? '' : cur.endsWith('\n') ? '\n' : '\n\n') : '';
      setNotebook(key, cur + sep + block.trim() + '\n\n', meta);
    },
    [setNotebook],
  );

  const highlightsByPage = useMemo(() => groupByPage(highlights), [highlights]);
  const notesByPage = useMemo(() => groupByPage(notes), [notes]);

  return {
    highlights,
    notes,
    notebooks,
    notebookSaved,
    highlightsByPage,
    notesByPage,
    addHighlights,
    recolorHighlight,
    deleteHighlight,
    addNote,
    updateNote,
    deleteNote,
    setNotebook,
    appendToNotebook,
  };
}
