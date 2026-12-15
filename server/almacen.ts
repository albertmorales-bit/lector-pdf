// Dónde se guardan cuentas, enlaces de entrada y sesiones.
// Las reglas (cuentas.ts) solo hablan con esta interfaz: hoy hay una versión en memoria (pruebas y
// ordenador local); en producción irá una versión MySQL con las tablas de esquema.sql.
// Nunca se guardan los enlaces ni las sesiones tal cual: solo su huella SHA-256.

import type { Accion, Suscripcion, UsoDelPeriodo } from './planes.ts';
import { VACIA, sanear, type Racha } from './racha.ts';

/** Racha de lectura de la cuenta y hasta cuándo dura el premio (null si no hay). */
export type RachaCuenta = Racha & { premioHasta: string | null };

export interface Usuario {
  id: string;
  email: string;
  creado: string; // ISO
}

export interface Almacen {
  usuarioPorEmail(email: string): Promise<Usuario | null>;
  usuario(id: string): Promise<Usuario | null>;
  crearUsuario(email: string, ahora: Date): Promise<Usuario>;

  guardarEnlace(e: { huella: string; email: string; caduca: Date }): Promise<void>;
  /** Devuelve el correo del enlace y lo inutiliza en el mismo paso (solo vale una vez).
   * null si no existe, ya se usó o ha caducado. */
  consumirEnlace(huella: string, ahora: Date): Promise<{ email: string } | null>;

  crearSesion(s: { huella: string; usuarioId: string; caduca: Date }): Promise<void>;
  sesion(huella: string, ahora: Date): Promise<{ usuarioId: string } | null>;
  borrarSesion(huella: string): Promise<void>;

  /** Suscripción guardada (la última que avisó Stripe), o null. */
  suscripcion(usuarioId: string): Promise<Suscripcion | null>;
  guardarSuscripcion(usuarioId: string, s: Suscripcion & { stripeId: string }, ahora: Date): Promise<void>;

  /** Cliente de Stripe de cada cuenta (se crea en el primer pago). */
  clienteStripe(usuarioId: string): Promise<string | null>;
  guardarClienteStripe(usuarioId: string, cliente: string): Promise<void>;
  usuarioPorClienteStripe(cliente: string): Promise<string | null>;

  /** Uso de IA en el periodo que empieza en periodoInicio. */
  uso(usuarioId: string, periodoInicio: Date): Promise<UsoDelPeriodo>;
  /** Suma una vez a la acción SOLO si no pasa del límite, en un único paso (dos peticiones a la vez
   * no pueden colarse). true si se ha apuntado. */
  reservarUso(usuarioId: string, periodoInicio: Date, accion: Accion, limite: number): Promise<boolean>;
  /** Devuelve la vez reservada (la IA falló y no ha costado nada). */
  liberarUso(usuarioId: string, periodoInicio: Date, accion: Accion): Promise<void>;
  /** Apunta lo que ha costado de verdad, a la persona y al total del mes (UTC) del servicio. */
  sumarCoste(usuarioId: string, periodoInicio: Date, costeUSD: number, ahora: Date): Promise<void>;
  /** Gasto en IA de todo el servicio en el mes natural (UTC) de «ahora». */
  gastoGlobal(ahora: Date): Promise<number>;

  /** Racha de lectura de la cuenta (vacía si nunca ha leído con la sesión iniciada). */
  racha(usuarioId: string): Promise<RachaCuenta>;
  guardarRacha(usuarioId: string, r: RachaCuenta, ahora: Date): Promise<void>;
}

/** Racha limpia de datos raros (también la fecha del premio). */
export function rachaSegura(x: unknown): RachaCuenta {
  const p = (x as { premioHasta?: unknown } | null)?.premioHasta;
  const fin = typeof p === 'string' ? Date.parse(p) : NaN;
  return { ...sanear(x), premioHasta: Number.isFinite(fin) ? new Date(fin).toISOString() : null };
}

/** Clave del mes natural en UTC (AAAA-MM). */
export const mesUTC = (d: Date) => d.toISOString().slice(0, 7);

/** Coste válido: número finito, no negativo y con un tope absurdo por si acaso. */
export const costeSeguro = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(x, 100) : 0);

