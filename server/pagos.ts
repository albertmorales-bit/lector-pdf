// Pagos con Stripe (fase 4), sin dependencias: se habla con la API de Stripe con fetch.
//
// Flujo:
//  1. POST /api/pago/suscribirse {plan, periodo} → página de pago de Stripe (Checkout). Si ya tiene
//     un plan de pago, se le manda al portal de Stripe para cambiarlo o cancelarlo.
//  2. Stripe cobra y avisa a POST /api/pago/webhook (firmado). Aquí se pide a Stripe el estado
//     actual de la suscripción y se guarda: así da igual el orden en que lleguen los avisos.
//  3. POST /api/pago/portal → portal de Stripe (tarjeta, facturas, cambiar de plan, cancelar).
//
// Variables de entorno (panel de Hostinger, nunca en el código):
//   STRIPE_SECRET_KEY        clave secreta o restringida (sk_/rk_test_… en pruebas, sk_/rk_live_… de verdad)
//   STRIPE_WEBHOOK_SECRET    secreto del webhook (whsec_…)
//   STRIPE_PRECIO_PLUS_MES, STRIPE_PRECIO_PLUS_ANUAL, STRIPE_PRECIO_PRO_MES, STRIPE_PRECIO_PRO_ANUAL
//                            identificadores de precio (price_…) creados en Stripe
//   STRIPE_IVA               opcional: tipo de impuesto (txr_…) del 21 % «incluido» creado en Stripe. Con él,
//                            cada factura muestra el IVA desglosado (RD 1619/2012, art. 7). Sin él se cobra igual.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Almacen, Usuario } from './almacen.ts';
import { INICIO_YA, PLANES, planEfectivo, precioCent, VENTAS_ABIERTAS, type EstadoStripe, type PlanId } from './planes.ts';

export type Periodicidad = 'mes' | 'anual';

export interface ConfigStripe {
  clave: string;
  secretoWebhook: string;
  /** plan + periodicidad → identificador de precio de Stripe. */
  precios: Record<'plus' | 'pro', Record<Periodicidad, string>>;
  /** Tipo de impuesto de Stripe (txr_…) para el IVA en las facturas; null si no está puesto. */
  iva?: string | null;
}

export function configStripeDesdeEntorno(env: Record<string, string | undefined>): ConfigStripe | null {
  const v = (k: string) => env[k]?.trim() ?? '';
  const c: ConfigStripe = {
    clave: v('STRIPE_SECRET_KEY'),
    secretoWebhook: v('STRIPE_WEBHOOK_SECRET'),
    precios: {
      plus: { mes: v('STRIPE_PRECIO_PLUS_MES'), anual: v('STRIPE_PRECIO_PLUS_ANUAL') },
      pro: { mes: v('STRIPE_PRECIO_PRO_MES'), anual: v('STRIPE_PRECIO_PRO_ANUAL') },
    },
    // Un valor que no parezca un txr_ se ignora: mejor una factura sin desglose que un pago que falla.
    iva: /^txr_[A-Za-z0-9]+$/.test(v('STRIPE_IVA')) ? v('STRIPE_IVA') : null,
  };
  const todos = [c.clave, c.secretoWebhook, c.precios.plus.mes, c.precios.plus.anual, c.precios.pro.mes, c.precios.pro.anual];
  return todos.every(Boolean) ? c : null;
}

// ---------- Firma de los avisos de Stripe ----------

