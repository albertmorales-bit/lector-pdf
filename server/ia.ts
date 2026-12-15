// IA de pago en la web (fase 3): el asistente (Rápido con Haiku, A fondo con Sonnet) y el traductor
// con Claude, pagados por el servicio y contados por persona según su plan.
// Reglas, en este orden: hace falta sesión → se mira el plan y el cupo (planes.ts) → se reserva
// una vez en el mismo paso que se comprueba (dos peticiones a la vez no se cuelan) → se llama a
// Claude → se apunta lo que ha costado de verdad. Si Claude falla sin haber escrito nada, la vez
// reservada se devuelve.
// Mismo estilo que cuentas.ts: Request/Response estándar, se prueba sin servidor y sin Claude.

import Anthropic from '@anthropic-ai/sdk';
import type { Almacen, Usuario } from './almacen.ts';
import { Limitador } from './cuentas.ts';
import { buildMessages } from './asistente.ts';
import {
  ASK_MODELS,
  ASK_SYSTEM,
  parseModelOutput,
  prepareTranslation,
  PRICES_IA,
  TRANSLATE_SYSTEM,
  validateAsk,
  type AskBody,
  type TranslateRequest,
} from './comun.ts';
import { comprobarUso, mensajeBloqueo, periodoDeUso, planConRegalo, planEfectivo, PLANES, planSugerido, type Accion, type Periodo } from './planes.ts';

export interface UsoTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Error con un mensaje que ya se puede enseñar a la persona. */
export class ErrorIA extends Error {}

/** Lo que el servidor necesita de Claude. En las pruebas se cambia por uno falso. */
export interface ClienteIA {
  preguntar(o: {
    mode: 'rapida' | 'fondo';
    system: string;
    messages: Anthropic.MessageParam[];
    signal: AbortSignal;
    onText: (t: string) => void;
  }): Promise<{ usage: UsoTokens; stop: string | null }>;
  traducir(o: { system: string; user: string; signal: AbortSignal }): Promise<{ text: string; usage: UsoTokens; stop: string | null }>;
}

const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const usoDe = (u: Anthropic.Usage): UsoTokens => ({
  input: n(u.input_tokens),
  output: n(u.output_tokens),
  cacheRead: n(u.cache_read_input_tokens),
  cacheWrite: n(u.cache_creation_input_tokens),
});

function errorAmable(err: unknown): ErrorIA {
  if (err instanceof Anthropic.RateLimitError) return new ErrorIA('Hay muchas preguntas a la vez. Espera unos segundos y vuelve a probar.');
  if (err instanceof Anthropic.APIConnectionError) return new ErrorIA('No hay conexión con la IA. Prueba de nuevo en un momento.');
  if (err instanceof Anthropic.APIError) return new ErrorIA('La IA no ha podido responder ahora. Prueba de nuevo en un momento.');
  return new ErrorIA('Error inesperado con la IA. Prueba de nuevo en un momento.');
}

/** Cliente real de Claude con la clave del servicio (ANTHROPIC_API_KEY, solo en el servidor). */
export function clienteClaude(apiKey: string): ClienteIA {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 110_000 });
  return {
    async preguntar({ mode, system, messages, signal, onText }) {
      const m = ASK_MODELS[mode];
      try {
        const stream = client.messages.stream({ model: m.id, max_tokens: m.maxTokens, output_config: { effort: m.effort }, system, messages }, { signal });
        for await (const ev of stream) if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') onText(ev.delta.text);
        const final = await stream.finalMessage();
        return { usage: usoDe(final.usage), stop: final.stop_reason };
      } catch (e) {
        throw errorAmable(e);
      }
    },
    async traducir({ system, user, signal }) {
      try {
        const r = await client.messages.create(
          { model: ASK_MODELS.rapida.id, max_tokens: 2000, output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: user }] },
          { signal },
        );
        return { text: r.content.map((b) => (b.type === 'text' ? b.text : '')).join(''), usage: usoDe(r.usage), stop: r.stop_reason };
      } catch (e) {
        throw errorAmable(e);
      }
    },
  };
}

