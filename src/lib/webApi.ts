// Versión web (lector.kalculia.com). Dos caminos para la IA:
//  - Con cuenta Plus o Pro: Claude a través del servidor (/api/ia/*), contado según el plan (server/ia.ts).
//  - Modo Gratis: Gemini directamente desde el navegador con la clave gratuita de cada persona,
//    guardada solo en su navegador.
// Para no tocar el resto de la app, se atienden aquí las mismas direcciones que atiende el
// servidor local en el ordenador (/api/traducir y /api/preguntar).
import { askGemini, buildGeminiInput, GEMINI_MODEL } from '../../server/gemini';
import { parseModelOutput, prepareTranslation, TRANSLATE_SYSTEM, ASK_SYSTEM, validateAsk, type AskBody, type TranslateRequest } from '../../server/comun';
import { quienSoy } from './cuenta';
import { PLANES, type Accion } from '../../server/planes';

/** fetch original del navegador (sin este intermediario), para hablar con el servidor de verdad. */
let nativo: typeof fetch = (...a) => fetch(...a);

/** ¿Hay sesión y el plan incluye esta acción? (Entonces Rápido/A fondo o el traductor con Claude van por el servidor.)
 * Desde el 09-12-2026 el plan Gratis no incluye IA del servicio: solo cuenta Plus o Pro. */
const conCuenta = (accion: Accion) => quienSoy().then((y) => y.conectado && (PLANES[y.plan]?.limites[accion] ?? 0) > 0);

/** En la web publicada no hay servidor local: la IA va con la clave de cada persona. */
// (En desarrollo se puede probar abriendo la app con ?modo=web en la dirección.)
export const WEB_MODE = import.meta.env.PROD || (import.meta.env.DEV && typeof location !== 'undefined' && /[?&]modo=web\b/.test(location.search));

const KEY_STORE = 'lector-pdf:gemini-key';
const KEY_EVENT = 'lector:gemini-key';

export function getGeminiKey(): string {
  try {
    return (localStorage.getItem(KEY_STORE) ?? '').trim();
  } catch {
    return '';
  }
}

/** Las claves de Google AI Studio son una cadena larga sin espacios (letras, números, - y _). */
export function looksLikeGeminiKey(k: string): boolean {
  return /^[A-Za-z0-9_-]{30,60}$/.test(k.trim());
}

export function setGeminiKey(k: string): void {
  try {
    localStorage.setItem(KEY_STORE, k.trim());
  } catch {
    /* sin almacenamiento: la clave no se guarda */
  }
  window.dispatchEvent(new Event(KEY_EVENT));
}

export function clearGeminiKey(): void {
  try {
    localStorage.removeItem(KEY_STORE);
  } catch {
    /* nada */
  }
  window.dispatchEvent(new Event(KEY_EVENT));
}

/** Avisa cuando se guarda o se quita la clave. Devuelve la función para dejar de escuchar. */
export function onGeminiKeyChange(cb: () => void): () => void {
  window.addEventListener(KEY_EVENT, cb);
  return () => window.removeEventListener(KEY_EVENT, cb);
}

const NO_KEY = 'Falta tu clave gratuita de Gemini. Pégala en el asistente (IA) o en el traductor (T).';

function friendly(err: unknown): string {
  const m = err instanceof Error ? err.message : '';
  if (!m || /failed to fetch|networkerror|load failed/i.test(m)) return 'No hay conexión con Gemini. ¿Tienes internet?';
  return m;
}

