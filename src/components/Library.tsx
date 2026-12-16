// Biblioteca: abrir un PDF nuevo y volver a los libros recientes.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { deleteBook, exportAll, importAll, listBooks, updateBook, type BookRecord } from '../lib/db';
import { parseBackup } from '../lib/backup';
import { Icon } from './Icon';
import { WEB_MODE } from '../lib/webApi';
import { BarraCuenta } from './Cuenta';
import { MisSubrayados } from './MisSubrayados';
import { diaDe, HITOS, leerRacha, rachaActual, siguienteHito, RACHA_PREMIO } from '../lib/racha';
import { esAvisoLimiteLibros, fechaLarga, limiteDeLibros, onCambioCuenta, quienSoy, type Yo } from '../lib/cuenta';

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

  // Libro de ejemplo (public/muestra.pdf, creado con scripts/crear-pdf-muestra.py): para probar sin tener un PDF a mano.
  const [sampleError, setSampleError] = useState(false);
  const openSample = async () => {
    setSampleError(false);
    try {
      const res = await fetch(import.meta.env.BASE_URL + 'muestra.pdf');
      if (!res.ok) throw new Error(String(res.status));
      onFiles([new File([await res.blob()], 'muestra.pdf', { type: 'application/pdf' })]);
    } catch {
      setSampleError(true);
    }
  };
  const empty = books !== null && books.length === 0;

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
      <header className={'lib-head' + (empty ? ' is-empty' : '')}>
        <div>
          {!WEB_MODE && <p className="lib-kicker">Lecturia</p>}
          <h1>Tu biblioteca</h1>
          <p className="muted lib-lede">Tus PDF se guardan en este navegador y no se suben a ningún sitio.</p>
        </div>
        {empty && <LibroDibujo />}
      </header>

      <button className="drop-zone" onClick={() => input.current?.click()} disabled={!!busy}>
        <span className="drop-emoji" aria-hidden="true">📖</span>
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
      <p className={'muted lib-sample' + (empty ? ' is-empty' : '')}>
        {empty ? '¿No tienes un PDF a mano? ' : ''}
        <button className={empty ? 'btn' : 'link-btn'} disabled={!!busy} onClick={openSample}>
          Probar con un libro de ejemplo
        </button>
        {empty && <span className="lib-sample-nota">80 páginas en inglés sobre dinero e inversión, para subrayar, traducir y preguntar sin miedo.</span>}
      </p>
      {sampleError && (
        <p className="notice" role="alert">
          No se ha podido abrir el libro de ejemplo. Prueba de nuevo en un momento.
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
          <h2>
            <span aria-hidden="true">📚 </span>Recientes
          </h2>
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
      {books && books.length > 0 && <TarjetaRacha />}

      {books && books.length > 0 && (
        <MisSubrayados
          books={books}
          onAbrir={(id, pagina) => {
            // Se abre el libro justo en la página del subrayado.
            void updateBook(id, { position: { page: pagina, fraction: 0 } })
              .catch(() => {})
              .finally(() => onOpen(id));
          }}
        />
      )}

      <section className="lib-backup" aria-label="Copia de seguridad">
        <h2>
          <span aria-hidden="true">💾 </span>Copia de seguridad
        </h2>
        <p className="muted">
          Todo se guarda en este navegador, así que si borras sus datos lo pierdes. Descarga una copia de vez en cuando y guárdala donde quieras.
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

      <footer className="lib-foot muted">
        Pulsa <kbd>?</kbd> dentro de un libro para ver los atajos.
        {WEB_MODE && (
          <>
            {' '}
            · <a href="/aviso-legal.html">Aviso legal</a> · <a href="/condiciones.html">Condiciones</a> · <a href="/privacidad.html">Privacidad</a>
          </>
        )}
      </footer>
    </div>
  );
}

