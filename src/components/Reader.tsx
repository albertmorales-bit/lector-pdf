// Pantalla de lectura: barra superior mínima, visor, herramientas (cursor, subrayador, nota),
// índice, panel lateral (cuaderno, traductor, vocabulario, búsqueda), traducción rápida,
// asistente de IA, enfoque y atajos.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { getBook, getBookFile, updateBook, type BookRecord } from '../lib/db';
import { closePdf, loadAllPageSizes, loadOutline, openPdf, pageSize, pageTextItems, PdfOpenError, type OutlineEntry } from '../lib/pdf';
import type { PageSize, ReadingPosition } from '../lib/layout';
import { clampZoom, resolveZoom, stepZoom, type ZoomMode } from '../lib/zoom';
import { commandFor, isTypingTarget, type Command } from '../lib/shortcuts';
import { clearAll } from '../lib/highlights';
import { THEME_LABEL, type Theme } from '../lib/prefs';
import { buildIndex, type TextIndex } from '../lib/textSearch';
import {
  COLOR_LABEL,
  createNote,
  hitHighlight,
  highlightsOverlapping,
  HIGHLIGHT_COLORS,
  newId,
  normalizeRects,
  toMarkdown,
  type Highlight,
  type HighlightColor,
} from '../lib/annotations';
import { GENERAL_NOTEBOOK, useAnnotations, type NotebookMeta } from '../lib/useAnnotations';
import { contextAround, translateKind, type Domain } from '../lib/translate';
import { EXPLAIN_Q, chapterKey, chapterList, chapterRange } from '../lib/ask';
import { snapSelectionToWords } from '../lib/textSelection';
import { Viewer, type ActiveMatch, type ViewerHandle } from './Viewer';
import { OutlinePanel } from './OutlinePanel';
import { SearchPanel, type SearchResult } from './SearchPanel';
import { HelpDialog } from './HelpDialog';
import { SelectionMenu } from './SelectionMenu';
import { NotebookPanel, type NotebookHandle } from './NotebookPanel';
import { VocabPanel } from './VocabPanel';
import { addVocab } from '../lib/db';
import { newVocabEntry } from '../lib/vocab';
import type { TranslationResult } from '../lib/translate';
import { TranslatePanel, type TranslateRequest } from './TranslatePanel';
import { TranslatePopover } from './TranslatePopover';
import { AskDropdown, type AskHandle, type AskSeed } from './AskDropdown';
import { Icon } from './Icon';

interface Props {
  bookId: string;
  theme: Theme;
  onCycleTheme: () => void;
  onExit: () => void;
}

type Tool = 'cursor' | 'highlight' | 'eraser' | 'note';
type Tab = 'notas' | 'traducir' | 'vocab' | 'buscar';

const TABS: Array<{ id: Tab; label: string; icon: string; key: string }> = [
  { id: 'notas', label: 'Cuaderno', icon: 'notebook', key: 'C' },
  { id: 'traducir', label: 'Traducir', icon: 'translate', key: 'T' },
  { id: 'vocab', label: 'Mi vocabulario', icon: 'vocab', key: 'D' },
  { id: 'buscar', label: 'Buscar', icon: 'search', key: '/' },
];

/** Selección de texto pendiente de decidir qué hacer con ella. */
interface PendingSelection {
  x: number;
  y: number;
  /** Borde inferior del texto en pantalla. */
  bottom: number;
  text: string;
  page: number;
  rectsByPage: Map<number, Highlight['rects']>;
  /** Subrayado existente sobre el que se hizo clic (en vez de una selección nueva). */
  existing?: Highlight;
  /** Subrayados que ya hay debajo de una selección nueva (para poder quitarlos). */
  overlaps?: Highlight[];
}

const DOMAIN_KEY = 'lector-pdf:ambito';

function loadDomain(): Domain {
  try {
    const d = localStorage.getItem(DOMAIN_KEY);
    if (d === 'general' || d === 'finanzas' || d === 'tecnico' || d === 'academico' || d === 'narrativa') return d;
  } catch {
    /* sin almacenamiento */
  }
  return 'general';
}

