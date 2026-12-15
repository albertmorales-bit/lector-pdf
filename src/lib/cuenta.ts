// Cuenta, plan y pagos desde la página: habla con /api/cuenta/* y /api/pago/* del servidor
// (server/cuentas.ts y server/pagos.ts). Solo existe en la versión web con servidor propio.
import { PLANES, type PlanId } from '../../server/planes';

export interface Cupo {
  accion: 'preguntar-rapida' | 'preguntar-fondo' | 'traducir';
  nombre: string;
  limite: number;
  usado: number;
}

export type Yo =
  | { conectado: false }
  | {
      conectado: true;
      email: string;
      plan: PlanId;
      planNombre: string;
      renuevaEl: string;
      cupos: Cupo[];
      /** Si el plan de ahora es el premio de la racha, hasta cuándo dura (ISO). */
      regaloHasta?: string | null;
      /** Racha de lectura de la cuenta (la que da el premio). */
      racha?: { ultimo: string | null; dias: number; mejor: number };
    };

const EVENTO = 'lector:cuenta';
const VOLVER = 'lector-pdf:volver-a';

/** Avisa a quien escuche (asistente, traductor, cabecera) de que la cuenta ha cambiado. */
export function avisarCambioCuenta(): void {
  cache = null;
  window.dispatchEvent(new Event(EVENTO));
  // El asistente y el traductor ya escuchan este evento para volver a mirar qué motores hay.
  window.dispatchEvent(new Event('lector:gemini-key'));
}

export function onCambioCuenta(cb: () => void): () => void {
  window.addEventListener(EVENTO, cb);
  return () => window.removeEventListener(EVENTO, cb);
}

let cache: Promise<Yo> | null = null;

/** Libros que caben en la biblioteca con el plan de ahora (sin cuenta, el Gratis). null = sin límite. */
export async function limiteDeLibros(): Promise<number | null> {
  const yo = await quienSoy();
  return PLANES[yo.conectado ? yo.plan : 'gratis']?.maxLibros ?? null;
}

export function avisoLimiteLibros(max: number): string {
  return `En el plan Gratis caben ${max} libros. Quita uno de la biblioteca o pásate a Plus para tener libros sin límite.`;
}

/** ¿Este error es el del límite de libros? (Para ofrecer el enlace a los planes.) */
export const esAvisoLimiteLibros = (msg: string | null) => !!msg && msg.startsWith('En el plan Gratis caben');

/** Quién soy. Sin servidor (versión de escritorio) o sin conexión: «no conectado». */
export function quienSoy(forzar = false): Promise<Yo> {
  if (!cache || forzar) {
    cache = fetch('/api/cuenta/yo', { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { conectado: false }))
      .then((d: Yo) => (d && d.conectado === true && Array.isArray(d.cupos) ? d : { conectado: false as const }))
      .catch(() => ({ conectado: false as const }));
  }
  return cache;
}

