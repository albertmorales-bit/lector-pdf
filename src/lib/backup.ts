// Copia de seguridad completa: libros (con o sin los PDF), subrayados, notas y cuadernos
// en un único archivo .json. Restaurarla añade y actualiza; nunca borra lo que ya tienes.
// Un dato raro en el archivo se salta (y se cuenta), nunca rompe la restauración.
import { clampNote, HIGHLIGHT_COLORS, NOTE_COLORS, type Highlight, type Rect, type StickyNote } from './annotations';
import type { BookRecord, ChapterNotebookRecord, NotebookRecord } from './db';
import { MAX_BOX, vocabKey, type VocabEntry } from './vocab';

export const BACKUP_APP = 'lector-pdf';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  id: string;
  type: string;
  /** Contenido del PDF en base64. */
  data: string;
}

export interface BackupData {
  books: BookRecord[];
  files: BackupFile[];
  highlights: Highlight[];
  notes: StickyNote[];
  notebooks: NotebookRecord[];
  chapterNotebooks: ChapterNotebookRecord[];
  /** Mi vocabulario (las copias antiguas no lo traen). */
  vocab: VocabEntry[];
}

export interface Backup extends BackupData {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
}

export function buildBackup(data: BackupData, now = new Date()): Backup {
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), ...data };
}

// --- Validación ---------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const pageNum = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100_000 ? v : null);
const clamp01 = (v: unknown) => Math.min(1, Math.max(0, num(v, 0)));
const MAX_TEXT = 200_000;

function book(v: unknown): BookRecord | null {
  if (!isObj(v) || !str(v.id) || !v.id) return null;
  const pageCount = pageNum(v.pageCount);
  if (pageCount === null || pageCount === 0) return null;
  const out: BookRecord = {
    id: v.id,
    title: str(v.title) && v.title.trim() ? v.title.slice(0, 500) : 'Sin título',
    fileName: str(v.fileName) ? v.fileName.slice(0, 500) : '',
    size: Math.max(0, num(v.size, 0)),
    pageCount,
    addedAt: num(v.addedAt, Date.now()),
    lastOpenedAt: num(v.lastOpenedAt, Date.now()),
  };
  if (isObj(v.position)) {
    const p = pageNum(v.position.page);
    if (p !== null && p < pageCount) out.position = { page: p, fraction: clamp01(v.position.fraction) };
  }
  if (v.zoomMode === 'auto' || v.zoomMode === 'width' || v.zoomMode === 'page' || v.zoomMode === 'custom') out.zoomMode = v.zoomMode;
  if (typeof v.zoom === 'number' && Number.isFinite(v.zoom) && v.zoom > 0 && v.zoom < 10) out.zoom = v.zoom;
  return out;
}

function rect(v: unknown): Rect | null {
  if (!isObj(v)) return null;
  const r = { x: clamp01(v.x), y: clamp01(v.y), w: clamp01(v.w), h: clamp01(v.h) };
  return r.w > 0 && r.h > 0 ? r : null;
}

function highlight(v: unknown): Highlight | null {
  if (!isObj(v) || !str(v.id) || !str(v.bookId)) return null;
  const page = pageNum(v.page);
  if (page === null || !Array.isArray(v.rects)) return null;
  const rects = v.rects.map(rect).filter((r): r is Rect => r !== null);
  if (!rects.length) return null;
  const color = HIGHLIGHT_COLORS.includes(v.color as Highlight['color']) ? (v.color as Highlight['color']) : 'amarillo';
  return { id: v.id, bookId: v.bookId, page, rects, text: str(v.text) ? v.text.slice(0, MAX_TEXT) : '', color, createdAt: num(v.createdAt, Date.now()) };
}

function note(v: unknown): StickyNote | null {
  if (!isObj(v) || !str(v.id) || !str(v.bookId)) return null;
  const page = pageNum(v.page);
  if (page === null) return null;
  const color = NOTE_COLORS.includes(v.color as StickyNote['color']) ? (v.color as StickyNote['color']) : 'amarillo';
  return clampNote({
    id: v.id,
    bookId: v.bookId,
    page,
    x: num(v.x, 0),
    y: num(v.y, 0),
    w: num(v.w, NaN),
    h: num(v.h, NaN),
    text: str(v.text) ? v.text.slice(0, MAX_TEXT) : '',
    color,
    fontSize: num(v.fontSize, NaN),
    collapsed: v.collapsed === true,
    createdAt: num(v.createdAt, Date.now()),
    updatedAt: num(v.updatedAt, Date.now()),
  });
}

function notebook(v: unknown): NotebookRecord | null {
  if (!isObj(v) || !str(v.bookId) || !str(v.content)) return null;
  return { bookId: v.bookId, content: v.content.slice(0, MAX_TEXT * 5), updatedAt: num(v.updatedAt, Date.now()) };
}

