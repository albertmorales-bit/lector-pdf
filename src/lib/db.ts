// Guardado local (IndexedDB a través de Dexie): biblioteca, archivos PDF,
// subrayados, notas adhesivas y el cuaderno de cada libro.
import Dexie, { type Table } from 'dexie';
import type { ReadingPosition } from './layout';
import type { ZoomMode } from './zoom';
import type { Highlight, StickyNote } from './annotations';
import type { VocabEntry } from './vocab';
import { base64ToBlob, blobToBase64, buildBackup, librosQueCaben, type Backup, type BackupData, type BackupFile } from './backup';

export interface BookRecord {
  /** Huella SHA-256 del archivo: el mismo PDF siempre tiene el mismo id. */
  id: string;
  title: string;
  fileName: string;
  size: number;
  pageCount: number;
  addedAt: number;
  lastOpenedAt: number;
  position?: ReadingPosition;
  zoomMode?: ZoomMode;
  zoom?: number;
}

export interface FileRecord {
  id: string;
  data: Blob;
}

export interface NotebookRecord {
  bookId: string;
  content: string;
  updatedAt: number;
}

/** Cuaderno de un capítulo: uno por cada entrada del índice que tenga notas. */
export interface ChapterNotebookRecord {
  /** `${bookId}::${key}` */
  id: string;
  bookId: string;
  /** Clave del capítulo: `${página de inicio}|${título}`. */
  key: string;
  title: string;
  from: number;
  content: string;
  updatedAt: number;
}

class LectorDB extends Dexie {
  books!: Table<BookRecord, string>;
  files!: Table<FileRecord, string>;
  highlights!: Table<Highlight, string>;
  notes!: Table<StickyNote, string>;
  notebooks!: Table<NotebookRecord, string>;
  chapterNotebooks!: Table<ChapterNotebookRecord, string>;
  vocab!: Table<VocabEntry, string>;

  constructor() {
    super('lector-pdf');
    this.version(1).stores({
      books: 'id, lastOpenedAt',
      files: 'id',
    });
    this.version(2).stores({
      highlights: 'id, bookId',
      notes: 'id, bookId',
      notebooks: 'bookId',
    });
    this.version(3).stores({
      chapterNotebooks: 'id, bookId',
    });
    this.version(4).stores({
      vocab: 'id, key, bookId, dueAt',
    });
  }
}

export const db = new LectorDB();

