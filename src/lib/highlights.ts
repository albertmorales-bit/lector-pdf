// Resaltado de coincidencias de búsqueda con la «Custom Highlight API» del navegador:
// pinta los rangos sin tocar el HTML de la capa de texto (no rompe la selección).
import { buildIndex, findMatches, toSourceRange } from './textSearch';

const pageRanges = new Map<number, Range[]>();
let activeRange: Range | null = null;
let activePage = -1;

const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

function rebuild() {
  if (!supported) return;
  const all: Range[] = [];
  for (const rs of pageRanges.values()) all.push(...rs);
  CSS.highlights.set('search', new Highlight(...all));
  if (activeRange) CSS.highlights.set('search-active', new Highlight(activeRange));
  else CSS.highlights.delete('search-active');
}

function textNodes(container: HTMLElement): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
  return out;
}

/**
 * Calcula y registra los resaltados de una página. Devuelve el rango activo
 * (si `activeIndex` apunta a una coincidencia de esta página) para poder llevarlo a la vista.
 */
export function highlightPage(page: number, textLayer: HTMLElement, query: string, activeIndex: number | null): Range | null {
  if (!supported) return null;
  if (!query) {
    clearPage(page);
    return null;
  }
  const nodes = textNodes(textLayer);
  const index = buildIndex(nodes.map((n) => n.data));
  const ranges: Range[] = [];
  let active: Range | null = null;
  findMatches(index, query).forEach(([s, e], i) => {
    const src = toSourceRange(index, s, e);
    if (!src) return;
    const r = document.createRange();
    try {
      r.setStart(nodes[src.startItem], Math.min(src.startOffset, nodes[src.startItem].length));
      r.setEnd(nodes[src.endItem], Math.min(src.endOffset, nodes[src.endItem].length));
    } catch {
      return;
    }
    ranges.push(r);
    if (activeIndex === i) active = r;
  });
  pageRanges.set(page, ranges);
  if (active) {
    activeRange = active;
    activePage = page;
  } else if (activePage === page) {
    activeRange = null;
    activePage = -1;
  }
  rebuild();
  return active;
}

export function clearPage(page: number): void {
  if (!pageRanges.has(page) && activePage !== page) return;
  pageRanges.delete(page);
  if (activePage === page) {
    activeRange = null;
    activePage = -1;
  }
  rebuild();
}

export function clearAll(): void {
  pageRanges.clear();
  activeRange = null;
  activePage = -1;
  if (supported) {
    CSS.highlights.delete('search');
    CSS.highlights.delete('search-active');
  }
}
