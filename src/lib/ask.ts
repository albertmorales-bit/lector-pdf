// Asistente de lectura: qué texto del libro se envía según el alcance elegido, cuánto
// cuesta, cómo se lee la respuesta que llega a trozos y cómo se pinta (negritas, listas
// y referencias a páginas que se pueden pulsar).
import type { OutlineEntry } from './pdf';

export type AskScope = 'seleccion' | 'pagina' | 'cercanas' | 'capitulo' | 'libro';
/** gratis = Gemini (nivel gratuito de Google); rapida y fondo = Claude (de pago). */
export type AskMode = 'gratis' | 'rapida' | 'fondo';

export const SCOPE_LABEL: Record<AskScope, string> = {
  seleccion: 'Lo seleccionado',
  pagina: 'Esta página',
  cercanas: 'Páginas cercanas (±2)',
  capitulo: 'Este capítulo',
  libro: 'Todo el libro',
};

export const MODE_LABEL: Record<AskMode, string> = {
  gratis: 'Gratis',
  rapida: 'Rápido',
  fondo: 'A fondo',
};

/** Pregunta que se lanza con «Explícamelo» desde una selección larga. */
export const EXPLAIN_Q = 'Explícame este fragmento en español: qué dice, qué quiere decir y cualquier término difícil.';

/** Igual que en el servidor: por encima no se envía (tarifa barata de Haiku y respuestas ágiles). */
export const MAX_CONTEXT_CHARS = 240_000;
/** Un capítulo nunca se toma de más de estas páginas (por si el índice es raro). */
const MAX_CHAPTER_PAGES = 80;
const NEAR = 2;

export interface PageRange {
  from: number; // índice 0
  to: number; // índice 0, incluido
  title?: string;
}

/** Entradas del índice con página, en orden, del nivel que mejor representa «capítulos». */
function chapterEntries(outline: OutlineEntry[]): OutlineEntry[] {
  let level = outline;
  // Si arriba solo hay 1-2 entradas (p. ej. el título del libro), bajamos un nivel.
  if (level.filter((e) => e.page !== null).length < 3) {
    const children = level.flatMap((e) => e.children);
    if (children.filter((e) => e.page !== null).length >= 3) level = children;
  }
  return level.filter((e) => e.page !== null).sort((a, b) => (a.page as number) - (b.page as number));
}

/** Capítulo que contiene la página actual, según el índice del PDF. */
export function chapterRange(outline: OutlineEntry[] | null, current: number, numPages: number): PageRange | null {
  if (!outline?.length || numPages <= 0) return null;
  const entries = chapterEntries(outline);
  let start = -1;
  for (let i = 0; i < entries.length; i++) if ((entries[i].page as number) <= current) start = i;
  if (start < 0) return null;
  const from = entries[start].page as number;
  const nextPage = entries.slice(start + 1).find((e) => (e.page as number) > from)?.page;
  let to = (nextPage ?? numPages) - 1;
  to = Math.min(to, numPages - 1, from + MAX_CHAPTER_PAGES - 1);
  if (to < from) to = from;
  return { from, to, title: entries[start].title };
}

/** Clave estable de un capítulo para guardar su cuaderno. */
export function chapterKey(r: PageRange): string {
  return `${r.from}|${(r.title ?? '').trim()}`;
}

/** Todos los capítulos del índice, en orden y con el mismo criterio que chapterRange. */
export function chapterList(outline: OutlineEntry[] | null, numPages: number): PageRange[] {
  if (!outline?.length || numPages <= 0) return [];
  const starts = [...new Set(chapterEntries(outline).map((e) => e.page as number))].filter((p) => p >= 0 && p < numPages);
  const out: PageRange[] = [];
  for (const p of starts) {
    const r = chapterRange(outline, p, numPages);
    if (r && r.from === p) out.push(r);
  }
  return out;
}

/** Páginas que cubre cada alcance (la selección se trata aparte). */
export function scopeRange(scope: AskScope, current: number, numPages: number, outline: OutlineEntry[] | null): PageRange | null {
  const n = Math.max(0, Math.floor(numPages));
  if (n === 0) return null;
  const c = Math.min(n - 1, Math.max(0, Math.floor(Number.isFinite(current) ? current : 0)));
  switch (scope) {
    case 'pagina':
      return { from: c, to: c };
    case 'cercanas':
      return { from: Math.max(0, c - NEAR), to: Math.min(n - 1, c + NEAR) };
    case 'capitulo':
      return chapterRange(outline, c, n);
    case 'libro':
      return { from: 0, to: n - 1 };
    default:
      return null;
  }
}

export interface AssembledContext {
  text: string;
  pages: number; // páginas incluidas
  truncated: boolean; // no cupo todo
  empty: boolean; // no había texto (p. ej., PDF escaneado)
}

