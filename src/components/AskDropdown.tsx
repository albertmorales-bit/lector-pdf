// Desplegable «Preguntar a la IA»: eliges sobre qué texto (selección, página, capítulo…)
// y con qué modelo, preguntas, y la respuesta llega según se escribe. Las referencias a
// páginas se pueden pulsar y cada respuesta dice lo que ha costado.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { OutlineEntry } from '../lib/pdf';
import {
  assembleContext,
  costUSD,
  estimateFirstCost,
  formatUSD,
  MODE_LABEL,
  parseAnswer,
  plainAnswer,
  readNdjson,
  SCOPE_LABEL,
  scopeRange,
  selectionContext,
  type AskMode,
  type AskScope,
  type Inline,
  type Usage,
} from '../lib/ask';
import { Icon } from './Icon';
import { leerTest, QUIZ_Q, type PreguntaTest } from '../lib/quiz';
import { WEB_MODE } from '../lib/webApi';
import { onCambioCuenta, recordarVuelta } from '../lib/cuenta';

export interface AskSeed {
  text: string;
  page: number | null;
  /** Pregunta que se envía sola (p. ej. «Explícamelo»). */
  question?: string;
  token: number;
}

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  mode?: AskMode;
  usage?: Partial<Usage>;
  warn?: string;
  error?: string;
  streaming?: boolean;
}

/** Texto que acompaña a una conversación: se fija en la primera pregunta. */
interface FrozenContext {
  scope: AskScope;
  label: string;
  text: string;
  pages: number;
}

export interface AskHandle {
  focusInput: () => void;
}

interface Props {
  open: boolean;
  title: string;
  numPages: number;
  currentPage: number;
  outline: OutlineEntry[] | null;
  seed: AskSeed | null;
  getPagesText: (from: number, to: number, onProgress: (done: number, total: number) => void, signal: { cancelled: boolean }) => Promise<Array<{ page: number; text: string }>>;
  onGoTo: (page: number) => void;
  onSave: (text: string) => void;
  onClose: () => void;
}

const SUGGESTIONS: Array<{ label: string; q: string }> = [
  { label: 'Resúmelo', q: 'Resúmeme este texto en pocas líneas, con sus ideas principales.' },
  { label: 'Explícamelo fácil', q: 'Explícame este texto con palabras sencillas, como si no supiera del tema.' },
  { label: 'Ideas clave', q: '¿Cuáles son las 3-5 ideas clave? Indica la página de cada una.' },
  { label: 'Ponme a prueba', q: QUIZ_Q },
  { label: 'Términos difíciles', q: 'Lista los términos o expresiones en inglés más difíciles de este texto, con su traducción y qué significan aquí.' },
];

function pagesLabel(from: number, to: number): string {
  return from === to ? `p. ${from + 1}` : `págs. ${from + 1}–${to + 1}`;
}

