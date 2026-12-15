import { describe, expect, it } from 'vitest';
import { AlmacenMemoria } from '../server/almacen';
import { crearApiIa, ErrorIA, type ClienteIA, type UsoTokens } from '../server/ia';
import { configStripeDesdeEntorno, crearApiPagos, firmarComoStripe, firmaValida, formulario, leerSuscripcion, textoConfirmacion, type ConfigStripe } from '../server/pagos';
import { CorreoConsola } from '../server/cuentas';
import { INICIO_YA, VENTAS_ABIERTAS } from '../server/planes';
import type { Usuario } from '../server/almacen';

const ORIGEN = 'https://lector.ejemplo.test';
const USO: UsoTokens = { input: 0, output: 1000, cacheRead: 0, cacheWrite: 20000 };

/** Claude falso: responde «Hola» a trozos, o falla si se le pide. */
function clienteFalso(opts: { falla?: boolean; tras?: boolean } = {}): ClienteIA & { llamadas: number } {
  const c = {
    llamadas: 0,
    async preguntar(o: { onText: (t: string) => void }) {
      c.llamadas++;
      if (opts.falla && !opts.tras) throw new ErrorIA('La IA no ha podido responder ahora.');
      o.onText('Ho');
      o.onText('la');
      if (opts.falla) throw new ErrorIA('Cortado');
      return { usage: USO, stop: 'end_turn' };
    },
    async traducir() {
      c.llamadas++;
      if (opts.falla) throw new ErrorIA('La IA no ha podido responder ahora.');
      return { text: 'TRADUCCIÓN:\nfortuna (sustantivo)\nNOTAS:\n- (ninguna)', usage: { input: 300, output: 50, cacheRead: 0, cacheWrite: 0 }, stop: 'end_turn' };
    },
  };
  return c;
}

async function montarIa(opts: { cliente?: ClienteIA | null; tope?: number; conCuenta?: boolean; plan?: 'gratis' | 'plus' } = {}) {
  const almacen = new AlmacenMemoria();
  const ahora = new Date('2026-12-15T10:00:00Z');
  const ana = await almacen.crearUsuario('ana@ejemplo.com', ahora);
  // Por defecto, Plus pagado del 1 de diciembre al 1 de enero (el uso se cuenta desde el día 1, como «mes»).
  if ((opts.plan ?? 'plus') === 'plus') {
    await almacen.guardarSuscripcion(ana.id, { plan: 'plus', estado: 'active', periodoInicio: '2026-12-01T00:00:00Z', periodoFin: '2027-01-01T00:00:00Z', stripeId: 'sub_0' }, ahora);
  }
  const cliente = opts.cliente === undefined ? clienteFalso() : opts.cliente;
  const api = crearApiIa({
    almacen,
    usuarioDe: async () => (opts.conCuenta === false ? null : ana),
    origen: ORIGEN,
    cliente,
    topeGlobalUSD: opts.tope ?? 30,
    ahora: () => ahora,
  });
  const post = (ruta: string, body: unknown, origin = ORIGEN) =>
    api.atender(new Request(ORIGEN + ruta, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })) as Promise<Response>;
  const pregunta = (mode: string) => post('/api/ia/preguntar', { mode, title: 'Libro', scope: 'Esta página', context: '[p. 1] Texto', turns: [{ role: 'user', content: '¿Qué pasa?' }] });
  const mes = new Date('2026-12-01T00:00:00Z');
  return { almacen, ana, api, post, pregunta, mes, cliente };
}

const lineas = async (r: Response) => (await r.text()).trim().split('\n').map((l) => JSON.parse(l));

