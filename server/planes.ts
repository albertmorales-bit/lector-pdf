// Planes, límites y reglas de uso: ÚNICO sitio donde se definen.
// Lo usan la página (para avisar a tiempo) y el servidor (que es quien decide de verdad).
// Sin dependencias de Node ni del navegador, como comun.ts.
//
// Precios decididos por Albert el 08-12-2026: Plus 4,99 €/mes y Pro 9,99 €/mes, con un 30 % menos
// pagando el año (3,49 € y 6,99 € al mes). Los cupos y topes de gasto se ajustaron ese día para que
// el pago anual, una vez quitados IVA (21 %) y comisión de Stripe, siga cubriendo el gasto máximo en IA.
// Ese mismo día pidió que la diferencia entre planes fuera mucho mayor: Gratis se queda en 3 preguntas,
// 20 traducciones y 3 libros en la biblioteca; los planes de pago, sin límite de libros.
// El 09-12-2026 Gratis se quedó sin IA pagada por el servicio (las condiciones de Google no dejan
// usar el Gemini gratuito del servicio con público de la UE y Albert no quiere gastar aún): con
// Gratis, la IA va con la clave de Gemini de cada persona y se traduce con el traductor de Chrome.
// El 15-12-2026 se quitó también la clave propia de Gemini en la web (mismas condiciones de Google):
// Gratis no tiene IA; solo el traductor del navegador. El modo «gratis» queda para el lector local.
// Cambiarlos aquí basta; las pruebas vigilan que sean coherentes.

import type { AskMode } from './comun.ts';

// ---------- Definición ----------

export type PlanId = 'gratis' | 'plus' | 'pro';

/** Acciones que cuestan dinero (las paga el servicio) y por eso se cuentan. */
export type Accion = 'preguntar-rapida' | 'preguntar-fondo' | 'traducir';

export interface Plan {
  id: PlanId;
  nombre: string;
  /** Precio al mes en céntimos de euro con IVA. null = sin decidir (no se puede vender). */
  precioMesCent: number | null;
  /** Precio del año entero en céntimos de euro con IVA (pagado de una vez). null = no se vende anual. */
  precioAnualCent: number | null;
  /** Veces al mes que se puede hacer cada acción. 0 = no incluida en el plan. */
  limites: Record<Accion, number>;
  /** Tope interno de gasto en IA al mes por persona, en dólares (lo que cobra el proveedor).
   * Salvavidas por si alguien manda siempre textos enormes; debe quedar por debajo del precio. */
  topeCosteUSD: number;
  /** Libros que caben en la biblioteca. null = sin límite. Lo aplica la página (los libros no salen del navegador). */
  maxLibros: number | null;
}

/** ¿Se pueden contratar Plus y Pro? Cerrado desde el 15-12-2026 hasta que Albert tenga el alta en
 * Hacienda (036) y Stripe en modo real. Para abrir la venta basta con ponerlo a true: la página de
 * precios vuelve a mostrar los botones y el servidor vuelve a aceptar /api/pago/suscribirse.
 * Quien ya tenga un plan de pago sigue pudiendo gestionarlo (portal y webhook no dependen de esto). */
export const VENTAS_ABIERTAS = false;

export const PLANES: Record<PlanId, Plan> = {
  gratis: {
    id: 'gratis',
    nombre: 'Gratis',
    precioMesCent: 0,
    precioAnualCent: 0,
    // Sin IA en la web (desde el 15-12-2026); solo el traductor del navegador.
    limites: { 'preguntar-rapida': 0, 'preguntar-fondo': 0, traducir: 0 },
    topeCosteUSD: 0,
    maxLibros: 3,
  },
  plus: {
    id: 'plus',
    nombre: 'Plus',
    precioMesCent: 499,
    precioAnualCent: 4188, // 3,49 € al mes
    limites: { 'preguntar-rapida': 300, 'preguntar-fondo': 15, traducir: 2000 },
    topeCosteUSD: 2,
    maxLibros: null,
  },
  pro: {
    id: 'pro',
    nombre: 'Pro',
    precioMesCent: 999,
    precioAnualCent: 8388, // 6,99 € al mes
    limites: { 'preguntar-rapida': 1000, 'preguntar-fondo': 50, traducir: 10000 },
    topeCosteUSD: 5,
    maxLibros: null,
  },
};

/** Casilla obligatoria antes de pagar (art. 98.8 y 108.4 TRLGDCU). Si cambia el texto, cambia la versión:
 * la versión y la fecha se guardan en Stripe con cada pago como prueba de lo que aceptó el cliente. */
export const INICIO_YA = {
  version: '2026-12-14',
  texto: 'Pido empezar a usar el servicio ya. Sé que, si desisto en los 14 días, pagaré la parte proporcional del tiempo usado.',
} as const;