export const AskDropdown = forwardRef<AskHandle, Props>(function AskDropdown(
  { open, title, numPages, currentPage, outline, seed, getPagesText, onGoTo, onSave, onClose },
  ref,
) {
  const [engines, setEngines] = useState<{ claude: boolean; gemini: boolean } | null>(null);
  const [scope, setScope] = useState<AskScope>('pagina');
  // En la web, lo normal es preguntar con la cuenta (Rápido); sin cuenta ni clave se explica cómo entrar.
  const [mode, setMode] = useState<AskMode>(WEB_MODE ? 'rapida' : 'gratis');
  const [selText, setSelText] = useState<{ text: string; page: number | null } | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [frozen, setFrozen] = useState<FrozenContext | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const readSignal = useRef({ cancelled: false });
  const lastSeed = useRef(0);
  const convId = useRef(0);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  useImperativeHandle(ref, () => ({ focusInput: () => inputRef.current?.focus() }), []);

  // ¿Qué claves hay (Gemini gratis, Claude de pago)? Se pregunta al servidor local al abrir, hasta que haya alguna.
  const anyEngine = Boolean(engines && (engines.claude || engines.gemini));
  // Al entrar, salir, pagar o ganar el premio de la racha, se vuelve a mirar qué motores hay.
  const [cuentaVersion, setCuentaVersion] = useState(0);
  useEffect(
    () =>
      onCambioCuenta(() => {
        setEngines(null);
        setCuentaVersion((v) => v + 1);
      }),
    [],
  );
  useEffect(() => {
    if (!open || anyEngine) return;
    fetch('/api/preguntar', { cache: 'no-store' })
      .then((r): Promise<{ claude?: unknown; gemini?: unknown }> => (r.ok ? r.json() : Promise.resolve({})))
      .then((d) => {
        const e = { claude: Boolean(d?.claude), gemini: Boolean(d?.gemini) };
        setEngines(e);
        // Si el modo elegido no tiene clave, se pasa al que sí la tenga (primero el gratis).
        setMode((m) => (modeAvailable(m, e) ? m : e.gemini && !WEB_MODE ? 'gratis' : e.claude ? 'rapida' : m));
      })
      .catch(() => setEngines({ claude: false, gemini: false }));
  }, [open, anyEngine, cuentaVersion]);
  /** null = aún no se sabe; true/false = hay clave para el modo elegido. */
  const ready = engines === null ? null : modeAvailable(mode, engines);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Que la última respuesta se vea mientras llega.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const range = useMemo(() => (scope === 'seleccion' ? null : scopeRange(scope, currentPage, numPages, outline)), [scope, currentPage, numPages, outline]);
  const chapterAvailable = useMemo(() => scopeRange('capitulo', currentPage, numPages, outline) !== null, [currentPage, numPages, outline]);

  const resetConversation = useCallback(() => {
    convId.current++;
    abortRef.current?.abort();
    readSignal.current.cancelled = true;
    setTurns([]);
    setFrozen(null);
    setProblem(null);
    setStatus(null);
    setBusy(false);
  }, []);

  const changeScope = (s: AskScope) => {
    if (s === scope) return;
    setScope(s);
    resetConversation();
  };

  // Lo que se enviará: descripción corta para que siempre sepas qué texto sale del ordenador.
  const preview = useMemo(() => {
    if (frozen) return `${frozen.label} · ${frozen.text.length.toLocaleString('es-ES')} caracteres`;
    if (scope === 'seleccion') return selText ? `${selText.text.length.toLocaleString('es-ES')} caracteres seleccionados` : 'Selecciona texto en el libro y pulsa «Preguntar»';
    if (!range) return scope === 'capitulo' ? 'Este libro no tiene índice: elige otro alcance' : '';
    const pages = range.to - range.from + 1;
    const est = estimateFirstCost(mode, pages * 2800);
    const coste = mode === 'gratis' ? 'gratis' : WEB_MODE ? 'cuenta 1 de tu plan' : `≈ ${formatUSD(est)}`;
    return `${range.title ? `«${range.title}» · ` : ''}${pagesLabel(range.from, range.to)} · primera pregunta ${coste}`;
  }, [frozen, scope, selText, range, mode]);

  // Fija el texto de la conversación (solo la primera vez).
  const ensureContext = useCallback(async (): Promise<FrozenContext | null> => {
    if (frozen) return frozen;
    if (scope === 'seleccion') {
      if (!selText?.text.trim()) {
        setProblem('Selecciona un texto en el libro y pulsa «Preguntar» en el menú, o elige otro alcance.');
        return null;
      }
      const f = { scope, label: selText.page !== null ? `selección (p. ${selText.page + 1})` : 'selección', text: selectionContext(selText.text, selText.page), pages: 1 };
      setFrozen(f);
      return f;
    }
    if (!range) {
      setProblem('No sé qué páginas forman este capítulo (el PDF no tiene índice). Elige otro alcance.');
      return null;
    }
    const signal = { cancelled: false };
    readSignal.current = signal;
    const total = range.to - range.from + 1;
    setStatus(`Leyendo ${total === 1 ? 'la página' : `${total} páginas`}…`);
    const pages = await getPagesText(range.from, range.to, (d, t) => setStatus(`Leyendo páginas… ${d}/${t}`), signal);
    if (signal.cancelled) return null;
    setStatus(null);
    const a = assembleContext(pages);
    if (a.empty) {
      setProblem('Estas páginas no tienen texto que se pueda leer (¿es un PDF escaneado?).');
      return null;
    }
    if (a.truncated) {
      setProblem(`Es demasiado texto para enviarlo de una vez (caben unas ${a.pages} de ${total} páginas). Elige «Este capítulo» o «Páginas cercanas».`);
      return null;
    }
    const label = `${SCOPE_LABEL[scope].toLowerCase()}${range.title ? ` «${range.title}»` : ''}, ${pagesLabel(range.from, range.to)}`;
    const f = { scope, label, text: a.text, pages: a.pages };
    setFrozen(f);
    return f;
  }, [frozen, scope, selText, range, getPagesText]);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy) return;
      setProblem(null);
      if (!ready) {
        setProblem(
          WEB_MODE
            ? 'La IA viene con los planes Plus y Pro. Si ya tienes uno, entra en tu cuenta.'
            : mode === 'gratis'
              ? 'Falta la clave gratuita de Gemini: añade GEMINI_API_KEY=… a lector-pdf/.env y vuelve a arrancar el lector.'
              : 'Falta la clave de Claude: crea lector-pdf/.env con ANTHROPIC_API_KEY=… y vuelve a arrancar el lector.',
        );
        return;
      }
      setBusy(true);
      const ctx = await ensureContext();
      if (!ctx) {
        setBusy(false);
        setStatus(null);
        return;
      }
      setInput('');
      const myConv = convId.current;
      const history = [...turns.filter((t) => !t.error && t.content.trim()), { role: 'user' as const, content: q }];
      setTurns([...history, { role: 'assistant', content: '', mode, streaming: true }]);
      const patchLast = (fn: (t: Turn) => Turn) =>
        setTurns((prev) => {
          // Si entretanto empezaste otra conversación, esta respuesta ya no se pinta.
          if (myConv !== convId.current || prev[prev.length - 1]?.role !== 'assistant') return prev;
          const next = prev.slice();
          next[next.length - 1] = fn(next[next.length - 1]);
          return next;
        });

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const r = await fetch('/api/preguntar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, title, scope: ctx.label, context: ctx.text, turns: history.map(({ role, content }) => ({ role, content })) }),
          signal: controller.signal,
        });
        if (!r.ok || !r.body) {
          const data = await r.json().catch(() => ({}));
          throw new Error(typeof data.error === 'string' ? data.error : 'No se ha podido preguntar.');
        }
        await readNdjson(r.body, (ev) => {
          if ('t' in ev) patchLast((t) => ({ ...t, content: t.content + ev.t }));
          else if ('warn' in ev) patchLast((t) => ({ ...t, warn: ev.warn }));
          else if ('error' in ev) patchLast((t) => ({ ...t, error: ev.error }));
          else if ('done' in ev) patchLast((t) => ({ ...t, usage: ev.usage }));
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') patchLast((t) => ({ ...t, warn: 'Parado.' }));
        else patchLast((t) => ({ ...t, error: (err as Error).message || 'No se ha podido preguntar.' }));
      } finally {
        patchLast((t) => ({ ...t, streaming: false }));
        if (myConv === convId.current) {
          abortRef.current = null;
          setBusy(false);
        }
      }
    },
    [busy, ready, ensureContext, turns, mode, title],
  );

  // Petición desde el libro («Preguntar» o «Explícamelo» sobre una selección).
  useEffect(() => {
    if (!seed || seed.token === lastSeed.current) return;
    lastSeed.current = seed.token;
    resetConversation();
    setSelText({ text: seed.text, page: seed.page });
    setScope('seleccion');
    if (seed.question) setPendingQuestion(seed.question);
    else requestAnimationFrame(() => inputRef.current?.focus());
  }, [seed, resetConversation]);

  // La pregunta automática se lanza cuando el estado ya refleja la selección nueva.
  useEffect(() => {
    if (!pendingQuestion || ready === null || scope !== 'seleccion' || frozen || busy) return;
    const q = pendingQuestion;
    setPendingQuestion(null);
    void ask(q);
  }, [pendingQuestion, ready, scope, frozen, busy, ask]);

  const total = turns.reduce((sum, t) => sum + (t.usage && t.mode ? costUSD(t.mode, t.usage) : 0), 0);

  const renderInline = (parts: Inline[]) =>
    parts.map((p, i) =>
      p.kind === 'bold' ? (
        <strong key={i}>{p.text}</strong>
      ) : p.kind === 'italic' ? (
        <em key={i}>{p.text}</em>
      ) : p.kind === 'page' ? (
        <button key={i} className="ask-page" onClick={() => onGoTo(p.page)} title={`Ir a la página ${p.page + 1}`}>
          {p.text}
        </button>
      ) : (
        <span key={i}>{p.text}</span>
      ),
    );

  return (
    <section className="ask" hidden={!open} aria-label="Preguntar a la IA">
      <header className="ask-head">
        <span className="ask-title">
          <Icon name="sparkle" size={16} /> Preguntar a la IA
        </span>
        <div className="ask-mode" role="radiogroup" aria-label="Modo">
          {(['gratis', 'rapida', 'fondo'] as AskMode[]).filter((m) => (WEB_MODE ? m !== 'gratis' : m === 'gratis' || !engines || engines.claude)).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={mode === m}
              className={'ask-mode-btn' + (mode === m ? ' is-on' : '')}
              onClick={() => setMode(m)}
              title={MODE_TITLE[m]}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <button className="icon-btn small" onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)">
          <Icon name="close" size={16} />
        </button>
      </header>

      <div className="ask-scope">
        <label className="field-label" htmlFor="ask-scope">
          Sobre qué texto
        </label>
        <select id="ask-scope" className="tr-select" value={scope} onChange={(e) => changeScope(e.target.value as AskScope)}>
          {(Object.keys(SCOPE_LABEL) as AskScope[]).map((s) => (
            <option key={s} value={s} disabled={(s === 'seleccion' && !selText) || (s === 'capitulo' && !chapterAvailable)}>
              {SCOPE_LABEL[s]}
              {s === 'capitulo' && !chapterAvailable ? ' (sin índice)' : ''}
            </option>
          ))}
        </select>
        <p className="ask-preview muted">{preview}</p>
      </div>

      {ready === false && mode === 'gratis' && !WEB_MODE && (
        <div className="notice">
          <p>
            <strong>Falta la clave gratuita de Gemini.</strong> Entra en <code>aistudio.google.com</code> con tu cuenta de Google, pulsa «Get API key» y crea
            una (no pide tarjeta). Luego añade a <code>lector-pdf/.env</code> la línea <code>GEMINI_API_KEY=…</code> y vuelve a arrancar el lector.
          </p>
          <p>Se envía a Google el texto del alcance elegido y tus preguntas; nada más.</p>
        </div>
      )}
      {ready === false && mode !== 'gratis' && WEB_MODE && (
        <div className="notice">
          <p>
            <strong>La IA viene con los planes Plus y Pro</strong>, sin poner ninguna clave. Si ya tienes uno, entra en tu cuenta.
          </p>
          <p className="ask-cta">
            <a className="btn btn-sm btn-ink" href="#/entrar" onClick={() => recordarVuelta(window.location.hash)}>
              Entrar
            </a>
            <a className="btn btn-sm" href="#/precios" onClick={() => recordarVuelta(window.location.hash)}>
              Ver planes
            </a>
          </p>
        </div>
      )}
      {ready === false && mode !== 'gratis' && !WEB_MODE && (
        <div className="notice">
          <p>
            <strong>Falta la clave de Claude.</strong> Crea el archivo <code>lector-pdf/.env</code> con la línea <code>ANTHROPIC_API_KEY=…</code> y vuelve a arrancar el lector.
          </p>
          <p>Se envía a Anthropic el texto del alcance elegido y tus preguntas; nada más.</p>
        </div>
      )}
      {ready && mode === 'gratis' && turns.length === 0 && (
        <p className="ask-privacy muted">Gratis con Gemini. A cambio, Google puede usar el texto que envías para mejorar sus productos.</p>
      )}
      {ready && mode !== 'gratis' && WEB_MODE && turns.length === 0 && (
        <p className="ask-privacy muted">Con tu cuenta. Para responder, el texto elegido y tu pregunta se envían a Anthropic (Claude), que no los usa para entrenar.</p>
      )}

      <div className="ask-list" ref={listRef}>
        {turns.length === 0 && (
          <div className="ask-suggest">
            {SUGGESTIONS.map((s) => (
              <button key={s.label} className="chip" onClick={() => void ask(s.q)} disabled={busy}>
                {s.label}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <p key={i} className="ask-q">
              {t.content === QUIZ_Q ? 'Ponme a prueba' : t.content}
            </p>
          ) : (
            <div key={i} className="ask-a" aria-live={t.streaming ? 'polite' : undefined}>
              {turns[i - 1]?.content === QUIZ_Q && t.streaming ? (
                <p className="muted">Preparando las preguntas…</p>
              ) : turns[i - 1]?.content === QUIZ_Q && leerTest(t.content) ? (
                <Test preguntas={leerTest(t.content)!} />
              ) : t.content ? (
                parseAnswer(t.content, numPages).map((b, j) =>
                  b.kind === 'p' ? (
                    <p key={j}>{renderInline(b.inline)}</p>
                  ) : (
                    <ul key={j}>
                      {b.items.map((it, k) => (
                        <li key={k}>{renderInline(it)}</li>
                      ))}
                    </ul>
                  ),
                )
              ) : t.streaming ? (
                <p className="muted">Pensando…</p>
              ) : null}
              {t.warn && <p className="ask-warn">{t.warn}</p>}
              {t.error && (
                <p className="ask-warn is-error" role="alert">
                  {t.error}
                  {WEB_MODE && /plan|Entra en tu cuenta/.test(t.error) && (
                    <>
                      {' '}
                      <a className="link-btn" href={/Entra en tu cuenta/.test(t.error) ? '#/entrar' : '#/precios'} onClick={() => recordarVuelta(window.location.hash)}>
                        {/Entra en tu cuenta/.test(t.error) ? 'Entrar' : 'Ver planes'}
                      </a>
                    </>
                  )}
                </p>
              )}
              {!t.streaming && t.content && (
                <div className="ask-actions">
                  <button
                    className="link-btn"
                    onClick={() => {
                      const q = turns[i - 1]?.role === 'user' ? turns[i - 1].content : '';
                      onSave(`**Pregunta (${frozen?.label ?? 'libro'}):** ${q}\n\n${plainAnswer(t.content)}`);
                    }}
                  >
                    Guardar en el cuaderno
                  </button>
                  <button className="link-btn" onClick={() => navigator.clipboard?.writeText(plainAnswer(t.content))}>
                    Copiar
                  </button>
                  {t.usage && t.mode && (
                    <span className="muted ask-cost" title="Coste real según lo que ha contado Claude">
                      {t.mode === 'gratis' ? 'Gratis · Gemini' : WEB_MODE ? `${MODE_LABEL[t.mode]} · de tu plan` : `${MODE_LABEL[t.mode]} · ${formatUSD(costUSD(t.mode, t.usage))}`}
                    </span>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {status && <p className="muted ask-status">{status}</p>}
        {problem && (
          <p className="ask-warn" role="alert">
            {problem}
          </p>
        )}
      </div>

      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
      >
        <textarea
          ref={inputRef}
          className="ask-input"
          value={input}
          rows={2}
          maxLength={2000}
          placeholder={turns.length ? 'Pregunta algo más…' : 'Escribe tu pregunta sobre el texto…'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask(input);
            }
          }}
          aria-label="Tu pregunta"
        />
        {busy ? (
          <button type="button" className="btn" onClick={() => abortRef.current?.abort()} title="Parar la respuesta">
            <Icon name="stop" size={15} /> Parar
          </button>
        ) : (
          <button type="submit" className="btn btn-ink" disabled={!input.trim()} title="Enviar (Intro)">
            <Icon name="send" size={15} /> Enviar
          </button>
        )}
      </form>
      <footer className="ask-foot muted">
        {turns.length > 0 ? (
          <>
            <span>{WEB_MODE ? '' : `Esta conversación: ${total > 0 ? formatUSD(total) : 'gratis'}`}</span>
            <button className="link-btn" onClick={resetConversation}>
              Nueva conversación
            </button>
          </>
        ) : (
          <span>Intro para enviar · Mayús + Intro para otra línea</span>
        )}
      </footer>
    </section>
  );
});

const MODE_TITLE: Record<AskMode, string> = {
  gratis: 'Gemini Flash-Lite (nivel gratuito de Google): de sobra para preguntas sencillas',
  rapida: 'Claude Haiku 5.5: rápido y muy barato (de pago)',
  fondo: 'Claude Sonnet 5.5: razona mejor, unas 20 veces más caro (de pago)',
};

function modeAvailable(m: AskMode, e: { claude: boolean; gemini: boolean }): boolean {
  return m === 'gratis' ? e.gemini : e.claude;
}

/** Test interactivo de «Ponme a prueba»: eliges una opción y ves al momento si aciertas y por qué. */
function Test({ preguntas }: { preguntas: PreguntaTest[] }) {
  const [elegidas, setElegidas] = useState<(number | null)[]>(() => preguntas.map(() => null));
  const respondidas = elegidas.filter((e) => e !== null).length;
  const aciertos = elegidas.filter((e, i) => e === preguntas[i].correcta).length;
  return (
    <div className="test">
      {preguntas.map((p, i) => {
        const elegida = elegidas[i];
        return (
          <fieldset key={i} className="test-pregunta">
            <legend>
              {i + 1}. {p.pregunta}
            </legend>
            {p.opciones.map((o, j) => {
              const estado = elegida === null ? '' : j === p.correcta ? ' is-bien' : j === elegida ? ' is-mal' : '';
              return (
                <button
                  key={j}
                  className={'test-opcion' + estado}
                  disabled={elegida !== null}
                  onClick={() => setElegidas((prev) => prev.map((e, k) => (k === i ? j : e)))}
                >
                  <b>{String.fromCharCode(65 + j)}</b> {o}
                </button>
              );
            })}
            {elegida !== null && (
              <p className={'test-porque' + (elegida === p.correcta ? ' is-bien' : ' is-mal')} role="status">
                {elegida === p.correcta ? 'Correcto.' : `No: era la ${String.fromCharCode(65 + p.correcta)}.`} {p.porque}
              </p>
            )}
          </fieldset>
        );
      })}
      {respondidas === preguntas.length && (
        <p className="test-nota" role="status">
          {aciertos} de {preguntas.length} aciertos.{' '}
          {aciertos === preguntas.length ? 'Lo tienes dominado.' : aciertos >= preguntas.length / 2 ? 'Vas bien: repasa las que fallaste.' : 'Merece la pena releer esta parte.'}
        </p>
      )}
    </div>
  );
}
