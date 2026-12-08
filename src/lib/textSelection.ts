// Selección de texto fina sobre las capas de texto de PDF.js.
// Sin esto, en Chrome, al arrastrar por un hueco entre líneas la selección salta
// hasta el final de la página. Es la misma técnica del visor oficial de PDF.js:
// un bloque invisible («endOfContent») que se coloca justo detrás del punto donde
// acaba la selección mientras se arrastra.

const layers = new Map<HTMLElement, HTMLElement>();
let listening = false;
let prevRange: Range | null = null;
let pointerDown = false;

function reset(endDiv: HTMLElement, layer: HTMLElement) {
  layer.append(endDiv);
  endDiv.style.width = '';
  endDiv.style.height = '';
  endDiv.style.userSelect = '';
  layer.classList.remove('selecting');
}

function onSelectionChange() {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) {
    layers.forEach(reset);
    return;
  }
  const active = new Set<HTMLElement>();
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    for (const layer of layers.keys()) {
      if (!active.has(layer) && range.intersectsNode(layer)) active.add(layer);
    }
  }
  for (const [layer, endDiv] of layers) {
    if (active.has(layer)) layer.classList.add('selecting');
    else reset(endDiv, layer);
  }
  if (!pointerDown) return;

  const range = selection.getRangeAt(0);
  const modifyStart =
    prevRange !== null &&
    (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
      range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
  let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
  if (anchor && anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
  if (!modifyStart && range.endOffset === 0 && anchor) {
    // La selección acaba al principio de un nodo: el ancla real es el anterior con texto.
    let guard = 0;
    do {
      while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
      anchor = anchor?.previousSibling ?? null;
      guard++;
    } while (anchor && !anchor.childNodes.length && guard < 1000);
  }
  const parentLayer = (anchor as Element | null)?.parentElement?.closest<HTMLElement>('.textLayer') ?? null;
  const endDiv = parentLayer ? layers.get(parentLayer) : undefined;
  if (anchor && parentLayer && endDiv && anchor.parentElement) {
    endDiv.style.width = parentLayer.style.width;
    endDiv.style.height = parentLayer.style.height;
    endDiv.style.userSelect = 'text';
    anchor.parentElement.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
  }
  prevRange = range.cloneRange();
}

/** Punto de texto (nodo + posición) más cercano a (x, y) dentro de una capa de texto. */
function closestTextPoint(layer: HTMLElement, x: number, y: number): { node: Text; offset: number } | null {
  let best: { span: HTMLElement; rect: DOMRect; score: number } | null = null;
  for (const span of layer.querySelectorAll<HTMLElement>('span')) {
    const text = span.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent) continue;
    const rect = span.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const score = dy * 1000 + dx;
    if (!best || score < best.score) best = { span, rect, score };
  }
  if (!best) return null;
  const node = best.span.firstChild as Text;
  const len = node.textContent?.length ?? 0;
  if (x >= best.rect.right) return { node, offset: len };
  if (x <= best.rect.left) return { node, offset: 0 };
  const caret = document.caretRangeFromPoint?.(x, (best.rect.top + best.rect.bottom) / 2);
  if (caret && caret.startContainer === node) return { node, offset: Math.min(caret.startOffset, len) };
  // Algo tapa el texto (una nota): calculamos la letra por proporción.
  const ratio = (x - best.rect.left) / best.rect.width;
  return { node, offset: Math.max(0, Math.min(len, Math.round(len * ratio))) };
}

