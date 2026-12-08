// Motor gratuito del asistente: Gemini (nivel gratis de Google AI Studio), sin librerías,
// con la API «Interactions» que documenta Google en diciembre de 2026.
// Ojo: en el nivel gratis Google puede usar lo que se envía para mejorar sus productos.

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions?alt=sse';
const API_REVISION = '2026-05-20';
const MAX_OUTPUT_TOKENS = 4000;

export interface GeminiTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Sin estado en el servidor de Google («store: false»): cada pregunta lleva el texto del
 * libro y la conversación anterior en un solo bloque de texto.
 */
export function buildGeminiInput(v: { title: string; scope: string; context: string; turns: GeminiTurn[] }): string {
  const head = `Libro: «${v.title || 'sin título'}». Alcance: ${v.scope || 'fragmento'}.\n<libro>\n${v.context}\n</libro>`;
  const prev = v.turns.slice(0, -1);
  const last = v.turns[v.turns.length - 1]?.content ?? '';
  const history = prev.length
    ? '\n\n<conversacion_anterior>\n' + prev.map((t) => `${t.role === 'user' ? 'Pregunta' : 'Tu respuesta'}: ${t.content}`).join('\n\n') + '\n</conversacion_anterior>'
    : '';
  return `${head}${history}\n\nPregunta: ${last}`;
}

export interface GeminiUsage {
  input: number;
  output: number;
}

export type GeminiEvent = { text: string } | { usage: GeminiUsage } | { incomplete: true } | { error: string } | null;

const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);

/** Busca los campos de uso dentro del objeto, estén al nivel que estén. */
function findUsage(o: unknown, depth = 0): GeminiUsage | null {
  if (!o || typeof o !== 'object' || depth > 4) return null;
  const r = o as Record<string, unknown>;
  if ('total_input_tokens' in r || 'total_output_tokens' in r)
    return { input: n(r.total_input_tokens), output: n(r.total_output_tokens) + n(r.total_thought_tokens) };
  for (const v of Object.values(r)) {
    const u = findUsage(v, depth + 1);
    if (u) return u;
  }
  return null;
}

/** Traduce un evento del flujo (SSE) a lo que nos interesa. Tolerante con datos raros. */
export function parseGeminiEvent(eventName: string, data: string): GeminiEvent {
  if (!data || data === '[DONE]') return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(data);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  const type = String(o.event_type ?? o.type ?? eventName ?? '');
  if (o.error && typeof o.error === 'object') {
    const msg = (o.error as Record<string, unknown>).message;
    return { error: typeof msg === 'string' ? msg : 'Gemini ha devuelto un error.' };
  }
  const delta = o.delta as Record<string, unknown> | undefined;
  if (delta && delta.type === 'text' && typeof delta.text === 'string') return { text: delta.text };
  if (type.includes('interaction.completed') || type.includes('interaction.complete')) {
    const inter = (o.interaction ?? o) as Record<string, unknown>;
    if (inter.status === 'incomplete') return { incomplete: true };
    const u = findUsage(o);
    return u ? { usage: u } : null;
  }
  return null;
}

/** Mensaje claro para cada error HTTP de Google. */
export function geminiHttpError(status: number, detail: string): string {
  if (status === 400 && /api key/i.test(detail)) return 'La clave de Gemini no es válida.';
  if (status === 401 || status === 403) return 'La clave de Gemini no es válida o no tiene permiso.';
  if (status === 429) return 'Has llegado al límite gratuito de Gemini (por minuto o por día). Espera un poco o elige un alcance más pequeño.';
  if (status === 400) return `Gemini no ha aceptado la petición${detail ? `: ${detail.slice(0, 200)}` : '.'}`;
  if (status >= 500) return 'Los servidores de Gemini fallan ahora mismo. Inténtalo en un rato.';
  return `Gemini ha devuelto un error (${status}).`;
}

/** Lee un flujo SSE y llama a onEvent por cada evento útil. */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (e: Exclude<GeminiEvent, null>) => void): Promise<void> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let eventName = '';
  let data: string[] = [];
  const dispatch = () => {
    const e = parseGeminiEvent(eventName, data.join('\n'));
    if (e) onEvent(e);
    eventName = '';
    data = [];
  };
  for (;;) {
    const { value, done } = await reader.read();
    buf += dec.decode(value ?? new Uint8Array(), { stream: !done });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line === '') dispatch();
      else if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (done) break;
  }
  if (data.length) dispatch();
}

/** Pregunta a Gemini y va devolviendo el texto a trozos. */
export async function askGemini(opts: {
  apiKey: string;
  system: string;
  input: string;
  signal: AbortSignal;
  onText: (t: string) => void;
  maxOutputTokens?: number;
  /** Desde el navegador, false: Google no permite la cabecera Api-Revision en una página web (CORS). Sin ella responde igual (probado el 8-12-2026). */
  revisionHeader?: boolean;
}): Promise<{ usage: GeminiUsage; incomplete: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey };
  if (opts.revisionHeader !== false) headers['Api-Revision'] = API_REVISION;
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    signal: opts.signal,
    headers,
    body: JSON.stringify({
      model: GEMINI_MODEL,
      input: opts.input,
      system_instruction: opts.system,
      stream: true,
      store: false,
      generation_config: { max_output_tokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS, thinking_level: 'minimal' },
    }),
  });
  if (!res.ok || !res.body) {
    let detail = '';
    try {
      const j = await res.json();
      detail = String(j?.error?.message ?? '');
    } catch {
      /* sin detalle */
    }
    throw new Error(geminiHttpError(res.status, detail));
  }
  let usage: GeminiUsage = { input: 0, output: 0 };
  let incomplete = false;
  let failure: string | null = null;
  await readSse(res.body, (e) => {
    if ('text' in e) opts.onText(e.text);
    else if ('usage' in e) usage = e.usage;
    else if ('incomplete' in e) incomplete = true;
    else if ('error' in e) failure = e.error;
  });
  if (failure) throw new Error(failure);
  return { usage, incomplete };
}