function chapterNotebook(v: unknown): ChapterNotebookRecord | null {
  if (!isObj(v) || !str(v.bookId) || !str(v.key) || !v.key || !str(v.content)) return null;
  return {
    id: `${v.bookId}::${v.key}`,
    bookId: v.bookId,
    key: v.key,
    title: str(v.title) ? v.title.slice(0, 500) : '',
    from: pageNum(v.from) ?? 0,
    content: v.content.slice(0, MAX_TEXT * 5),
    updatedAt: num(v.updatedAt, Date.now()),
  };
}

function vocabEntry(v: unknown): VocabEntry | null {
  if (!isObj(v) || !str(v.id) || !v.id || !str(v.word) || !str(v.translation)) return null;
  const key = vocabKey(v.word);
  if (!key) return null;
  const now = Date.now();
  return {
    id: v.id,
    word: v.word.slice(0, 120),
    key,
    translation: v.translation.slice(0, 500),
    notes: Array.isArray(v.notes) ? v.notes.filter(str).map((n) => n.slice(0, 500)).slice(0, 4) : [],
    context: str(v.context) ? v.context.slice(0, 600) : '',
    bookId: str(v.bookId) ? v.bookId : '',
    bookTitle: str(v.bookTitle) ? v.bookTitle.slice(0, 300) : '',
    page: pageNum(v.page),
    createdAt: num(v.createdAt, now),
    box: Math.min(MAX_BOX, Math.max(1, Math.floor(num(v.box, 1)))),
    dueAt: num(v.dueAt, now),
    reviews: Math.max(0, Math.floor(num(v.reviews, 0))),
  };
}

function file(v: unknown): BackupFile | null {
  if (!isObj(v) || !str(v.id) || !str(v.data) || !v.data) return null;
  if (!/^[A-Za-z0-9+/]+=*$/.test(v.data.slice(0, 200))) return null;
  return { id: v.id, type: str(v.type) && v.type ? v.type : 'application/pdf', data: v.data };
}

function list<T>(v: unknown, fn: (x: unknown) => T | null, skipped: { n: number }): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const x of v) {
    const r = fn(x);
    if (r) out.push(r);
    else skipped.n++;
  }
  return out;
}

export type ParsedBackup = { data: BackupData; skipped: number; exportedAt: string | null } | { error: string };

/** Comprueba un archivo de copia y se queda con lo que está bien. */
export function parseBackup(raw: unknown): ParsedBackup {
  if (!isObj(raw) || raw.app !== BACKUP_APP) return { error: 'Este archivo no es una copia de seguridad de Lecturia.' };
  const version = num(raw.version, 0);
  if (version < 1) return { error: 'La copia no indica su versión; no se puede restaurar.' };
  if (version > BACKUP_VERSION) return { error: 'La copia es de una versión más nueva de Lecturia. Actualiza la aplicación e inténtalo de nuevo.' };
  const skipped = { n: 0 };
  const data: BackupData = {
    books: list(raw.books, book, skipped),
    files: list(raw.files, file, skipped),
    highlights: list(raw.highlights, highlight, skipped),
    notes: list(raw.notes, note, skipped),
    notebooks: list(raw.notebooks, notebook, skipped),
    chapterNotebooks: list(raw.chapterNotebooks, chapterNotebook, skipped),
    vocab: list(raw.vocab, vocabEntry, skipped),
  };
  const total = data.books.length + data.highlights.length + data.notes.length + data.notebooks.length + data.chapterNotebooks.length + data.vocab.length;
  if (total === 0) return { error: 'La copia está vacía o no tiene nada que se pueda leer.' };
  return { data, skipped: skipped.n, exportedAt: str(raw.exportedAt) ? raw.exportedAt : null };
}

// --- Base64 de los PDF ----------------------------------------------------------

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/**
 * Qué libros de una copia caben en la biblioteca con un límite de libros (plan Gratis de la web).
 * Los que ya están en el navegador siempre entran (no ocupan sitio nuevo); los nuevos, por orden,
 * mientras quede hueco. max = null: sin límite. Un dato raro en el límite no deja entrar ninguno nuevo.
 */
export function librosQueCaben(ids: string[], yaEstan: ReadonlySet<string>, totalActual: number, max: number | null): { entran: Set<string>; fuera: string[] } {
  const entran = new Set<string>();
  const fuera: string[] = [];
  const tope = max === null ? Infinity : Number.isFinite(max) && max >= 0 ? Math.floor(max) : 0;
  let total = Number.isFinite(totalActual) && totalActual > 0 ? Math.floor(totalActual) : 0;
  for (const id of ids) {
    if (entran.has(id)) continue;
    if (yaEstan.has(id)) entran.add(id);
    else if (total < tope) {
      entran.add(id);
      total++;
    } else if (!fuera.includes(id)) fuera.push(id);
  }
  return { entran, fuera };
}

export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