/** Racha de lectura: días seguidos leyendo y las metas que se van consiguiendo. */
function TarjetaRacha() {
  // En la web, con la sesión iniciada, manda la racha de la cuenta (la que da el premio).
  const [yo, setYo] = useState<Yo | null>(null);
  useEffect(() => {
    if (!WEB_MODE) return;
    const leer = () => void quienSoy().then(setYo);
    leer();
    return onCambioCuenta(leer);
  }, []);
  const cuenta = yo?.conectado ? yo : null;
  const r = cuenta?.racha ?? leerRacha();
  // El servidor cuenta los días en hora de España; aquí basta el día local para saber si sigue viva.
  const hoy = diaDe(new Date());
  const dias = rachaActual(r, hoy);
  const leidoHoy = r.ultimo === hoy;
  const meta = siguienteHito(dias);
  const falta = meta === null ? 0 : meta - dias;
  const visto = useCuentaHacia(dias);
  // Las chispas salen una sola vez al día: la primera vez que ves la racha después de leer.
  const [chispas] = useState(() => {
    if (!leidoHoy || dias === 0) return false;
    try {
      if (localStorage.getItem('lector-pdf:racha-celebrada') === hoy) return false;
      localStorage.setItem('lector-pdf:racha-celebrada', hoy);
    } catch {
      /* sin almacenamiento: se celebra igual */
    }
    return true;
  });
  return (
    <section className={'lib-racha' + (leidoHoy ? ' is-on' : '')} aria-label="Racha de lectura">
      <div className="racha-num">
        <span className={'racha-fuego' + (leidoHoy ? ' is-on' : '')} aria-hidden="true">
          🔥
          {chispas && (
            <span className="racha-chispas">
              {['✨', '⭐', '✨', '💫', '✨', '⭐'].map((c, i) => (
                <span key={i} style={{ '--i': i } as CSSProperties}>
                  {c}
                </span>
              ))}
            </span>
          )}
        </span>
        <strong>{visto}</strong>
        <span>{dias === 1 ? 'día seguido' : 'días seguidos'}</span>
      </div>
      <div className="racha-texto">
        <p>
          {dias === 0
            ? 'Lee un ratito hoy para empezar tu racha. Basta con un minuto con un libro abierto.'
            : leidoHoy
              ? 'Hoy ya has leído. Vuelve mañana para que la racha siga.'
              : 'Aún no has leído hoy: abre un libro y la racha sigue.'}
        </p>
        <p className="muted">
          {meta === null ? 'Has pasado todas las metas. Enhorabuena.' : `Siguiente meta: ${meta} días (${falta === 1 ? 'te falta 1' : `te faltan ${falta}`}).`}
          {r.mejor > dias && ` Tu mejor racha: ${r.mejor} días.`}
        </p>
        {WEB_MODE && <PremioRacha cuenta={cuenta} dias={dias} />}
        <ol className="racha-metas" aria-label="Metas de la racha">
          {HITOS.map((h) => (
            <li key={h} className={Math.max(dias, r.mejor) >= h ? 'is-ok' : ''} title={Math.max(dias, r.mejor) >= h ? `Conseguida: ${h} días` : `Meta: ${h} días`}>
              {Math.max(dias, r.mejor) >= h && <span aria-hidden="true">🏅 </span>}
              {h}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Sube el número de 0 a `fin` en medio segundo (de golpe si se prefiere sin movimiento). */
function useCuentaHacia(fin: number) {
  const objetivo = Number.isFinite(fin) && fin > 0 ? Math.floor(fin) : 0;
  const sinMovimiento = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [valor, setValor] = useState(sinMovimiento ? objetivo : 0);
  useEffect(() => {
    if (sinMovimiento || objetivo === 0) {
      setValor(objetivo);
      return;
    }
    const inicio = performance.now();
    let id = 0;
    const paso = (t: number) => {
      const p = Math.min(1, (t - inicio) / 600);
      setValor(Math.round(objetivo * (1 - Math.pow(1 - p, 3))));
      if (p < 1) id = requestAnimationFrame(paso);
    };
    id = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(id);
  }, [objetivo, sinMovimiento]);
  return valor;
}

/** Línea del premio: una semana de Plus cada 30 días seguidos (solo en el plan Gratis y con cuenta). */
function PremioRacha({ cuenta, dias }: { cuenta: Extract<Yo, { conectado: true }> | null; dias: number }) {
  if (!cuenta)
    return (
      <p className="racha-premio">
        Cada {RACHA_PREMIO} días seguidos, una semana de Plus gratis. <a href="#/entrar">Entra en tu cuenta</a> para que tu racha cuente.
      </p>
    );
  if (cuenta.regaloHasta) return <p className="racha-premio is-on">Por tu racha tienes Plus gratis hasta el {fechaLarga(cuenta.regaloHasta)}.</p>;
  if (cuenta.plan !== 'gratis') return null;
  const faltan = RACHA_PREMIO - (dias % RACHA_PREMIO);
  return (
    <p className="racha-premio">
      Cada {RACHA_PREMIO} días seguidos ganas una semana de Plus gratis: {faltan === 1 ? 'te falta 1 día' : `te faltan ${faltan} días`}.
    </p>
  );
}

/** Dibujo de la biblioteca vacía: un libro abierto con una línea que se subraya sola. */
function LibroDibujo() {
  return (
    <svg className="lib-dibujo" viewBox="0 0 160 120" aria-hidden="true" focusable="false">
      <path className="lib-dibujo-sombra" d="M14 100 Q80 112 146 100 L146 104 Q80 116 14 104 Z" />
      <path className="lib-dibujo-hoja" d="M80 26 Q52 14 18 20 L18 96 Q52 90 80 102 Z" />
      <path className="lib-dibujo-hoja" d="M80 26 Q108 14 142 20 L142 96 Q108 90 80 102 Z" />
      <path className="lib-dibujo-lomo" d="M80 26 L80 102" />
      <rect className="lib-dibujo-marca" x="28" y="46" width="42" height="9" rx="2" />
      <g className="lib-dibujo-lineas">
        <path d="M30 36 H70 M30 51 H68 M30 66 H70 M30 78 H62" />
        <path d="M90 36 H130 M90 48 H128 M90 60 H130 M90 72 H124 M90 84 H116" />
      </g>
      <circle className="lib-dibujo-nota" cx="128" cy="30" r="7" />
    </svg>
  );
}