/** Comprueba la cabecera Stripe-Signature (HMAC-SHA256 de «t.cuerpo»). Rechaza avisos de más de 5 min. */
export function firmaValida(cuerpo: string, cabecera: string | null, secreto: string, ahora: Date, toleranciaS = 300): boolean {
  if (!cabecera || !secreto) return false;
  let t = '';
  const firmas: string[] = [];
  for (const parte of cabecera.split(',')) {
    const [k, val] = parte.split('=', 2).map((x) => x?.trim() ?? '');
    if (k === 't') t = val;
    else if (k === 'v1' && /^[a-f0-9]{64}$/.test(val)) firmas.push(val);
  }
  const ts = Number(t);
  if (!/^\d{1,12}$/.test(t) || !firmas.length) return false;
  if (Math.abs(ahora.getTime() / 1000 - ts) > toleranciaS) return false;
  const esperada = Buffer.from(createHmac('sha256', secreto).update(`${t}.${cuerpo}`, 'utf8').digest('hex'), 'hex');
  return firmas.some((f) => {
    const b = Buffer.from(f, 'hex');
    return b.length === esperada.length && timingSafeEqual(b, esperada);
  });
}

/** Firma un cuerpo como lo haría Stripe (para las pruebas). */
export function firmarComoStripe(cuerpo: string, secreto: string, ahora: Date): string {
  const t = Math.floor(ahora.getTime() / 1000);
  return `t=${t},v1=${createHmac('sha256', secreto).update(`${t}.${cuerpo}`, 'utf8').digest('hex')}`;
}

// ---------- Llamadas a Stripe ----------

/** Convierte {a:{b:1}, c:[x]} en a[b]=1&c[0]=x, el formato que pide la API de Stripe. */
export function formulario(datos: Record<string, unknown>): string {
  const p = new URLSearchParams();
  const meter = (clave: string, v: unknown) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => meter(`${clave}[${i}]`, x));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) meter(`${clave}[${k}]`, x);
    else p.append(clave, String(v));
  };
  for (const [k, v] of Object.entries(datos)) meter(k, v);
  return p.toString();
}

type Fetch = typeof fetch;

