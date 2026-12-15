import { describe, expect, it } from 'vitest';
import { AlmacenMemoria } from '../server/almacen';
import { aleatorio, COOKIE, CorreoConsola, crearApiCuentas, huella, normalizarEmail, textoCorreo, type Correo } from '../server/cuentas';

const ORIGEN = 'https://lector.ejemplo.test';

function montar(opts: { correo?: Correo } = {}) {
  let reloj = new Date('2026-12-15T10:00:00Z');
  const almacen = new AlmacenMemoria();
  const correo = new CorreoConsola();
  const api = crearApiCuentas({ almacen, correo: opts.correo ?? correo, origen: ORIGEN, ahora: () => reloj, ipDe: () => '1.2.3.4' });
  const pasar = (min: number) => (reloj = new Date(reloj.getTime() + min * 60_000));
  const post = (ruta: string, body: unknown, extra: Record<string, string> = {}) =>
    api.atender(
      new Request(ORIGEN + ruta, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGEN, ...extra },
        body: JSON.stringify(body),
      }),
    ) as Promise<Response>;
  const get = (ruta: string, cookie?: string) =>
    api.atender(new Request(ORIGEN + ruta, { headers: cookie ? { cookie } : {} })) as Promise<Response>;
  const tokenDelCorreo = () => new URL(correo.enviados.at(-1)!.url.replace('/#/', '/')).searchParams.get('t')!;
  /** Entra del todo y devuelve la cookie «nombre=valor». */
  const entrarDelTodo = async (email = 'ana@ejemplo.com') => {
    await post('/api/cuenta/entrar', { email });
    const r = await post('/api/cuenta/confirmar', { token: tokenDelCorreo() });
    return r.headers.get('set-cookie')!.split(';')[0];
  };
  return { api, almacen, correo, pasar, post, get, tokenDelCorreo, entrarDelTodo };
}

