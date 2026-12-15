// Cuentas: entrar con un enlace por correo (sin contraseñas), sesión y «quién soy».
// Funciona con Request/Response estándar (Node 18+): se prueba sin servidor y luego se engancha
// al servidor de Hostinger. Sin dependencias nuevas.
//
// Flujo:
//  1. POST /api/cuenta/entrar {email} → se envía un enlace de un solo uso (15 min).
//  2. El enlace abre la web en #/entrar?t=… y la PÁGINA hace POST /api/cuenta/confirmar {token}.
//     (Así los antivirus del correo que «visitan» los enlaces no lo gastan: no ejecutan la página.)
//  3. Se crea la sesión: cookie HttpOnly de 30 días. GET /api/cuenta/yo dice quién eres y tu plan.
//  4. POST /api/cuenta/salir la borra.

import type { Almacen, Usuario } from './almacen.ts';
import { NOMBRE_ACCION, PLANES, periodoDeUso, planConRegalo, planEfectivo } from './planes.ts';
import { diaEnEspana, finDelPremio, registrarDia, tocaPremio } from './racha.ts';

export const MINUTOS_ENLACE = 15;
export const DIAS_SESION = 30;
export const COOKIE = '__Host-lector_sesion';
const MAX_CUERPO = 4_000;

/** Envía el correo con el enlace. En producción, por SMTP; en local, a la consola. */
export interface Correo {
  enviarEnlace(email: string, url: string): Promise<void>;
  /** Correo ya redactado (p. ej., la confirmación de una compra). */
  enviarConfirmacion(email: string, c: { asunto: string; texto: string }): Promise<void>;
}

export class CorreoConsola implements Correo {
  enviados: { email: string; url: string }[] = [];
  async enviarEnlace(email: string, url: string) {
    this.enviados.push({ email, url });
    console.log(`[correo] Enlace para ${email}: ${url}`);
  }
  confirmaciones: { email: string; asunto: string; texto: string }[] = [];
  async enviarConfirmacion(email: string, c: { asunto: string; texto: string }) {
    this.confirmaciones.push({ email, ...c });
    console.log(`[correo] «${c.asunto}» para ${email}`);
  }
}

/** Texto del correo (lo usará el envío por SMTP). */
export function textoCorreo(url: string): { asunto: string; texto: string } {
  return {
    asunto: 'Tu enlace para entrar en Lecturia',
    texto:
      `Hola:\n\nAquí tienes tu enlace para entrar en Lecturia:\n${url}\n\n` +
      `Caduca en ${MINUTOS_ENLACE} minutos y solo sirve una vez.\n` +
      'Ábrelo en el navegador donde vas a leer: la sesión se queda en ese navegador.\n' +
      'Si no lo has pedido tú, ignora este correo: sin el enlace nadie puede entrar.\n\n' +
      'Si algo no funciona, contesta a este correo y te leo yo.\n\n' +
      'Un saludo,\nAlbert\n',
  };
}

// ---------- Utilidades ----------

/** Correo en minúsculas y sin espacios; null si no parece un correo. */
export function normalizarEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  if (e.length < 6 || e.length > 254) return null;
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/.test(e) ? e : null;
}