describe('IA de pago: cupos y cobro', () => {
  it('sin cuenta pide entrar; desde otra web, prohibido', async () => {
    const m = await montarIa({ conCuenta: false });
    const r = await m.pregunta('rapida');
    expect(r.status).toBe(401);
    expect((await r.json()).motivo).toBe('sin-cuenta');
    const m2 = await montarIa();
    expect((await m2.post('/api/ia/preguntar', {}, 'https://otra.web')).status).toBe(403);
  });

  it('plan Gratis: sin IA del servicio; ni pregunta ni traduce, propone Plus y no llama a la IA', async () => {
    const m = await montarIa({ plan: 'gratis' });
    for (const r of [await m.pregunta('rapida'), await m.post('/api/ia/traducir', { text: 'fortune' })]) {
      expect(r.status).toBe(402);
      const j = await r.json();
      expect(j.motivo).toBe('no-incluido');
      expect(j.mejora).toBe('plus');
    }
    expect((m.cliente as ReturnType<typeof clienteFalso>).llamadas).toBe(0);
  });

  it('plan Plus: la pregunta rápida funciona, se cuenta y se apunta su coste', async () => {
    const m = await montarIa();
    const r = await m.pregunta('rapida');
    expect(r.status).toBe(200);
    const ls = await lineas(r);
    expect(ls.filter((l) => l.t).map((l) => l.t).join('')).toBe('Hola');
    expect(ls.at(-1).done).toBe(true);
    const uso = await m.almacen.uso(m.ana.id, m.mes);
    expect(uso.veces['preguntar-rapida']).toBe(1);
    // 20.000 tokens de caché a 0,125 $/M + 1.000 de salida a 0,5 $/M = 0,003 $
    expect(uso.costeUSD).toBeCloseTo(0.003, 6);
    expect(await m.almacen.gastoGlobal(new Date('2026-12-20T00:00:00Z'))).toBeCloseTo(0.003, 6);
  });

  it('plan Gratis: «A fondo» no está incluido y propone Plus (402)', async () => {
    const m = await montarIa({ plan: 'gratis' });
    const r = await m.pregunta('fondo');
    expect(r.status).toBe(402);
    const j = await r.json();
    expect(j.motivo).toBe('no-incluido');
    expect(j.mejora).toBe('plus');
    expect((m.cliente as ReturnType<typeof clienteFalso>).llamadas).toBe(0);
  });

  it('al agotar el cupo se para y no llama a la IA', async () => {
    const m = await montarIa();
    for (let i = 0; i < 15; i++) expect((await m.pregunta('fondo')).status).toBe(200);
    const r = await m.pregunta('fondo');
    expect(r.status).toBe(402);
    expect((await r.json()).motivo).toBe('cupo-agotado');
  });

  it('dos peticiones a la vez no pasan del límite', async () => {
    const m = await montarIa();
    const rs = await Promise.all(Array.from({ length: 20 }, () => m.pregunta('fondo')));
    expect(rs.filter((r) => r.status === 200).length).toBe(15);
    expect((await m.almacen.uso(m.ana.id, m.mes)).veces['preguntar-fondo']).toBe(15);
  });

  it('con suscripción Plus activa, «A fondo» sí entra y cuenta en el periodo pagado', async () => {
    const m = await montarIa({ plan: 'gratis' });
    await m.almacen.guardarSuscripcion(
      m.ana.id,
      { plan: 'plus', estado: 'active', periodoInicio: '2026-12-10T08:00:00Z', periodoFin: '2027-01-10T08:00:00Z', stripeId: 'sub_1' },
      new Date(),
    );
    expect((await m.pregunta('fondo')).status).toBe(200);
    expect((await m.almacen.uso(m.ana.id, new Date('2026-12-10T08:00:00Z'))).veces['preguntar-fondo']).toBe(1);
  });

  it('si la IA falla antes de escribir, la vez se devuelve; si falla a medias, cuenta', async () => {
    const m = await montarIa({ cliente: clienteFalso({ falla: true }) });
    const ls = await lineas(await m.pregunta('rapida'));
    expect(ls.at(-1).error).toBeTruthy();
    expect((await m.almacen.uso(m.ana.id, m.mes)).veces['preguntar-rapida']).toBe(0);
    const m2 = await montarIa({ cliente: clienteFalso({ falla: true, tras: true }) });
    await lineas(await m2.pregunta('rapida'));
    expect((await m2.almacen.uso(m2.ana.id, m2.mes)).veces['preguntar-rapida']).toBe(1);
  });

  it('el tope global de gasto para la IA de pago', async () => {
    const m = await montarIa({ tope: 0.001 });
    await m.almacen.sumarCoste(m.ana.id, m.mes, 0.002, new Date('2026-12-15T10:00:00Z'));
    const r = await m.pregunta('rapida');
    expect(r.status).toBe(402);
    expect((await r.json()).motivo).toBe('tope-global');
  });

  it('sin clave de Claude responde 503 con un mensaje claro', async () => {
    const m = await montarIa({ cliente: null });
    const r = await m.pregunta('rapida');
    expect(r.status).toBe(503);
    expect((await r.json()).error).toContain('no está disponible');
  });

  it('el modo Gratis no se atiende aquí', async () => {
    const m = await montarIa();
    expect((await m.pregunta('gratis')).status).toBe(400);
  });

  it('traducir: devuelve la traducción, cuenta una vez y lo devuelve si falla', async () => {
    const m = await montarIa();
    const r = await m.post('/api/ia/traducir', { text: 'fortune', context: 'a good fortune' });
    expect(r.status).toBe(200);
    expect((await r.json()).translation).toBe('fortuna (sustantivo)');
    expect((await m.almacen.uso(m.ana.id, m.mes)).veces.traducir).toBe(1);
    const m2 = await montarIa({ cliente: clienteFalso({ falla: true }) });
    expect((await m2.post('/api/ia/traducir', { text: 'fortune' })).status).toBe(502);
    expect((await m2.almacen.uso(m2.ana.id, m2.mes)).veces.traducir).toBe(0);
  });
});