/** Si al soltar la selección se ha escapado al final de la capa, la recorta hasta el puntero. */
function clampSelectionEnd(x: number, y: number) {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return;
  const layerOf = (n: Node | null) => {
    const el = n && (n.nodeType === Node.TEXT_NODE ? n.parentElement : (n as Element));
    const l = el?.closest<HTMLElement>('.textLayer') ?? null;
    return l && layers.has(l) ? l : null;
  };
  const focus = sel.focusNode;
  // Acaba dentro de una palabra de la página y cerca del puntero: está bien.
  if (focus.nodeType === Node.TEXT_NODE && layerOf(focus) && focus.parentElement) {
    const r = focus.parentElement.getBoundingClientRect();
    const near = y >= r.top - r.height && y <= r.bottom + r.height;
    if (near) return;
  }
  // Si no, la recortamos en la página que hay bajo el puntero (o en la del inicio).
  let layer: HTMLElement | null = null;
  for (const l of layers.keys()) {
    const r = l.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      layer = l;
      break;
    }
  }
  layer ??= layerOf(sel.anchorNode);
  if (!layer || !layerOf(sel.anchorNode)) return;
  const fix = closestTextPoint(layer, x, y);
  if (!fix) return;
  try {
    sel.setBaseAndExtent(sel.anchorNode, sel.anchorOffset, fix.node, fix.offset);
  } catch {
    /* si el navegador no lo admite, se queda la selección tal cual */
  }
}

function onPointerUp(e?: Event) {
  if (pointerDown && e instanceof PointerEvent) clampSelectionEnd(e.clientX, e.clientY);
  pointerDown = false;
  prevRange = null;
  layers.forEach(reset);
}

function ensureListeners() {
  if (listening) return;
  listening = true;
  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('pointerup', onPointerUp);
  window.addEventListener('blur', onPointerUp);
}

/** Registra una capa de texto ya dibujada. Devuelve la función para quitarla. */
export function registerTextLayer(layer: HTMLElement): () => void {
  ensureListeners();
  let endDiv = layer.querySelector<HTMLElement>(':scope > .endOfContent');
  if (!endDiv) {
    endDiv = document.createElement('div');
    endDiv.className = 'endOfContent';
    layer.append(endDiv);
  }
  const end = endDiv;
  const down = () => {
    pointerDown = true;
    prevRange = null;
    layer.classList.add('selecting');
  };
  layer.addEventListener('pointerdown', down);
  layers.set(layer, end);
  return () => {
    layer.removeEventListener('pointerdown', down);
    layers.delete(layer);
    end.remove();
  };
}

// --- Palabras enteras ----------------------------------------------------------
// Al subrayar o citar, si la selección empieza o acaba a mitad de palabra, se
// amplía hasta la palabra completa (como hacen los lectores de libros).

const WORD_CHAR = /[\p{L}\p{N}'’-]/u;

/** Límites ampliados a palabra completa dentro de un mismo texto. */
export function wordBounds(text: string, start: number, end: number): [number, number] {
  let s = Math.max(0, Math.min(text.length, Math.floor(start) || 0));
  let e = Math.max(s, Math.min(text.length, Math.floor(end) || 0));
  if (s < text.length && WORD_CHAR.test(text[s])) while (s > 0 && WORD_CHAR.test(text[s - 1])) s--;
  if (e > 0 && WORD_CHAR.test(text[e - 1])) while (e < text.length && WORD_CHAR.test(text[e])) e++;
  return [s, e];
}

/** Amplía la selección actual a palabras enteras. Devuelve true si la ha cambiado. */
export function snapSelectionToWords(): boolean {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return false;
  const range = sel.getRangeAt(0);
  const r = range.cloneRange();
  let changed = false;
  const sc = range.startContainer;
  if (sc.nodeType === Node.TEXT_NODE) {
    const t = sc.textContent ?? '';
    const [s] = wordBounds(t, range.startOffset, range.startOffset);
    if (s !== range.startOffset) {
      r.setStart(sc, s);
      changed = true;
    }
  }
  const ec = range.endContainer;
  if (ec.nodeType === Node.TEXT_NODE) {
    const t = ec.textContent ?? '';
    const [, e] = wordBounds(t, range.endOffset, range.endOffset);
    if (e !== range.endOffset) {
      r.setEnd(ec, e);
      changed = true;
    }
  }
  if (!changed) return false;
  sel.removeAllRanges();
  sel.addRange(r);
  return true;
}
