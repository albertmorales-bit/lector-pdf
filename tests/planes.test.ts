import { describe, expect, it } from 'vitest';
import {
  accionDePregunta,
  comprobarUso,
  DIAS_GRACIA,
  mensajeBloqueo,
  ORDEN_PLANES,
  periodoDeUso,
  PLANES,
  planEfectivo,
  planSugerido,
  type Accion,
  type Comprobacion,
  type Suscripcion,
} from '../server/planes';

const ahora = new Date('2026-12-15T10:00:00Z');
const sub = (over: Partial<Suscripcion> = {}): Suscripcion => ({
  plan: 'plus',
  estado: 'active',
  periodoInicio: '2026-12-01T00:00:00Z',
  periodoFin: '2027-01-01T00:00:00Z',
  ...over,
});
const mes = { inicio: new Date('2026-12-01T00:00:00Z'), fin: new Date('2027-01-01T00:00:00Z') };
const comprobar = (over: Partial<Comprobacion> = {}) =>
  comprobarUso({ plan: 'plus', accion: 'preguntar-rapida', uso: { veces: {}, costeUSD: 0 }, periodo: mes, ...over });

describe('definición de planes (coherencia)', () => {
  const acciones: Accion[] = ['preguntar-rapida', 'preguntar-fondo', 'traducir'];

  it('cada plan superior da al menos lo mismo que el anterior', () => {
    for (let i = 1; i < ORDEN_PLANES.length; i++) {
      const antes = PLANES[ORDEN_PLANES[i - 1]];
      const ahoraP = PLANES[ORDEN_PLANES[i]];
      for (const a of acciones) expect(ahoraP.limites[a]).toBeGreaterThanOrEqual(antes.limites[a]);
      expect(ahoraP.topeCosteUSD).toBeGreaterThanOrEqual(antes.topeCosteUSD);
    }
  });

  it('los límites son enteros no negativos y el gratis es gratis', () => {
    for (const p of Object.values(PLANES)) {
      for (const a of acciones) expect(Number.isInteger(p.limites[a]) && p.limites[a] >= 0).toBe(true);
      expect(p.topeCosteUSD).toBeGreaterThanOrEqual(0);
    }
    expect(PLANES.gratis.precioMesCent).toBe(0);
    expect(PLANES.plus.topeCosteUSD).toBeGreaterThan(0);
  });

  it('Gratis no gasta en IA del servicio: sin cupos ni tope (09-12-2026)', () => {
    for (const a of acciones) expect(PLANES.gratis.limites[a]).toBe(0);
    expect(PLANES.gratis.topeCosteUSD).toBe(0);
  });

  it('libros: Gratis con un límite pequeño y los de pago sin límite; cada plan da más que el anterior', () => {
    expect(Number.isInteger(PLANES.gratis.maxLibros) && PLANES.gratis.maxLibros! > 0).toBe(true);
    expect(PLANES.plus.maxLibros).toBeNull();
    expect(PLANES.pro.maxLibros).toBeNull();
    for (const a of acciones) {
      expect(PLANES.plus.limites[a]).toBeGreaterThan(PLANES.gratis.limites[a]);
      expect(PLANES.pro.limites[a]).toBeGreaterThan(PLANES.plus.limites[a]);
    }
  });

  it('si un plan ya tiene precio, el tope de gasto en IA queda por debajo (aprox. 1 $ ≈ 1 €)', () => {
    for (const p of Object.values(PLANES)) {
      if (p.precioMesCent) expect(p.topeCosteUSD * 100).toBeLessThan(p.precioMesCent);
    }
  });

  it('pagando el año, lo que queda tras IVA y Stripe cubre el tope de gasto (1 € ≥ 1 $)', () => {
    for (const p of Object.values(PLANES)) {
      if (!p.precioAnualCent) continue;
      // Sin IVA (21 %) y con la comisión europea de Stripe (1,5 % + 0,25 €), repartido en 12 meses.
      const netoMesEur = (p.precioAnualCent / 100 / 1.21 - (p.precioAnualCent / 100) * 0.015 - 0.25) / 12;
      expect(p.topeCosteUSD).toBeLessThan(netoMesEur);
    }
  });

  it('los precios de Plus y Pro están puestos y el anual sale un 30 % más barato', () => {
    for (const id of ['plus', 'pro'] as const) {
      const p = PLANES[id];
      expect(p.precioMesCent).toBeGreaterThan(0);
      const descuento = 1 - p.precioAnualCent! / (p.precioMesCent! * 12);
      expect(descuento).toBeGreaterThan(0.295);
      expect(descuento).toBeLessThan(0.305);
    }
  });

  it('el modo Gratis (Gemini con clave propia) no se cuenta', () => {
    expect(accionDePregunta('gratis')).toBeNull();
    expect(accionDePregunta('rapida')).toBe('preguntar-rapida');
    expect(accionDePregunta('fondo')).toBe('preguntar-fondo');
  });
});