// ---------- Stripe ----------

const ST: ConfigStripe = {
  clave: 'sk_test_x',
  secretoWebhook: 'whsec_prueba',
  precios: { plus: { mes: 'price_plus_m', anual: 'price_plus_a' }, pro: { mes: 'price_pro_m', anual: 'price_pro_a' } },
};

/** Stripe falso: apunta las llamadas y responde lo mínimo. */
function stripeFalso(sub: Record<string, unknown>) {
  const llamadas: { metodo: string; ruta: string; cuerpo: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const ruta = url.replace('https://api.stripe.com/v1/', '');
    llamadas.push({ metodo: init.method ?? 'GET', ruta, cuerpo: String(init.body ?? '') });
    const r = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (ruta === 'customers') return r({ id: 'cus_1' });
    if (ruta === 'checkout/sessions') return r({ url: 'https://checkout.stripe.com/c/pay/x' });
    if (ruta === 'billing_portal/sessions') return r({ url: 'https://billing.stripe.com/p/x' });
    if (ruta.startsWith('subscriptions/')) return r(sub);
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, llamadas };
}

const subStripe = (over: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  status: 'active',
  customer: 'cus_1',
  metadata: { usuario: '1' },
  items: { data: [{ price: { id: 'price_plus_a' }, current_period_start: 1765792800, current_period_end: 1797328800 }] },
  ...over,
});

async function montarPagos(sub = subStripe(), opts: { stripe?: ConfigStripe | null; correo?: CorreoConsola; ventasAbiertas?: boolean } = {}) {
  const almacen = new AlmacenMemoria();
  const ahora = new Date('2026-12-15T10:00:00Z');
  const ana: Usuario = await almacen.crearUsuario('ana@ejemplo.com', ahora);
  const sf = stripeFalso(sub);
  const api = crearApiPagos({ almacen, usuarioDe: async () => ana, origen: ORIGEN, stripe: opts.stripe === undefined ? ST : opts.stripe, fetch: sf.f, ahora: () => ahora, correo: opts.correo, ventasAbiertas: opts.ventasAbiertas ?? true });
  const post = (ruta: string, body: unknown) =>
    api.atender(new Request(ORIGEN + ruta, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGEN }, body: JSON.stringify(body) })) as Promise<Response>;
  const aviso = (ev: unknown, firma?: string) => {
    const cuerpo = JSON.stringify(ev);
    return api.atender(
      new Request(ORIGEN + '/api/pago/webhook', { method: 'POST', headers: { 'stripe-signature': firma ?? firmarComoStripe(cuerpo, ST.secretoWebhook, ahora) }, body: cuerpo }),
    ) as Promise<Response>;
  };
  return { almacen, ana, api, post, aviso, sf, ahora };
}