/** 32 bytes al azar en base64url (43 caracteres). */
export function aleatorio(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function huella(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Cuenta intentos en una ventana de tiempo (en memoria: se vacía al reiniciar la app). */
export class Limitador {
  private intentos = new Map<string, number[]>();
  permitir(clave: string, max: number, ventanaMs: number, ahora: Date): boolean {
    const t = ahora.getTime();
    const lista = (this.intentos.get(clave) ?? []).filter((x) => t - x < ventanaMs);
    if (lista.length >= max) {
      this.intentos.set(clave, lista);
      return false;
    }
    lista.push(t);
    this.intentos.set(clave, lista);
    if (this.intentos.size > 10_000) this.intentos.clear(); // nunca crece sin control
    return true;
  }
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

function leerCookie(req: Request, nombre: string): string | null {
  const c = req.headers.get('cookie') ?? '';
  for (const parte of c.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim();
  }
  return null;
}

const cookieSesion = (token: string) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DIAS_SESION * 86_400}`;
const cookieBorrada = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function leerJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return null;
  const t = await req.text();
  if (t.length > MAX_CUERPO) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

// ---------- API ----------

export interface ConfigCuentas {
  almacen: Almacen;
  correo: Correo;
  /** Dirección pública de la web, sin barra final (p. ej. https://lector.kalculia.com). */
  origen: string;
  ahora?: () => Date;
  limitador?: Limitador;
  /** IP de quien llama (detrás del proxy de Hostinger, de X-Forwarded-For). */
  ipDe?: (req: Request) => string;
}

const ipPorDefecto = (req: Request) => (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'desconocida';

export function crearApiCuentas(cfg: ConfigCuentas) {
  const ahora = cfg.ahora ?? (() => new Date());
  const limitador = cfg.limitador ?? new Limitador();
  const ipDe = cfg.ipDe ?? ipPorDefecto;

  /** Las peticiones que cambian algo solo se aceptan desde la propia web. */
  const mismaWeb = (req: Request) => req.headers.get('origin') === cfg.origen;

  /** El usuario de la cookie de sesión, o null. (La IA de pago lo usará en la fase 3.) */
  async function usuarioDe(req: Request): Promise<Usuario | null> {
    const token = leerCookie(req, COOKIE);
    if (!token || !FORMATO_TOKEN.test(token)) return null;
    const s = await cfg.almacen.sesion(await huella(token), ahora());
    return s ? cfg.almacen.usuario(s.usuarioId) : null;
  }

  async function entrar(req: Request): Promise<Response> {
    if (!mismaWeb(req)) return json(403, { error: 'Petición no permitida.' });
    const body = await leerJson(req);
    const email = normalizarEmail(body?.email);
    if (!email) return json(400, { error: 'Escribe un correo válido.' });
    const t = ahora();
    if (!limitador.permitir(`ip:${ipDe(req)}`, 10, 3_600_000, t) || !limitador.permitir(`email:${email}`, 3, MINUTOS_ENLACE * 60_000, t)) {
      return json(429, { error: 'Has pedido demasiados enlaces. Espera unos minutos y vuelve a probar.' });
    }
    const token = aleatorio();
    await cfg.almacen.guardarEnlace({ huella: await huella(token), email, caduca: new Date(t.getTime() + MINUTOS_ENLACE * 60_000) });
    try {
      await cfg.correo.enviarEnlace(email, `${cfg.origen}/#/entrar?t=${token}`);
    } catch {
      return json(502, { error: 'No hemos podido enviar el correo. Prueba de nuevo en un momento.' });
    }
    // Misma respuesta tenga o no cuenta: no se revela quién está registrado.
    return json(200, { ok: true, mensaje: `Te hemos enviado un enlace a ${email}. Caduca en ${MINUTOS_ENLACE} minutos.` });
  }

  async function confirmar(req: Request): Promise<Response> {
    if (!mismaWeb(req)) return json(403, { error: 'Petición no permitida.' });
    const body = await leerJson(req);
    const token = typeof body?.token === 'string' ? body.token : '';
    const invalido = json(400, { error: 'El enlace no es válido o ha caducado. Pide otro.' });
    if (!FORMATO_TOKEN.test(token)) return invalido;
    const t = ahora();
    const e = await cfg.almacen.consumirEnlace(await huella(token), t);
    if (!e) return invalido;
    const u = (await cfg.almacen.usuarioPorEmail(e.email)) ?? (await cfg.almacen.crearUsuario(e.email, t));
    const sesion = aleatorio();
    await cfg.almacen.crearSesion({ huella: await huella(sesion), usuarioId: u.id, caduca: new Date(t.getTime() + DIAS_SESION * 86_400_000) });
    return json(200, { ok: true, email: u.email }, { 'Set-Cookie': cookieSesion(sesion) });
  }

  async function salir(req: Request): Promise<Response> {
    if (!mismaWeb(req)) return json(403, { error: 'Petición no permitida.' });
    const token = leerCookie(req, COOKIE);
    if (token && FORMATO_TOKEN.test(token)) await cfg.almacen.borrarSesion(await huella(token));
    return json(200, { ok: true }, { 'Set-Cookie': cookieBorrada });
  }

  async function yo(req: Request): Promise<Response> {
    const u = await usuarioDe(req);
    if (!u) {
      const habia = leerCookie(req, COOKIE) !== null;
      return json(200, { conectado: false }, habia ? { 'Set-Cookie': cookieBorrada } : {});
    }
    const t = ahora();
    const [sub, racha] = await Promise.all([cfg.almacen.suscripcion(u.id), cfg.almacen.racha(u.id)]);
    const base = planEfectivo(sub, t);
    const plan = planConRegalo(base, racha.premioHasta, t);
    const periodo = periodoDeUso(sub, t);
    const uso = await cfg.almacen.uso(u.id, periodo.inicio);
    const acciones = Object.keys(NOMBRE_ACCION) as (keyof typeof NOMBRE_ACCION)[];
    return json(200, {
      conectado: true,
      email: u.email,
      plan,
      planNombre: PLANES[plan].nombre,
      renuevaEl: periodo.fin.toISOString(),
      cupos: acciones.map((a) => ({ accion: a, nombre: NOMBRE_ACCION[a], limite: PLANES[plan].limites[a], usado: uso.veces[a] ?? 0 })),
      // Si el plan de ahora es el premio de la racha (no un pago), hasta cuándo dura.
      regaloHasta: plan !== base ? racha.premioHasta : null,
      racha: { ultimo: racha.ultimo, dias: racha.dias, mejor: racha.mejor },
    });
  }

  /** «Hoy he leído» (lo manda la web tras un minuto con un libro abierto). Cuenta un día como mucho una
   * vez y, cada 30 días seguidos, da una semana de Plus a quien está en el plan Gratis. */
  async function apuntarRacha(req: Request): Promise<Response> {
    if (!mismaWeb(req)) return json(403, { error: 'Petición no permitida.' });
    const u = await usuarioDe(req);
    if (!u) return json(401, { error: 'Entra en tu cuenta para que tu racha cuente para el premio.' });
    const t = ahora();
    if (!limitador.permitir(`racha:${u.id}`, 30, 3_600_000, t)) return json(429, { error: 'Demasiadas peticiones. Prueba más tarde.' });
    const antes = await cfg.almacen.racha(u.id);
    const despues = registrarDia(antes, diaEnEspana(t));
    let premioHasta = antes.premioHasta;
    let premioNuevo = false;
    if (tocaPremio(antes, despues) && planEfectivo(await cfg.almacen.suscripcion(u.id), t) === 'gratis') {
      premioHasta = finDelPremio(antes.premioHasta, t);
      premioNuevo = true;
    }
    if (despues !== antes) await cfg.almacen.guardarRacha(u.id, { ...despues, premioHasta }, t);
    return json(200, { ok: true, dias: despues.dias, mejor: despues.mejor, premioNuevo, premioHasta });
  }

  /** Atiende las rutas de cuentas; null si la petición no es suya. Nunca lanza errores hacia fuera. */
  async function atender(req: Request): Promise<Response | null> {
    const ruta = new URL(req.url).pathname;
    const rutas: Record<string, [string, (r: Request) => Promise<Response>]> = {
      '/api/cuenta/entrar': ['POST', entrar],
      '/api/cuenta/confirmar': ['POST', confirmar],
      '/api/cuenta/salir': ['POST', salir],
      '/api/cuenta/yo': ['GET', yo],
      '/api/cuenta/racha': ['POST', apuntarRacha],
    };
    const r = rutas[ruta];
    if (!r) return null;
    if (req.method !== r[0]) return json(405, { error: 'Método no permitido.' }, { Allow: r[0] });
    try {
      return await r[1](req);
    } catch (e) {
      console.error('[cuentas]', e);
      return json(500, { error: 'Algo ha fallado en el servidor. Prueba de nuevo en un momento.' });
    }
  }

  return { atender, usuarioDe };
}