async function stripe(f: Fetch, clave: string, metodo: 'GET' | 'POST', ruta: string, datos?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await f(`https://api.stripe.com/v1/${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${clave}`, ...(datos ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: datos ? formulario(datos) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) {
    const msg = (j.error as { message?: string } | undefined)?.message ?? `HTTP ${r.status}`;
    throw new Error(`Stripe ${metodo} ${ruta}: ${msg}`);
  }
  return j;
}

// ---------- Suscripción de Stripe → la nuestra ----------

const ESTADOS: readonly EstadoStripe[] = ['active', 'trialing', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'];

const segundosAIso = (s: unknown) => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : null);

/** Lee lo que nos importa de una suscripción de Stripe. null si no se reconoce el precio o faltan datos.
 * (Desde 2025 Stripe da el periodo en cada línea, no en la suscripción: se aceptan los dos sitios.) */
export function leerSuscripcion(
  s: Record<string, unknown>,
  precios: ConfigStripe['precios'],
): { plan: PlanId; estado: EstadoStripe; periodoInicio: string; periodoFin: string; stripeId: string; cliente: string; usuario: string | null; precio: string } | null {
  const items = ((s.items as { data?: unknown[] } | undefined)?.data ?? []) as Record<string, unknown>[];
  const item = items[0];
  const precio = (item?.price as { id?: string } | undefined)?.id ?? '';
  const plan = (Object.keys(precios) as ('plus' | 'pro')[]).find((p) => precios[p].mes === precio || precios[p].anual === precio);
  const estado = ESTADOS.find((e) => e === s.status);
  const inicio = segundosAIso(item?.current_period_start ?? s.current_period_start);
  const fin = segundosAIso(item?.current_period_end ?? s.current_period_end);
  const cliente = typeof s.customer === 'string' ? s.customer : ((s.customer as { id?: string } | null)?.id ?? '');
  if (!plan || !estado || !inicio || !fin || typeof s.id !== 'string' || !cliente) return null;
  const usuario = (s.metadata as Record<string, string> | undefined)?.usuario;
  return { plan, estado, periodoInicio: inicio, periodoFin: fin, stripeId: s.id, cliente, usuario: usuario && /^\d{1,19}$/.test(usuario) ? usuario : null, precio };
}

// ---------- API ----------

export interface ConfigPagos {
  almacen: Almacen;
  usuarioDe: (req: Request) => Promise<Usuario | null>;
  origen: string;
  /** null si faltan variables de Stripe: los pagos quedan apagados con un mensaje claro. */
  stripe: ConfigStripe | null;
  fetch?: Fetch;
  ahora?: () => Date;
  /** Correo de confirmación tras el primer pago (soporte duradero, art. 98.7 TRLGDCU). Sin él no se manda. */
  correo?: { enviarConfirmacion(email: string, c: { asunto: string; texto: string }): Promise<void> };
  /** ¿Se aceptan contrataciones nuevas? Por defecto, VENTAS_ABIERTAS de planes.ts (las pruebas lo fijan). */
  ventasAbiertas?: boolean;
}

/** Correo de confirmación de la compra: resumen de condiciones y cómo desistir. */
export function textoConfirmacion(plan: 'plus' | 'pro', periodo: Periodicidad, origen: string, fecha: Date): { asunto: string; texto: string } {
  const p = PLANES[plan];
  const cent = precioCent(plan, periodo);
  const precio = `${(cent / 100).toLocaleString('es-ES', { minimumFractionDigits: 2 })} €`;
  const cada = periodo === 'anual' ? 'año' : 'mes';
  const dia = fecha.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
  return {
    asunto: `Confirmación de tu plan ${p.nombre} en Lecturia`,
    texto:
      `Hola:\n\nGracias por suscribirte. Este correo confirma tu contrato; guárdalo.\n\n` +
      `Plan: ${p.nombre}, pago ${periodo === 'anual' ? 'anual' : 'mensual'}\n` +
      `Precio: ${precio} cada ${cada}, IVA incluido. Pago con tarjeta a través de Stripe.\n` +
      `Fecha de contratación: ${dia}\n` +
      `Incluye: libros sin límite, ${p.limites['preguntar-rapida']} preguntas rápidas, ${p.limites['preguntar-fondo']} a fondo y ${p.limites.traducir} traducciones con IA al mes.\n\n` +
      `Renovación: se renueva sola cada ${cada} por el mismo precio hasta que la canceles.\n` +
      `Cancelar: cuando quieras en ${origen}/#/cuenta → «Gestionar suscripción». Mantienes el plan hasta el final del periodo pagado.\n\n` +
      `Derecho de desistimiento: tienes 14 días naturales desde hoy para desistir sin dar explicaciones. ` +
      `Como pediste empezar ya, si desistes te devolvemos lo pagado menos la parte proporcional del tiempo que has tenido el plan. ` +
      `Para desistir, contesta a este correo diciéndolo o usa el formulario: ${origen}/desistimiento.html\n\n` +
      `Condiciones completas: ${origen}/condiciones.html\n` +
      `Factura: la encontrarás en «Mi cuenta» → «Gestionar suscripción».\n\n` +
      'Un saludo,\nAlbert\n',
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export function crearApiPagos(cfg: ConfigPagos) {
  const f = cfg.fetch ?? fetch;
  const ahora = cfg.ahora ?? (() => new Date());

  async function clienteDe(u: Usuario, st: ConfigStripe): Promise<string> {
    const ya = await cfg.almacen.clienteStripe(u.id);
    if (ya) return ya;
    const c = await stripe(f, st.clave, 'POST', 'customers', { email: u.email, preferred_locales: ['es'], metadata: { usuario: u.id } });
    await cfg.almacen.guardarClienteStripe(u.id, String(c.id));
    return String(c.id);
  }

  async function portal(cliente: string, st: ConfigStripe): Promise<string> {
    const s = await stripe(f, st.clave, 'POST', 'billing_portal/sessions', { customer: cliente, return_url: `${cfg.origen}/#/cuenta`, locale: 'es' });
    return String(s.url);
  }

  async function previo(req: Request): Promise<Response | { u: Usuario; st: ConfigStripe }> {
    if (req.headers.get('origin') !== cfg.origen) return json(403, { error: 'Petición no permitida.' });
    const u = await cfg.usuarioDe(req);
    if (!u) return json(401, { error: 'Entra en tu cuenta para elegir un plan.', motivo: 'sin-cuenta' });
    if (!cfg.stripe) return json(503, { error: 'Los pagos aún no están activados. Vuelve en unos días.' });
    return { u, st: cfg.stripe };
  }

  async function suscribirse(req: Request): Promise<Response> {
    if (!(cfg.ventasAbiertas ?? VENTAS_ABIERTAS)) {
      if (req.headers.get('origin') !== cfg.origen) return json(403, { error: 'Petición no permitida.' });
      return json(503, { error: 'Los planes Plus y Pro abrirán muy pronto. Mientras tanto, todo lo del plan Gratis funciona.', motivo: 'ventas-cerradas' });
    }
    const p = await previo(req);
    if (p instanceof Response) return p;
    const { u, st } = p;
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      /* cuerpo vacío o roto: se valida abajo */
    }
    const plan = body.plan === 'plus' || body.plan === 'pro' ? body.plan : null;
    const periodo: Periodicidad | null = body.periodo === 'mes' || body.periodo === 'anual' ? body.periodo : null;
    if (!plan || !periodo) return json(400, { error: 'Elige un plan y si pagas al mes o al año.' });
    // Sin la petición expresa de empezar ya no se abre el pago (art. 98.8 TRLGDCU).
    if (body.inicioYa !== INICIO_YA.version) return json(400, { error: 'Marca la casilla para pedir que el servicio empiece ya.', motivo: 'sin-casilla' });
    const consentimiento = { inicio_ya_version: INICIO_YA.version, inicio_ya_fecha: ahora().toISOString() };

    const cliente = await clienteDe(u, st);
    // Si ya paga, cambiar de plan se hace en el portal (Stripe prorratea y no cobra dos veces).
    if (planEfectivo(await cfg.almacen.suscripcion(u.id), ahora()) !== 'gratis') return json(200, { url: await portal(cliente, st), portal: true });

    const s = await stripe(f, st.clave, 'POST', 'checkout/sessions', {
      mode: 'subscription',
      customer: cliente,
      client_reference_id: u.id,
      line_items: [{ price: st.precios[plan][periodo], quantity: 1 }],
      metadata: { usuario: u.id, ...consentimiento },
      // default_tax_rates: el IVA (incluido en el precio) se desglosa en cada factura, también en las renovaciones.
      subscription_data: { metadata: { usuario: u.id, ...consentimiento }, ...(st.iva ? { default_tax_rates: [st.iva] } : {}) },
      success_url: `${cfg.origen}/#/cuenta?pago=ok`,
      cancel_url: `${cfg.origen}/#/precios`,
      locale: 'es',
      custom_text: {
        submit: {
          message:
            `Al pulsar el botón haces un pedido con obligación de pago: ${(precioCent(plan, periodo) / 100).toLocaleString('es-ES', { minimumFractionDigits: 2 })} € cada ${periodo === 'anual' ? 'año' : 'mes'}, IVA incluido, con renovación automática hasta que canceles. Aceptas las condiciones de Lecturia (lector.kalculia.com/condiciones.html) y has pedido empezar ya.`,
        },
      },
    });
    return json(200, { url: String(s.url) });
  }

  async function abrirPortal(req: Request): Promise<Response> {
    const p = await previo(req);
    if (p instanceof Response) return p;
    const cliente = await cfg.almacen.clienteStripe(p.u.id);
    if (!cliente) return json(404, { error: 'Aún no tienes pagos ni facturas.' });
    return json(200, { url: await portal(cliente, p.st) });
  }

  /** Aviso de Stripe. Firma obligatoria; nunca se fía del contenido: pide el estado a Stripe. */
  async function webhook(req: Request): Promise<Response> {
    const st = cfg.stripe;
    if (!st) return json(503, { error: 'Pagos no configurados.' });
    const cuerpo = await req.text();
    if (cuerpo.length > 512_000 || !firmaValida(cuerpo, req.headers.get('stripe-signature'), st.secretoWebhook, ahora())) {
      return json(400, { error: 'Firma no válida.' });
    }
    let ev: { type?: string; data?: { object?: Record<string, unknown> } };
    try {
      ev = JSON.parse(cuerpo);
    } catch {
      return json(400, { error: 'Aviso no válido.' });
    }
    const obj = ev.data?.object ?? {};
    let subId: string | null = null;
    if (ev.type === 'checkout.session.completed' && obj.mode === 'subscription') subId = typeof obj.subscription === 'string' ? obj.subscription : null;
    else if (typeof ev.type === 'string' && ev.type.startsWith('customer.subscription.')) subId = typeof obj.id === 'string' ? obj.id : null;
    else if (ev.type === 'invoice.paid' || ev.type === 'invoice.payment_failed') {
      const parent = (obj.parent as { subscription_details?: { subscription?: string } } | undefined)?.subscription_details?.subscription;
      subId = typeof obj.subscription === 'string' ? obj.subscription : (parent ?? null);
    }
    if (!subId) return json(200, { recibido: true, ignorado: true });
    if (!/^sub_[A-Za-z0-9]+$/.test(subId)) return json(400, { error: 'Aviso no válido.' });

    const fresca = await stripe(f, st.clave, 'GET', `subscriptions/${subId}`);
    const s = leerSuscripcion(fresca, st.precios);
    if (!s) {
      console.warn('[pagos] Suscripción con un precio que no es de Lecturia o sin datos:', subId);
      return json(200, { recibido: true, ignorado: true });
    }
    const usuario = s.usuario ?? (await cfg.almacen.usuarioPorClienteStripe(s.cliente));
    if (!usuario || !(await cfg.almacen.usuario(usuario))) {
      console.warn('[pagos] No sé de quién es la suscripción', subId);
      return json(200, { recibido: true, ignorado: true });
    }
    if (!(await cfg.almacen.clienteStripe(usuario))) await cfg.almacen.guardarClienteStripe(usuario, s.cliente);
    await cfg.almacen.guardarSuscripcion(usuario, { plan: s.plan, estado: s.estado, periodoInicio: s.periodoInicio, periodoFin: s.periodoFin, stripeId: s.stripeId }, ahora());
    // Una sola vez por compra: el aviso de pago completado. Si el correo falla, el plan queda activado igual.
    if (ev.type === 'checkout.session.completed' && cfg.correo) {
      const email = (await cfg.almacen.usuario(usuario))?.email;
      const periodo: Periodicidad = st.precios[s.plan as 'plus' | 'pro'].anual === s.precio ? 'anual' : 'mes';
      if (email) await cfg.correo.enviarConfirmacion(email, textoConfirmacion(s.plan as 'plus' | 'pro', periodo, cfg.origen, ahora())).catch((e) => console.error('[pagos] No se pudo mandar la confirmación:', (e as Error)?.message ?? e));
    }
    return json(200, { recibido: true });
  }

  /** Atiende /api/pago/*; null si la petición no es suya. Nunca lanza errores hacia fuera. */
  async function atender(req: Request): Promise<Response | null> {
    const ruta = new URL(req.url).pathname;
    const rutas: Record<string, (r: Request) => Promise<Response>> = {
      '/api/pago/suscribirse': suscribirse,
      '/api/pago/portal': abrirPortal,
      '/api/pago/webhook': webhook,
    };
    const h = rutas[ruta];
    if (!h) return null;
    if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Método no permitido.' }), { status: 405, headers: { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' } });
    try {
      return await h(req);
    } catch (e) {
      console.error('[pagos]', e instanceof Error ? e.message : e);
      // Si falla un aviso, 500 hace que Stripe lo reintente más tarde.
      return json(ruta === '/api/pago/webhook' ? 500 : 502, { error: 'No hemos podido hablar con el sistema de pagos. Prueba de nuevo en un momento.' });
    }
  }

  return { atender };
}
