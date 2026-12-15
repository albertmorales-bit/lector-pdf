// Racha de lectura: días seguidos en los que has leído (al menos un minuto con un libro abierto).
// Solo cuenta días, no minutos. Reglas comunes: las usa la web (racha en el navegador) y el servidor
// (racha de la cuenta, la que da el premio).

export interface Racha {
  /** Último día leído, AAAA-MM-DD en hora local. */
  ultimo: string | null;
  /** Días seguidos hasta `ultimo`. */
  dias: number;
  /** La racha más larga que has tenido. */
  mejor: number;
}

/** Metas de la racha (en días). */
export const HITOS = [7, 30, 100, 365];

export const VACIA: Racha = { ultimo: null, dias: 0, mejor: 0 };

/** Día local en formato AAAA-MM-DD. */
export function diaDe(fecha: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}`;
}

/** Días naturales entre dos fechas AAAA-MM-DD (b - a). NaN si alguna no es válida. */
function diasEntre(a: string, b: string): number {
  const ms = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) : NaN);
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** Limpia lo que venga del almacenamiento: nunca números raros. */
export function sanear(x: unknown): Racha {
  if (!x || typeof x !== 'object') return { ...VACIA };
  const o = x as Record<string, unknown>;
  const entero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 100_000) : 0);
  const ultimo = typeof o.ultimo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.ultimo) ? o.ultimo : null;
  const dias = ultimo ? entero(o.dias) : 0;
  return { ultimo, dias, mejor: Math.max(entero(o.mejor), dias) };
}

/** Apunta que hoy has leído. Leer dos veces el mismo día no suma. */
export function registrarDia(r: Racha, hoy: string): Racha {
  if (r.ultimo === hoy) return r;
  const salto = r.ultimo ? diasEntre(r.ultimo, hoy) : NaN;
  // Un reloj que va hacia atrás no rompe la racha ni la infla.
  if (salto < 0) return r;
  const dias = salto === 1 ? r.dias + 1 : 1;
  return { ultimo: hoy, dias, mejor: Math.max(r.mejor, dias) };
}

/** Racha que sigue viva hoy: si ayer o hoy leíste, cuenta; si no, está a 0. */
export function rachaActual(r: Racha, hoy: string): number {
  if (!r.ultimo) return 0;
  const salto = diasEntre(r.ultimo, hoy);
  return salto === 0 || salto === 1 ? r.dias : 0;
}

/** Siguiente meta por encima de la racha actual (null si ya las has pasado todas). */
export function siguienteHito(dias: number): number | null {
  return HITOS.find((h) => h > dias) ?? null;
}

// ---------- Premio: una semana de Plus cada 30 días seguidos ----------

/** Cada cuántos días seguidos se gana el premio. */
export const RACHA_PREMIO = 30;
/** Días de Plus gratis que da el premio. */
export const DIAS_PREMIO = 7;

/** Día en hora peninsular española (AAAA-MM-DD): el «día leído» de la cuenta no depende del servidor. */
export function diaEnEspana(fecha: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);
}

/** ¿Este nuevo día completa un tramo de 30 días seguidos (30, 60, 90…)? */
export function tocaPremio(antes: Racha, despues: Racha): boolean {
  return despues !== antes && despues.ultimo !== antes.ultimo && despues.dias > 0 && despues.dias % RACHA_PREMIO === 0;
}

/** Hasta cuándo dura el premio: 7 días desde ahora, o desde el final del que aún esté vigente. */
export function finDelPremio(premioHasta: string | null, ahora: Date): string {
  const vigente = Date.parse(premioHasta ?? '');
  const desde = Number.isFinite(vigente) && vigente > ahora.getTime() ? vigente : ahora.getTime();
  return new Date(desde + DIAS_PREMIO * 86_400_000).toISOString();
}
