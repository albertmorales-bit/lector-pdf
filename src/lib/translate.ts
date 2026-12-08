// Traducción EN→ES desde la página. Tres motores:
//  - Gemini (gratis, con contexto) o Claude (de pago, con contexto), a través del intermediario local /api/traducir.
//  - El traductor integrado de Chrome (gratis y en tu equipo), si el navegador lo trae.

export type Domain = 'general' | 'finanzas' | 'tecnico' | 'academico' | 'narrativa';
export const DOMAIN_LABEL: Record<Domain, string> = {
  general: 'General',
  finanzas: 'Finanzas y economía',
  tecnico: 'Técnico',
  academico: 'Académico',
  narrativa: 'Narrativa',
};

export type Engine = 'gemini' | 'claude' | 'chrome';

/** El traductor es para palabras y frases. Más largo → «Explícamelo» en el asistente. */
export const TRANSLATE_MAX_WORDS = 40;

export function wordCount(text: string): number {
  const t = (text ?? '').trim();
  return t ? t.split(/\s+/u).length : 0;
}

/** palabra = 1-3 palabras (modo diccionario); frase = hasta el límite; largo = demasiado. */
export function translateKind(text: string): 'vacio' | 'palabra' | 'frase' | 'largo' {
  const n = wordCount(text);
  if (n === 0) return 'vacio';
  if (n <= 3) return 'palabra';
  return n <= TRANSLATE_MAX_WORDS ? 'frase' : 'largo';
}

export interface TranslationResult {
  translation: string;
  notes: string[];
  engine: Engine;
}

export interface Engines {
  gemini: boolean;
  claude: boolean;
  chrome: boolean;
}

/** Motor por defecto: el gratis con contexto, luego Claude, luego Chrome. */
export function bestEngine(e: Engines): Engine | null {
  return e.gemini ? 'gemini' : e.claude ? 'claude' : e.chrome ? 'chrome' : null;
}

interface ChromeTranslator {
  translate(text: string): Promise<string>;
}
interface ChromeTranslatorFactory {
  availability(opts: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(opts: { sourceLanguage: string; targetLanguage: string }): Promise<ChromeTranslator>;
}

function chromeFactory(): ChromeTranslatorFactory | null {
  const t = (globalThis as { Translator?: ChromeTranslatorFactory }).Translator;
  return t && typeof t.create === 'function' ? t : null;
}

const LANGS = { sourceLanguage: 'en', targetLanguage: 'es' };

export async function detectEngines(): Promise<Engines> {
  let claude = false;
  let gemini = false;
  try {
    const r = await fetch('/api/traducir', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      claude = Boolean(d?.claude);
      gemini = Boolean(d?.gemini);
    }
  } catch {
    claude = false;
  }
  let chrome = false;
  const f = chromeFactory();
  if (f) {
    try {
      // Algunos navegadores nunca contestan: si en 3 s no hay respuesta, lo damos por no disponible.
      const answer = await Promise.race([
        f.availability(LANGS),
        new Promise<string>((resolve) => window.setTimeout(() => resolve('unavailable'), 3000)),
      ]);
      chrome = answer !== 'unavailable';
    } catch {
      chrome = false;
    }
  }
  return { gemini, claude, chrome };
}

let enginesOnce: Promise<Engines> | null = null;
let enginesAt = 0;

/**
 * Igual que detectEngines, pero recordando la respuesta. Si no había ningún traductor,
 * se vuelve a mirar pasados 30 s (por si mientras tanto has añadido la clave).
 */
export function getEngines(): Promise<Engines> {
  const now = Date.now();
  if (enginesOnce && now - enginesAt > 30_000) {
    const prev = enginesOnce;
    enginesOnce = prev.then((e) => (bestEngine(e) ? e : detectEngines()));
    enginesAt = now;
  }
  if (!enginesOnce) {
    enginesOnce = detectEngines();
    enginesAt = now;
  }
  return enginesOnce;
}

/** Olvida lo que se sabía de los traductores (p. ej., al guardar o quitar una clave). */
export function resetEngines(): void {
  enginesOnce = null;
  enginesAt = 0;
}

let chromeTranslator: Promise<ChromeTranslator> | null = null;

async function translateChrome(text: string): Promise<TranslationResult> {
  const f = chromeFactory();
  if (!f) throw new Error('Este navegador no trae traductor integrado.');
  chromeTranslator ??= f.create(LANGS).catch((e) => {
    chromeTranslator = null;
    throw e;
  });
  const t = await chromeTranslator;
  return { translation: await t.translate(text), notes: [], engine: 'chrome' };
}

async function translateServer(text: string, context: string, domain: Domain, engine: 'gemini' | 'claude'): Promise<TranslationResult> {
  let r: Response;
  try {
    r = await fetch('/api/traducir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, context, domain, engine }),
    });
  } catch {
    throw new Error('No se puede hablar con el servidor local. ¿Sigue abierto «npm run dev»?');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof data.error === 'string' ? data.error : 'No se ha podido traducir.');
  return { translation: String(data.translation ?? ''), notes: Array.isArray(data.notes) ? data.notes.map(String) : [], engine };
}

export async function translate(text: string, opts: { context?: string; domain?: Domain; engine: Engine }): Promise<TranslationResult> {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Selecciona o pega un texto en inglés.');
  if (translateKind(clean) === 'largo')
    throw new Error(`Es un fragmento largo (${wordCount(clean)} palabras). El traductor es para palabras y frases de hasta ${TRANSLATE_MAX_WORDS}; para párrafos, usa «Explícamelo» en el asistente.`);
  if (opts.engine === 'chrome') return translateChrome(clean);
  return translateServer(clean, opts.context ?? '', opts.domain ?? 'general', opts.engine);
}

/** Fragmento del texto de la página alrededor de la selección, como contexto para la IA. */
export function contextAround(pageText: string, selection: string, radius = 400): string {
  const page = pageText.replace(/\s+/g, ' ');
  const sel = selection.replace(/\s+/g, ' ').trim();
  if (!page || !sel) return '';
  const at = page.indexOf(sel.slice(0, 60));
  if (at < 0) return page.slice(0, radius * 2);
  return page.slice(Math.max(0, at - radius), Math.min(page.length, at + sel.length + radius));
}