export function Reader({ bookId, theme, onCycleTheme, onExit }: Props) {
  const [book, setBook] = useState<BookRecord | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('auto');
  const [customZoom, setCustomZoom] = useState(1);
  const [container, setContainer] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState(0);
  const [focus, setFocus] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outline, setOutline] = useState<OutlineEntry[] | null>(null);
  const [panel, setPanel] = useState<Tab | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<ActiveMatch | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pageInput, setPageInput] = useState('1');
  const [tool, setTool] = useState<Tool>('cursor');
  const [hlColor, setHlColor] = useState<HighlightColor>('amarillo');
  const [selection, setSelection] = useState<PendingSelection | null>(null);
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const [translateReq, setTranslateReq] = useState<TranslateRequest | null>(null);
  const [domain, setDomainState] = useState<Domain>(loadDomain);
  const [quickTr, setQuickTr] = useState<{ x: number; top: number; bottom: number; text: string; context: string; page: number | null } | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askSeed, setAskSeed] = useState<AskSeed | null>(null);
  const askRef = useRef<AskHandle>(null);
  const viewer = useRef<ViewerHandle>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const notebookRef = useRef<NotebookHandle>(null);
  const textCache = useRef(new Map<number, TextIndex>());
  const saveTimer = useRef(0);
  const pendingSave = useRef<Partial<BookRecord> | null>(null);
  const toastTimer = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const ann = useAnnotations(bookId, showToast);

  // --- Cuaderno por capítulo -------------------------------------------------
  // null = sigue al capítulo que lees; una clave = cuaderno elegido a mano.
  const [nbPinned, setNbPinned] = useState<string | null>(null);
  const chapters = useMemo(() => chapterList(outline, sizes.length), [outline, sizes.length]);
  /** Cuaderno al que va lo que se cita o guarda desde una página. */
  const notebookFor = useCallback(
    (p: number): { key: string; meta?: NotebookMeta } => {
      const r = chapterRange(outline, p, sizes.length);
      return r ? { key: chapterKey(r), meta: { title: r.title ?? '', from: r.from } } : { key: GENERAL_NOTEBOOK };
    },
    [outline, sizes.length],
  );
  const reading = notebookFor(page);
  const readingKey = reading.key === GENERAL_NOTEBOOK ? null : reading.key;
  const nbKey = nbPinned ?? reading.key;
  const nbOptions = useMemo(() => {
    const has = (k: string) => Boolean(ann.notebooks[k]?.content.trim());
    const list = [{ key: GENERAL_NOTEBOOK, label: 'General del libro', hasContent: has(GENERAL_NOTEBOOK) }];
    const known = new Set<string>();
    for (const c of chapters) {
      const k = chapterKey(c);
      known.add(k);
      list.push({ key: k, label: `p. ${c.from + 1} · ${c.title || 'Sin título'}`, hasContent: has(k) });
    }
    // Cuadernos guardados de capítulos que el índice ya no reconoce: no se pierden.
    for (const [k, e] of Object.entries(ann.notebooks))
      if (k !== GENERAL_NOTEBOOK && !known.has(k) && e.content.trim()) list.push({ key: k, label: `p. ${e.from + 1} · ${e.title || 'Sin título'}`, hasContent: true });
    return list;
  }, [chapters, ann.notebooks]);
  const nbHeading =
    nbKey === GENERAL_NOTEBOOK ? 'General del libro' : ann.notebooks[nbKey]?.title || chapters.find((c) => chapterKey(c) === nbKey)?.title || 'Capítulo';
  const nbMetaFor = (key: string): NotebookMeta | undefined => {
    if (key === GENERAL_NOTEBOOK) return undefined;
    const c = chapters.find((x) => chapterKey(x) === key);
    return c ? { title: c.title ?? '', from: c.from } : undefined;
  };
  const appendAt = useCallback(
    (p: number, block: string) => {
      const t = notebookFor(p);
      ann.appendToNotebook(t.key, block, t.meta);
      // Si tenías otro cuaderno elegido a mano, se muestra el que acaba de recibir el texto.
      // Si además es el capítulo que lees, vuelve a seguir la lectura.
      const readingNow = notebookFor(page).key;
      setNbPinned((pin) => (pin === null || t.key === readingNow ? null : t.key));
    },
    [ann, notebookFor, page],
  );

  // --- Carga del libro ---------------------------------------------------
  useEffect(() => {
    let loaded: PDFDocumentProxy | null = null;
    const signal = { cancelled: false };
    (async () => {
      try {
        const rec = await getBook(bookId);
        const blob = await getBookFile(bookId);
        if (!rec || !blob) throw new PdfOpenError('No encuentro este libro en la biblioteca. Puede que se haya borrado.', 'other');
        const d = await openPdf(await blob.arrayBuffer());
        if (signal.cancelled) {
          closePdf(d);
          return;
        }
        loaded = d;
        const first = await pageSize(d, 0);
        if (signal.cancelled) return;
        setBook(rec);
        setZoomMode(rec.zoomMode ?? 'auto');
        setCustomZoom(clampZoom(rec.zoom ?? 1));
        setSizes(Array.from({ length: d.numPages }, () => first));
        setDoc(d);
        document.title = rec.title + ' · Lector';
        updateBook(bookId, { lastOpenedAt: Date.now(), pageCount: d.numPages }).catch(() => {});
        loadAllPageSizes(d, first, setSizes, signal);
        loadOutline(d).then((o) => !signal.cancelled && setOutline(o));
      } catch (err) {
        if (!signal.cancelled) setError(err instanceof PdfOpenError ? err.message : 'No se ha podido abrir el libro.');
      }
    })();
    return () => {
      signal.cancelled = true;
      clearAll();
      closePdf(loaded);
      document.title = 'Lector';
    };
  }, [bookId]);

  // --- Zoom --------------------------------------------------------------
  // Página de referencia para los ajustes: el tamaño más repetido del libro
  // (así un par de láminas apaisadas no encogen todas las demás páginas).
  const refPage = useMemo(() => {
    const count = new Map<string, { size: PageSize; n: number }>();
    for (const s of sizes) {
      const key = `${Math.round(s.width)}x${Math.round(s.height)}`;
      const entry = count.get(key);
      if (entry) entry.n++;
      else count.set(key, { size: s, n: 1 });
    }
    let best: { size: PageSize; n: number } | undefined;
    for (const e of count.values()) if (!best || e.n > best.n) best = e;
    return best?.size;
  }, [sizes]);

  const zoom = useMemo(() => {
    if (container.width === 0) return clampZoom(customZoom);
    return resolveZoom(zoomMode, customZoom, refPage, container);
  }, [zoomMode, customZoom, refPage, container]);

  const setZoom = useCallback((z: number) => {
    setZoomMode('custom');
    setCustomZoom(clampZoom(z));
  }, []);

  const onWheelZoom = useCallback(
    (factor: number) => {
      setZoomMode('custom');
      setCustomZoom(clampZoom(zoom * factor));
    },
    [zoom],
  );

  // --- Guardado de posición y zoom (con retardo, y al salir) --------------
  const flushSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const changes = pendingSave.current;
    pendingSave.current = null;
    if (changes) updateBook(bookId, changes).catch(() => {});
  }, [bookId]);

  const scheduleSave = useCallback(
    (changes: Partial<BookRecord>) => {
      pendingSave.current = { ...pendingSave.current, ...changes };
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(flushSave, 700);
    },
    [flushSave],
  );

  useEffect(() => {
    if (!doc) return;
    scheduleSave({ zoomMode, zoom: customZoom });
  }, [doc, zoomMode, customZoom, scheduleSave]);

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flushSave();
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushSave);
      document.removeEventListener('visibilitychange', onHide);
      flushSave();
    };
  }, [flushSave]);

  const onPosition = useCallback(
    (pos: ReadingPosition, current: number) => {
      setPage(current);
      const n = sizes.length || 1;
      setProgress(Math.min(1, (pos.page + pos.fraction) / n));
      scheduleSave({ position: pos });
      setSelection(null); // el menú flotante no sigue al scroll: se cierra
      setQuickTr(null);
    },
    [sizes.length, scheduleSave],
  );

  useEffect(() => {
    if (document.activeElement !== pageInputRef.current) setPageInput(String(page + 1));
  }, [page]);

  const onResize = useCallback((s: { width: number; height: number }) => {
    setContainer((prev) => (prev.width === s.width && prev.height === s.height ? prev : s));
  }, []);

  // --- Navegación ---------------------------------------------------------
  const goTo = useCallback((p: number, fraction = 0) => {
    viewer.current?.goTo({ page: p, fraction });
    viewer.current?.element()?.focus({ preventScroll: true });
  }, []);

  const submitPage = () => {
    const n = parseInt(pageInput, 10);
    if (!Number.isFinite(n)) {
      setPageInput(String(page + 1));
      return;
    }
    const target = Math.min(sizes.length, Math.max(1, n));
    setPageInput(String(target));
    goTo(target - 1);
  };

  const onSelectResult = useCallback((r: SearchResult) => {
    setActive((prev) => ({ page: r.page, indexInPage: r.indexInPage, token: (prev?.token ?? 0) + 1 }));
    const pos = viewer.current?.getPosition();
    if (!pos || pos.page !== r.page) viewer.current?.goTo({ page: r.page, fraction: 0 });
  }, []);

  // --- Panel lateral -------------------------------------------------------
  const closePanel = useCallback(() => {
    setPanel(null);
    setQuery('');
    setActive(null);
    viewer.current?.element()?.focus({ preventScroll: true });
  }, []);

  const togglePanel = useCallback(
    (tab: Tab) => {
      if (panel === tab) closePanel();
      else {
        setPanel(tab);
        setFocus(false);
      }
    },
    [panel, closePanel],
  );

  useEffect(() => {
    if (panel === 'notas') requestAnimationFrame(() => notebookRef.current?.focusEnd());
  }, [panel]);

  const setDomain = useCallback((d: Domain) => {
    setDomainState(d);
    try {
      localStorage.setItem(DOMAIN_KEY, d);
    } catch {
      /* no se recordará */
    }
  }, []);

  // --- Selección de texto y clics sobre la página ---------------------------
  const pageElements = () => Array.from(viewer.current?.element()?.querySelectorAll<HTMLElement>('.page') ?? []);

  const pageOf = (el: Element | null): { index: number; box: DOMRect } | null => {
    const p = el?.closest<HTMLElement>('.page');
    if (!p) return null;
    return { index: Number(p.dataset.page) - 1, box: p.getBoundingClientRect() };
  };

  // Texto de la página tal como se ve, con un espacio entre trozos (si no, las líneas se pegan).
  const pageText = (index: number): string => {
    const layer = viewer.current?.element()?.querySelector(`.page[data-page="${index + 1}"] .textLayer`);
    if (!layer) return '';
    return Array.from(layer.querySelectorAll('span'), (s) => (s.children.length ? '' : (s.textContent ?? '')))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const makeHighlights = useCallback(
    (sel: Pick<PendingSelection, 'text' | 'rectsByPage'>, color: HighlightColor): Highlight[] => {
      const out: Highlight[] = [];
      for (const [p, rects] of sel.rectsByPage) {
        if (!rects.length) continue;
        out.push({ id: newId(), bookId, page: p, rects, text: sel.text, color, createdAt: Date.now() });
      }
      return out;
    },
    [bookId],
  );

  const readSelection = useCallback((): PendingSelection | null => {
    const s = window.getSelection();
    const root = viewer.current?.element();
    if (!s || s.isCollapsed || s.rangeCount === 0 || !root) return null;
    const range = s.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const rects = Array.from(range.getClientRects());
    const byPage = new Map<number, Highlight['rects']>();
    for (const pe of pageElements()) {
      const box = pe.getBoundingClientRect();
      const mine = rects.filter((r) => {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
      });
      const norm = normalizeRects(mine, box);
      if (norm.length) byPage.set(Number(pe.dataset.page) - 1, norm);
    }
    if (!byPage.size) return null;
    const b = range.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top, bottom: b.bottom, text, page: Math.min(...byPage.keys()), rectsByPage: byPage };
  }, []);

  useEffect(() => {
    const root = viewer.current?.element();
    if (!root) return;
    let down: { x: number; y: number } | null = null;
    let upSeq = 0;
    const onDown = (e: MouseEvent) => {
      down = { x: e.clientX, y: e.clientY };
      if (!(e.target as HTMLElement).closest('.sel-menu')) setSelection(null);
    };
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      // La goma tiene su propio manejo (más abajo): aquí no abre menús ni selecciona.
      if (tool === 'eraser') return;
      const target = e.target as HTMLElement;
      if (target.closest('.note, .note-pin, .sel-menu')) return;
      const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 : true;
      // En un doble clic rápido, el primer clic llega tarde y vería la palabra ya seleccionada:
      // solo cuenta el último.
      const seq = ++upSeq;
      // Esperamos un instante a que el navegador termine de fijar la selección.
      window.setTimeout(() => {
        if (seq !== upSeq) return;
        // Arrastre (no doble clic): la selección se amplía a palabras enteras.
        if (moved && e.detail < 2) snapSelectionToWords();
        const sel = readSelection();
        if (sel) {
          // Doble clic en una palabra: traducción al momento, sin menú.
          if (e.detail >= 2 && tool === 'cursor' && translateKind(sel.text) === 'palabra') {
            setQuickTr({
              x: sel.x,
              top: sel.y,
              bottom: sel.bottom,
              text: sel.text,
              context: contextAround(pageText(sel.page), sel.text),
              page: sel.page,
            });
            return;
          }
          if (tool === 'highlight') {
            ann.addHighlights(makeHighlights(sel, hlColor));
            window.getSelection()?.removeAllRanges();
          } else {
            const overlaps: Highlight[] = [];
            sel.rectsByPage.forEach((rects, p) => overlaps.push(...highlightsOverlapping(ann.highlightsByPage.get(p) ?? [], rects)));
            setSelection(overlaps.length ? { ...sel, overlaps } : sel);
          }
          return;
        }
        if (moved) return;
        const hit = pageOf(target);
        if (!hit) return;
        const x = (e.clientX - hit.box.left) / hit.box.width;
        const y = (e.clientY - hit.box.top) / hit.box.height;
        if (tool === 'note') {
          const n = createNote(bookId, hit.index, x, y);
          ann.addNote(n);
          setFocusNoteId(n.id);
          setTool('cursor');
          return;
        }
        const h = hitHighlight(ann.highlightsByPage.get(hit.index) ?? [], x, y);
        if (h) {
          setSelection({
            x: e.clientX,
            y: e.clientY - 6,
            bottom: e.clientY + 14,
            text: h.text,
            page: h.page,
            rectsByPage: new Map([[h.page, h.rects]]),
            existing: h,
          });
        }
      }, 0);
    };
    root.addEventListener('mousedown', onDown);
    root.addEventListener('mouseup', onUp);
    return () => {
      root.removeEventListener('mousedown', onDown);
      root.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, tool, hlColor, readSelection, makeHighlights, ann.addHighlights, ann.addNote, ann.highlightsByPage, bookId]);

  // Goma: con el botón pulsado, borra los subrayados por los que pasa. Solo subrayados.
  // (Lee los subrayados por referencia para que cada borrado no corte el trazo.)
  const eraserAnn = useRef(ann);
  eraserAnn.current = ann;
  useEffect(() => {
    const root = viewer.current?.element();
    if (!root || tool !== 'eraser') return;
    let last: { x: number; y: number } | null = null;
    let erased = new Set<string>();
    const eraseAt = (cx: number, cy: number) => {
      const hit = pageOf(document.elementFromPoint(cx, cy));
      if (!hit || !hit.box.width || !hit.box.height) return;
      const x = (cx - hit.box.left) / hit.box.width;
      const y = (cy - hit.box.top) / hit.box.height;
      const a = eraserAnn.current;
      const h = hitHighlight((a.highlightsByPage.get(hit.index) ?? []).filter((x) => !erased.has(x.id)), x, y);
      if (h) {
        erased.add(h.id);
        a.deleteHighlight(h.id);
      }
    };
    // Si el ratón va rápido, se rellenan los puntos intermedios para no saltarse líneas.
    const stroke = (x: number, y: number) => {
      const from = last ?? { x, y };
      const steps = Math.min(200, Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / 4)));
      for (let i = 1; i <= steps; i++) eraseAt(from.x + ((x - from.x) * i) / steps, from.y + ((y - from.y) * i) / steps);
      last = { x, y };
    };
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.note, .note-pin')) return;
      e.preventDefault(); // que no seleccione texto
      erased = new Set();
      last = null;
      stroke(e.clientX, e.clientY);
    };
    const onMove = (e: MouseEvent) => {
      if (!(e.buttons & 1) || !last) return;
      stroke(e.clientX, e.clientY);
    };
    const onUp = () => {
      if (last && erased.size) showToast(erased.size === 1 ? 'Subrayado borrado' : `${erased.size} subrayados borrados`);
      last = null;
    };
    root.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      root.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, tool, showToast]);

  // Acciones del menú flotante
  const hlHintShown = useRef(false);
  const selColor = (c: HighlightColor) => {
    if (!selection) return;
    if (selection.existing) ann.recolorHighlight(selection.existing.id, c);
    else {
      ann.addHighlights(makeHighlights(selection, c));
      if (!hlHintShown.current) {
        hlHintShown.current = true;
        showToast('Subrayado. Para cambiarle el color o quitarlo, haz clic sobre él');
      }
    }
    setHlColor(c);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  const selNote = () => {
    if (!selection) return;
    const rects = selection.rectsByPage.get(selection.page) ?? [];
    if (!selection.existing) ann.addHighlights(makeHighlights(selection, 'amarillo'));
    const right = rects.length ? Math.max(...rects.map((r) => r.x + r.w)) : 0.6;
    const top = rects.length ? Math.min(...rects.map((r) => r.y)) : 0.1;
    const n = createNote(bookId, selection.page, right + 0.015, top);
    ann.addNote(n);
    setFocusNoteId(n.id);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  const selTranslate = () => {
    if (!selection) return;
    setQuickTr({
      x: selection.x,
      top: selection.y,
      bottom: selection.bottom,
      text: selection.text,
      context: contextAround(pageText(selection.page), selection.text),
      page: selection.page,
    });
    setSelection(null);
  };

  // --- Asistente de IA -----------------------------------------------------
  const openAsk = useCallback((text: string, page: number | null, question?: string) => {
    setAskSeed((prev) => ({ text, page, question, token: (prev?.token ?? 0) + 1 }));
    setAskOpen(true);
    setFocus(false);
  }, []);

  const selAsk = () => {
    if (!selection) return;
    openAsk(selection.text, selection.page);
    setSelection(null);
  };

  const explain = useCallback(
    (text: string, page: number | null) => {
      setQuickTr(null);
      openAsk(text, page, EXPLAIN_Q);
    },
    [openAsk],
  );

  // Texto legible de varias páginas (reutiliza lo ya leído por el buscador).
  const getPagesText = useCallback(
    async (from: number, to: number, onProgress: (done: number, total: number) => void, signal: { cancelled: boolean }) => {
      const out: Array<{ page: number; text: string }> = [];
      if (!doc) return out;
      const cache = textCache.current;
      const total = to - from + 1;
      for (let p = from; p <= to; p++) {
        if (signal.cancelled) break;
        let idx = cache.get(p);
        if (!idx) {
          try {
            idx = buildIndex(await pageTextItems(doc, p));
          } catch {
            idx = buildIndex([]);
          }
          cache.set(p, idx);
        }
        out.push({ page: p, text: idx.plain });
        if ((p - from) % 10 === 9) onProgress(p - from + 1, total);
      }
      return out;
    },
    [doc],
  );

  const saveAnswer = useCallback(
    (text: string) => {
      appendAt(page, text);
      showToast('Respuesta guardada en el cuaderno del capítulo');
    },
    [appendAt, page, showToast],
  );

  const selQuote = () => {
    if (!selection) return;
    appendAt(selection.page, `> ${selection.text}\n> — p. ${selection.page + 1}`);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    if (panel !== 'notas') {
      setPanel('notas');
      setFocus(false);
    } else notebookRef.current?.focusEnd();
    showToast('Cita añadida a tu cuaderno');
  };

  const selDelete = () => {
    const ids = selection?.existing ? [selection.existing.id] : (selection?.overlaps ?? []).map((h) => h.id);
    ids.forEach((id) => ann.deleteHighlight(id));
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    if (ids.length) showToast(ids.length === 1 ? 'Subrayado quitado' : `${ids.length} subrayados quitados`);
  };

  const saveTranslation = useCallback(
    (original: string, translation: string, p: number | null) => {
      appendAt(p ?? page, `> ${original}${p !== null ? `\n> — p. ${p + 1}` : ''}\n\n${translation}`);
      showToast('Traducción guardada en tu cuaderno');
    },
    [appendAt, page, showToast],
  );

  // --- Mi vocabulario ---
  const [vocabVersion, setVocabVersion] = useState(0);
  const addWord = useCallback(
    async (word: string, r: TranslationResult, context: string, p: number | null): Promise<boolean> => {
      try {
        const res = await addVocab(newVocabEntry({ word, translation: r.translation, notes: r.notes, context, bookId, bookTitle: book?.title ?? '', page: p }));
        setVocabVersion((v) => v + 1);
        showToast(res.added ? `«${res.entry.word}» añadida a tu vocabulario (D para verlo)` : `«${res.entry.word}» ya estaba en tu vocabulario`);
        return res.added;
      } catch {
        showToast('No se ha podido guardar la palabra.');
        return false;
      }
    },
    [bookId, book, showToast],
  );

  const exportMarkdown = useCallback(() => {
    const sections = Object.entries(ann.notebooks)
      .sort(([, a], [, b]) => a.from - b.from)
      .map(([k, e]) => ({ heading: k === GENERAL_NOTEBOOK ? 'General del libro' : `${e.title || 'Sin título'} (desde la p. ${e.from + 1})`, content: e.content }));
    const md = toMarkdown(book?.title ?? 'Libro', sections, ann.highlights, ann.notes);
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(book?.title ?? 'notas').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80).trim()} - notas.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [book, ann.notebooks, ann.highlights, ann.notes]);

  // --- Atajos --------------------------------------------------------------
  const run = useCallback(
    (cmd: Command) => {
      switch (cmd) {
        case 'search':
          setPanel('buscar');
          setFocus(false);
          break;
        case 'translate':
          togglePanel('traducir');
          break;
        case 'ask':
          setAskOpen((o) => !o);
          setFocus(false);
          break;
        case 'notebook':
          togglePanel('notas');
          break;
        case 'vocab':
          togglePanel('vocab');
          break;
        case 'panel':
          if (panel) closePanel();
          else {
            setPanel('notas');
            setFocus(false);
          }
          break;
        case 'cursor':
          setTool('cursor');
          break;
        case 'highlighter':
          setTool((t) => (t === 'highlight' ? 'cursor' : 'highlight'));
          break;
        case 'note':
          setTool((t) => (t === 'note' ? 'cursor' : 'note'));
          break;
        case 'eraser':
          setTool((t) => (t === 'eraser' ? 'cursor' : 'eraser'));
          break;
        case 'outline':
          setOutlineOpen((o) => !o);
          break;
        case 'focus':
          setFocus((f) => !f);
          break;
        case 'theme':
          onCycleTheme();
          break;
        case 'zoomIn':
          setZoom(stepZoom(zoom, 1));
          break;
        case 'zoomOut':
          setZoom(stepZoom(zoom, -1));
          break;
        case 'fitAuto':
          setZoomMode('auto');
          break;
        case 'fitWidth':
          setZoomMode('width');
          break;
        case 'fitPage':
          setZoomMode('page');
          break;
        case 'goto':
          setFocus(false);
          requestAnimationFrame(() => {
            pageInputRef.current?.focus();
            pageInputRef.current?.select();
          });
          break;
        case 'nextPage':
          viewer.current?.scrollByPages(1);
          break;
        case 'prevPage':
          viewer.current?.scrollByPages(-1);
          break;
        case 'help':
          setHelpOpen(true);
          break;
        case 'escape':
          if (helpOpen) return;
          if (quickTr) setQuickTr(null);
          else if (selection) setSelection(null);
          else if (askOpen) setAskOpen(false);
          else if (tool !== 'cursor') setTool('cursor');
          else if (panel) closePanel();
          else if (outlineOpen) setOutlineOpen(false);
          else if (focus) setFocus(false);
          break;
      }
    },
    [zoom, focus, helpOpen, panel, outlineOpen, selection, quickTr, askOpen, tool, onCycleTheme, setZoom, togglePanel, closePanel],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (helpOpen) return;
      const typing = isTypingTarget(e.target);
      const cmd = commandFor(e, typing);
      if (!cmd) return;
      if (typing && cmd === 'escape') (e.target as HTMLElement).blur();
      e.preventDefault();
      run(cmd);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, helpOpen]);

  // --- Pintado --------------------------------------------------------------
  if (error) {
    return (
      <div className="reader-error">
        <p>{error}</p>
        <button className="btn" onClick={onExit}>
          Volver a la biblioteca
        </button>
      </div>
    );
  }


  return (
    <div className={'reader' + (focus ? ' is-focus' : '')}>
      <header className="toolbar" aria-label="Barra de lectura">
        <div className="tb-group tb-left">
          <button className="icon-btn" onClick={onExit} aria-label="Volver a la biblioteca" title="Biblioteca">
            <Icon name="back" />
          </button>
          <button
            className={'icon-btn' + (outlineOpen ? ' is-on' : '')}
            onClick={() => setOutlineOpen((o) => !o)}
            aria-label="Índice"
            aria-pressed={outlineOpen}
            title="Índice (O)"
          >
            <Icon name="outline" />
          </button>
          <h1 className="tb-title" title={book?.title}>
            {book?.title ?? 'Abriendo…'}
          </h1>
        </div>

        <div className="tb-group tb-center">
          <div className="tools" role="radiogroup" aria-label="Herramienta">
            <button className={'tool-btn' + (tool === 'cursor' ? ' is-on' : '')} onClick={() => setTool('cursor')} role="radio" aria-checked={tool === 'cursor'} title="Cursor (V)">
              <Icon name="cursor" size={17} />
            </button>
            <button
              className={'tool-btn' + (tool === 'highlight' ? ' is-on' : '')}
              onClick={() => setTool(tool === 'highlight' ? 'cursor' : 'highlight')}
              role="radio"
              aria-checked={tool === 'highlight'}
              title="Subrayador (H): selecciona texto y queda subrayado"
            >
              <Icon name="highlighter" size={17} />
              <span className={`tool-dot dot--${hlColor}`} aria-hidden="true" />
            </button>
            <button
              className={'tool-btn' + (tool === 'eraser' ? ' is-on' : '')}
              onClick={() => setTool(tool === 'eraser' ? 'cursor' : 'eraser')}
              role="radio"
              aria-checked={tool === 'eraser'}
              aria-label="Goma"
              title="Goma (E): pasa por encima de un subrayado para borrarlo"
            >
              <Icon name="eraser" size={17} />
            </button>
            <button
              className={'tool-btn' + (tool === 'note' ? ' is-on' : '')}
              onClick={() => setTool(tool === 'note' ? 'cursor' : 'note')}
              role="radio"
              aria-checked={tool === 'note'}
              title="Nota adhesiva (N): haz clic en la página para ponerla"
            >
              <Icon name="note" size={17} />
            </button>
            {tool === 'highlight' && (
              <span className="tool-colors">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`swatch swatch--${c}` + (c === hlColor ? ' is-on' : '')}
                    onClick={() => setHlColor(c)}
                    aria-label={COLOR_LABEL[c]}
                    title={COLOR_LABEL[c]}
                  />
                ))}
              </span>
            )}
          </div>
          <form
            className="page-jump"
            onSubmit={(e) => {
              e.preventDefault();
              submitPage();
            }}
          >
            <input
              ref={pageInputRef}
              value={pageInput}
              inputMode="numeric"
              aria-label="Página actual"
              title="Ir a página (G)"
              onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
              onBlur={submitPage}
              style={{ width: `${Math.max(2, String(sizes.length).length) + 1}ch` }}
            />
            <span className="muted">/ {sizes.length || '–'}</span>
          </form>
        </div>

        <div className="tb-group tb-right">
          <div className="zoom-group">
            <button className="icon-btn" onClick={() => run('zoomOut')} aria-label="Menos zoom" title="Menos zoom (−)">
              <Icon name="minus" />
            </button>
            <select
              className="zoom-select"
              aria-label="Ajuste del zoom"
              value={zoomMode}
              onChange={(e) => {
                const v = e.target.value as ZoomMode;
                if (v !== 'custom') setZoomMode(v);
              }}
              title={`${Math.round(zoom * 100)} %`}
            >
              <option value="auto">Auto · {Math.round(zoom * 100)} %</option>
              <option value="width">Ancho</option>
              <option value="page">Página</option>
              {zoomMode === 'custom' && <option value="custom">{Math.round(zoom * 100)} %</option>}
            </select>
            <button className="icon-btn" onClick={() => run('zoomIn')} aria-label="Más zoom" title="Más zoom (+)">
              <Icon name="plus" />
            </button>
          </div>
          <span className="tb-sep" />
          <button
            className={'ask-btn' + (askOpen ? ' is-on' : '')}
            onClick={() => run('ask')}
            aria-pressed={askOpen}
            title="Preguntar a la IA sobre el texto (A)"
          >
            <Icon name="sparkle" size={16} /> IA
          </button>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={'icon-btn' + (panel === t.id ? ' is-on' : '')}
              onClick={() => togglePanel(t.id)}
              aria-label={t.label}
              aria-pressed={panel === t.id}
              title={`${t.label} (${t.key})`}
            >
              <Icon name={t.icon} />
            </button>
          ))}
          <span className="tb-sep" />
          <button className="icon-btn" onClick={onCycleTheme} aria-label={`Tema: ${THEME_LABEL[theme]}. Cambiar`} title={`Tema: ${THEME_LABEL[theme]} (M)`}>
            <Icon name="theme" />
          </button>
          <button className="icon-btn" onClick={() => setFocus(true)} aria-label="Modo enfoque" title="Modo enfoque (F)">
            <Icon name="focus" />
          </button>
          <button className="icon-btn" onClick={() => setHelpOpen(true)} aria-label="Atajos de teclado" title="Atajos (?)">
            <Icon name="help" />
          </button>
        </div>
        <div className="reading-progress" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />
      </header>

      <div className="reader-body">
        {outlineOpen && !focus && (
          <OutlinePanel entries={outline} currentPage={page} onGo={(p, f) => goTo(p, f)} onClose={() => setOutlineOpen(false)} />
        )}
        <main className="reader-main">
          {doc && sizes.length > 0 ? (
            <Viewer
              ref={viewer}
              doc={doc}
              sizes={sizes}
              zoom={zoom}
              initialPosition={book?.position}
              query={query}
              active={active}
              onPosition={onPosition}
              onResize={onResize}
              onWheelZoom={onWheelZoom}
              highlightsByPage={ann.highlightsByPage}
              notesByPage={ann.notesByPage}
              focusNoteId={focusNoteId}
              onNoteChange={ann.updateNote}
              onNoteDelete={ann.deleteNote}
              tool={tool}
            />
          ) : (
            <div className="reader-loading muted">Abriendo el libro…</div>
          )}
          {tool !== 'cursor' && !focus && (
            <div className="tool-hint">
              {tool === 'highlight'
                ? 'Subrayador activo: selecciona texto para subrayarlo; haz clic en un subrayado para quitarlo'
                : tool === 'eraser'
                  ? 'Goma activa: pulsa y pasa por encima de los subrayados para borrarlos (solo borra subrayados)'
                  :'Haz clic en la página donde quieras la nota'} · <kbd>Esc</kbd> para salir
            </div>
          )}
          {doc && (
            <AskDropdown
              ref={askRef}
              open={askOpen && !focus}
              title={book?.title ?? ''}
              numPages={sizes.length}
              currentPage={page}
              outline={outline}
              seed={askSeed}
              getPagesText={getPagesText}
              onGoTo={(p) => goTo(p)}
              onSave={saveAnswer}
              onClose={() => setAskOpen(false)}
            />
          )}
          {focus && (
            <button className="focus-page" onClick={() => setFocus(false)} title="Salir del modo enfoque (F o Esc)">
              {page + 1} / {sizes.length}
            </button>
          )}
        </main>
        {doc && (
          <aside className={'side-panel side-right' + (panel && !focus ? '' : ' is-hidden')} aria-label="Panel lateral" aria-hidden={!panel || focus}>
            <header className="tabs" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={panel === t.id}
                  aria-label={t.label}
                  title={`${t.label} (${t.key})`}
                  className={'tab' + (panel === t.id ? ' is-on' : '')}
                  onClick={() => setPanel(t.id)}
                >
                  <span className="tab-icon">
                    <Icon name={t.icon} size={15} />
                  </span>
                  <span className="tab-label">{t.label}</span>                </button>
              ))}
              <button className="icon-btn small" onClick={closePanel} aria-label="Cerrar panel" title="Cerrar (\)">
                <Icon name="close" size={16} />
              </button>
            </header>
            <div className="side-body" hidden={panel !== 'notas'}>
              <NotebookPanel
                ref={notebookRef}
                value={ann.notebooks[nbKey]?.content ?? ''}
                saved={ann.notebookSaved}
                options={nbOptions}
                activeKey={nbKey}
                heading={nbHeading}
                following={nbPinned === null}
                readingKey={readingKey}
                onPick={setNbPinned}
                onChange={(v) => ann.setNotebook(nbKey, v, nbMetaFor(nbKey))}
                onExport={exportMarkdown}
              />
            </div>
            <div className="side-body" hidden={panel !== 'traducir'}>
              <TranslatePanel request={translateReq} domain={domain} onDomain={setDomain} onSave={saveTranslation} onAddWord={addWord} />
            </div>
            <div className="side-body" hidden={panel !== 'vocab'}>
              <VocabPanel version={vocabVersion} bookId={bookId} bookTitle={book?.title ?? ''} visible={panel === 'vocab'} onGo={(p) => goTo(p)} />
            </div>
            <div className="side-body" hidden={panel !== 'buscar'}>
              <SearchPanel doc={doc} cache={textCache.current} onQuery={setQuery} onSelect={onSelectResult} onClose={closePanel} visible={panel === 'buscar'} />
            </div>
          </aside>
        )}
      </div>

      {selection && !focus && (
        <SelectionMenu
          x={selection.x}
          y={selection.y}
          current={selection.existing?.color}
          onColor={selColor}
          onNote={selNote}
          onTranslate={selTranslate}
          onAsk={selAsk}
          onQuote={selQuote}
          onDelete={selection.existing || selection.overlaps?.length ? selDelete : undefined}
        />
      )}
      {quickTr && !focus && (
        <TranslatePopover
          key={`${quickTr.text}|${quickTr.top}`}
          x={quickTr.x}
          top={quickTr.top}
          bottom={quickTr.bottom}
          text={quickTr.text}
          context={quickTr.context}
          page={quickTr.page}
          domain={domain}
          onClose={() => setQuickTr(null)}
          onSave={saveTranslation}
          onExplain={explain}
          onAddWord={addWord}
          onOpenPanel={() => {
            setTranslateReq((prev) => ({ text: quickTr.text, context: quickTr.context, page: quickTr.page, token: (prev?.token ?? 0) + 1 }));
            setQuickTr(null);
            setPanel('traducir');
            setFocus(false);
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