/** Junta el texto de las páginas con marcas [p. N] para que Claude pueda citar. */
export function assembleContext(pages: Array<{ page: number; text: string }>, maxChars = MAX_CONTEXT_CHARS): AssembledContext {
  let text = '';
  let count = 0;
  let truncated = false;
  let any = false;
  for (const { page, text: raw } of pages) {
    const body = (raw ?? '').replace(/\s+/g, ' ').trim();
    if (body) any = true;
    const block = `[p. ${page + 1}]\n${body || '(página sin texto)'}\n\n`;
    if (text.length + block.length > maxChars) {
      truncated = true;
      break;
    }
    text += block;
    count++;
  }
  return { text: text.trim(), pages: count, truncated, empty: !any };
}

export function selectionContext(selection: string, page: number | null): string {
  const t = selection.replace(/\s+/g, ' ').trim();
  return page === null ? t : `[p. ${page + 1}]\n${t}`;
}

// --- Coste -------------------------------------------------------------------

/** Precios en dólares por millón de tokens (diciembre de 2026, ver MEJORAS.md). */
const PRICES: Record<AskMode, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  gratis: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, // Gemini, nivel gratuito
  rapida: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }, // Haiku 5.5, peticiones ≤ 100.000 tokens
  fondo: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, // Sonnet 5.5
};

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);

export function costUSD(mode: AskMode, u: Partial<Usage>): number {
  const p = PRICES[mode];
  return (num(u.input) * p.input + num(u.output) * p.output + num(u.cacheRead) * p.cacheRead + num(u.cacheWrite) * p.cacheWrite) / 1e6;
}

/** Tokens aproximados de un texto (inglés ≈ 3 caracteres por token con el contador nuevo). */
export function estimateTokens(chars: number): number {
  return Math.ceil(num(chars) / 3);
}

/** Coste aproximado de una primera pregunta con este texto (lectura + respuesta de ~600 tokens). */
export function estimateFirstCost(mode: AskMode, contextChars: number): number {
  return costUSD(mode, { cacheWrite: estimateTokens(contextChars) + 400, output: 600 });
}

export function formatUSD(x: number): string {
  const v = num(x);
  if (v === 0) return '0 $';
  if (v < 0.01) return `${(v * 100).toLocaleString('es-ES', { maximumSignificantDigits: 2 })} céntimos de dólar`;
  return `${v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} $`;
}

// --- Respuesta a trozos ----------------------------------------------------------

export type AskEvent =
  | { t: string }
  | { warn: string }
  | { error: string }
  | { done: true; model?: string; usage?: Partial<Usage> };

/** Lee una respuesta NDJSON (una línea JSON por trozo). Ignora líneas rotas. */
export async function readNdjson(body: ReadableStream<Uint8Array>, onEvent: (e: AskEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const flushLine = (line: string) => {
    const s = line.trim();
    if (!s) return;
    try {
      onEvent(JSON.parse(s) as AskEvent);
    } catch {
      /* línea incompleta o rara: se ignora */
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      flushLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  buf += decoder.decode();
  flushLine(buf);
}

// --- Pintado de la respuesta -------------------------------------------------------

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'page'; text: string; page: number };
export type Block = { kind: 'p'; inline: Inline[] } | { kind: 'ul'; items: Inline[][] };

const PAGE_REF = /\b(pp?|págs?)\.\s?(\d{1,5})/giu;

function pageRefs(text: string, numPages: number): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(PAGE_REF)) {
    const n = Number(m[2]);
    if (!(n >= 1 && n <= numPages)) continue;
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: 'text', text: text.slice(last, at) });
    out.push({ kind: 'page', text: m[0], page: n - 1 });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function parseInline(text: string, numPages: number): Inline[] {
  const out: Inline[] = [];
  const parts = text.split(/\*\*(.+?)\*\*/g); // impares = negrita
  parts.forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) {
      out.push({ kind: 'bold', text: part });
      return;
    }
    // *cursiva* (Gemini la usa para los términos en inglés); un asterisco suelto se queda tal cual.
    part.split(/(?<![\w*])\*(?![\s*])(.+?)(?<![\s*])\*(?![\w*])/g).forEach((seg, j) => {
      if (!seg) return;
      if (j % 2 === 1) out.push({ kind: 'italic', text: seg });
      else out.push(...pageRefs(seg, numPages));
    });
  });
  return out;
}

/** Markdown mínimo: párrafos, listas con «- » o «1.» y **negrita**. Nada de HTML. */
export function parseAnswer(md: string, numPages: number): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Inline[][] | null = null;
  const endPara = () => {
    if (para.length) blocks.push({ kind: 'p', inline: parseInline(para.join(' '), numPages) });
    para = [];
  };
  const endList = () => {
    if (list?.length) blocks.push({ kind: 'ul', items: list });
    list = null;
  };
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    const item = /^(?:[-•*]|\d{1,2}[.)])\s+(.*)$/.exec(line);
    if (!line) {
      endPara();
      endList();
    } else if (item) {
      endPara();
      (list ??= []).push(parseInline(item[1].replace(/^#+\s*/, ''), numPages));
    } else {
      endList();
      para.push(line.replace(/^#+\s*/, ''));
    }
  }
  endPara();
  endList();
  return blocks;
}

/** Texto de la respuesta para el cuaderno (sin marcas de negrita ni cursiva). */
export function plainAnswer(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(?<![\w*])\*(?![\s*])(.+?)(?<![\s*])\*(?![\w*])/g, '$1')
    .trim();
}
