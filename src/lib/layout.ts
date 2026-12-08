// Geometría del visor: dónde empieza cada página, qué páginas se ven
// y cómo convertir «página + fracción» en posición de scroll (y al revés).
// Todo son funciones puras para poder probarlas sin navegador.

export interface PageSize {
  /** Ancho en puntos PDF (1 pt = 1/72 pulgadas). */
  width: number;
  /** Alto en puntos PDF. */
  height: number;
}

/** Posición de lectura independiente del zoom: página (0-based) y fracción recorrida de esa página (0-1). */
export interface ReadingPosition {
  page: number;
  fraction: number;
}

export interface Layout {
  tops: number[];
  widths: number[];
  heights: number[];
  /** Alto total del contenido en px CSS. */
  total: number;
  /** Ancho de la página más ancha en px CSS. */
  maxWidth: number;
}

export const PAGE_GAP = 20;
export const PAD_TOP = 28;
export const PAD_BOTTOM = 96;
/** 100 % de zoom = tamaño real en pantalla (96 px CSS por pulgada / 72 pt por pulgada). */
export const CSS_UNITS = 96 / 72;

const FALLBACK: PageSize = { width: 595, height: 842 }; // A4

function safeSize(s: PageSize | undefined): PageSize {
  if (!s || !(s.width > 0) || !(s.height > 0) || !Number.isFinite(s.width) || !Number.isFinite(s.height)) {
    return FALLBACK;
  }
  return s;
}

export function computeLayout(sizes: PageSize[], zoom: number): Layout {
  const scale = (Number.isFinite(zoom) && zoom > 0 ? zoom : 1) * CSS_UNITS;
  const tops: number[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  let y = PAD_TOP;
  let maxWidth = 0;
  for (const raw of sizes) {
    const s = safeSize(raw);
    const w = Math.floor(s.width * scale);
    const h = Math.floor(s.height * scale);
    tops.push(y);
    widths.push(w);
    heights.push(h);
    if (w > maxWidth) maxWidth = w;
    y += h + PAGE_GAP;
  }
  const total = sizes.length ? y - PAGE_GAP + PAD_BOTTOM : PAD_TOP + PAD_BOTTOM;
  return { tops, widths, heights, total, maxWidth };
}

/** Índice de la página que contiene la coordenada vertical `y` (el hueco entre páginas cuenta para la anterior). */
export function pageAt(layout: Layout, y: number): number {
  const n = layout.tops.length;
  if (n === 0) return 0;
  if (!Number.isFinite(y) || y <= layout.tops[0]) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Primera y última página a montar, con `overscan` páginas de margen por cada lado (precarga). */
export function visibleRange(layout: Layout, scrollTop: number, viewportHeight: number, overscan = 2): [number, number] {
  const n = layout.tops.length;
  if (n === 0) return [0, -1];
  const first = pageAt(layout, scrollTop);
  const last = pageAt(layout, scrollTop + Math.max(0, viewportHeight));
  return [Math.max(0, first - overscan), Math.min(n - 1, last + overscan)];
}

/** Página «actual»: la que ocupa la línea situada a un tercio de la pantalla. */
export function currentPage(layout: Layout, scrollTop: number, viewportHeight: number): number {
  return pageAt(layout, scrollTop + Math.max(0, viewportHeight) / 3);
}

export function positionFromScroll(layout: Layout, scrollTop: number): ReadingPosition {
  const n = layout.tops.length;
  if (n === 0) return { page: 0, fraction: 0 };
  const page = pageAt(layout, scrollTop);
  const h = layout.heights[page] || 1;
  const fraction = Math.min(1, Math.max(0, (scrollTop - layout.tops[page]) / h));
  return { page, fraction };
}

export function scrollFromPosition(layout: Layout, pos: ReadingPosition): number {
  const n = layout.tops.length;
  if (n === 0) return 0;
  const page = Math.min(n - 1, Math.max(0, Math.floor(Number.isFinite(pos.page) ? pos.page : 0)));
  const fraction = Math.min(1, Math.max(0, Number.isFinite(pos.fraction) ? pos.fraction : 0));
  // Al saltar al principio de una página dejamos un pequeño margen arriba.
  const top = fraction === 0 ? layout.tops[page] - PAGE_GAP / 2 : layout.tops[page] + fraction * layout.heights[page];
  return Math.max(0, Math.round(top));
}
