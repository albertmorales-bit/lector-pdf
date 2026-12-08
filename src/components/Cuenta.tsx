// Pantallas de cuenta de la versión web: Precios (#/precios), Entrar (#/entrar y el enlace del
// correo #/entrar?t=…) y Mi cuenta (#/cuenta; tras pagar, #/cuenta?pago=ok). También la barra
// superior con «Precios» y «Entrar / Mi cuenta» que se ve en la biblioteca.
import { useEffect, useRef, useState } from 'react';
import { ORDEN_PLANES, PLANES, type PlanId } from '../../server/planes';
import {
  confirmarEnlace,
  euros,
  fechaLarga,
  irAlPortal,
  irAPagar,
  onCambioCuenta,
  pedirEnlace,
  quienSoy,
  salir,
  vueltaPendiente,
  type Yo,
} from '../lib/cuenta';

export type RutaCuenta = { vista: 'precios' } | { vista: 'entrar'; token: string | null } | { vista: 'cuenta'; pagoOk: boolean };

/** Lee la ruta de cuenta de la dirección (#/precios, #/entrar?t=…, #/cuenta?pago=ok). null si no es de cuenta. */
export function rutaDesdeHash(hash: string): RutaCuenta | null {
  const m = /^#\/(precios|entrar|cuenta)(?:\?(.*))?$/.exec(hash);
  if (!m) return null;
  const q = new URLSearchParams(m[2] ?? '');
  if (m[1] === 'precios') return { vista: 'precios' };
  if (m[1] === 'entrar') {
    const t = q.get('t');
    return { vista: 'entrar', token: t && /^[A-Za-z0-9_-]{43}$/.test(t) ? t : null };
  }
  return { vista: 'cuenta', pagoOk: q.get('pago') === 'ok' };
}

const ir = (hash: string) => {
  window.location.hash = hash;
};