/** Precio total de un plan con IVA, en céntimos. */
export function precioCent(plan: 'plus' | 'pro', periodo: 'mes' | 'anual'): number {
  return (periodo === 'anual' ? PLANES[plan].precioAnualCent : PLANES[plan].precioMesCent) ?? 0;
}

/** Orden de menor a mayor: sirve para proponer «el siguiente plan». */
export const ORDEN_PLANES: readonly PlanId[] = ['gratis', 'plus', 'pro'];

/** Días que se mantiene el plan de pago si falla un cobro o se retrasa el aviso de Stripe. */
export const DIAS_GRACIA = 3;

export const NOMBRE_ACCION: Record<Accion, string> = {
  'preguntar-rapida': 'preguntas rápidas',
  'preguntar-fondo': 'preguntas a fondo',
  traducir: 'traducciones',
};

/** Qué acción contada corresponde a cada modo del asistente. El modo «gratis» (Gemini, solo en el
 * lector local de tu ordenador) no cuesta nada al servicio y no se cuenta. */
export function accionDePregunta(mode: AskMode): Accion | null {
  if (mode === 'rapida') return 'preguntar-rapida';
  if (mode === 'fondo') return 'preguntar-fondo';
  return null;
}

// ---------- Suscripción → plan que vale ahora ----------

/** Estados de suscripción tal como los da Stripe. */
export type EstadoStripe =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'incomplete'
  | 'incomplete_expired'
  | 'paused';

export interface Suscripcion {
  plan: PlanId;
  estado: EstadoStripe;
  /** Inicio y fin del periodo pagado (ISO). */
  periodoInicio: string;
  periodoFin: string;
}

const DIA_MS = 86_400_000;

function fecha(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : NaN;
}

/** El plan que vale en este momento. Ante cualquier dato raro, «gratis» (nunca regala un plan de pago). */
export function planEfectivo(sub: Suscripcion | null | undefined, ahora: Date): PlanId {
  if (!sub || !(sub.plan in PLANES) || sub.plan === 'gratis') return 'gratis';
  const fin = fecha(sub.periodoFin);
  if (!Number.isFinite(fin)) return 'gratis';
  const t = ahora.getTime();
  switch (sub.estado) {
    case 'active':
    case 'trialing':
    case 'past_due':
      // Margen por si el cobro falla o el aviso de renovación llega tarde.
      return t < fin + DIAS_GRACIA * DIA_MS ? sub.plan : 'gratis';
    default:
      return 'gratis';
  }
}

/** Plan con el premio de la racha: si no pagas nada y tienes el premio vigente, Plus hasta su fin.
 * A quien ya paga no le cambia nada. Fecha rara o pasada: el plan de siempre. */
export function planConRegalo(base: PlanId, regaloHasta: string | null | undefined, ahora: Date): PlanId {
  if (base !== 'gratis' || !regaloHasta) return base;
  const fin = fecha(regaloHasta);
  return Number.isFinite(fin) && ahora.getTime() < fin ? 'plus' : base;
}

// ---------- Periodo en el que se cuenta el uso ----------

export interface Periodo {
  inicio: Date;
  fin: Date;
}

/** La misma fecha y hora k meses después (en UTC). Si el día no existe (31 de febrero), el último del mes. */
function sumarMeses(t: number, k: number): number {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + k;
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), ultimo), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/** Plan gratis: mes natural (en UTC). Planes de pago: el mes del periodo pagado en que estamos, contado
 * desde el día del pago. Con pago mensual es el periodo entero; con pago anual, los cupos se renuevan
 * cada mes dentro del año, como se anuncia en «Precios». */
export function periodoDeUso(sub: Suscripcion | null | undefined, ahora: Date): Periodo {
  if (sub && planEfectivo(sub, ahora) !== 'gratis') {
    const inicio = fecha(sub.periodoInicio);
    const fin = fecha(sub.periodoFin);
    // Dentro del periodo pagado, o en los días de gracia (se sigue contando en el último mes).
    if (Number.isFinite(inicio) && Number.isFinite(fin) && inicio < fin && ahora.getTime() >= inicio) {
      const t = Math.min(ahora.getTime(), fin - 1);
      let k = 0;
      while (k < 24 && sumarMeses(inicio, k + 1) <= t) k++;
      return { inicio: new Date(sumarMeses(inicio, k)), fin: new Date(Math.min(sumarMeses(inicio, k + 1), fin)) };
    }
  }
  const y = ahora.getUTCFullYear();
  const m = ahora.getUTCMonth();
  return { inicio: new Date(Date.UTC(y, m, 1)), fin: new Date(Date.UTC(y, m + 1, 1)) };
}

