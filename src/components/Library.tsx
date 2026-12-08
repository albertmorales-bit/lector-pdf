// Biblioteca: abrir un PDF nuevo y volver a los libros recientes.
import { useEffect, useRef, useState } from 'react';
import { deleteBook, exportAll, importAll, listBooks, type BookRecord } from '../lib/db';
import { parseBackup } from '../lib/backup';
import { Icon } from './Icon';
import { GeminiKeyForm } from './GeminiKeyForm';
import { WEB_MODE } from '../lib/webApi';
import { BarraCuenta } from './Cuenta';
import { esAvisoLimiteLibros, limiteDeLibros, onCambioCuenta } from '../lib/cuenta';

interface Props {
  busy: string | null;
  error: string | null;
  onFiles: (files: FileList | File[]) => void;
  onOpen: (id: string) => void;
}

const fmtDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

function relative(ts: number): string {
  const diff = Date.now() - ts;
  const day = 86_400_000;
  if (!Number.isFinite(diff) || diff < 0) return '';
  if (diff < day && new Date(ts).getDate() === new Date().getDate()) return 'hoy';
  if (diff < 2 * day) return 'ayer';
  if (diff < 7 * day) return `hace ${Math.floor(diff / day)} días`;
  return fmtDate.format(ts);
}

function fmtSize(bytes: number): string {
  if (!(bytes > 0)) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export function Library({ busy, error, onFiles, onOpen }: Props) {
  const [books, setBooks] = useState<BookRecord[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  const [withFiles, setWithFiles] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{ ok: boolean; text: string; planes?: boolean } | null>(null);

  const refresh = () =>
    listBooks()
      .then(setBooks)
      .catch(() => setBooks([]));

  useEffect(() => {
    refresh();
  }, []);

  // Límite de libros del plan (solo en la web; sin límite, null).
  const [maxLibros, setMaxLibros] = useState<number | null>(null);
  useEffect(() => {
    if (!WEB_MODE) return;
    const leer = () => void limiteDeLibros().then(setMaxLibros);
    leer();
    return onCambioCuenta(leer);
  }, []);

  const remove = async (b: BookRecord) => {
    if (!window.confirm(`¿Quitar «${b.title}» de la biblioteca?\n\nSe borra la copia guardada en este navegador. El archivo original de tu ordenador no se toca.`)) return;
    await deleteBook(b.id);
    refresh();
  };

  const download = async () => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const data = await exportAll(withFiles);
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lector-copia-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setBackupMsg({
        ok: true,
        text: `Copia descargada (${fmtSize(blob.size) || '0 KB'}): ${data.books.length} libro${data.books.length === 1 ? '' : 's'}${withFiles ? ' con sus PDF' : ' sin los PDF'}, ${data.highlights.length} subrayados y ${data.notes.length} notas.`,
      });
    } catch {
      setBackupMsg({ ok: false, text: 'No se ha podido preparar la copia. Si tienes muchos PDF grandes, prueba sin incluirlos.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const restore = async (f: File) => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(await f.text());
      } catch {
        setBackupMsg({ ok: false, text: 'Ese archivo no se puede leer como copia (no es un .json válido).' });
        return;
      }
      const parsed = parseBackup(raw);
      if ('error' in parsed) {
        setBackupMsg({ ok: false, text: parsed.error });
        return;
      }
      // En el plan Gratis de la web, la copia tampoco puede pasar del límite de libros.
      const max = WEB_MODE ? await limiteDeLibros() : null;
      const r = await importAll(parsed.data, max);
      const parts = [`${r.books} libro${r.books === 1 ? '' : 's'}`, `${r.highlights} subrayados`, `${r.notes} notas`, `${r.notebooks} cuadernos`, `${r.vocab} palabras`];
      let text = `Copia restaurada: ${parts.join(', ')}.`;
      if (r.booksWithoutFile)
        text += ` ${r.booksWithoutFile} libro${r.booksWithoutFile === 1 ? '' : 's'} no venía${r.booksWithoutFile === 1 ? '' : 'n'} con su PDF: ábrelo${r.booksWithoutFile === 1 ? '' : 's'} de nuevo y aparecerán tus anotaciones.`;
      if (r.booksOverLimit)
        text += ` ${r.booksOverLimit} libro${r.booksOverLimit === 1 ? '' : 's'} no ha${r.booksOverLimit === 1 ? '' : 'n'} entrado porque en el plan Gratis caben ${max ?? 0}; sus notas y subrayados sí están guardados y aparecerán si lo${r.booksOverLimit === 1 ? '' : 's'} vuelves a abrir cuando tengas hueco o con Plus.`;
      if (parsed.skipped) text += ` Se han saltado ${parsed.skipped} elementos dañados.`;
      setBackupMsg({ ok: true, text, planes: r.booksOverLimit > 0 });
      refresh();
    } catch {
      setBackupMsg({ ok: false, text: 'No se ha podido restaurar la copia (puede que falte espacio en el navegador).' });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="library">
      {WEB_MODE && <BarraCuenta onBiblioteca={() => window.scrollTo({ top: 0 })} />}
      <header className="lib-head">
        <p className="lib-kicker">Lector</p>
        <h1>Tu biblioteca</h1>
        <p className="muted lib-lede">Los libros se guardan solo en este navegador. Nada sale de tu ordenador.</p>
      </header>

      <button className="drop-zone" onClick={() => input.current?.click()} disabled={!!busy}>
        <Icon name="open" size={22} />
        <span className="drop-title">{busy ?? 'Abrir un PDF'}</span>
        <span className="muted">o arrástralo a cualquier parte de la ventana</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {import.meta.env.DEV && (
        <p className="muted dev-sample">
          <button
            className="link-btn"
            disabled={!!busy}
            onClick={async () => {
              const res = await fetch(import.meta.env.BASE_URL + 'muestra.pdf');
              if (res.ok) onFiles([new File([await res.blob()], 'muestra.pdf', { type: 'application/pdf' })]);
            }}
          >
            Abrir el libro de muestra
          </button>{' '}
          (solo en modo de desarrollo)
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
          {esAvisoLimiteLibros(error) && (
            <>
              {' '}
              <a href="#/precios">Ver planes</a>
            </>
          )}
        </p>
      )}

      {books && books.length > 0 && (
        <section className="lib-list" aria-label="Libros recientes">
          <h2>Recientes</h2>
          {maxLibros !== null && (
            <p className={'muted lib-cupo' + (books.length >= maxLibros ? ' is-lleno' : '')}>
              {books.length > maxLibros ? `Tienes ${books.length} libros; en el plan Gratis caben ${maxLibros}` : `${books.length} de ${maxLibros} libros del plan Gratis`} · <a href="#/precios">Libros sin límite con Plus</a>
            </p>
          )}
          <ul>
            {books.map((b) => {
              const pct = b.pageCount > 0 && b.position ? Math.round(((b.position.page + b.position.fraction) / b.pageCount) * 100) : 0;
              return (
                <li key={b.id} className="book-row">
                  <button className="book-open" onClick={() => onOpen(b.id)}>
                    <span className="book-title">{b.title}</span>
                    <span className="book-meta muted">
                      {b.position ? `Página ${b.position.page + 1} de ${b.pageCount}` : `${b.pageCount} páginas`}
                      {' · '}
                      {relative(b.lastOpenedAt)}
                      {b.size ? ` · ${fmtSize(b.size)}` : ''}
                    </span>
                    <span className="book-bar" aria-hidden="true">
                      <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }} />
                    </span>
                  </button>
                  <button className="icon-btn book-del" onClick={() => remove(b)} aria-label={`Quitar ${b.title}`} title="Quitar de la biblioteca">
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="lib-backup" aria-label="Copia de seguridad">
        <h2>Copia de seguridad</h2>
        <p className="muted">
          Todo vive en este navegador: si borras sus datos, se pierde. Descarga una copia de vez en cuando y guárdala donde quieras.
        </p>
        <div className="lib-backup-row">
          <button className="btn btn-ink" onClick={download} disabled={backupBusy}>
            <Icon name="open" size={16} /> Descargar copia
          </button>
          <button className="btn" onClick={() => restoreInput.current?.click()} disabled={backupBusy}>
            Restaurar una copia…
          </button>
          <label className="lib-backup-check">
            <input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.target.checked)} /> Incluir los PDF (archivo más pesado)
          </label>
        </div>
        <input
          ref={restoreInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) restore(f);
          }}
        />
        {backupBusy && <p className="muted">Un momento…</p>}
        {backupMsg && (
          <p className={backupMsg.ok ? 'lib-backup-ok' : 'notice'} role={backupMsg.ok ? 'status' : 'alert'}>
            {backupMsg.text}
            {backupMsg.planes && (
              <>
                {' '}
                <a href="#/precios">Ver planes</a>
              </>
            )}
          </p>
        )}
      </section>

      {WEB_MODE && (
        <section className="lib-backup" aria-label="Inteligencia artificial">
          <h2>Opción avanzada: IA gratis con tu clave de Gemini</h2>
          <p className="muted">
            Con tu <a href="#/entrar">cuenta</a> tienes preguntas y traducciones con IA sin poner nada. Si prefieres no tener cupo, pega aquí tu propia clave gratuita de Gemini: se guarda solo en este navegador y la copia de seguridad no la incluye.
          </p>
          <GeminiKeyForm />
        </section>
      )}

      <footer className="lib-foot muted">
        Pulsa <kbd>?</kbd> dentro de un libro para ver los atajos.
      </footer>
    </div>
  );
}
