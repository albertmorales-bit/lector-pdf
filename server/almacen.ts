// Dónde se guardan cuentas, enlaces de entrada y sesiones.
// Las reglas (cuentas.ts) solo hablan con esta interfaz: hoy hay una versión en memoria (pruebas y
// ordenador local); en producción irá una versión MySQL con las tablas de esquema.sql.
// Nunca se guardan los enlaces ni las sesiones tal cual: solo su huella SHA-256.

import type { Suscripcion, UsoDelPeriodo } from './planes.ts';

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

  /** Fases 3 y 4: hoy devuelven «sin suscripción» y «sin uso». */
  suscripcion(usuarioId: string): Promise<Suscripcion | null>;
  uso(usuarioId: string, periodoInicio: Date): Promise<UsoDelPeriodo>;
}

/** Versión en memoria: se pierde al reiniciar. Para pruebas y para el ordenador local. */
export class AlmacenMemoria implements Almacen {
  private usuarios = new Map<string, Usuario>();
  private enlaces = new Map<string, { email: string; caduca: number }>();
  private sesiones = new Map<string, { usuarioId: string; caduca: number }>();
  private siguiente = 1;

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

  async suscripcion() {
    return null;
  }
  async uso() {
    return { veces: {}, costeUSD: 0 };
  }
}