/** Dólares que ha costado una llamada. */
export function costeDe(mode: 'rapida' | 'fondo', u: UsoTokens): number {
  const p = PRICES_IA[mode];
  return (n(u.input) * p.input + n(u.output) * p.output + n(u.cacheRead) * p.cacheRead + n(u.cacheWrite) * p.cacheWrite) / 1e6;
}

export interface ConfigIa {
  almacen: Almacen;
  usuarioDe: (req: Request) => Promise<Usuario | null>;
  origen: string;
  /** null si falta ANTHROPIC_API_KEY: la IA de pago queda apagada con un mensaje claro. */
  cliente: ClienteIA | null;
  /** Tope de gasto de todo el servicio al mes (dólares). Al pasarlo se para la IA de pago. */
  topeGlobalUSD: number;
  ahora?: () => Date;
  limitador?: Limitador;
}

/** Tamaño máximo de una pregunta (texto del libro incluido). Lo usa también app.ts. */
export const MAX_CUERPO_PREGUNTA = 1_500_000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function leerJson(req: Request, max: number): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return null;
  const t = await req.text();
  if (t.length > max) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function crearApiIa(cfg: ConfigIa) {
  const ahora = cfg.ahora ?? (() => new Date());
  const limitador = cfg.limitador ?? new Limitador();

  /** Comprueba todo y reserva una vez. Devuelve la respuesta de rechazo o los datos para seguir. */
  async function autorizar(req: Request, accion: Accion): Promise<Response | { usuario: Usuario; periodo: Periodo }> {
    const usuario = await cfg.usuarioDe(req);
    if (!usuario) return json(401, { error: 'Entra en tu cuenta para usar la IA de Lecturia.', motivo: 'sin-cuenta' });
    if (!cfg.cliente) return json(503, { error: 'La IA de Lecturia no está disponible ahora mismo. Prueba de nuevo en un rato.' });
    const t = ahora();
    if (!limitador.permitir(`ia:${usuario.id}`, 20, 60_000, t)) return json(429, { error: 'Vas muy rápido. Espera un minuto y sigue.' });

    const [sub, racha] = await Promise.all([cfg.almacen.suscripcion(usuario.id), cfg.almacen.racha(usuario.id)]);
    const plan = planConRegalo(planEfectivo(sub, t), racha.premioHasta, t);
    const periodo = periodoDeUso(sub, t);
    const [uso, gasto] = await Promise.all([cfg.almacen.uso(usuario.id, periodo.inicio), cfg.almacen.gastoGlobal(t)]);
    const r = comprobarUso({ plan, accion, uso, periodo, gastoGlobalUSD: gasto, topeGlobalUSD: cfg.topeGlobalUSD });
    if (!r.ok) return json(402, { error: mensajeBloqueo(r), motivo: r.motivo, mejora: r.mejora, renuevaEl: r.renuevaEl });

    const limite = PLANES[plan].limites[accion];
    if (!(await cfg.almacen.reservarUso(usuario.id, periodo.inicio, accion, limite))) {
      // Otra petición a la vez se ha llevado la última vez.
      const agotado = { ok: false as const, motivo: 'cupo-agotado' as const, accion, plan, limite, usado: limite, renuevaEl: periodo.fin.toISOString(), mejora: planSugerido(plan, accion) };
      return json(402, { error: mensajeBloqueo(agotado), motivo: agotado.motivo, mejora: agotado.mejora, renuevaEl: agotado.renuevaEl });
    }
    return { usuario, periodo };
  }

  async function preguntar(req: Request): Promise<Response> {
    const body = await leerJson(req, MAX_CUERPO_PREGUNTA);
    if (!body) return json(400, { error: 'Petición no válida o demasiado grande.' });
    const v = validateAsk(body as AskBody);
    if ('error' in v) return json(400, { error: v.error });
    if (v.mode !== 'rapida' && v.mode !== 'fondo') return json(400, { error: 'Ese modo de pregunta no existe.' });
    const mode = v.mode;
    const accion: Accion = mode === 'rapida' ? 'preguntar-rapida' : 'preguntar-fondo';
    const a = await autorizar(req, accion);
    if (a instanceof Response) return a;
    const { usuario, periodo } = a;
    const cliente = cfg.cliente!;
    const enc = new TextEncoder();
    const ctrl = new AbortController();
    req.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const line = (o: unknown) => {
          try {
            controller.enqueue(enc.encode(JSON.stringify(o) + '\n'));
          } catch {
            /* la página ya no escucha */
          }
        };
        let escrito = false;
        try {
          const r = await cliente.preguntar({
            mode,
            system: ASK_SYSTEM,
            messages: buildMessages(v),
            signal: ctrl.signal,
            onText: (t) => {
              escrito = true;
              line({ t });
            },
          });
          await cfg.almacen.sumarCoste(usuario.id, periodo.inicio, costeDe(mode, r.usage), ahora());
          if (r.stop === 'refusal') line({ warn: 'La IA ha preferido no responder a esto.' });
          else if (r.stop === 'max_tokens') line({ warn: 'La respuesta se ha cortado por larga. Pide «continúa» o una versión más breve.' });
          line({ done: true, model: ASK_MODELS[mode].id, usage: r.usage });
        } catch (e) {
          if (!escrito) await cfg.almacen.liberarUso(usuario.id, periodo.inicio, accion).catch(() => {});
          if (!ctrl.signal.aborted) line({ error: e instanceof ErrorIA ? e.message : 'Error inesperado con la IA. Prueba de nuevo en un momento.' });
          if (!(e instanceof ErrorIA)) console.error('[ia]', e);
        } finally {
          try {
            controller.close();
          } catch {
            /* ya cerrado */
          }
        }
      },
      cancel() {
        ctrl.abort();
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  async function traducir(req: Request): Promise<Response> {
    const body = await leerJson(req, 8_000);
    if (!body) return json(400, { error: 'Petición no válida.' });
    const prep = prepareTranslation(body as unknown as TranslateRequest);
    if ('error' in prep) return json(prep.status, { error: prep.error });
    const a = await autorizar(req, 'traducir');
    if (a instanceof Response) return a;
    const { usuario, periodo } = a;
    const ctrl = new AbortController();
    const reloj = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const r = await cfg.cliente!.traducir({ system: TRANSLATE_SYSTEM, user: prep.user, signal: ctrl.signal });
      await cfg.almacen.sumarCoste(usuario.id, periodo.inicio, costeDe('rapida', r.usage), ahora());
      if (r.stop === 'refusal') return json(422, { error: 'La IA no ha querido traducir este fragmento.' });
      const parsed = parseModelOutput(r.text);
      if (!parsed.translation) return json(502, { error: 'La respuesta llegó vacía. Vuelve a intentarlo.' });
      return json(200, { ...parsed, engine: 'claude' });
    } catch (e) {
      await cfg.almacen.liberarUso(usuario.id, periodo.inicio, 'traducir').catch(() => {});
      if (!(e instanceof ErrorIA)) console.error('[ia]', e);
      return json(502, { error: ctrl.signal.aborted ? 'La IA tarda demasiado. Vuelve a intentarlo.' : e instanceof ErrorIA ? e.message : 'Error inesperado al traducir.' });
    } finally {
      clearTimeout(reloj);
    }
  }

  /** Atiende /api/ia/*; null si la petición no es suya. Nunca lanza errores hacia fuera. */
  async function atender(req: Request): Promise<Response | null> {
    const ruta = new URL(req.url).pathname;
    const rutas: Record<string, (r: Request) => Promise<Response>> = { '/api/ia/preguntar': preguntar, '/api/ia/traducir': traducir };
    const f = rutas[ruta];
    if (!f) return null;
    if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Método no permitido.' }), { status: 405, headers: { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' } });
    // Solo desde la propia web (lo primero: ni siquiera se lee el cuerpo).
    if (req.headers.get('origin') !== cfg.origen) return json(403, { error: 'Petición no permitida.' });
    try {
      return await f(req);
    } catch (e) {
      console.error('[ia]', e);
      return json(500, { error: 'Algo ha fallado en el servidor. Prueba de nuevo en un momento.' });
    }
  }

  return { atender };
}
