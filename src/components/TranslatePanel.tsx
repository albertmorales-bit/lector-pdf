// Traductor EN→ES del panel lateral. Recibe el texto seleccionado en el PDF
// (o el que pegues) y lo traduce con Claude, con contexto, o con el traductor de Chrome.
import { useEffect, useRef, useState } from 'react';
import { GeminiKeyForm } from './GeminiKeyForm';
import { onGeminiKeyChange, WEB_MODE } from '../lib/webApi';
import { bestEngine, DOMAIN_LABEL, getEngines, resetEngines, translate, translateKind, wordCount, TRANSLATE_MAX_WORDS, type Domain, type Engine, type Engines, type TranslationResult } from '../lib/translate';

export interface TranslateRequest {
  text: string;
  context: string;
  page: number | null;
  /** Cambia en cada petición nueva desde el libro, para traducir al momento. */
  token: number;
}

interface Props {
  request: TranslateRequest | null;
  domain: Domain;
  onDomain: (d: Domain) => void;
  onSave: (original: string, translation: string, page: number | null) => void;
  /** Guarda la palabra en «Mi vocabulario». Devuelve true si era nueva. */
  onAddWord: (word: string, result: TranslationResult, context: string, page: number | null) => Promise<boolean>;
}

const ENGINE_LABEL: Record<Engine, string> = {
  gemini: 'Gemini · gratis, con contexto',
  claude: WEB_MODE ? 'Claude · con tu cuenta, con contexto' : 'Claude · de pago',
  chrome: 'Traductor de Chrome · en tu equipo',
};
const ENGINE_OFF: Record<Engine, string> = { gemini: 'Falta la clave gratuita de Gemini', claude: 'Falta la clave de Claude', chrome: 'Este navegador no trae traductor integrado' };