export async function fileHash(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Pide al navegador que no borre nuestros datos aunque falte espacio. Devuelve si lo ha concedido. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function listBooks(): Promise<BookRecord[]> {
  return db.books.orderBy('lastOpenedAt').reverse().toArray();
}

export async function saveBook(book: BookRecord, data: Blob): Promise<void> {
  await db.transaction('rw', db.books, db.files, async () => {
    const existing = await db.books.get(book.id);
    await db.books.put(existing ? { ...existing, lastOpenedAt: book.lastOpenedAt, fileName: book.fileName } : book);
    if (!(await db.files.get(book.id))) await db.files.put({ id: book.id, data });
  });
}

export async function getBook(id: string): Promise<BookRecord | undefined> {
  return db.books.get(id);
}

export async function getBookFile(id: string): Promise<Blob | undefined> {
  return (await db.files.get(id))?.data;
}

export async function updateBook(id: string, changes: Partial<BookRecord>): Promise<void> {
  await db.books.update(id, changes);
}

export async function deleteBook(id: string): Promise<void> {
  await db.transaction('rw', [db.books, db.files, db.highlights, db.notes, db.notebooks, db.chapterNotebooks], async () => {
    await db.books.delete(id);
    await db.files.delete(id);
    await db.highlights.where('bookId').equals(id).delete();
    await db.notes.where('bookId').equals(id).delete();
    await db.notebooks.delete(id);
    await db.chapterNotebooks.where('bookId').equals(id).delete();
  });
}

// --- Anotaciones ------------------------------------------------------------

export async function loadAnnotations(bookId: string): Promise<{ highlights: Highlight[]; notes: StickyNote[] }> {
  const [highlights, notes] = await Promise.all([
    db.highlights.where('bookId').equals(bookId).toArray(),
    db.notes.where('bookId').equals(bookId).toArray(),
  ]);
  return { highlights, notes };
}

/** Todos los subrayados de todos los libros (para «Mis subrayados»). */
export const listAllHighlights = (): Promise<Highlight[]> => db.highlights.toArray();

export const putHighlight = (h: Highlight) => db.highlights.put(h);
export const removeHighlight = (id: string) => db.highlights.delete(id);
export const putNote = (n: StickyNote) => db.notes.put(n);
export const removeNote = (id: string) => db.notes.delete(id);

export async function loadNotebook(bookId: string): Promise<string> {
  return (await db.notebooks.get(bookId))?.content ?? '';
}

export async function saveNotebook(bookId: string, content: string): Promise<void> {
  await db.notebooks.put({ bookId, content, updatedAt: Date.now() });
}

export async function loadChapterNotebooks(bookId: string): Promise<ChapterNotebookRecord[]> {
  return db.chapterNotebooks.where('bookId').equals(bookId).toArray();
}

export async function saveChapterNotebook(rec: Omit<ChapterNotebookRecord, 'id' | 'updatedAt'>): Promise<void> {
  const id = `${rec.bookId}::${rec.key}`;
  // Un cuaderno de capítulo vaciado del todo se borra, para no dejar registros vacíos.
  if (!rec.content.trim()) await db.chapterNotebooks.delete(id);
  else await db.chapterNotebooks.put({ ...rec, id, updatedAt: Date.now() });
}

// --- Mi vocabulario ------------------------------------------------------------
// Es de todos los libros: no se borra al quitar un libro de la biblioteca.

export async function listVocab(): Promise<VocabEntry[]> {
  return db.vocab.orderBy('dueAt').toArray();
}

/** Guarda una palabra nueva. Si ya estaba, la devuelve sin tocarla. */
export async function addVocab(e: VocabEntry): Promise<{ added: boolean; entry: VocabEntry }> {
  const existing = await db.vocab.where('key').equals(e.key).first();
  if (existing) return { added: false, entry: existing };
  await db.vocab.put(e);
  return { added: true, entry: e };
}

export const updateVocab = (id: string, changes: Partial<VocabEntry>) => db.vocab.update(id, changes);
export const removeVocab = (id: string) => db.vocab.delete(id);

// --- Copia de seguridad --------------------------------------------------------

export async function exportAll(includeFiles: boolean): Promise<Backup> {
  const [books, highlights, notes, notebooks, chapterNotebooks, vocab] = await Promise.all([
    db.books.toArray(),
    db.highlights.toArray(),
    db.notes.toArray(),
    db.notebooks.toArray(),
    db.chapterNotebooks.toArray(),
    db.vocab.toArray(),
  ]);
  const files: BackupFile[] = [];
  if (includeFiles) {
    for (const b of books) {
      const f = await db.files.get(b.id);
      if (f) files.push({ id: b.id, type: f.data.type || 'application/pdf', data: await blobToBase64(f.data) });
    }
  }
  return buildBackup({ books, files, highlights, notes, notebooks: notebooks.filter((n) => n.content.trim()), chapterNotebooks, vocab });
}

export interface ImportResult {
  books: number;
  booksWithoutFile: number;
  /** Libros que no han entrado por el límite de libros del plan (sus anotaciones sí se guardan). */
  booksOverLimit: number;
  highlights: number;
  notes: number;
  notebooks: number;
  vocab: number;
}

/**
 * Añade o actualiza lo de la copia; no borra nada de lo que ya hay.
 * Un libro sin su PDF (ni en la copia ni en el navegador) no se añade a la biblioteca,
 * pero sus anotaciones sí se guardan: al volver a abrir ese mismo PDF, aparecen.
 * Con maxLibros (plan Gratis de la web), los libros nuevos solo entran hasta ese número;
 * los que no caben se cuentan aparte y sus anotaciones también se guardan.
 */
export async function importAll(data: BackupData, maxLibros: number | null = null): Promise<ImportResult> {
  const res: ImportResult = { books: 0, booksWithoutFile: 0, booksOverLimit: 0, highlights: 0, notes: 0, notebooks: 0, vocab: 0 };
  const fileById = new Map(data.files.map((f) => [f.id, f]));
  await db.transaction('rw', [db.books, db.files, db.highlights, db.notes, db.notebooks, db.chapterNotebooks, db.vocab], async () => {
    // Solo los libros que se podrían añadir (con su PDF aquí o en la copia) compiten por el hueco.
    const conPdf: string[] = [];
    for (const b of data.books) {
      if ((await db.files.get(b.id)) || fileById.has(b.id)) conPdf.push(b.id);
    }
    const yaEstan = new Set((await db.books.toArray()).map((b) => b.id));
    const { entran } = librosQueCaben(conPdf, yaEstan, yaEstan.size, maxLibros);
    for (const b of data.books) {
      const haveFile = Boolean(await db.files.get(b.id));
      const f = fileById.get(b.id);
      if (!haveFile && !f) {
        res.booksWithoutFile++;
        continue;
      }
      if (!entran.has(b.id)) {
        res.booksOverLimit++;
        continue;
      }
      if (!haveFile && f) await db.files.put({ id: b.id, data: base64ToBlob(f.data, f.type) });
      const existing = await db.books.get(b.id);
      // Si ya lo tienes, se queda la posición de lectura más reciente de las dos.
      await db.books.put(existing && existing.lastOpenedAt > b.lastOpenedAt ? existing : b);
      res.books++;
    }
    await db.highlights.bulkPut(data.highlights);
    res.highlights = data.highlights.length;
    for (const n of data.notes) {
      const cur = await db.notes.get(n.id);
      // Una nota que has cambiado después de hacer la copia se queda como está.
      if (!cur || cur.updatedAt <= n.updatedAt) {
        await db.notes.put(n);
        res.notes++;
      }
    }
    for (const n of data.notebooks) {
      const cur = await db.notebooks.get(n.bookId);
      // Nunca se pisa un cuaderno con texto por uno más antiguo.
      if (!cur || !cur.content.trim() || cur.updatedAt <= n.updatedAt) {
        await db.notebooks.put(n);
        res.notebooks++;
      }
    }
    for (const n of data.chapterNotebooks) {
      const cur = await db.chapterNotebooks.get(n.id);
      if (!cur || !cur.content.trim() || cur.updatedAt <= n.updatedAt) {
        await db.chapterNotebooks.put(n);
        res.notebooks++;
      }
    }
    for (const v of data.vocab) {
      // La misma palabra ya guardada aquí (con otro id) se queda como está, con su progreso.
      const same = await db.vocab.where('key').equals(v.key).first();
      if (same && same.id !== v.id) continue;
      if (same && same.reviews > v.reviews) continue;
      await db.vocab.put(v);
      res.vocab++;
    }
  });
  return res;
}