/** Hace una pregunta mínima para saber si la clave funciona. Devuelve null si va bien, o el error. */
export async function testGeminiKey(key: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 20_000);
  try {
    await askGemini({ apiKey: key.trim(), system: 'Responde solo «ok».', input: 'ok', signal: ctrl.signal, onText: () => {}, maxOutputTokens: 5, revisionHeader: false });
    return null;
  } catch (e) {
    return ctrl.signal.aborted ? 'Gemini no contesta. Vuelve a intentarlo.' : friendly(e);
  } finally {
    window.clearTimeout(timer);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

function bodyOf(init?: RequestInit): unknown {
  try {
    return typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  } catch {
    return null;
  }
}

/** Une la cancelación de la página («Parar») con un tope de tiempo. */
function linkedController(outer?: AbortSignal | null, ms?: number): { ctrl: AbortController; done: () => void } {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (outer) outer.aborted ? ctrl.abort() : outer.addEventListener('abort', onAbort, { once: true });
  const timer = ms ? window.setTimeout(() => ctrl.abort(), ms) : 0;
  return {
    ctrl,
    done: () => {
      outer?.removeEventListener('abort', onAbort);
      if (timer) window.clearTimeout(timer);
    },
  };
}

async function handleTranslate(init?: RequestInit): Promise<Response> {
  const key = getGeminiKey();
  if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, { claude: await conCuenta('traducir'), gemini: Boolean(key), model: '', geminiModel: GEMINI_MODEL });
  const body = bodyOf(init);
  if (!body || typeof body !== 'object') return json(400, { error: 'Petición no válida.' });
  const prep = prepareTranslation(body as TranslateRequest);
  if ('error' in prep) return json(prep.status, { error: prep.error });
  if (prep.engine === 'claude') return nativo('/api/ia/traducir', { ...init, credentials: 'same-origin' });
  if (!key) return json(503, { error: NO_KEY });
  const { ctrl, done } = linkedController(init?.signal, 30_000);
  let raw = '';
  try {
    await askGemini({ apiKey: key, system: TRANSLATE_SYSTEM, input: prep.user, signal: ctrl.signal, onText: (t) => (raw += t), maxOutputTokens: 800, revisionHeader: false });
  } catch (e) {
    return json(502, { error: ctrl.signal.aborted ? 'Gemini tarda demasiado. Vuelve a intentarlo.' : friendly(e) });
  } finally {
    done();
  }
  const parsed = parseModelOutput(raw);
  if (!parsed.translation) return json(502, { error: 'La respuesta llegó vacía. Vuelve a intentarlo.' });
  return json(200, { ...parsed, engine: 'gemini' });
}

async function handleAsk(init?: RequestInit): Promise<Response> {
  const key = getGeminiKey();
  if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, { claude: await conCuenta('preguntar-rapida'), gemini: Boolean(key), models: { gratis: GEMINI_MODEL } });
  const body = bodyOf(init);
  if (!body || typeof body !== 'object') return json(400, { error: 'Petición no válida o demasiado grande.' });
  const v = validateAsk(body as AskBody);
  if ('error' in v) return json(400, { error: v.error });
  if (v.mode !== 'gratis') return nativo('/api/ia/preguntar', { ...init, credentials: 'same-origin' });
  if (!key) return json(503, { error: NO_KEY });

  const { ctrl, done } = linkedController(init?.signal);
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (o: unknown) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(o) + '\n'));
        } catch {
          /* la página ya no escucha */
        }
      };
      try {
        const r = await askGemini({ apiKey: key, system: ASK_SYSTEM, input: buildGeminiInput(v), signal: ctrl.signal, onText: (t) => line({ t }), revisionHeader: false });
        if (r.incomplete) line({ warn: 'La respuesta se ha cortado por larga. Pide «continúa» o una versión más breve.' });
        line({ done: true, model: GEMINI_MODEL, usage: { input: r.usage.input, output: r.usage.output, cacheRead: 0, cacheWrite: 0 } });
      } catch (e) {
        if (!ctrl.signal.aborted) line({ error: friendly(e) });
      } finally {
        done();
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
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
}

/** Sustituye /api/traducir y /api/preguntar por las versiones del navegador. */
export function installWebApi(): void {
  const original = window.fetch.bind(window);
  nativo = original;
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL | null = null;
    try {
      url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    } catch {
      url = null;
    }
    if (url && url.origin === location.origin) {
      if (url.pathname === '/api/traducir') return handleTranslate(init);
      if (url.pathname === '/api/preguntar') return handleAsk(init);
    }
    return original(input, init);
  };
}
