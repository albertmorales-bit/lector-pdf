// Modelo de las anotaciones y su geometría. Todas las posiciones se guardan
// relativas a la página (0 = borde izquierdo/superior, 1 = derecho/inferior),
// así no se mueven al cambiar el zoom ni el tamaño de la ventana.

export type HighlightColor = 'amarillo' | 'menta' | 'mandarina' | 'azul';
export type NoteColor = HighlightColor | 'texto';

export const HIGHLIGHT_COLORS: HighlightColor[] = ['amarillo', 'menta', 'mandarina', 'azul'];
export const NOTE_COLORS: NoteColor[] = ['amarillo', 'menta', 'mandarina', 'azul', 'texto'];
export const COLOR_LABEL: Record<NoteColor, string> = {
  amarillo: 'Amarillo',
  menta: 'Menta',
  mandarina: 'Mandarina',
  azul: 'Azul',
  texto: 'Sin fondo (texto libre)',
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Highlight {
  id: string;
  bookId: string;
  page: number;
  rects: Rect[];
  text: string;
  color: HighlightColor;
  createdAt: number;
}

export interface StickyNote {
  id: string;
  bookId: string;
  page: number;
  x: number;
  y: number;
  /** Ancho relativo al ancho de la página. */
  w: number;
  /** Alto relativo al alto de la página. */
  h: number;
  text: string;
  color: NoteColor;
  /** Tamaño de letra en puntos de la página (escala con el zoom). */
  fontSize: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export const NOTE_MIN_W = 0.12;
export const NOTE_MIN_H = 0.05;
export const FONT_MIN = 6;
export const FONT_MAX = 40;

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/**
 * Convierte los rectángulos de una selección (en píxeles de pantalla) a rectángulos
 * relativos a la página, descarta los vacíos o gigantes y une los de una misma línea.
 */
export function normalizeRects(
  clientRects: Array<{ left: number; top: number; width: number; height: number }>,
  page: { left: number; top: number; width: number; height: number },
): Rect[] {
  if (!(page.width > 0) || !(page.height > 0)) return [];
  const rel: Rect[] = [];
  for (const r of clientRects) {
    if (!(r.width > 0.5) || !(r.height > 0.5)) continue;
    if (r.height > page.height * 0.2) continue; // bloques enteros (p. ej. fin de contenido)
    const x = (r.left - page.left) / page.width;
    const y = (r.top - page.top) / page.height;
    const w = r.width / page.width;
    const h = r.height / page.height;
    // Recorta a la página
    const x0 = clamp01(x);
    const y0 = clamp01(y);
    const x1 = clamp01(x + w);
    const y1 = clamp01(y + h);
    if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;
    rel.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return mergeLineRects(rel);
}

/** Une rectángulos que están en la misma línea y se tocan o casi. */
export function mergeLineRects(rects: Rect[]): Rect[] {
  const sorted = rects.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Rect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const overlapY = Math.min(last.y + last.h, r.y + r.h) - Math.max(last.y, r.y);
      const sameLine = overlapY > 0.5 * Math.min(last.h, r.h);
      const gap = r.x - (last.x + last.w);
      if (sameLine && gap < 0.8 * Math.max(last.h, r.h)) {
        const x0 = Math.min(last.x, r.x);
        const y0 = Math.min(last.y, r.y);
        const x1 = Math.max(last.x + last.w, r.x + r.w);
        const y1 = Math.max(last.y + last.h, r.y + r.h);
        out[out.length - 1] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

/** ¿El punto (relativo a la página) cae dentro de algún rectángulo del subrayado? */
export function hitHighlight(highlights: Highlight[], x: number, y: number): Highlight | null {
  // Recorremos al revés: el último creado queda «encima».
  for (let i = highlights.length - 1; i >= 0; i--) {
    for (const r of highlights[i].rects) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return highlights[i];
    }
  }
  return null;
}

/** Subrayados de una página que se solapan con alguno de los rectángulos dados (una selección). */
export function highlightsOverlapping(highlights: Highlight[], rects: Highlight['rects']): Highlight[] {
  const hit = (a: Highlight['rects'][number], b: Highlight['rects'][number]) =>
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.002 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.002;
  return highlights.filter((h) => h.rects.some((r) => rects.some((s) => hit(r, s))));
}

/** Mantiene una nota dentro de la página y con un tamaño razonable. */
export function clampNote<T extends Pick<StickyNote, 'x' | 'y' | 'w' | 'h' | 'fontSize'>>(n: T): T {
  const w = Math.min(1, Math.max(NOTE_MIN_W, Number.isFinite(n.w) ? n.w : 0.3));
  const h = Math.min(1, Math.max(NOTE_MIN_H, Number.isFinite(n.h) ? n.h : 0.15));
  const x = Math.min(1 - w, Math.max(0, Number.isFinite(n.x) ? n.x : 0));
  const y = Math.min(1 - h, Math.max(0, Number.isFinite(n.y) ? n.y : 0));
  const fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Number.isFinite(n.fontSize) ? n.fontSize : 11));
  return { ...n, x, y, w, h, fontSize };
}

export function createNote(bookId: string, page: number, x: number, y: number, color: NoteColor = 'amarillo'): StickyNote {
  const now = Date.now();
  return clampNote({
    id: newId(),
    bookId,
    page,
    x,
    y,
    w: 0.3,
    h: 0.14,
    text: '',
    color,
    fontSize: 11,
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  });
}

/** Primer punto (arriba a la izquierda) de un subrayado o nota, para ordenar y saltar. */
export function anchorY(a: { rects: Rect[] } | { y: number }): number {
  if ('rects' in a) return a.rects.length ? Math.min(...a.rects.map((r) => r.y)) : 0;
  return a.y;
}

/** Texto en Markdown con el cuaderno, los subrayados y las notas de un libro. */
/** Un cuaderno con su título (general o de capítulo), para exportar. */
export interface NotebookSection {
  heading: string;
  content: string;
}

export function toMarkdown(title: string, notebook: string | NotebookSection[], highlights: Highlight[], notes: StickyNote[]): string {
  type Item = { page: number; y: number; line: string };
  const items: Item[] = [
    ...highlights.map((h) => ({ page: h.page, y: anchorY(h), line: `- p. ${h.page + 1} · ${COLOR_LABEL[h.color].toLowerCase()}: «${h.text.replace(/\s+/g, ' ').trim()}»` })),
    ...notes
      .filter((n) => n.text.trim())
      .map((n) => ({ page: n.page, y: n.y, line: `- p. ${n.page + 1} · nota: ${n.text.replace(/\s*\n\s*/g, ' / ').trim()}` })),
  ].sort((a, b) => a.page - b.page || a.y - b.y);
  const parts = [`# ${title}`, ''];
  if (typeof notebook === 'string') {
    if (notebook.trim()) parts.push('## Mis notas', '', notebook.trim(), '');
  } else {
    const filled = notebook.filter((s) => s.content.trim());
    if (filled.length) {
      parts.push('## Mis notas', '');
      for (const s of filled) parts.push(`### ${s.heading.replace(/\s+/g, ' ').trim() || 'Sin título'}`, '', s.content.trim(), '');
    }
  }
  if (items.length) parts.push('## Subrayados y notas en el libro', '', ...items.map((i) => i.line), '');
  return parts.join('\n');
}

/**
 * Desde el 15-12-2026 hay un solo cuaderno por libro. Lo que hubiera en los antiguos cuadernos
 * de capítulo se añade al final del general, en el orden del libro y con su título, para no perder nada.
 */
export function unirCuadernos(general: string, capitulos: { title?: unknown; from?: unknown; content?: unknown }[]): string {
  const conTexto = capitulos
    .filter((c) => typeof c.content === 'string' && c.content.trim())
    .map((c) => ({ title: String(c.title ?? '').trim() || 'Sin título', from: Number.isFinite(c.from) ? (c.from as number) : 0, content: (c.content as string).trim() }))
    .sort((a, b) => a.from - b.from);
  if (!conTexto.length) return general;
  const bloques = conTexto.map((c) => `## ${c.title} (desde la p. ${c.from + 1})\n\n${c.content}`);
  return [general.trim(), ...bloques].filter(Boolean).join('\n\n') + '\n\n';
}