export function TranslatePanel({ request, domain, onDomain, onSave, onAddWord }: Props) {
  const [inVocab, setInVocab] = useState(false);
  const [engines, setEngines] = useState<Engines | null>(null);
  const [engine, setEngine] = useState<Engine>('gemini');
  const [text, setText] = useState('');
  const [context, setContext] = useState('');
  const [page, setPage] = useState<number | null>(null);
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const lastToken = useRef(0);
  const job = useRef(0);

  useEffect(() => {
    const load = () =>
      getEngines().then((e) => {
        setEngines(e);
        setEngine(bestEngine(e) ?? 'chrome');
      });
    void load();
    // Versión web: al guardar o quitar la clave de Gemini, se vuelve a mirar.
    return onGeminiKeyChange(() => {
      resetEngines();
      void load();
    });
  }, []);

  const run = async (t = text, ctx = context, eng = engine) => {
    if (!t.trim() || busy) return;
    const my = ++job.current;
    setBusy(true);
    setError(null);
    setSaved(false);
    setInVocab(false);
    try {
      const r = await translate(t, { context: ctx, domain, engine: eng });
      if (my === job.current) setResult(r);
    } catch (err) {
      if (my === job.current) {
        setResult(null);
        setError((err as Error).message || 'No se ha podido traducir.');
      }
    } finally {
      if (my === job.current) setBusy(false);
    }
  };

  // Petición nueva desde el libro: rellena y traduce sola.
  useEffect(() => {
    if (!request || request.token === lastToken.current || !engines) return;
    lastToken.current = request.token;
    setText(request.text);
    setContext(request.context);
    setPage(request.page);
    setResult(null);
    if (bestEngine(engines) && translateKind(request.text) !== 'largo') run(request.text, request.context, engine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, engines]);

  const none = engines && !bestEngine(engines);
  const words = wordCount(text);
  const tooLong = translateKind(text) === 'largo';

  return (
    <div className="translate">
      <label className="field-label" htmlFor="tr-text">
        Texto en inglés
      </label>
      <textarea
        id="tr-text"
        className="tr-input"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setContext('');
          setPage(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            run();
          }
        }}
        placeholder="Selecciona un fragmento en el libro y pulsa «Traducir», o pégalo aquí."
        lang="en"
        spellCheck={false}
      />
      <p className={'tr-count' + (tooLong ? ' is-over' : '')}>
        {words} / {TRANSLATE_MAX_WORDS} palabras{tooLong ? ' · para párrafos, selecciónalo en el libro y pulsa «Preguntar»' : ''}
      </p>
      <div className="tr-row">
        <select className="tr-select" value={domain} onChange={(e) => onDomain(e.target.value as Domain)} aria-label="Ámbito del texto" title="Ámbito: ayuda a Claude a elegir el vocabulario">
          {(Object.keys(DOMAIN_LABEL) as Domain[]).map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABEL[d]}
            </option>
          ))}
        </select>
        <button className="btn btn-ink" onClick={() => run()} disabled={busy || !text.trim() || !!none || tooLong}>
          {busy ? 'Traduciendo…' : 'Traducir'}
        </button>
      </div>

      {!engines && <p className="muted">Buscando un traductor disponible…</p>}

      {engines && bestEngine(engines) && (
        <div className="tr-engines" role="radiogroup" aria-label="Motor de traducción">
          {(['gemini', 'claude', 'chrome'] as Engine[]).filter((e) => e !== 'claude' || engines.claude).map((e) => (
            <label key={e} className={'tr-engine' + (engines[e] ? '' : ' is-off')} title={engines[e] ? '' : ENGINE_OFF[e]}>
              <input type="radio" name="engine" checked={engine === e} disabled={!engines[e]} onChange={() => setEngine(e)} />
              {ENGINE_LABEL[e]}
            </label>
          ))}
        </div>
      )}
      {engine === 'gemini' && engines?.gemini && (
        <p className="ask-privacy muted">Gratis con Gemini. A cambio, Google puede usar el texto que envías para mejorar sus productos.</p>
      )}

      {WEB_MODE && engines && !engines.gemini && !engines.claude && (
        <p className="muted">
          Con Plus o Pro tienes traducciones con IA sin poner nada (<a href="#/precios">ver planes</a>). En el plan Gratis, usa tu propia clave gratuita de Gemini o, si tu navegador lo trae, su traductor integrado:
        </p>
      )}
      {WEB_MODE && engines && !engines.gemini && !engines.claude && <GeminiKeyForm />}
      {none && !WEB_MODE && (
        <div className="notice">
          <p>
            <strong>No hay traductor disponible todavía.</strong>
          </p>
          <p>
            Para traducir gratis con Gemini, crea una clave en <code>aistudio.google.com</code> («Get API key»), añade a <code>lector-pdf/.env</code> la línea{' '}
            <code>GEMINI_API_KEY=…</code> y vuelve a arrancar el lector. La clave se queda en tu ordenador.
          </p>
          <p>Si usas Google Chrome reciente, también funciona su traductor integrado sin clave.</p>
        </div>
      )}

      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}

      {result && (
        <div className="tr-result" aria-live="polite">
          <p className="tr-translation" lang="es">
            {result.translation}
          </p>
          {result.notes.length > 0 && (
            <ul className="tr-notes">
              {result.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div className="tr-actions">
            <button
              className="btn"
              onClick={() => {
                onSave(text.trim(), result.translation + (result.notes.length ? '\n' + result.notes.map((n) => `  · ${n}`).join('\n') : ''), page);
                setSaved(true);
              }}
              disabled={saved}
            >
              {saved ? 'Guardado en el cuaderno' : 'Guardar en mi cuaderno'}
            </button>
            {translateKind(text) === 'palabra' && (
              <button
                className="link-btn"
                disabled={inVocab}
                onClick={() => {
                  setInVocab(true);
                  void onAddWord(text.trim(), result, context, page);
                }}
              >
                {inVocab ? 'En tu vocabulario' : 'A mi vocabulario'}
              </button>
            )}
            <button className="link-btn" onClick={() => navigator.clipboard?.writeText(result.translation)}>
              Copiar
            </button>
            <span className="muted tr-engine-used">{result.engine === 'gemini' ? 'Gemini · gratis' : result.engine === 'claude' ? 'Claude' : 'Chrome'}</span>
          </div>
        </div>
      )}
    </div>
  );
}
