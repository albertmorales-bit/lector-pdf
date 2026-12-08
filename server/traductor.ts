// Intermediario local de traducción (se ejecuta dentro del servidor de Vite, en Node).
// La página llama a /api/traducir; aquí se añade la clave de Claude, que nunca llega al navegador.
import Anthropic from '@anthropic-ai/sdk';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { askGemini, GEMINI_MODEL } from './gemini.ts';
import { parseModelOutput, prepareTranslation, TRANSLATE_SYSTEM as SYSTEM, type TranslateRequest, type TranslateResponse } from './comun.ts';

// Se reexportan para quien ya las importaba desde aquí (tests).
export { countWords, parseModelOutput, type TranslateRequest, type TranslateResponse } from './comun.ts';

export const MODEL = 'claude-haiku-5-5';

export function hasCredentials(env: Record<string, string>): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJson(req: IncomingMessage, limit = 64_000): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('demasiado grande');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** Solo atendemos peticiones de esta misma máquina. */
export function isLocal(req: IncomingMessage): boolean {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
}

export function traductorPlugin(env: Record<string, string>): Plugin {
  let client: Anthropic | null = null;
  const getClient = () => (client ??= env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) : new Anthropic());

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    if (!isLocal(req)) return send(res, 403, { error: 'Solo disponible en este ordenador.' });

    const gemini = Boolean(env.GEMINI_API_KEY?.trim());
    if (req.method === 'GET') return send(res, 200, { claude: hasCredentials(env), gemini, model: MODEL, geminiModel: GEMINI_MODEL });
    if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido.' });

    let body: TranslateRequest;
    try {
      body = (await readJson(req)) as TranslateRequest;
    } catch {
      return send(res, 400, { error: 'Petición no válida.' });
    }
    const prep = prepareTranslation(body);
    if ('error' in prep) return send(res, prep.status, { error: prep.error });
    const { user, engine } = prep;
    if (engine === 'gemini' && !gemini) return send(res, 503, { error: 'Falta la clave gratuita de Gemini (GEMINI_API_KEY en lector-pdf/.env).' });
    if (engine === 'claude' && !hasCredentials(env)) return send(res, 503, { error: 'Falta la clave de Claude (ANTHROPIC_API_KEY en lector-pdf/.env).' });

    if (engine === 'gemini') {
      // Tope de 30 s por si Google no contesta.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30_000);
      let raw = '';
      try {
        await askGemini({ apiKey: env.GEMINI_API_KEY.trim(), system: SYSTEM, input: user, signal: ctrl.signal, onText: (t) => (raw += t), maxOutputTokens: 800 });
      } catch (err) {
        const msg = ctrl.signal.aborted
          ? 'Gemini tarda demasiado. Vuelve a intentarlo.'
          : err instanceof Error && err.message && !/fetch failed/i.test(err.message)
            ? err.message
            : 'No hay conexión con Gemini. ¿Tienes internet?';
        return send(res, 502, { error: msg });
      } finally {
        clearTimeout(timer);
      }
      const parsed = parseModelOutput(raw);
      if (!parsed.translation) return send(res, 502, { error: 'La respuesta llegó vacía. Vuelve a intentarlo.' });
      const out: TranslateResponse = { ...parsed, engine: 'gemini' };
      return send(res, 200, out);
    }

    try {
      const response = await getClient().messages.create({
        model: MODEL,
        max_tokens: 8000,
        output_config: { effort: 'low' },
        system: SYSTEM,
        messages: [{ role: 'user', content: user }],
      });
      if (response.stop_reason === 'refusal') {
        return send(res, 422, { error: 'Claude no ha querido traducir este fragmento. Prueba con el traductor de Chrome.' });
      }
      const raw = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      const parsed = parseModelOutput(raw);
      if (!parsed.translation) return send(res, 502, { error: 'La respuesta llegó vacía. Vuelve a intentarlo.' });
      const out: TranslateResponse = { ...parsed, engine: 'claude' };
      return send(res, 200, out);
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) return send(res, 401, { error: 'La clave de Claude no es válida.' });
      if (err instanceof Anthropic.RateLimitError) return send(res, 429, { error: 'Demasiadas traducciones seguidas. Espera unos segundos.' });
      if (err instanceof Anthropic.APIConnectionError) return send(res, 502, { error: 'No hay conexión con Claude. ¿Tienes internet?' });
      if (err instanceof Anthropic.APIError) return send(res, 502, { error: `Claude ha devuelto un error (${err.status ?? '¿?'}).` });
      return send(res, 500, { error: 'Error inesperado al traducir.' });
    }
  };

  return {
    name: 'traductor-ia',
    configureServer(server) {
      server.middlewares.use('/api/traducir', (req, res) => void handler(req, res));
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/traducir', (req, res) => void handler(req, res));
    },
  };
}
