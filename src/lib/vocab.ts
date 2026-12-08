// Mi vocabulario: palabras traducidas que guardas para repasarlas.
// Repaso por cajas (método Leitner): si la sabes, sube de caja y tarda más en volver;
// si no, vuelve a la caja 1 y sale otra vez en este mismo repaso.

export interface VocabEntry {
  id: string;
  /** La palabra o expresión tal como estaba en el libro. */
  word: string;
  /** Forma normalizada para no guardar dos veces lo mismo. */
  key: string;
  translation: string;
  notes: string[];
  /** Frase del libro donde apareció. */
  context: string;
  bookId: string;
  bookTitle: string;
  /** Página (índice 0) o null si se pegó a mano. */
  page: number | null;
  createdAt: number;
  /** 1 a 5. */
  box: number;
  /** Cuándo toca repasarla (ms). */
  dueAt: number;
  reviews: number;
}

export const MAX_BOX = 5;
const DAY = 86_400_000;
/** Días hasta el siguiente repaso según la caja (índice = caja). */
export const BOX_DAYS = [0, 0, 1, 3, 7, 21];

/** Minúsculas, sin espacios dobles ni signos alrededor. */
export function vocabKey(word: string): string {
  return (word ?? '')
    .toLocaleLowerCase('en')
    .replace(/[’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** La palabra limpia de signos alrededor, pero con sus mayúsculas. */
export function cleanWord(word: string): string {
  return (word ?? '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export function newVocabEntry(
  data: { word: string; translation: string; notes?: string[]; context?: string; bookId: string; bookTitle: string; page: number | null },
  now = Date.now(),
): VocabEntry {
  const word = cleanWord(data.word).slice(0, 120);
  return {
    id: `v-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    word,
    key: vocabKey(word),
    translation: (data.translation ?? '').trim().slice(0, 500),
    notes: (data.notes ?? []).map((n) => String(n).trim()).filter(Boolean).slice(0, 4),
    context: sentenceWith((data.context ?? '').slice(0, 2000), word),
    bookId: data.bookId,
    bookTitle: (data.bookTitle ?? '').slice(0, 300),
    page: Number.isInteger(data.page) && (data.page as number) >= 0 ? data.page : null,
    createdAt: now,
    box: 1,
    dueAt: now,
    reviews: 0,
  };
}

/** Resultado de un repaso: la sabías → sube de caja; no → vuelve a la 1. */
export function review(e: Pick<VocabEntry, 'box' | 'reviews'>, knew: boolean, now = Date.now()): { box: number; dueAt: number; reviews: number } {
  const cur = Math.min(MAX_BOX, Math.max(1, Math.floor(Number.isFinite(e.box) ? e.box : 1)));
  const box = knew ? Math.min(MAX_BOX, cur + 1) : 1;
  return { box, dueAt: now + BOX_DAYS[box] * DAY, reviews: (Number.isFinite(e.reviews) ? e.reviews : 0) + 1 };
}

/** Las que toca repasar, las más atrasadas primero. */
export function dueEntries(list: VocabEntry[], now = Date.now()): VocabEntry[] {
  return list.filter((e) => !(e.dueAt > now)).sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
}

/** Cuándo vuelve, dicho en claro. */
export function dueLabel(dueAt: number, now = Date.now()): string {
  if (!Number.isFinite(dueAt) || dueAt <= now) return 'para repasar';
  const days = Math.ceil((dueAt - now) / DAY);
  return days <= 1 ? 'mañana' : `en ${days} días`;
}

/** La frase del contexto que contiene la palabra (o un trozo alrededor). */
export function sentenceWith(context: string, word: string): string {
  const text = (context ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const w = cleanWord(word).toLocaleLowerCase('en');
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const hit = w ? sentences.find((s) => s.toLocaleLowerCase('en').includes(w)) : undefined;
  const s = (hit ?? sentences[0]).trim();
  return s.length > 300 ? s.slice(0, 300).trimEnd() + '…' : s;
}

/** Parte la frase para resaltar la palabra. */
export function splitAround(sentence: string, word: string): { before: string; match: string; after: string } {
  const w = cleanWord(word);
  const at = w ? sentence.toLocaleLowerCase('en').indexOf(w.toLocaleLowerCase('en')) : -1;
  if (at < 0) return { before: sentence, match: '', after: '' };
  return { before: sentence.slice(0, at), match: sentence.slice(at, at + w.length), after: sentence.slice(at + w.length) };
}

/** CSV (separado por «;», como lo abre Excel en España) para llevarlo a Anki u otra app. */
export function vocabToCsv(list: VocabEntry[]): string {
  const cell = (s: string) => `"${(s ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const rows = [['Palabra', 'Traducción', 'Frase del libro', 'Libro', 'Página'].map(cell).join(';')];
  for (const e of list) rows.push([e.word, e.translation, e.context, e.bookTitle, e.page === null ? '' : String(e.page + 1)].map(cell).join(';'));
  return '﻿' + rows.join('\r\n');
}
