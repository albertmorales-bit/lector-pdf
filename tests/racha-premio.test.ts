import { describe, expect, it } from 'vitest';
import { AlmacenMemoria, rachaSegura } from '../server/almacen';
import { CorreoConsola, crearApiCuentas } from '../server/cuentas';
import { planConRegalo } from '../server/planes';
import { diaEnEspana, finDelPremio, tocaPremio } from '../server/racha';

const ORIGEN = 'https://lector.ejemplo.test';

function montar() {
  let reloj = new Date('2026-12-15T10:00:00Z');
  const almacen = new AlmacenMemoria();
  const correo = new CorreoConsola();
  const api = crearApiCuentas({ almacen, correo, origen: ORIGEN, ahora: () => reloj, ipDe: () => '1.2.3.4' });
  const post = (ruta: string, body: unknown, extra: Record<string, string> = {}) =>
    api.atender(new Request(ORIGEN + ruta, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGEN, ...extra }, body: JSON.stringify(body) })) as Promise<Response>;
  const get = (ruta: string, cookie: string) => api.atender(new Request(ORIGEN + ruta, { headers: { cookie } })) as Promise<Response>;
  const entrar = async () => {
    await post('/api/cuenta/entrar', { email: 'ana@ejemplo.com' });
    const t = new URL(correo.enviados.at(-1)!.url.replace('/#/', '/')).searchParams.get('t')!;
    return (await post('/api/cuenta/confirmar', { token: t })).headers.get('set-cookie')!.split(';')[0];
  };
  const dias = (n: number) => (reloj = new Date(reloj.getTime() + n * 86_400_000));
  return { almacen, post, get, entrar, dias, ahora: () => reloj };
}

describe('reglas del premio', () => {
  it('el día es el de España, no el del servidor', () => {
    expect(diaEnEspana(new Date('2026-12-15T22:30:00Z'))).toBe('2026-12-15');
    expect(diaEnEspana(new Date('2026-12-15T23:30:00Z'))).toBe('2026-12-16'); // medianoche y media en Madrid
    expect(diaEnEspana(new Date('2026-07-15T22:30:00Z'))).toBe('2026-07-16'); // horario de verano
  });

  it('toca premio a los 30, 60… días, y no al repetir el mismo día', () => {
    const r29 = { ultimo: '2026-12-14', dias: 29, mejor: 29 };
    expect(tocaPremio(r29, { ultimo: '2026-12-15', dias: 30, mejor: 30 })).toBe(true);
    expect(tocaPremio(r29, { ultimo: '2026-12-15', dias: 1, mejor: 29 })).toBe(false);
    expect(tocaPremio({ ultimo: '2026-12-14', dias: 59, mejor: 59 }, { ultimo: '2026-12-15', dias: 60, mejor: 60 })).toBe(true);
    const r30 = { ultimo: '2026-12-15', dias: 30, mejor: 30 };
    expect(tocaPremio(r30, r30)).toBe(false);
  });

  it('el premio dura 7 días y se suma al que esté vigente', () => {
    const ahora = new Date('2026-12-15T10:00:00Z');
    expect(finDelPremio(null, ahora)).toBe('2026-12-22T10:00:00.000Z');
    expect(finDelPremio('2026-12-18T10:00:00.000Z', ahora)).toBe('2026-12-25T10:00:00.000Z');
    expect(finDelPremio('2026-12-01T10:00:00.000Z', ahora)).toBe('2026-12-22T10:00:00.000Z');
    expect(finDelPremio('no es una fecha', ahora)).toBe('2026-12-22T10:00:00.000Z');
  });

  it('el regalo solo convierte Gratis en Plus mientras dura; a quien paga no le cambia nada', () => {
    const ahora = new Date('2026-12-15T10:00:00Z');
    expect(planConRegalo('gratis', '2026-12-20T00:00:00Z', ahora)).toBe('plus');
    expect(planConRegalo('gratis', '2026-12-01T00:00:00Z', ahora)).toBe('gratis');
    expect(planConRegalo('gratis', 'basura', ahora)).toBe('gratis');
    expect(planConRegalo('gratis', null, ahora)).toBe('gratis');
    expect(planConRegalo('pro', '2026-12-20T00:00:00Z', ahora)).toBe('pro');
  });

  it('datos raros de la base de datos no rompen nada', () => {
    expect(rachaSegura({ ultimo: 'ayer', dias: NaN, mejor: -1, premioHasta: 42 })).toEqual({ ultimo: null, dias: 0, mejor: 0, premioHasta: null });
  });
});

describe('racha de la cuenta (/api/cuenta/racha)', () => {
  it('sin cuenta no cuenta; desde otra web, prohibido', async () => {
    const m = montar();
    expect((await m.post('/api/cuenta/racha', {})).status).toBe(401);
    const cookie = await m.entrar();
    expect((await m.post('/api/cuenta/racha', {}, { cookie, origin: 'https://malo.test' })).status).toBe(403);
  });

  it('un día cuenta una vez; 30 días seguidos dan una semana de Plus que luego se acaba', async () => {
    const m = montar();
    const cookie = await m.entrar();
    let ultima: Record<string, unknown> = {};
    for (let d = 1; d <= 30; d++) {
      ultima = await (await m.post('/api/cuenta/racha', {}, { cookie })).json();
      if (d < 30) {
        expect(ultima.premioNuevo).toBe(false);
        // Repetir el mismo día no suma.
        expect((await (await m.post('/api/cuenta/racha', {}, { cookie })).json()).dias).toBe(d);
        m.dias(1);
      }
    }
    expect(ultima).toMatchObject({ dias: 30, premioNuevo: true, premioHasta: '2027-01-20T10:00:00.000Z' });

    const yo = await (await m.get('/api/cuenta/yo', cookie)).json();
    expect(yo).toMatchObject({ plan: 'plus', planNombre: 'Plus', regaloHasta: '2027-01-20T10:00:00.000Z', racha: { dias: 30 } });
    expect(yo.cupos.find((c: { accion: string }) => c.accion === 'preguntar-rapida').limite).toBeGreaterThan(0);

    // Volver a pedirlo el mismo día no da otro premio.
    expect((await (await m.post('/api/cuenta/racha', {}, { cookie })).json()).premioNuevo).toBe(false);

    m.dias(8);
    // La sesión dura 30 días: tras tantos días simulados se vuelve a entrar.
    expect(await (await m.get('/api/cuenta/yo', await m.entrar())).json()).toMatchObject({ plan: 'gratis', regaloHasta: null });
  });

  it('quien ya paga no recibe el regalo (sigue con su plan)', async () => {
    const m = montar();
    const cookie = await m.entrar();
    const u = (await m.almacen.usuarioPorEmail('ana@ejemplo.com'))!;
    await m.almacen.guardarSuscripcion(u.id, { plan: 'pro', estado: 'active', periodoInicio: '2026-12-01T00:00:00Z', periodoFin: '2027-06-01T00:00:00Z', stripeId: 'sub_1' }, m.ahora());
    await m.almacen.guardarRacha(u.id, { ultimo: diaEnEspana(new Date(m.ahora().getTime() - 86_400_000)), dias: 29, mejor: 29, premioHasta: null }, m.ahora());
    const r = await (await m.post('/api/cuenta/racha', {}, { cookie })).json();
    expect(r).toMatchObject({ dias: 30, premioNuevo: false, premioHasta: null });
    expect(await (await m.get('/api/cuenta/yo', cookie)).json()).toMatchObject({ plan: 'pro', regaloHasta: null });
  });
});