describe('plan que vale ahora', () => {
  it('sin suscripción → gratis', () => {
    expect(planEfectivo(null, ahora)).toBe('gratis');
    expect(planEfectivo(undefined, ahora)).toBe('gratis');
  });

  it('activa o en prueba → su plan', () => {
    expect(planEfectivo(sub(), ahora)).toBe('plus');
    expect(planEfectivo(sub({ estado: 'trialing', plan: 'pro' }), ahora)).toBe('pro');
  });

  it('cobro fallido: mantiene el plan durante la gracia y luego pasa a gratis', () => {
    const fin = new Date('2027-01-01T00:00:00Z').getTime();
    const s = sub({ estado: 'past_due' });
    expect(planEfectivo(s, new Date(fin + (DIAS_GRACIA * 86_400_000) - 1000))).toBe('plus');
    expect(planEfectivo(s, new Date(fin + DIAS_GRACIA * 86_400_000))).toBe('gratis');
  });

  it('si el aviso de renovación no llega, tras la gracia vuelve a gratis', () => {
    expect(planEfectivo(sub(), new Date('2027-01-10T00:00:00Z'))).toBe('gratis');
  });

  it('cancelada, impagada, incompleta o pausada → gratis', () => {
    for (const estado of ['canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'] as const) {
      expect(planEfectivo(sub({ estado }), ahora)).toBe('gratis');
    }
  });

  it('datos raros nunca regalan un plan de pago', () => {
    expect(planEfectivo(sub({ periodoFin: 'basura' }), ahora)).toBe('gratis');
    expect(planEfectivo(sub({ plan: 'oro' as never }), ahora)).toBe('gratis');
    expect(planEfectivo(sub({ estado: 'raro' as never }), ahora)).toBe('gratis');
  });
});

