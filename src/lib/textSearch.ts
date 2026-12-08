// Búsqueda de texto tolerante: sin distinguir mayúsculas, tildes ni ligaduras (ﬁ = fi),
// y con los espacios y saltos de línea tratados como un único espacio.
// Trabaja sobre la lista de trozos de texto de una página (los que da PDF.js) y sabe
// traducir cada coincidencia de vuelta a «trozo + desplazamiento» para poder resaltarla.

export interface TextIndex {
  /** Texto normalizado (minúsculas, sin tildes, espacios colapsados). */
  text: string;
  /** Para cada carácter de `text`: trozo de origen. */
  item: Int32Array;
  /** Para cada carácter de `text`: desplazamiento dentro del trozo (unidades UTF-16). */
  offset: Int32Array;
  /** Para cada carácter de `text`: longitud del carácter de origen (0 si es un espacio virtual). */
  srcLen: Int32Array;
  /** Texto legible original (espacios colapsados), para fragmentos de contexto. */
  plain: string;
  /** Para cada carácter de `text`: posición en `plain`. */
  plainIdx: Int32Array;
}

const WS = /\s/u;
const MARKS = /\p{M}/gu;

export function normalizeChunk(s: string): string {
  return s.normalize('NFKD').replace(MARKS, '').replace(/­/g, '').toLowerCase();
}

export function normalizeQuery(q: string): string {
  return normalizeChunk(q).replace(/\s+/gu, ' ').trim();
}

export function buildIndex(items: string[]): TextIndex {
  const text: string[] = [];
  const item: number[] = [];
  const offset: number[] = [];
  const srcLen: number[] = [];
  const plainIdx: number[] = [];
  let plain = '';
  let lastWasSpace = true; // evita espacio inicial

  const pushSpace = (it: number, off: number, len: number) => {
    if (lastWasSpace) return;
    text.push(' ');
    item.push(it);
    offset.push(off);
    srcLen.push(len);
    plainIdx.push(plain.length);
    plain += ' ';
    lastWasSpace = true;
  };

  items.forEach((str, it) => {
    if (it > 0) pushSpace(it, 0, 0); // separación virtual entre trozos
    let off = 0;
    for (const ch of str ?? '') {
      const len = ch.length;
      if (WS.test(ch)) {
        pushSpace(it, off, len);
      } else {
        const norm = normalizeChunk(ch);
        if (norm.length > 0) {
          const pIdx = plain.length;
          plain += ch;
          for (const n of norm) {
            text.push(n);
            item.push(it);
            offset.push(off);
            srcLen.push(len);
            plainIdx.push(pIdx);
          }
          lastWasSpace = false;
        }
      }
      off += len;
    }
  });

  return {
    text: text.join(''),
    item: Int32Array.from(item),
    offset: Int32Array.from(offset),
    srcLen: Int32Array.from(srcLen),
    plain,
    plainIdx: Int32Array.from(plainIdx),
  };
}

/** Coincidencias [inicio, fin) en el texto normalizado. `query` debe venir de normalizeQuery. */
export function findMatches(index: TextIndex, query: string, limit = 2000): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (!query) return out;
  let from = 0;
  while (out.length < limit) {
    const at = index.text.indexOf(query, from);
    if (at < 0) break;
    out.push([at, at + query.length]);
    from = at + query.length;
  }
  return out;
}

export interface SourceRange {
  startItem: number;
  startOffset: number;
  endItem: number;
  endOffset: number;
}

/** Traduce una coincidencia del texto normalizado a posiciones en los trozos originales. */
export function toSourceRange(index: TextIndex, start: number, end: number): SourceRange | null {
  const n = index.text.length;
  if (!(start >= 0) || !(end > start) || end > n) return null;
  let s = start;
  while (s < end && index.srcLen[s] === 0) s++;
  let e = end - 1;
  while (e > s && index.srcLen[e] === 0) e--;
  if (index.srcLen[s] === 0) return null;
  return {
    startItem: index.item[s],
    startOffset: index.offset[s],
    endItem: index.item[e],
    endOffset: index.offset[e] + index.srcLen[e],
  };
}

/** Fragmento legible alrededor de una coincidencia, con «…» si se corta. */
export function snippet(index: TextIndex, start: number, end: number, radius = 48): { before: string; match: string; after: string } {
  const a = index.plainIdx[start] ?? 0;
  const lastPlain = index.plainIdx[Math.max(start, end - 1)] ?? a;
  const b = lastPlain + ((index.plain.codePointAt(lastPlain) ?? 0) > 0xffff ? 2 : 1);
  const from = Math.max(0, a - radius);
  const to = Math.min(index.plain.length, b + radius);
  return {
    before: (from > 0 ? '…' : '') + index.plain.slice(from, a).trimStart(),
    match: index.plain.slice(a, b),
    after: index.plain.slice(b, to).trimEnd() + (to < index.plain.length ? '…' : ''),
  };
}