/** 1.000 con punto (por defecto, es-ES escribe 1000 sin separador). */
const miles = (x: number) => x.toLocaleString('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions);

const PLAN_ELEGIDO = 'lector-pdf:plan-elegido';
const AVISO_PAGO = 'lector-pdf:aviso-pago';

function useYo(): [Yo | null, () => void] {
  const [yo, setYo] = useState<Yo | null>(null);
  const [v, setV] = useState(0);
  useEffect(() => {
    let vivo = true;
    quienSoy(v > 0).then((y) => vivo && setYo(y));
    return () => {
      vivo = false;
    };
  }, [v]);
  useEffect(() => onCambioCuenta(() => setV((x) => x + 1)), []);
  return [yo, () => setV((x) => x + 1)];
}

/** Barra de arriba: logo, «Precios» y «Entrar» o «Mi cuenta». */
export function BarraCuenta({ onBiblioteca }: { onBiblioteca?: () => void }) {
  const [yo] = useYo();
  return (
    <nav className="cta-barra" aria-label="Cuenta">
      <button className="cta-logo" onClick={onBiblioteca ?? (() => ir('#/'))}>
        <span className="cta-logo-i" aria-hidden="true" />
        Lector
      </button>
      <span className="cta-barra-der">
        <a className="link-btn" href="#/precios">
          Precios
        </a>
        {yo?.conectado ? (
          <a className="btn btn-sm" href="#/cuenta" title={yo.email}>
            Mi cuenta · <span className="cta-chip">{yo.planNombre}</span>
          </a>
        ) : (
          <a className="btn btn-sm" href="#/entrar">
            Entrar
          </a>
        )}
      </span>
    </nav>
  );
}

const LEMA: Record<PlanId, string> = {
  gratis: 'Para leer y probar la IA.',
  plus: 'Para leer a diario con la IA a mano.',
  pro: 'Para estudiar con libros largos.',
};

function ventajas(id: PlanId): string[] {
  const l = PLANES[id].limites;
  const n = miles;
  return [
    id === 'gratis' ? 'Lector, subrayados, cuaderno y vocabulario' : 'Todo lo del plan Gratis',
    `${n(l['preguntar-rapida'])} preguntas rápidas al mes`,
    l['preguntar-fondo'] > 0 ? `${n(l['preguntar-fondo'])} preguntas a fondo al mes` : 'Sin preguntas a fondo',
    `${n(l.traducir)} traducciones con IA al mes`,
  ];
}

function Precios() {
  const [yo] = useYo();
  const [periodo, setPeriodo] = useState<'anual' | 'mes'>('anual');
  const [ocupado, setOcupado] = useState<PlanId | null>(null);
  // Si el pago falló justo después de entrar, el mensaje llega guardado desde la pantalla Entrar.
  const [error, setError] = useState<string | null>(() => {
    try {
      const m = sessionStorage.getItem(AVISO_PAGO);
      sessionStorage.removeItem(AVISO_PAGO);
      return m;
    } catch {
      return null;
    }
  });
  const actual = yo?.conectado ? yo.plan : null;

  const elegir = async (id: PlanId) => {
    setError(null);
    if (id === 'gratis') return ir(yo?.conectado ? '#/' : '#/entrar');
    if (!yo?.conectado) {
      try {
        sessionStorage.setItem(PLAN_ELEGIDO, JSON.stringify({ plan: id, periodo }));
      } catch {
        /* sin almacenamiento: tocará elegirlo otra vez */
      }
      return ir('#/entrar');
    }
    setOcupado(id);
    try {
      await irAPagar(id as 'plus' | 'pro', periodo);
    } catch (e) {
      setError((e as Error).message);
      setOcupado(null);
    }
  };

  return (
    <main className="cta-pagina">
      <header className="cta-cab">
        <h1>Elige tu plan</h1>
        <p className="muted">Leer es gratis siempre y solo pagas si quieres más IA.</p>
        <div className="cta-periodo" role="radiogroup" aria-label="Forma de pago">
          <button role="radio" aria-checked={periodo === 'anual'} className={periodo === 'anual' ? 'is-on' : ''} onClick={() => setPeriodo('anual')}>
            Anual <span className="cta-ahorro">−30 %</span>
          </button>
          <button role="radio" aria-checked={periodo === 'mes'} className={periodo === 'mes' ? 'is-on' : ''} onClick={() => setPeriodo('mes')}>
            Mensual
          </button>
        </div>
      </header>

      {error && (
        <p className="notice cta-centro" role="alert">
          {error}
        </p>
      )}

      <div className="cta-planes">
        {ORDEN_PLANES.map((id) => {
          const p = PLANES[id];
          const anual = periodo === 'anual' && p.precioAnualCent;
          const alMes = id === 'gratis' ? 0 : anual ? Math.round(p.precioAnualCent! / 12) : (p.precioMesCent ?? 0);
          const esActual = actual === id;
          return (
            <article key={id} className={'cta-plan' + (id === 'plus' ? ' is-dest' : '')}>
              <div className="cta-plan-arriba">
                <h2>{p.nombre}</h2>
                {id === 'plus' && <span className="cta-chip">Recomendado</span>}
                {esActual && <span className="cta-chip is-actual">Tu plan</span>}
              </div>
              <p className="muted cta-lema">{LEMA[id]}</p>
              <p className="cta-precio">
                {euros(alMes)}
                {id !== 'gratis' && <small> /mes</small>}
              </p>
              <p className="muted cta-fact">
                {id === 'gratis' ? 'para siempre' : anual ? `${euros(p.precioAnualCent!)} al año, IVA incluido` : 'IVA incluido, pagando mes a mes'}
              </p>
              <ul className="cta-lista">
                {ventajas(id).map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
              <button
                className={'btn' + (id === 'plus' ? ' btn-ink' : '') + ' cta-plan-btn'}
                onClick={() => void elegir(id)}
                disabled={ocupado !== null || (esActual && id === 'gratis')}
              >
                {ocupado === id ? 'Abriendo el pago…' : esActual ? (id === 'gratis' ? 'Tu plan actual' : 'Cambiar o cancelar') : id === 'gratis' ? 'Empezar gratis' : `Elegir ${p.nombre}`}
              </button>
            </article>
          );
        })}
      </div>

      <p className="cta-garantias muted">
        <span>✓ Cancela cuando quieras</span>
        <span>✓ IVA incluido</span>
        <span>✓ Si cancelas, sigues leyendo gratis</span>
      </p>

      <section className="cta-faq">
        <h2>Dudas frecuentes</h2>
        <details>
          <summary>¿Qué diferencia hay entre una pregunta rápida y una a fondo?</summary>
          <p>La rápida va con un modelo ágil, de sobra para dudas del texto, resúmenes y vocabulario. La pregunta a fondo usa un modelo que razona mejor, útil para análisis largos o temas difíciles.</p>
        </details>
        <details>
          <summary>¿Qué pasa si se me acaban las preguntas?</summary>
          <p>Te lo decimos en el propio asistente. Puedes esperar a que se renueve el cupo, cambiar de plan o usar el modo Gratis con tu propia clave de Gemini.</p>
        </details>
        <details>
          <summary>¿Subís mis PDF a algún sitio?</summary>
          <p>No. Tus libros se quedan en tu navegador. A la IA solo le llega el texto sobre el que preguntas: un trozo o, si preguntas sobre todo el libro, el libro entero.</p>
        </details>
        <details>
          <summary>¿Puedo cancelar cuando quiera?</summary>
          <p>Sí, desde «Mi cuenta». Mantienes el plan hasta el final del periodo pagado y después vuelves al plan Gratis.</p>
        </details>
      </section>
      <PieLegal />
    </main>
  );
}

function PieLegal() {
  return (
    <footer className="cta-pie muted">
      <a href="/condiciones.html">Condiciones</a> · <a href="/privacidad.html">Privacidad</a> · Pagos seguros con Stripe · <a href="mailto:albert@kalculia.com">albert@kalculia.com</a>
    </footer>
  );
}

function Entrar({ token }: { token: string | null }) {
  const [email, setEmail] = useState('');
  const [estado, setEstado] = useState<'form' | 'enviando' | 'enviado' | 'confirmando' | 'error-enlace'>(token ? 'confirmando' : 'form');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hecho = useRef(false);

  useEffect(() => {
    if (!token || hecho.current) return;
    hecho.current = true;
    confirmarEnlace(token)
      .then(async () => {
        // ¿Había elegido un plan antes de entrar? Se sigue con el pago.
        let elegido: { plan?: string; periodo?: string } | null = null;
        try {
          elegido = JSON.parse(sessionStorage.getItem(PLAN_ELEGIDO) ?? 'null');
          sessionStorage.removeItem(PLAN_ELEGIDO);
        } catch {
          elegido = null;
        }
        if (elegido && (elegido.plan === 'plus' || elegido.plan === 'pro') && (elegido.periodo === 'mes' || elegido.periodo === 'anual')) {
          try {
            return await irAPagar(elegido.plan, elegido.periodo);
          } catch (e) {
            try {
              sessionStorage.setItem(AVISO_PAGO, (e as Error).message);
            } catch {
              /* sin almacenamiento */
            }
            return ir('#/precios');
          }
        }
        ir(vueltaPendiente() ?? '#/cuenta');
      })
      .catch((e: Error) => {
        setError(e.message);
        setEstado('error-enlace');
      });
  }, [token]);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = email.trim();
    if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i.test(v)) {
      setError(v ? 'Ese correo no parece válido. Revísalo.' : 'Escribe tu correo.');
      return;
    }
    setError(null);
    setEstado('enviando');
    try {
      setMsg(await pedirEnlace(v));
      setEstado('enviado');
    } catch (err) {
      setError((err as Error).message);
      setEstado('form');
    }
  };

  return (
    <main className="cta-pagina cta-centro-v">
      <div className="cta-tarjeta">
        {estado === 'confirmando' && (
          <>
            <h1>Entrando…</h1>
            <p className="muted">Un momento, estamos comprobando tu enlace.</p>
          </>
        )}
        {estado === 'error-enlace' && (
          <>
            <h1>Ese enlace ya no vale</h1>
            <p className="muted">{error}</p>
            <button className="btn btn-ink cta-ancho" onClick={() => ir('#/entrar')}>
              Pedir otro enlace
            </button>
          </>
        )}
        {(estado === 'form' || estado === 'enviando') && (
          <form onSubmit={enviar} noValidate>
            <h1>Entrar</h1>
            <p className="muted">Te mandamos un enlace a tu correo para entrar sin contraseña.</p>
            <label className="field-label" htmlFor="cta-email">
              Tu correo
            </label>
            <input
              id="cta-email"
              className={'cta-campo' + (error ? ' is-mal' : '')}
              type="email"
              autoComplete="email"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? 'cta-email-err' : undefined}
              autoFocus
            />
            {error && (
              <p id="cta-email-err" className="cta-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-ink cta-ancho" type="submit" disabled={estado === 'enviando'}>
              {estado === 'enviando' ? 'Enviando…' : 'Mandarme el enlace'}
            </button>
            <p className="muted cta-peq">Para leer no hace falta cuenta. Con ella tienes preguntas a la IA sin poner ninguna clave.</p>
          </form>
        )}
        {estado === 'enviado' && (
          <>
            <h1>Mira tu correo</h1>
            <p className="muted">{msg}</p>
            <p className="muted cta-peq">
              ¿No llega? Mira en spam o{' '}
              <button className="link-btn" onClick={() => setEstado('form')}>
                pídelo otra vez
              </button>
              .
            </p>
          </>
        )}
      </div>
      <PieLegal />
    </main>
  );
}

function MiCuenta({ pagoOk }: { pagoOk: boolean }) {
  const [yo, recargar] = useYo();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const intentos = useRef(0);

  // Tras pagar, Stripe avisa al servidor en unos segundos: se vuelve a mirar hasta que cambie el plan.
  useEffect(() => {
    if (!pagoOk || !yo?.conectado || yo.plan !== 'gratis' || intentos.current >= 10) return;
    const t = window.setTimeout(() => {
      intentos.current++;
      recargar();
    }, 2000);
    return () => window.clearTimeout(t);
  }, [pagoOk, yo, recargar]);

  useEffect(() => {
    if (yo && !yo.conectado) ir('#/entrar');
  }, [yo]);

  if (!yo?.conectado) return <main className="cta-pagina" aria-busy="true" />;

  const portal = async () => {
    setError(null);
    setOcupado(true);
    try {
      await irAlPortal();
    } catch (e) {
      setError((e as Error).message);
      setOcupado(false);
    }
  };
  const fuera = async () => {
    setOcupado(true);
    try {
      await salir();
      ir('#/');
    } catch (e) {
      setError((e as Error).message);
      setOcupado(false);
    }
  };

  const esperandoPago = pagoOk && yo.plan === 'gratis';
  return (
    <main className="cta-pagina cta-estrecha">
      <h1>Mi cuenta</h1>
      {pagoOk && (
        <p className={esperandoPago ? 'notice' : 'lib-backup-ok'} role="status">
          {esperandoPago
            ? intentos.current >= 10
              ? 'El pago está hecho, pero tu plan aún no aparece. Recarga la página en un minuto; si sigue igual, escríbeme a albert@kalculia.com.'
              : 'Gracias por tu pago. Estamos activando tu plan…'
            : `Listo: ya tienes el plan ${yo.planNombre}.`}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <section className="cta-caja">
        <h2>Tu plan</h2>
        <div className="cta-plan-actual">
          <div>
            <p className="cta-plan-nom">{yo.planNombre}</p>
            <p className="muted">Los cupos se renuevan el {fechaLarga(yo.renuevaEl)}</p>
          </div>
          {yo.plan === 'gratis' ? (
            <a className="btn btn-ink" href="#/precios">
              Mejorar plan
            </a>
          ) : (
            <button className="btn" onClick={() => void portal()} disabled={ocupado}>
              Gestionar suscripción
            </button>
          )}
        </div>
        <div className="cta-cupos">
          {yo.cupos.map((c) => {
            const pct = c.limite > 0 ? Math.min(1, Math.max(0, c.usado / c.limite)) : 1;
            const quedan = Math.max(0, c.limite - c.usado);
            return (
              <div key={c.accion} className="cta-cupo">
                <div className="cta-cupo-fila">
                  <span>{c.nombre.charAt(0).toUpperCase() + c.nombre.slice(1)}</span>
                  <span className="muted">{c.limite > 0 ? `${miles(c.usado)} de ${miles(c.limite)}` : 'No incluidas'}</span>
                </div>
                <div className={'cta-barra-uso' + (pct >= 0.7 ? ' is-casi' : '')} aria-hidden="true">
                  <span style={{ transform: `scaleX(${c.limite > 0 ? pct : 0})` }} />
                </div>
                {c.limite > 0 && pct >= 0.7 && <p className="muted cta-peq">{quedan === 0 ? 'No te quedan este periodo.' : `Te quedan ${miles(quedan)}.`}</p>}
              </div>
            );
          })}
        </div>
      </section>
      <section className="cta-caja">
        <h2>Ajustes</h2>
        <div className="cta-fila">
          <div>
            Correo
            <p className="muted">{yo.email}</p>
          </div>
        </div>
        <div className="cta-fila">
          <div>
            Cerrar sesión
            <p className="muted">Tus libros siguen en este navegador.</p>
          </div>
          <button className="btn btn-sm" onClick={() => void fuera()} disabled={ocupado}>
            Salir
          </button>
        </div>
      </section>
      <PieLegal />
    </main>
  );
}

export function PaginaCuenta({ ruta }: { ruta: RutaCuenta }) {
  return (
    <div className="cta">
      <BarraCuenta />
      {ruta.vista === 'precios' && <Precios />}
      {ruta.vista === 'entrar' && <Entrar key={ruta.token ?? 'form'} token={ruta.token} />}
      {ruta.vista === 'cuenta' && <MiCuenta pagoOk={ruta.pagoOk} />}
    </div>
  );
}