/** Versión en memoria: se pierde al reiniciar. Para pruebas y para el ordenador local. */
export class AlmacenMemoria implements Almacen {
  private usuarios = new Map<string, Usuario>();
  private enlaces = new Map<string, { email: string; caduca: number }>();
  private sesiones = new Map<string, { usuarioId: string; caduca: number }>();
  private siguiente = 1;
  private subs = new Map<string, Suscripcion & { stripeId: string }>();
  private clientes = new Map<string, string>();
  private usos = new Map<string, UsoDelPeriodo>();
  private global = new Map<string, number>();
  private rachas = new Map<string, RachaCuenta>();
  private claveUso = (u: string, p: Date) => `${u}|${p.toISOString()}`;
  private usoDe(u: string, p: Date): UsoDelPeriodo {
    const k = this.claveUso(u, p);
    let x = this.usos.get(k);
    if (!x) this.usos.set(k, (x = { veces: {}, costeUSD: 0 }));
    return x;
  }

  async usuarioPorEmail(email: string) {
    for (const u of this.usuarios.values()) if (u.email === email) return u;
    return null;
  }
  async usuario(id: string) {
    return this.usuarios.get(id) ?? null;
  }
  async crearUsuario(email: string, ahora: Date) {
    const ya = await this.usuarioPorEmail(email);
    if (ya) return ya; // en MySQL lo garantiza el índice único del correo
    const u = { id: String(this.siguiente++), email, creado: ahora.toISOString() };
    this.usuarios.set(u.id, u);
    return u;
  }

  async guardarEnlace(e: { huella: string; email: string; caduca: Date }) {
    this.enlaces.set(e.huella, { email: e.email, caduca: e.caduca.getTime() });
  }
  async consumirEnlace(huella: string, ahora: Date) {
    const e = this.enlaces.get(huella);
    this.enlaces.delete(huella);
    if (!e || e.caduca <= ahora.getTime()) return null;
    return { email: e.email };
  }

  async crearSesion(s: { huella: string; usuarioId: string; caduca: Date }) {
    this.sesiones.set(s.huella, { usuarioId: s.usuarioId, caduca: s.caduca.getTime() });
  }
  async sesion(huella: string, ahora: Date) {
    const s = this.sesiones.get(huella);
    if (!s) return null;
    if (s.caduca <= ahora.getTime()) {
      this.sesiones.delete(huella);
      return null;
    }
    return { usuarioId: s.usuarioId };
  }
  async borrarSesion(huella: string) {
    this.sesiones.delete(huella);
  }

  async suscripcion(usuarioId: string) {
    const s = this.subs.get(usuarioId);
    if (!s) return null;
    const { stripeId: _id, ...sub } = s;
    return sub;
  }
  async guardarSuscripcion(usuarioId: string, s: Suscripcion & { stripeId: string }, _ahora?: Date) {
    this.subs.set(usuarioId, { ...s });
  }

  async clienteStripe(usuarioId: string) {
    return this.clientes.get(usuarioId) ?? null;
  }
  async guardarClienteStripe(usuarioId: string, cliente: string) {
    this.clientes.set(usuarioId, cliente);
  }
  async usuarioPorClienteStripe(cliente: string) {
    for (const [u, c] of this.clientes) if (c === cliente) return u;
    return null;
  }

  async uso(usuarioId: string, periodoInicio: Date) {
    const x = this.usoDe(usuarioId, periodoInicio);
    return { veces: { ...x.veces }, costeUSD: x.costeUSD };
  }
  async reservarUso(usuarioId: string, periodoInicio: Date, accion: Accion, limite: number) {
    const x = this.usoDe(usuarioId, periodoInicio);
    const v = x.veces[accion] ?? 0;
    if (v >= limite) return false;
    x.veces[accion] = v + 1;
    return true;
  }
  async liberarUso(usuarioId: string, periodoInicio: Date, accion: Accion) {
    const x = this.usoDe(usuarioId, periodoInicio);
    x.veces[accion] = Math.max(0, (x.veces[accion] ?? 0) - 1);
  }
  async sumarCoste(usuarioId: string, periodoInicio: Date, costeUSD: number, ahora: Date) {
    const c = costeSeguro(costeUSD);
    this.usoDe(usuarioId, periodoInicio).costeUSD += c;
    const m = mesUTC(ahora);
    this.global.set(m, (this.global.get(m) ?? 0) + c);
  }
  async gastoGlobal(ahora: Date) {
    return this.global.get(mesUTC(ahora)) ?? 0;
  }
  async racha(usuarioId: string) {
    return rachaSegura(this.rachas.get(usuarioId) ?? { ...VACIA, premioHasta: null });
  }
  async guardarRacha(usuarioId: string, r: RachaCuenta, _ahora?: Date) {
    this.rachas.set(usuarioId, rachaSegura(r));
  }
}