// ---------- ¿Se puede hacer? ----------

export interface UsoDelPeriodo {
  /** Veces que ya se ha hecho cada acción en este periodo (incluidas las que están en curso). */
  veces: Partial<Record<Accion, number>>;
  /** Lo que ha costado la IA a esta persona en este periodo, en dólares. */
  costeUSD: number;
}

export type MotivoBloqueo = 'no-incluido' | 'cupo-agotado' | 'tope-coste' | 'tope-global' | 'datos-no-validos';

export type Resultado =
  | { ok: true; quedan: number }
  | {
      ok: false;
      motivo: MotivoBloqueo;
      accion: Accion;
      plan: PlanId;
      limite: number;
      usado: number;
      /** Cuándo se vuelve a tener cupo (ISO). */
      renuevaEl: string;
      /** El plan más barato que lo permitiría; null si pasar de plan no lo arregla. */
      mejora: PlanId | null;
    };

export interface Comprobacion {
  plan: PlanId;
  accion: Accion;
  uso: UsoDelPeriodo;
  periodo: Periodo;
  /** Gasto de todo el servicio este mes y tope global (dólares). Si el tope se pasa, se para la IA de pago. */
  gastoGlobalUSD?: number;
  topeGlobalUSD?: number;
}

const valido = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** El plan más barato, por encima del actual, que incluye la acción con más cupo. */
export function planSugerido(actual: PlanId, accion: Accion): PlanId | null {
  const desde = ORDEN_PLANES.indexOf(actual);
  const limiteActual = PLANES[actual]?.limites[accion] ?? 0;
  for (const id of ORDEN_PLANES.slice(desde + 1)) {
    if (PLANES[id].limites[accion] > limiteActual) return id;
  }
  return null;
}

/** Decide si la acción se puede hacer. El servidor la llama SIEMPRE antes de gastar;
 * la página puede llamarla para avisar antes, pero su respuesta no manda. */
export function comprobarUso(c: Comprobacion): Resultado {
  const plan = PLANES[c.plan] ? c.plan : 'gratis';
  const limite = PLANES[plan].limites[c.accion] ?? 0;
  const usadoRaw = c.uso?.veces?.[c.accion] ?? 0;
  const base = { accion: c.accion, plan, limite, renuevaEl: c.periodo.fin.toISOString() };

  // Datos raros (negativos, NaN…): mejor no dejar pasar que gastar sin control.
  if (!valido(usadoRaw) || !valido(c.uso?.costeUSD)) {
    return { ok: false, motivo: 'datos-no-validos', usado: 0, mejora: null, ...base };
  }
  const usado = Math.floor(usadoRaw);

  if (c.topeGlobalUSD !== undefined) {
    if (!valido(c.topeGlobalUSD) || !valido(c.gastoGlobalUSD) || c.gastoGlobalUSD >= c.topeGlobalUSD) {
      return { ok: false, motivo: 'tope-global', usado, mejora: null, ...base };
    }
  }
  if (limite <= 0) {
    return { ok: false, motivo: 'no-incluido', usado, mejora: planSugerido(plan, c.accion), ...base };
  }
  if (usado >= limite) {
    return { ok: false, motivo: 'cupo-agotado', usado, mejora: planSugerido(plan, c.accion), ...base };
  }
  if (c.uso.costeUSD >= PLANES[plan].topeCosteUSD) {
    return { ok: false, motivo: 'tope-coste', usado, mejora: planSugerido(plan, c.accion), ...base };
  }
  return { ok: true, quedan: limite - usado };
}

// ---------- Textos para la persona ----------

function fechaCorta(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

/** Mensaje claro para cuando algo no se puede hacer. */
export function mensajeBloqueo(r: Extract<Resultado, { ok: false }>): string {
  const que = NOMBRE_ACCION[r.accion];
  const cupo = r.mejora ? PLANES[r.mejora].limites[r.accion].toLocaleString('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions) : '';
  const mejora = r.mejora ? ` Con el plan ${PLANES[r.mejora].nombre} tienes ${cupo} al mes.` : '';
  const cuando = fechaCorta(r.renuevaEl);
  switch (r.motivo) {
    case 'no-incluido':
      return `Las ${que} no entran en el plan ${PLANES[r.plan].nombre}.${mejora}`;
    case 'cupo-agotado':
    case 'tope-coste':
      return `Has usado tus ${que} de este mes${cuando ? `; se renuevan el ${cuando}` : ''}.${mejora}`;
    case 'tope-global':
      return 'La IA de pago está en pausa un momento. Prueba de nuevo más tarde.';
    default:
      return 'No hemos podido comprobar tu uso. Prueba de nuevo en un momento.';
  }
}