describe('pagos con Stripe', () => {
  it('formulario anidado como lo pide Stripe', () => {
    expect(decodeURIComponent(formulario({ a: 1, line_items: [{ price: 'p', quantity: 1 }], m: { u: '7' } }))).toBe('a=1&line_items[0][price]=p&line_items[0][quantity]=1&m[u]=7');
  });

  it('la firma: vale la buena; no valen otra clave, otro cuerpo ni un aviso viejo', () => {
    const ahora = new Date('2026-12-15T10:00:00Z');
    const f = firmarComoStripe('{"a":1}', 'whsec_x', ahora);
    expect(firmaValida('{"a":1}', f, 'whsec_x', ahora)).toBe(true);
    expect(firmaValida('{"a":2}', f, 'whsec_x', ahora)).toBe(false);
    expect(firmaValida('{"a":1}', f, 'whsec_y', ahora)).toBe(false);
    expect(firmaValida('{"a":1}', f, 'whsec_x', new Date(ahora.getTime() + 10 * 60_000))).toBe(false);
    expect(firmaValida('{"a":1}', null, 'whsec_x', ahora)).toBe(false);
    expect(firmaValida('{"a":1}', 't=abc,v1=zz', 'whsec_x', ahora)).toBe(false);
  });

  it('configuración: sin todas las variables, los pagos quedan apagados', () => {
    expect(configStripeDesdeEntorno({ STRIPE_SECRET_KEY: 'sk_test_x' })).toBeNull();
    const c = configStripeDesdeEntorno({
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec',
      STRIPE_PRECIO_PLUS_MES: 'a',
      STRIPE_PRECIO_PLUS_ANUAL: 'b',
      STRIPE_PRECIO_PRO_MES: 'c',
      STRIPE_PRECIO_PRO_ANUAL: 'd',
    });
    expect(c?.precios.pro.anual).toBe('d');
    expect(c?.iva).toBeNull();
    const base = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec', STRIPE_PRECIO_PLUS_MES: 'a', STRIPE_PRECIO_PLUS_ANUAL: 'b', STRIPE_PRECIO_PRO_MES: 'c', STRIPE_PRECIO_PRO_ANUAL: 'd' };
    expect(configStripeDesdeEntorno({ ...base, STRIPE_IVA: ' txr_1Abc ' })?.iva).toBe('txr_1Abc');
    expect(configStripeDesdeEntorno({ ...base, STRIPE_IVA: '21%' })?.iva).toBeNull();
  });

  it('factura: con STRIPE_IVA la suscripción lleva el IVA desglosado; el cliente, en español', async () => {
    const m = await montarPagos(subStripe(), { stripe: { ...ST, iva: 'txr_iva21' } });
    await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes', inicioYa: INICIO_YA.version });
    expect(decodeURIComponent(m.sf.llamadas.find((l) => l.ruta === 'checkout/sessions')!.cuerpo)).toContain('subscription_data[default_tax_rates][0]=txr_iva21');
    expect(decodeURIComponent(m.sf.llamadas.find((l) => l.ruta === 'customers')!.cuerpo)).toContain('preferred_locales[0]=es');
    const sin = await montarPagos();
    await sin.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes', inicioYa: INICIO_YA.version });
    expect(sin.sf.llamadas.find((l) => l.ruta === 'checkout/sessions')!.cuerpo).not.toContain('default_tax_rates');
  });

  it('suscribirse: crea el cliente una vez y abre el pago con el precio elegido', async () => {
    const m = await montarPagos();
    const r = await m.post('/api/pago/suscribirse', { plan: 'pro', periodo: 'anual', inicioYa: INICIO_YA.version });
    expect(r.status).toBe(200);
    expect((await r.json()).url).toContain('checkout.stripe.com');
    const pago = m.sf.llamadas.find((l) => l.ruta === 'checkout/sessions')!;
    expect(decodeURIComponent(pago.cuerpo)).toContain('line_items[0][price]=price_pro_a');
    expect(decodeURIComponent(pago.cuerpo)).toContain('subscription_data[metadata][usuario]=1');
    expect(await m.almacen.clienteStripe(m.ana.id)).toBe('cus_1');
    await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes', inicioYa: INICIO_YA.version });
    expect(m.sf.llamadas.filter((l) => l.ruta === 'customers').length).toBe(1);
  });

  it('sin marcar la casilla de empezar ya (o con un texto viejo) no se abre el pago', async () => {
    const m = await montarPagos();
    const r = await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes' });
    expect(r.status).toBe(400);
    expect((await r.json()).motivo).toBe('sin-casilla');
    expect((await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes', inicioYa: '2000-01-01' })).status).toBe(400);
    expect(m.sf.llamadas.some((l) => l.ruta === 'checkout/sessions')).toBe(false);
  });

  it('con la casilla: guarda en Stripe la versión y la fecha del consentimiento y avisa del pago en el botón', async () => {
    const m = await montarPagos();
    await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'anual', inicioYa: INICIO_YA.version });
    const c = decodeURIComponent(m.sf.llamadas.find((l) => l.ruta === 'checkout/sessions')!.cuerpo).replace(/\+/g, ' ');
    expect(c).toContain(`metadata[inicio_ya_version]=${INICIO_YA.version}`);
    expect(c).toContain('subscription_data[metadata][inicio_ya_fecha]=2026-12-15T10:00:00.000Z');
    expect(c).toContain('pedido con obligación de pago: 41,88 € cada año, IVA incluido');
  });

  it('tras el pago manda un correo de confirmación con el desistimiento, solo con el aviso de compra', async () => {
    const correo = new CorreoConsola();
    const m = await montarPagos(subStripe(), { correo });
    await m.aviso({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1' } } });
    await m.aviso({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } });
    expect(correo.confirmaciones.length).toBe(1);
    expect(correo.confirmaciones[0].email).toBe('ana@ejemplo.com');
    expect(correo.confirmaciones[0].texto).toContain('41,88 € cada año, IVA incluido');
    expect(correo.confirmaciones[0].texto).toContain('14 días naturales');
    expect(correo.confirmaciones[0].texto).toContain('/desistimiento.html');
  });

  it('texto de confirmación mensual: precio, renovación y fecha', () => {
    const t = textoConfirmacion('pro', 'mes', 'https://x.test', new Date('2026-12-15T10:00:00Z'));
    expect(t.asunto).toContain('Pro');
    expect(t.texto).toContain('9,99 € cada mes, IVA incluido');
    expect(t.texto).toContain('15 de diciembre de 2026');
    expect(t.texto).toContain('se renueva sola cada mes');
  });

  it('suscribirse con datos raros → 400; sin Stripe configurado → 503', async () => {
    const m = await montarPagos();
    expect((await m.post('/api/pago/suscribirse', { plan: 'gratis', periodo: 'mes' })).status).toBe(400);
    expect((await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'semana' })).status).toBe(400);
    const m2 = await montarPagos(subStripe(), { stripe: null });
    expect((await m2.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'mes', inicioYa: INICIO_YA.version })).status).toBe(503);
  });

  it('aviso firmado → guarda la suscripción leyendo el estado real de Stripe', async () => {
    const m = await montarPagos();
    const r = await m.aviso({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1' } } });
    expect(r.status).toBe(200);
    const s = await m.almacen.suscripcion(m.ana.id);
    expect(s?.plan).toBe('plus');
    expect(s?.estado).toBe('active');
    expect(await m.almacen.usuarioPorClienteStripe('cus_1')).toBe(m.ana.id);
  });

  it('aviso sin firma o con firma falsa → 400 y no guarda nada', async () => {
    const m = await montarPagos();
    expect((await m.aviso({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } }, 't=1,v1=' + 'a'.repeat(64))).status).toBe(400);
    expect(await m.almacen.suscripcion(m.ana.id)).toBeNull();
  });

  it('cancelada en Stripe → se guarda como cancelada (el plan vuelve a Gratis)', async () => {
    const m = await montarPagos(subStripe({ status: 'canceled' }));
    await m.aviso({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
    expect((await m.almacen.suscripcion(m.ana.id))?.estado).toBe('canceled');
  });

  it('precio que no es de Lecturia o avisos que no importan → se ignoran sin error', async () => {
    const m = await montarPagos(subStripe({ items: { data: [{ price: { id: 'price_otro' }, current_period_start: 1, current_period_end: 2 }] } }));
    expect((await m.aviso({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } })).status).toBe(200);
    expect(await m.almacen.suscripcion(m.ana.id)).toBeNull();
    expect((await m.aviso({ type: 'charge.refunded', data: { object: {} } })).status).toBe(200);
  });

  it('leerSuscripcion acepta el periodo en la suscripción (API antigua) y rechaza datos raros', () => {
    const vieja = { id: 'sub_9', status: 'past_due', customer: { id: 'cus_9' }, current_period_start: 100, current_period_end: 200, items: { data: [{ price: { id: 'price_pro_m' } }] } };
    expect(leerSuscripcion(vieja, ST.precios)).toMatchObject({ plan: 'pro', estado: 'past_due', cliente: 'cus_9', usuario: null });
    expect(leerSuscripcion({ ...vieja, status: 'raro' }, ST.precios)).toBeNull();
    expect(leerSuscripcion({ ...vieja, current_period_end: NaN }, ST.precios)).toBeNull();
  });

  it('con un plan de pago, suscribirse manda al portal (no cobra dos veces)', async () => {
    const m = await montarPagos();
    await m.aviso({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1' } } });
    const j = await (await m.post('/api/pago/suscribirse', { plan: 'pro', periodo: 'mes', inicioYa: INICIO_YA.version })).json();
    expect(j.portal).toBe(true);
    expect(j.url).toContain('billing.stripe.com');
  });

  it('venta cerrada: no se puede contratar ni se habla con Stripe, pero el portal sigue funcionando', async () => {
    const m = await montarPagos(subStripe(), { ventasAbiertas: false });
    const r = await m.post('/api/pago/suscribirse', { plan: 'plus', periodo: 'anual', inicioYa: INICIO_YA.version });
    expect(r.status).toBe(503);
    const j = await r.json();
    expect(j.motivo).toBe('ventas-cerradas');
    expect(j.error).toContain('muy pronto');
    expect(m.sf.llamadas).toHaveLength(0);
    // Desde otra web, ni siquiera ese mensaje.
    const fuera = (await m.api.atender(
      new Request(ORIGEN + '/api/pago/suscribirse', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://otra.web' }, body: '{}' }),
    )) as Response;
    expect(fuera.status).toBe(403);
    // Quien ya pagaba puede seguir gestionando su plan.
    await m.aviso({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1' } } });
    const portal = await (await m.post('/api/pago/portal', {})).json();
    expect(portal.url).toContain('billing.stripe.com');
  });

  it('el interruptor del código está cerrado hasta tener el 036 y Stripe en real', () => {
    expect(VENTAS_ABIERTAS).toBe(false);
  });
});
