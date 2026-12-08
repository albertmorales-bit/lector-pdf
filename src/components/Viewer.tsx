// Zona de lectura con scroll continuo. Solo monta las páginas visibles y dos por cada lado
// (virtualización), así un libro de 1.000 páginas va igual de fluido que uno de 10.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  computeLayout,
  currentPage,
  positionFromScroll,
  scrollFromPosition,
  visibleRange,
  type PageSize,
  type ReadingPosition,
} from '../lib/layout';
import { PageView } from './PageView';
import type { Highlight, StickyNote } from '../lib/annotations';

export interface ViewerHandle {
  goTo: (pos: ReadingPosition) => void;
  getPosition: () => ReadingPosition;
  scrollByPages: (dir: 1 | -1) => void;
  element: () => HTMLDivElement | null;
}

export interface ActiveMatch {
  page: number;
  indexInPage: number;
  token: number;
}

interface Props {
  doc: PDFDocumentProxy;
  sizes: PageSize[];
  zoom: number;
  initialPosition?: ReadingPosition;
  query: string;
  active: ActiveMatch | null;
  onPosition: (pos: ReadingPosition, current: number) => void;
  onResize: (size: { width: number; height: number }) => void;
  /** Zoom con Ctrl + rueda o gesto de pellizco en el panel táctil. */
  onWheelZoom: (factor: number) => void;
  highlightsByPage: Map<number, Highlight[]>;
  notesByPage: Map<number, StickyNote[]>;
  focusNoteId: string | null;
  onNoteChange: (id: string, patch: Partial<StickyNote>) => void;
  onNoteDelete: (id: string) => void;
  /** Herramienta activa (cambia el cursor y lo que hace un clic). */
  tool: string;
}

const NO_HL: Highlight[] = [];
const NO_NOTES: StickyNote[] = [];

export const Viewer = forwardRef<ViewerHandle, Props>(function Viewer(
  {
    doc,
    sizes,
    zoom,
    initialPosition,
    query,
    active,
    onPosition,
    onResize,
    onWheelZoom,
    highlightsByPage,
    notesByPage,
    focusNoteId,
    onNoteChange,
    onNoteDelete,
    tool,
  },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => computeLayout(sizes, zoom), [sizes, zoom]);
  const layoutRef = useRef(layout);
  const anchor = useRef<ReadingPosition>(initialPosition ?? { page: 0, fraction: 0 });
  const [range, setRange] = useState<[number, number]>([0, Math.min(sizes.length - 1, 3)]);
  const rafRef = useRef(0);
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const l = layoutRef.current;
    const [a, b] = visibleRange(l, el.scrollTop, el.clientHeight, 2);
    setRange((prev) => (prev[0] === a && prev[1] === b ? prev : [a, b]));
    anchor.current = positionFromScroll(l, el.scrollTop);
    onPositionRef.current(anchor.current, currentPage(l, el.scrollTop, el.clientHeight));
  }, []);

  // Cuando cambia la geometría (zoom, tamaños) mantenemos el mismo punto del libro a la vista.
  useLayoutEffect(() => {
    const el = scroller.current;
    const prevLayout = layoutRef.current;
    layoutRef.current = layout;
    if (!el) return;
    const prevMax = Math.max(1, prevLayout.maxWidth - el.clientWidth);
    const xRatio = prevLayout.maxWidth > el.clientWidth ? el.scrollLeft / prevMax : 0.5;
    el.scrollTop = scrollFromPosition(layout, anchor.current);
    if (layout.maxWidth > el.clientWidth) el.scrollLeft = xRatio * Math.max(0, el.scrollWidth - el.clientWidth);
    update();
  }, [layout, update]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(update);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(rafRef.current);
    };
  }, [update]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      onResize({ width: el.clientWidth, height: el.clientHeight });
      update();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onResize, update]);

  // Ctrl + rueda (y pellizco en panel táctil, que el navegador envía igual): zoom suave.
  const wheelRef = useRef(onWheelZoom);
  wheelRef.current = onWheelZoom;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let acc = 0;
    let frame = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      acc += Math.max(-120, Math.min(120, delta));
      if (!frame) {
        frame = requestAnimationFrame(() => {
          wheelRef.current(Math.exp(-acc * 0.0025));
          acc = 0;
          frame = 0;
        });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      goTo: (pos) => {
        const el = scroller.current;
        if (!el) return;
        anchor.current = pos;
        el.scrollTop = scrollFromPosition(layoutRef.current, pos);
        update();
      },
      getPosition: () => anchor.current,
      scrollByPages: (dir) => {
        const el = scroller.current;
        if (!el) return;
        const l = layoutRef.current;
        const cur = currentPage(l, el.scrollTop, el.clientHeight);
        const target = Math.min(l.tops.length - 1, Math.max(0, cur + dir));
        el.scrollTop = scrollFromPosition(l, { page: target, fraction: 0 });
        update();
      },
      element: () => scroller.current,
    }),
    [update],
  );

  const onReveal = useCallback((rect: DOMRect) => {
    const el = scroller.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const targetY = box.top + el.clientHeight / 3;
    el.scrollTop += rect.top - targetY;
    const overflowX = rect.left < box.left || rect.right > box.right;
    if (overflowX) el.scrollLeft += rect.left - box.left - el.clientWidth / 2;
  }, []);

  const pages = [];
  // El ancho desplazable depende solo de las páginas montadas: una lámina apaisada
  // lejana no añade barra horizontal mientras lees páginas normales.
  let trackWidth = 0;
  for (let i = range[0]; i <= range[1]; i++) {
    if (i < 0 || i >= layout.tops.length) continue;
    if (layout.widths[i] > trackWidth) trackWidth = layout.widths[i];
    pages.push(
      <PageView
        key={i}
        doc={doc}
        index={i}
        top={layout.tops[i]}
        width={layout.widths[i]}
        height={layout.heights[i]}
        zoom={zoom}
        query={query}
        activeMatch={active && active.page === i ? active.indexInPage : null}
        revealToken={active && active.page === i ? active.token : 0}
        onReveal={onReveal}
        highlights={highlightsByPage.get(i) ?? NO_HL}
        notes={notesByPage.get(i) ?? NO_NOTES}
        focusNoteId={focusNoteId}
        onNoteChange={onNoteChange}
        onNoteDelete={onNoteDelete}
      />,
    );
  }

  return (
    <div className={`viewer tool-${tool}`} ref={scroller} tabIndex={-1} aria-label="Documento">
      <div className="viewer-track" style={{ height: layout.total, minWidth: trackWidth + 12 }}>
        {pages}
      </div>
    </div>
  );
});
