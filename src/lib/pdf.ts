// Conexión con PDF.js: abrir documentos, leer tamaños de página, índice y texto.
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PageSize } from './layout';
import { fractionFromDestTop } from './pdf-dest';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const BASE = import.meta.env.BASE_URL + 'pdfjs/';

export class PdfOpenError extends Error {
  constructor(message: string, readonly kind: 'password' | 'invalid' | 'other') {
    super(message);
  }
}

const tasks = new WeakMap<PDFDocumentProxy, { destroy: () => Promise<void> }>();

/** Cierra el documento y libera el worker y la memoria. */
export async function closePdf(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  const task = tasks.get(doc);
  tasks.delete(doc);
  await task?.destroy().catch(() => {});
}

/** Abre un PDF. Ojo: PDF.js se queda con `data` (lo pasa al worker) y después queda vacío.
 * No se copia a propósito: con un PDF grande la copia doblaba la memoria de la pestaña.
 * Quien llame no debe volver a usar `data` después. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    cMapUrl: BASE + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: BASE + 'standard_fonts/',
    wasmUrl: BASE + 'wasm/',
    iccUrl: BASE + 'iccs/',
  });
  let needsPassword = false;
  task.onPassword = () => {
    needsPassword = true;
    task.destroy();
  };
  try {
    const doc = await task.promise;
    tasks.set(doc, task);
    return doc;
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (needsPassword || name === 'PasswordException') {
      throw new PdfOpenError('Este PDF está protegido con contraseña. De momento no se pueden abrir PDF con contraseña.', 'password');
    }
    if (name === 'InvalidPDFException') {
      throw new PdfOpenError('El archivo no parece un PDF válido o está dañado.', 'invalid');
    }
    throw new PdfOpenError('No se ha podido abrir el PDF: ' + ((err as Error)?.message || 'error desconocido'), 'other');
  }
}

/** Tamaño en puntos de una página, ya girado si el PDF la declara rotada. */
export async function pageSize(doc: PDFDocumentProxy, index: number): Promise<PageSize> {
  const page = await doc.getPage(index + 1);
  const vp = page.getViewport({ scale: 1 });
  return { width: vp.width, height: vp.height };
}

/**
 * Lee los tamaños de todas las páginas por tandas, sin bloquear la interfaz.
 * `onBatch` recibe la lista completa cada vez que cambia algo.
 */
export async function loadAllPageSizes(
  doc: PDFDocumentProxy,
  first: PageSize,
  onBatch: (sizes: PageSize[]) => void,
  signal: { cancelled: boolean },
): Promise<void> {
  const n = doc.numPages;
  const sizes: PageSize[] = Array.from({ length: n }, () => first);
  let changed = false;
  const BATCH = 40;
  for (let start = 1; start < n; start += BATCH) {
    if (signal.cancelled) return;
    const end = Math.min(n, start + BATCH);
    const batch = await Promise.all(
      Array.from({ length: end - start }, (_, k) => pageSize(doc, start + k).catch(() => first)),
    );
    batch.forEach((s, k) => {
      const prev = sizes[start + k];
      if (Math.abs(prev.width - s.width) > 0.5 || Math.abs(prev.height - s.height) > 0.5) changed = true;
      sizes[start + k] = s;
    });
    if (changed && !signal.cancelled) {
      onBatch(sizes.slice());
      changed = false;
    }
    await new Promise((r) => setTimeout(r, 0));
  }
}

export async function documentTitle(doc: PDFDocumentProxy, fallback: string): Promise<string> {
  try {
    const meta = await doc.getMetadata();
    const title = (meta.info as { Title?: unknown } | undefined)?.Title;
    if (typeof title === 'string' && title.trim().length > 2 && !/^untitled$|^microsoft word/i.test(title.trim())) {
      return title.trim().slice(0, 200);
    }
  } catch {
    /* sin metadatos: usamos el nombre del archivo */
  }
  return fallback.replace(/\.pdf$/i, '');
}

export interface OutlineEntry {
  title: string;
  page: number | null;
  fraction: number;
  children: OutlineEntry[];
}

async function resolveDest(doc: PDFDocumentProxy, dest: unknown): Promise<{ page: number | null; fraction: number }> {
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return { page: null, fraction: 0 };
    const ref = explicit[0];
    const page =
      typeof ref === 'number' ? ref : ref && typeof ref === 'object' ? await doc.getPageIndex(ref as { num: number; gen: number }) : null;
    if (page === null || page < 0 || page >= doc.numPages) return { page: null, fraction: 0 };
    let fraction = 0;
    const kind = (explicit[1] as { name?: string } | undefined)?.name;
    const top = kind === 'XYZ' ? explicit[3] : kind === 'FitH' || kind === 'FitBH' ? explicit[2] : null;
    if (top != null) {
      const p = await doc.getPage(page + 1);
      fraction = fractionFromDestTop(top, p.view);
    }
    return { page, fraction };
  } catch {
    return { page: null, fraction: 0 };
  }
}

export async function loadOutline(doc: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const raw = await doc.getOutline().catch(() => null);
  if (!raw) return [];
  type RawItem = { title: string; dest: unknown; items?: RawItem[] };
  const walk = async (items: RawItem[], depth: number): Promise<OutlineEntry[]> =>
    Promise.all(
      items.map(async (it) => {
        const { page, fraction } = await resolveDest(doc, it.dest);
        return {
          title: (it.title || '').trim() || '(sin título)',
          page,
          fraction,
          children: depth < 6 && it.items?.length ? await walk(it.items, depth + 1) : [],
        };
      }),
    );
  return walk(raw as RawItem[], 0);
}

/** Trozos de texto de una página (los mismos que pinta la capa de texto). */
export async function pageTextItems(doc: PDFDocumentProxy, index: number): Promise<string[]> {
  const page = await doc.getPage(index + 1);
  const content = await page.getTextContent();
  return content.items.map((it) => ('str' in it ? it.str : ''));
}
