// Versión web (lector.kalculia.com). Dos caminos para la IA:
//  - Con cuenta Plus o Pro: Claude a través del servidor (/api/ia/*), contado según el plan (server/ia.ts).
//  - Sin plan de pago: sin IA (la traducción usa el traductor del navegador, si lo trae).
// Para no tocar el resto de la app, se atienden aquí las mismas direcciones que atiende el
// servidor local en el ordenador (/api/traducir y /api/preguntar).
import { prepareTranslation, validateAsk, type AskBody, type TranslateRequest } from '../../server/comun';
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

// Hasta el 15-12-2026 aquí se guardaba la clave de Gemini de cada persona (modo Gratis). Se quitó porque
// las condiciones de Google solo permiten su nivel gratuito en apps para usuarios de fuera de la UE/EEE.
// Al arrancar se borra la clave que pudiera quedar guardada en el navegador.
const KEY_STORE_ANTIGUA = 'lector-pdf:gemini-key';
const SIN_IA = 'La IA viene con los planes Plus y Pro. Si ya tienes uno, entra en tu cuenta.';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

function bodyOf(init?: RequestInit): unknown {
  try {
    return typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  } catch {
    return null;
  }
}

async function handleTranslate(init?: RequestInit): Promise<Response> {
  if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, { claude: await conCuenta('traducir'), gemini: false, model: '' });
  const body = bodyOf(init);
  if (!body || typeof body !== 'object') return json(400, { error: 'Petición no válida.' });
  const prep = prepareTranslation(body as TranslateRequest);
  if ('error' in prep) return json(prep.status, { error: prep.error });
  if (prep.engine === 'claude') return nativo('/api/ia/traducir', { ...init, credentials: 'same-origin' });
  return json(403, { error: SIN_IA });
}

async function handleAsk(init?: RequestInit): Promise<Response> {
  if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, { claude: await conCuenta('preguntar-rapida'), gemini: false });
  const body = bodyOf(init);
  if (!body || typeof body !== 'object') return json(400, { error: 'Petición no válida o demasiado grande.' });
  const v = validateAsk(body as AskBody);
  if ('error' in v) return json(400, { error: v.error });
  if (v.mode !== 'gratis') return nativo('/api/ia/preguntar', { ...init, credentials: 'same-origin' });
  return json(403, { error: SIN_IA });
}

/** Sustituye /api/traducir y /api/preguntar por las versiones del navegador. */
export function installWebApi(): void {
  try {
    localStorage.removeItem(KEY_STORE_ANTIGUA);
  } catch {
    /* sin almacenamiento: no hay nada que borrar */
  }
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