async function post(ruta: string, body: unknown = {}): Promise<Record<string, unknown>> {
  let r: Response;
  try {
    r = await fetch(ruta, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('No hay conexión. ¿Tienes internet?');
  }
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(typeof d.error === 'string' ? d.error : 'Algo ha fallado. Prueba de nuevo en un momento.');
  return d;
}

/** «Hoy he leído» para la racha de la cuenta. null si no hay cuenta o no se ha podido apuntar.
 * premioNuevo = acaba de ganar la semana de Plus. */
export async function apuntarRachaEnCuenta(): Promise<{ dias: number; premioNuevo: boolean; premioHasta: string | null } | null> {
  if (!(await quienSoy()).conectado) return null;
  try {
    const d = await post('/api/cuenta/racha');
    const dias = typeof d.dias === 'number' && Number.isFinite(d.dias) ? d.dias : 0;
    const premioNuevo = d.premioNuevo === true;
    if (premioNuevo) avisarCambioCuenta();
    return { dias, premioNuevo, premioHasta: typeof d.premioHasta === 'string' ? d.premioHasta : null };
  } catch {
    return null;
  }
}

/** Pide el enlace de entrada. Devuelve el mensaje para enseñar. */
export async function pedirEnlace(email: string): Promise<string> {
  const d = await post('/api/cuenta/entrar', { email });
  return typeof d.mensaje === 'string' ? d.mensaje : 'Te hemos enviado un enlace. Mira tu correo.';
}

/** Gasta el enlace del correo y crea la sesión. */
export async function confirmarEnlace(token: string): Promise<void> {
  await post('/api/cuenta/confirmar', { token });
  avisarCambioCuenta();
}

export async function salir(): Promise<void> {
  await post('/api/cuenta/salir');
  avisarCambioCuenta();
}

/** Abre la página de pago de Stripe (o el portal si ya tienes un plan de pago).
 * inicioYa = versión del texto de la casilla «empezar ya» que el cliente ha marcado. */
export async function irAPagar(plan: 'plus' | 'pro', periodo: 'mes' | 'anual', inicioYa: string): Promise<void> {
  const d = await post('/api/pago/suscribirse', { plan, periodo, inicioYa });
  if (typeof d.url !== 'string' || !/^https:\/\/(checkout|billing)\.stripe\.com\//.test(d.url)) throw new Error('No se ha podido abrir el pago.');
  window.location.assign(d.url);
}

/** Portal de Stripe: tarjeta, facturas, cambiar de plan o cancelar. */
export async function irAlPortal(): Promise<void> {
  const d = await post('/api/pago/portal');
  if (typeof d.url !== 'string' || !/^https:\/\/billing\.stripe\.com\//.test(d.url)) throw new Error('No se ha podido abrir la gestión del pago.');
  window.location.assign(d.url);
}

/** Recuerda dónde estabas (p. ej., un libro) para volver tras entrar. */
export function recordarVuelta(hash: string): void {
  try {
    if (/^#\/libro\/[a-f0-9]{64}$/.test(hash)) sessionStorage.setItem(VOLVER, hash);
  } catch {
    /* sin almacenamiento */
  }
}

export function vueltaPendiente(): string | null {
  try {
    const h = sessionStorage.getItem(VOLVER);
    sessionStorage.removeItem(VOLVER);
    return h && /^#\/libro\/[a-f0-9]{64}$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

/** «4,99 €» a partir de céntimos. */
export function euros(cent: number): string {
  const v = Number.isFinite(cent) ? Math.max(0, cent) / 100 : 0;
  return `${v.toLocaleString('es-ES', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
}

/** «1 de enero» a partir de una fecha ISO. */
export function fechaLarga(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', timeZone: 'Europe/Madrid' });
}

// ---------- Plan elegido antes de entrar ----------

const PLAN_ELEGIDO = 'lector-pdf:plan-elegido';
/** El plan elegido antes de entrar vale 30 min (el enlace del correo caduca a los 15). */
const VIDA_PLAN_ELEGIDO_MS = 30 * 60_000;

// Se guarda en localStorage y no en sessionStorage: el enlace del correo suele abrirse en otra
// pestaña, que no ve el sessionStorage de la primera (pasó en la prueba del 14-12-2026).
export function guardarPlanElegido(plan: 'plus' | 'pro', periodo: 'mes' | 'anual', ahora = Date.now()): void {
  try {
    localStorage.setItem(PLAN_ELEGIDO, JSON.stringify({ plan, periodo, t: ahora }));
  } catch {
    /* sin almacenamiento: tocará elegirlo otra vez */
  }
}

/** Lee y borra el plan elegido. null si no hay, es raro o ha caducado. */
export function tomarPlanElegido(ahora = Date.now()): { plan: 'plus' | 'pro'; periodo: 'mes' | 'anual' } | null {
  let v: { plan?: unknown; periodo?: unknown; t?: unknown } | null = null;
  try {
    v = JSON.parse(localStorage.getItem(PLAN_ELEGIDO) ?? 'null');
    localStorage.removeItem(PLAN_ELEGIDO);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const t = typeof v.t === 'number' && Number.isFinite(v.t) ? v.t : NaN;
  if (!(ahora - t >= 0 && ahora - t < VIDA_PLAN_ELEGIDO_MS)) return null;
  if ((v.plan !== 'plus' && v.plan !== 'pro') || (v.periodo !== 'mes' && v.periodo !== 'anual')) return null;
  return { plan: v.plan, periodo: v.periodo };
}
