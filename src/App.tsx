// Raíz de la app: decide si se ve la biblioteca o un libro (según la dirección #/libro/<id>),
// gestiona el tema y la apertura de archivos (botón o arrastrar y soltar).
import { useCallback, useEffect, useState } from 'react';
import { fileHash, getBook, listBooks, requestPersistence, saveBook } from './lib/db';
import { closePdf, documentTitle, openPdf, PdfOpenError } from './lib/pdf';
import { loadTheme, nextTheme, saveTheme, type Theme } from './lib/prefs';
import { Library } from './components/Library';
import { Reader } from './components/Reader';
import { PaginaCuenta, rutaDesdeHash, type RutaCuenta } from './components/Cuenta';
import { WEB_MODE } from './lib/webApi';
import { avisoLimiteLibros, limiteDeLibros } from './lib/cuenta';

const MAX_BYTES = 300 * 1024 * 1024; // 300 MB: casi ningún libro pasa de 100 MB y por encima la pestaña puede quedarse sin memoria

/** Pantallas de cuenta (#/precios, #/entrar, #/cuenta): solo en la versión web con servidor. */
function cuentaFromHash(): RutaCuenta | null {
  return WEB_MODE ? rutaDesdeHash(window.location.hash) : null;
}

function bookFromHash(): string | null {
  const m = /^#\/libro\/([a-f0-9]{64})$/.exec(window.location.hash);
  return m ? m[1] : null;
}

export function App() {
  const [bookId, setBookId] = useState<string | null>(bookFromHash);
  const [cuenta, setCuenta] = useState<RutaCuenta | null>(cuentaFromHash);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  // Las pantallas de cuenta también se ven en el móvil (el resto de Lecturia es para ordenador).
  useEffect(() => {
    document.body.classList.toggle('pagina-cuenta', cuenta !== null);
  }, [cuenta]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onHash = () => {
      setBookId(bookFromHash());
      setCuenta(cuentaFromHash());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const open = useCallback((id: string) => {
    window.location.hash = `#/libro/${id}`;
  }, []);

  const exit = useCallback(() => {
    history.pushState(null, '', window.location.pathname);
    setBookId(null);
  }, []);

  const onFiles = useCallback(
    async (files: FileList | File[]) => {
      const file = Array.from(files).find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      setError(null);
      if (!file) {
        setError('Eso no parece un PDF. Arrastra o elige un archivo .pdf.');
        return;
      }
      if (file.size === 0) {
        setError('El archivo está vacío.');
        return;
      }
      if (file.size > MAX_BYTES) {
        setError('El archivo pesa más de 300 MB y el navegador podría quedarse sin memoria al abrirlo. Prueba con una versión más ligera del PDF.');
        return;
      }
      setBusy('Preparando el libro…');
      try {
        const buffer = await file.arrayBuffer();
        const id = await fileHash(buffer);
        // Plan Gratis de la web: hasta N libros. Volver a abrir uno que ya está no cuenta.
        if (WEB_MODE && !(await getBook(id))) {
          const max = await limiteDeLibros();
          if (max !== null && (await listBooks()).length >= max) {
            setError(avisoLimiteLibros(max));
            return;
          }
        }
        const doc = await openPdf(buffer);
        const title = await documentTitle(doc, file.name);
        const pageCount = doc.numPages;
        await closePdf(doc);
        const now = Date.now();
        await saveBook({ id, title, fileName: file.name, size: file.size, pageCount, addedAt: now, lastOpenedAt: now }, file);
        requestPersistence();
        open(id);
      } catch (err) {
        setError(
          err instanceof PdfOpenError
            ? err.message
            : (err as { name?: string })?.name === 'QuotaExceededError'
              ? 'No queda espacio en el navegador para guardar este libro. Quita alguno de la biblioteca.'
              : 'No se ha podido abrir el archivo.',
        );
      } finally {
        setBusy(null);
      }
    },
    [open],
  );

  // Arrastrar y soltar un PDF en cualquier parte de la ventana.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) onFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [onFiles]);

  const cycleTheme = useCallback(() => setTheme((t) => nextTheme(t)), []);

  return (
    <>
      {cuenta ? (
        <PaginaCuenta ruta={cuenta} />
      ) : bookId ? (
        <Reader key={bookId} bookId={bookId} theme={theme} onCycleTheme={cycleTheme} onExit={exit} />
      ) : (
        <Library busy={busy} error={error} onFiles={onFiles} onOpen={open} />
      )}
      {busy && bookId && <div className="toast">{busy}</div>}
      {error && bookId && (
        <div className="toast is-error" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <p>Suelta el PDF para abrirlo</p>
        </div>
      )}
    </>
  );
}
