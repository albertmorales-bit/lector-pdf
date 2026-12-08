// Una página del PDF: lienzo con la imagen + capa de texto invisible para seleccionar y buscar.
// Al cambiar el zoom el lienzo viejo se estira al momento y, pasado un instante, se redibuja nítido.
import { memo, useEffect, useRef } from 'react';
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist';
import { CSS_UNITS } from '../lib/layout';
import { safeOutputScale } from '../lib/zoom';
import { clearPage, highlightPage } from '../lib/highlights';
import type { Highlight, StickyNote } from '../lib/annotations';
import { StickyNoteView } from './StickyNoteView';
import { registerTextLayer } from '../lib/textSelection';

interface Props {
  doc: PDFDocumentProxy;
  index: number;
  top: number;
  width: number;
  height: number;
  zoom: number;
  query: string;
  /** Índice de la coincidencia activa dentro de esta página, o null. */
  activeMatch: number | null;
  /** Cambia cada vez que hay que llevar la coincidencia activa a la vista. */
  revealToken: number;
  onReveal: (rect: DOMRect) => void;
  highlights: Highlight[];
  notes: StickyNote[];
  focusNoteId: string | null;
  onNoteChange: (id: string, patch: Partial<StickyNote>) => void;
  onNoteDelete: (id: string) => void;
}

const RERENDER_DELAY = 140;

function PageViewImpl({
  doc,
  index,
  top,
  width,
  height,
  zoom,
  query,
  activeMatch,
  revealToken,
  onReveal,
  highlights,
  notes,
  focusNoteId,
  onNoteChange,
  onNoteDelete,
}: Props) {
  const canvasHost = useRef<HTMLDivElement>(null);
  const textHost = useRef<HTMLDivElement>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const textLayerRef = useRef<TextLayer | null>(null);
  const textReady = useRef(false);
  const unregisterSel = useRef<(() => void) | null>(null);
  const textRendered = useRef<Promise<void> | null>(null);
  const lastReveal = useRef(0);
  const highlightArgs = useRef({ query, activeMatch, revealToken, onReveal });
  highlightArgs.current = { query, activeMatch, revealToken, onReveal };

  const applyHighlights = () => {
    const host = textHost.current;
    if (!host || !textReady.current) return;
    const { query: q, activeMatch: a, revealToken: t, onReveal: reveal } = highlightArgs.current;
    const active = highlightPage(index, host, q, a);
    if (active && t !== lastReveal.current) {
      lastReveal.current = t;
      const rect = active.getBoundingClientRect();
      if (rect.height > 0) reveal(rect);
    }
  };

  // Dibujo del lienzo y de la capa de texto (con retardo si es un cambio de zoom).
  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    const firstPaint = !canvasHost.current?.firstChild;

    const run = async () => {
      try {
        const page = pageRef.current ?? (await doc.getPage(index + 1));
        if (cancelled) return;
        pageRef.current = page;
        const scale = zoom * CSS_UNITS;
        const viewport = page.getViewport({ scale });
        const os = safeOutputScale(viewport.width, viewport.height, window.devicePixelRatio || 1);

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width * os));
        canvas.height = Math.max(1, Math.floor(viewport.height * os));
        canvas.setAttribute('aria-hidden', 'true');
        renderTask = page.render({
          canvas,
          viewport,
          transform: os !== 1 ? [os, 0, 0, os, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;
        const host = canvasHost.current;
        if (host) host.replaceChildren(canvas); // cambio sin parpadeo: el viejo se quita cuando el nuevo está listo

        // Capa de texto
        const th = textHost.current;
        if (!th) return;
        if (textLayerRef.current) {
          await textRendered.current; // por si el primer dibujo aún no ha acabado
          if (cancelled) return;
          textLayerRef.current?.update({ viewport });
        } else {
          th.replaceChildren();
          const tl = new TextLayer({ textContentSource: page.streamTextContent(), container: th, viewport });
          textLayerRef.current = tl;
          textRendered.current = tl.render().catch(() => {});
          await textRendered.current;
          if (cancelled) return;
        }
        textReady.current = true;
        // Selección fina (ver lib/textSelection.ts); una vez por capa.
        if (!unregisterSel.current) unregisterSel.current = registerTextLayer(th);
        applyHighlights();
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name !== 'RenderingCancelledException' && !cancelled) {
          console.warn(`No se pudo dibujar la página ${index + 1}`, err);
          canvasHost.current?.setAttribute('data-error', 'true');
        }
      }
    };

    const timer = window.setTimeout(run, firstPaint ? 0 : RERENDER_DELAY);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      renderTask?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, index, zoom]);

  // Resaltados de búsqueda
  useEffect(() => {
    applyHighlights();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, activeMatch, revealToken]);

  // Limpieza al desmontar
  useEffect(
    () => () => {
      textLayerRef.current?.cancel();
      textLayerRef.current = null;
      unregisterSel.current?.();
      unregisterSel.current = null;
      textRendered.current = null;
      textReady.current = false;
      clearPage(index);
      pageRef.current?.cleanup();
    },
    [index],
  );

  return (
    <div
      className="page"
      data-page={index + 1}
      style={{
        top,
        width,
        height,
        ['--total-scale-factor' as string]: zoom * CSS_UNITS,
        ['--scale-round-x' as string]: '1px',
        ['--scale-round-y' as string]: '1px',
      }}
    >
      <div className="page-canvas" ref={canvasHost} />
      {highlights.length > 0 && (
        <div className="hl-layer" aria-hidden="true">
          {highlights.map((h) =>
            h.rects.map((r, k) => (
              <div
                key={h.id + k}
                className={`hl hl--${h.color}`}
                data-hl={h.id}
                style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
              />
            )),
          )}
        </div>
      )}
      <div className="textLayer" ref={textHost} />
      {notes.length > 0 && (
        <div className="notes-layer">
          {notes.map((n) => (
            <StickyNoteView key={n.id} note={n} autoFocus={n.id === focusNoteId} onChange={onNoteChange} onDelete={onNoteDelete} />
          ))}
        </div>
      )}
    </div>
  );
}

export const PageView = memo(PageViewImpl);