describe('utilidades', () => {
  it('normaliza y valida correos', () => {
    expect(normalizarEmail('  Ana@Ejemplo.COM ')).toBe('ana@ejemplo.com');
    for (const malo of ['', 'ana', 'ana@', '@ejemplo.com', 'ana@ejemplo', 'a b@ejemplo.com', 'ana@@ejemplo.com', 42, null, 'x'.repeat(250) + '@e.com']) {
      expect(normalizarEmail(malo)).toBeNull();
    }
  });

  it('los tokens son largos, distintos y con formato seguro para URL', () => {
    const a = aleatorio();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(aleatorio()).not.toBe(a);
  });

  it('la huella es SHA-256 en hexadecimal', async () => {
    expect(await huella('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('el correo explica que caduca y que se puede ignorar', () => {
    const t = textoCorreo('https://x/#/entrar?t=1');
    expect(t.texto).toContain('15 minutos');
    expect(t.texto).toContain('ignora');
  });
});

describe('entrar con enlace', () => {
  it('flujo completo: pedir enlace → confirmar → sesión → yo → salir', async () => {
    const m = montar();
    const r1 = await m.post('/api/cuenta/entrar', { email: 'Ana@Ejemplo.com' });
    expect(r1.status).toBe(200);
    expect(m.correo.enviados[0].email).toBe('ana@ejemplo.com');
    expect(m.correo.enviados[0].url.startsWith(`${ORIGEN}/#/entrar?t=`)).toBe(true);

    const r2 = await m.post('/api/cuenta/confirmar', { token: m.tokenDelCorreo() });
    expect(r2.status).toBe(200);
    const sc = r2.headers.get('set-cookie')!;
    expect(sc).toContain(`${COOKIE}=`);
    for (const p of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) expect(sc).toContain(p);
    const cookie = sc.split(';')[0];

    const yo = await (await m.get('/api/cuenta/yo', cookie)).json();
    expect(yo).toMatchObject({ conectado: true, email: 'ana@ejemplo.com', plan: 'gratis', planNombre: 'Gratis', renuevaEl: '2027-01-01T00:00:00.000Z' });
    expect(yo.cupos).toContainEqual({ accion: 'preguntar-rapida', nombre: 'preguntas rápidas', limite: 0, usado: 0 });

    const r3 = await m.post('/api/cuenta/salir', {}, { cookie });
    expect(r3.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await (await m.get('/api/cuenta/yo', cookie)).json()).toEqual({ conectado: false });
  });

  it('volver a entrar con el mismo correo no crea otra cuenta', async () => {
    const m = montar();
    await m.entrarDelTodo('ana@ejemplo.com');
    await m.entrarDelTodo('ANA@ejemplo.com');
    expect((await m.almacen.usuarioPorEmail('ana@ejemplo.com'))?.id).toBe('1');
    expect(await m.almacen.usuario('2')).toBeNull();
  });

  it('no se guarda ni el enlace ni la sesión tal cual', async () => {
    const m = montar();
    const cookie = await m.entrarDelTodo();
    const token = cookie.split('=')[1];
    expect(await m.almacen.sesion(token, new Date('2026-12-15T10:00:00Z'))).toBeNull();
    expect(await m.almacen.sesion(await huella(token), new Date('2026-12-15T10:00:00Z'))).not.toBeNull();
  });

  it('el enlace solo vale una vez', async () => {
    const m = montar();
    await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' });
    const token = m.tokenDelCorreo();
    expect((await m.post('/api/cuenta/confirmar', { token })).status).toBe(200);
    const r = await m.post('/api/cuenta/confirmar', { token });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/caducado/);
  });

  it('el enlace caduca a los 15 minutos', async () => {
    const m = montar();
    await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' });
    m.pasar(15);
    expect((await m.post('/api/cuenta/confirmar', { token: m.tokenDelCorreo() })).status).toBe(400);
  });

  it('la sesión caduca a los 30 días', async () => {
    const m = montar();
    const cookie = await m.entrarDelTodo();
    m.pasar(29 * 1440);
    expect((await (await m.get('/api/cuenta/yo', cookie)).json()).conectado).toBe(true);
    m.pasar(1440);
    const r = await m.get('/api/cuenta/yo', cookie);
    expect((await r.json()).conectado).toBe(false);
    expect(r.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('tokens inventados o con mal formato no entran', async () => {
    const m = montar();
    for (const token of [aleatorio(), 'corto', '', 123, '../../etc', 'a'.repeat(5000)]) {
      expect((await m.post('/api/cuenta/confirmar', { token })).status).toBe(400);
    }
    expect((await (await m.get('/api/cuenta/yo', `${COOKIE}=${aleatorio()}`)).json()).conectado).toBe(false);
    expect((await (await m.get('/api/cuenta/yo', `${COOKIE}=<script>`)).json()).conectado).toBe(false);
  });

  it('misma respuesta tenga o no cuenta (no revela quién está registrado)', async () => {
    const m = montar();
    await m.entrarDelTodo('ana@ejemplo.com');
    const a = await (await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' })).json();
    const b = await (await m.post('/api/cuenta/entrar', { email: 'luis@ejemplo.com' })).json();
    expect(Object.keys(a)).toEqual(Object.keys(b));
    expect(a.mensaje.replace('ana', 'X')).toBe(b.mensaje.replace('luis', 'X'));
  });
});

describe('protecciones', () => {
  it('rechaza peticiones desde otra web o sin origen', async () => {
    const m = montar();
    expect((await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' }, { origin: 'https://malo.test' })).status).toBe(403);
    const sinOrigen = await m.api.atender(
      new Request(ORIGEN + '/api/cuenta/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"ana@ejemplo.com"}' }),
    );
    expect(sinOrigen?.status).toBe(403);
    expect(m.correo.enviados).toHaveLength(0);
  });

  it('cuerpos raros: no JSON, demasiado grande o sin correo', async () => {
    const m = montar();
    const raw = (body: string, ct = 'application/json') =>
      m.api.atender(new Request(ORIGEN + '/api/cuenta/entrar', { method: 'POST', headers: { 'content-type': ct, origin: ORIGEN }, body }));
    expect((await raw('no es json'))?.status).toBe(400);
    expect((await raw('[1,2]'))?.status).toBe(400);
    expect((await raw('{"email":"ana@ejemplo.com"}', 'text/plain'))?.status).toBe(400);
    expect((await raw(JSON.stringify({ email: 'ana@ejemplo.com', x: 'y'.repeat(5000) })))?.status).toBe(400);
    expect((await m.post('/api/cuenta/entrar', {})).status).toBe(400);
  });

  it('máximo 3 enlaces por correo cada 15 minutos', async () => {
    const m = montar();
    for (let i = 0; i < 3; i++) expect((await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' })).status).toBe(200);
    const r = await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' });
    expect(r.status).toBe(429);
    expect((await r.json()).error).toMatch(/Espera/);
    m.pasar(15);
    expect((await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' })).status).toBe(200);
  });

  it('máximo 10 peticiones de enlace por IP y hora', async () => {
    const m = montar();
    for (let i = 0; i < 10; i++) expect((await m.post('/api/cuenta/entrar', { email: `u${i}@ejemplo.com` })).status).toBe(200);
    expect((await m.post('/api/cuenta/entrar', { email: 'otro@ejemplo.com' })).status).toBe(429);
  });

  it('si el correo no sale, lo dice claro', async () => {
    const m = montar({ correo: { enviarEnlace: async () => Promise.reject(new Error('SMTP caído')), enviarConfirmacion: async () => {} } });
    const r = await m.post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toMatch(/correo/);
  });

  it('método equivocado → 405; ruta ajena → null; error interno → 500 sin detalles', async () => {
    const m = montar();
    expect((await m.get('/api/cuenta/entrar'))?.status).toBe(405);
    expect(await m.api.atender(new Request(ORIGEN + '/api/otra'))).toBeNull();
    const roto = crearApiCuentas({
      almacen: Object.assign(new AlmacenMemoria(), { guardarEnlace: () => Promise.reject(new Error('BD caída')) }),
      correo: new CorreoConsola(),
      origen: ORIGEN,
    });
    const orig = console.error;
    console.error = () => {};
    const r = await roto.atender(
      new Request(ORIGEN + '/api/cuenta/entrar', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGEN }, body: '{"email":"ana@ejemplo.com"}' }),
    );
    console.error = orig;
    expect(r?.status).toBe(500);
    expect(JSON.stringify(await r!.json())).not.toContain('BD');
  });
});
