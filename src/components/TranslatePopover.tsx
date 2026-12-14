// Tarjeta de traducción rápida junto al texto: para palabras (modo diccionario) y frases
// cortas. Si el fragmento es largo, no traduce: ofrece «Explícamelo» en el asistente.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { WEB_MODE } from '../lib/webApi';
import { bestEngine, getEngines, translate, translateKind, wordCount, TRANSLATE_MAX_WORDS, type Domain, type TranslationResult } from '../lib/translate';
import { Icon } from './Icon';

interface Props {
  /** Centro horizontal y bordes superior e inferior del texto seleccionado. */
  x: number;
  top: number;
  bottom: number;
  text: string;
  context: string;
  page: number | null;
  domain: Domain;
  onClose: () => void;
  onSave: (original: string, translation: string, page: number | null) => void;
  onExplain: (text: string, page: number | null) => void;
  onOpenPanel: () => void;
  /** Guarda la palabra en «Mi vocabulario». Devuelve true si era nueva. */
  onAddWord: (word: string, result: TranslationResult, context: string, page: number | null) => Promise<boolean>;
}

export function TranslatePopover({ x, top, bottom, text, context, page, domain, onClose, onSave, onExplain, onOpenPanel, onAddWord }: Props) {
  const [inVocab, setInVocab] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: bottom + 10 });
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noEngine, setNoEngine] = useState(false);
  const [saved, setSaved] = useState(false);
  const kind = translateKind(text);

  useEffect(() => {
    if (kind === 'largo' || kind === 'vacio') return;
    let alive = true;
    getEngines().then((eng) => {
      if (!alive) return;
      const best = bestEngine(eng);
      if (!best) {
        setNoEngine(true);
        return;
      }
      translate(text, { context, domain, engine: best })
        .then((r) => alive && setResult(r))
        .catch((e) => alive && setError((e as Error).message || 'No se ha podido traducir.'));
    });
    return () => {
      alive = false;
    };
  }, [text, context, domain, kind]);

  // Que quepa en la ventana: debajo del texto si hay sitio; si no, encima.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(window.innerWidth - w / 2 - 12, Math.max(w / 2 + 12, x));
    const below = bottom + 10 + h < window.innerHeight - 12;
    setPos({ left, top: below ? bottom + 10 : Math.max(60, top - h - 10) });
  }, [x, top, bottom, result, error, noEngine]);

  // Se cierra al hacer clic fuera.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const t = window.setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  const shown = text.length > 140 ? text.slice(0, 140).trimEnd() + '…' : text;

  return (
    <div ref={ref} className="tr-pop" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Traducción" onMouseUp={(e) => e.stopPropagation()}>
      <div className="tr-pop-head">
        <span className="tr-pop-src" lang="en">
          {shown}
        </span>
        <button className="icon-btn small" onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)">
          <Icon name="close" size={15} />
        </button>
      </div>

      {kind === 'largo' ? (
        <div className="tr-pop-body">
          <p className="tr-pop-msg">
            Son {wordCount(text)} palabras. El traductor es para palabras y frases (hasta {TRANSLATE_MAX_WORDS}). Para un párrafo funciona mejor que la IA te lo explique.
          </p>
          <button className="btn btn-ink" onClick={() => onExplain(text, page)}>
            <Icon name="sparkle" size={16} /> Explícamelo
          </button>
        </div>
      ) : noEngine ? (
        <div className="tr-pop-body">
          <p className="tr-pop-msg">
            {WEB_MODE
              ? 'No hay traductor disponible. Pega tu clave gratuita de Gemini en el panel Traducir, o pásate a Plus o Pro (incluyen traducciones con IA).'
              : 'No hay traductor disponible. Añade tu clave gratuita de Gemini en lector-pdf/.env (lo explica el panel Traducir).'}
          </p>
          <button className="link-btn" onClick={onOpenPanel}>
            Abrir el panel Traducir
          </button>
        </div>
      ) : error ? (
        <div className="tr-pop-body">
          <p className="tr-pop-msg" role="alert">
            {error}
          </p>
        </div>
      ) : !result ? (
        <div className="tr-pop-body">
          <p className="tr-pop-loading muted">Traduciendo…</p>
        </div>
      ) : (
        <div className="tr-pop-body" aria-live="polite">
          <p className={'tr-pop-trans' + (kind === 'palabra' ? ' is-word' : '')} lang="es">
            {result.translation}
          </p>
          {result.notes.length > 0 && (
            <ul className="tr-pop-notes">
              {result.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div className="tr-pop-actions">
            <button
              className="btn"
              disabled={saved}
              onClick={() => {
                onSave(text, result.translation + (result.notes.length ? '\n' + result.notes.map((n) => `  · ${n}`).join('\n') : ''), page);
                setSaved(true);
              }}
            >
              {saved ? 'Guardado' : 'Guardar en el cuaderno'}
            </button>
            {kind === 'palabra' && (
              <button
                className="link-btn"
                disabled={inVocab}
                title="Guárdala para repasarla luego (tecla D abre tu vocabulario)"
                onClick={() => {
                  setInVocab(true);
                  void onAddWord(text, result, context, page);
                }}
              >
                {inVocab ? 'En tu vocabulario' : 'A mi vocabulario'}
              </button>
            )}
            {kind === 'frase' && (
              <button className="link-btn" onClick={() => onExplain(text, page)}>
                Explícamelo
              </button>
            )}
            <span className="muted tr-engine-used">{ENGINE_SHORT[result.engine]}</span>
          </div>
        </div>
      )}
    </div>
  );
}

const ENGINE_SHORT = { gemini: 'Gemini · gratis', claude: 'Claude', chrome: 'Chrome' } as const;