describe('periodo en el que se cuenta el uso', () => {
  it('gratis: mes natural, también en diciembre (cambio de año)', () => {
    const p = periodoDeUso(null, ahora);
    expect(p.inicio.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(p.fin.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('de pago: el periodo pagado, aunque no coincida con el mes', () => {
    const p = periodoDeUso(sub({ periodoInicio: '2026-12-10T08:00:00Z', periodoFin: '2027-01-10T08:00:00Z' }), ahora);
    expect(p.inicio.toISOString()).toBe('2026-12-10T08:00:00.000Z');
    expect(p.fin.toISOString()).toBe('2027-01-10T08:00:00.000Z');
  });

  it('pago anual: los cupos se renuevan cada mes, contando desde el día del pago', () => {
    const anual = sub({ periodoInicio: '2026-12-10T08:00:00Z', periodoFin: '2027-12-10T08:00:00Z' });
    let p = periodoDeUso(anual, ahora);
    expect([p.inicio.toISOString(), p.fin.toISOString()]).toEqual(['2026-12-10T08:00:00.000Z', '2027-01-10T08:00:00.000Z']);
    p = periodoDeUso(anual, new Date('2027-05-20T00:00:00Z'));
    expect([p.inicio.toISOString(), p.fin.toISOString()]).toEqual(['2027-05-10T08:00:00.000Z', '2027-06-10T08:00:00.000Z']);
    p = periodoDeUso(anual, new Date('2027-01-10T08:00:00Z'));
    expect(p.inicio.toISOString()).toBe('2027-01-10T08:00:00.000Z');
    // Días de gracia tras el año: se sigue en el último mes, sin cupo nuevo.
    p = periodoDeUso(anual, new Date('2027-12-11T00:00:00Z'));
    expect([p.inicio.toISOString(), p.fin.toISOString()]).toEqual(['2027-11-10T08:00:00.000Z', '2027-12-10T08:00:00.000Z']);
  });

  it('pago anual desde un día 31: en los meses cortos, el último día del mes', () => {
    const anual = sub({ periodoInicio: '2027-01-31T10:00:00Z', periodoFin: '2028-01-31T10:00:00Z' });
    const p = periodoDeUso(anual, new Date('2027-03-01T00:00:00Z'));
    expect([p.inicio.toISOString(), p.fin.toISOString()]).toEqual(['2027-02-28T10:00:00.000Z', '2027-03-31T10:00:00.000Z']);
  });

  it('suscripción vencida: vuelve al mes natural', () => {
    const p = periodoDeUso(sub({ estado: 'canceled' }), ahora);
    expect(p.inicio.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('periodo con fechas al revés: mes natural', () => {
    const p = periodoDeUso(sub({ periodoInicio: '2027-01-01T00:00:00Z', periodoFin: '2026-12-01T00:00:00Z' }), ahora);
    expect(p.inicio.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('comprobar uso', () => {
  it('deja pasar y dice cuántas quedan', () => {
    expect(comprobar({ uso: { veces: { 'preguntar-rapida': 1 }, costeUSD: 0.01 } })).toEqual({ ok: true, quedan: 299 });
  });

  it('en el límite justo, bloquea (la última permitida es la 300.ª)', () => {
    expect(comprobar({ uso: { veces: { 'preguntar-rapida': 299 }, costeUSD: 0 } })).toEqual({ ok: true, quedan: 1 });
    const r = comprobar({ uso: { veces: { 'preguntar-rapida': 300 }, costeUSD: 0 } });
    expect(r).toMatchObject({ ok: false, motivo: 'cupo-agotado', limite: 300, usado: 300, mejora: 'pro' });
    expect(r.ok === false && r.renuevaEl).toBe('2027-01-01T00:00:00.000Z');
  });

  it('función que no entra en el plan → propone el plan que la incluye', () => {
    expect(comprobar({ plan: 'gratis', accion: 'preguntar-fondo' })).toMatchObject({ ok: false, motivo: 'no-incluido', mejora: 'plus' });
    expect(comprobar({ plan: 'gratis' })).toMatchObject({ ok: false, motivo: 'no-incluido', mejora: 'plus' });
    expect(comprobar({ plan: 'gratis', accion: 'traducir' })).toMatchObject({ ok: false, motivo: 'no-incluido', mejora: 'plus' });
  });

  it('en el plan más alto no propone mejora', () => {
    const r = comprobar({ plan: 'pro', uso: { veces: { 'preguntar-rapida': 1000 }, costeUSD: 0 } });
    expect(r).toMatchObject({ ok: false, motivo: 'cupo-agotado', mejora: null });
  });

  it('tope de gasto por persona aunque le queden preguntas', () => {
    const r = comprobar({ uso: { veces: { 'preguntar-rapida': 2 }, costeUSD: PLANES.plus.topeCosteUSD } });
    expect(r).toMatchObject({ ok: false, motivo: 'tope-coste' });
  });

  it('tope global: para la IA de pago a todo el mundo, también a Pro', () => {
    const r = comprobar({ plan: 'pro', gastoGlobalUSD: 100, topeGlobalUSD: 100 });
    expect(r).toMatchObject({ ok: false, motivo: 'tope-global', mejora: null });
    expect(comprobar({ plan: 'pro', gastoGlobalUSD: 99.99, topeGlobalUSD: 100 }).ok).toBe(true);
  });

  it('datos raros: no deja pasar (mejor bloquear que gastar sin control)', () => {
    for (const veces of [-1, NaN, Infinity]) {
      expect(comprobar({ uso: { veces: { 'preguntar-rapida': veces }, costeUSD: 0 } })).toMatchObject({ ok: false, motivo: 'datos-no-validos' });
    }
    expect(comprobar({ uso: { veces: {}, costeUSD: NaN } })).toMatchObject({ ok: false, motivo: 'datos-no-validos' });
    expect(comprobar({ gastoGlobalUSD: NaN, topeGlobalUSD: 100 })).toMatchObject({ ok: false, motivo: 'tope-global' });
  });

  it('plan desconocido se trata como gratis', () => {
    expect(comprobar({ plan: 'oro' as never, accion: 'preguntar-fondo' })).toMatchObject({ ok: false, plan: 'gratis', motivo: 'no-incluido' });
  });

  it('plan sugerido', () => {
    expect(planSugerido('gratis', 'preguntar-fondo')).toBe('plus');
    expect(planSugerido('plus', 'preguntar-fondo')).toBe('pro');
    expect(planSugerido('pro', 'traducir')).toBeNull();
  });
});

describe('mensajes para la persona', () => {
  it('cupo agotado: dice cuándo se renueva y qué ganaría', () => {
    const r = comprobar({ uso: { veces: { 'preguntar-rapida': 300 }, costeUSD: 0 } });
    if (r.ok) throw new Error('debería bloquear');
    expect(mensajeBloqueo(r)).toBe('Has usado tus preguntas rápidas de este mes; se renuevan el 1 de enero. Con el plan Pro tienes 1.000 al mes.');
  });

  it('no incluido', () => {
    const r = comprobar({ plan: 'gratis', accion: 'preguntar-fondo' });
    if (r.ok) throw new Error('debería bloquear');
    expect(mensajeBloqueo(r)).toBe('Las preguntas a fondo no entran en el plan Gratis. Con el plan Plus tienes 15 al mes.');
  });

  it('cifras con punto de miles (2.000, no 2000)', () => {
    const r = comprobar({ plan: 'gratis', accion: 'traducir' });
    if (r.ok) throw new Error('debería bloquear');
    expect(mensajeBloqueo(r)).toContain(`tienes ${PLANES.plus.limites.traducir.toLocaleString('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions)} al mes`);
    expect(mensajeBloqueo(r)).toMatch(/\d\.\d{3} al mes/);
  });

  it('tope global: avisa de la pausa sin ofrecer Gemini (quitado el 15-12-2026)', () => {
    const r = comprobar({ gastoGlobalUSD: 5, topeGlobalUSD: 5 });
    if (r.ok) throw new Error('debería bloquear');
    expect(mensajeBloqueo(r)).toMatch(/en pausa/);
    expect(mensajeBloqueo(r)).not.toMatch(/Gemini/);
  });
});
