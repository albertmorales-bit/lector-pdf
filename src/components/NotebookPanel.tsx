// Cuaderno propio del libro: texto libre que se guarda solo, sin ensuciar el PDF.
// Hay uno por capítulo (sigue al capítulo que lees) y uno general para todo el libro.
import { forwardRef, useImperativeHandle, useRef } from 'react';

export interface NotebookHandle {
  focusEnd: () => void;
}

export interface NotebookOption {
  key: string;
  label: string;
  hasContent: boolean;
}

interface Props {
  value: string;
  saved: boolean;
  /** Cuadernos que se pueden elegir: el general y uno por capítulo del índice. */
  options: NotebookOption[];
  activeKey: string;
  /** Título del cuaderno que se ve (para el texto de ayuda). */
  heading: string;
  /** true = cambia solo al pasar de capítulo. */
  following: boolean;
  /** Clave del capítulo que estás leyendo (null si la página no está en ningún capítulo). */
  readingKey: string | null;
  onPick: (key: string | null) => void;
  onChange: (v: string) => void;
  onExport: () => void;
}

export const NotebookPanel = forwardRef<NotebookHandle, Props>(function NotebookPanel(
  { value, saved, options, activeKey, heading, following, readingKey, onPick, onChange, onExport },
  ref,
) {
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    focusEnd: () => {
      const a = area.current;
      if (!a) return;
      a.focus();
      a.setSelectionRange(a.value.length, a.value.length);
      a.scrollTop = a.scrollHeight;
    },
  }));
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;
  const hasChapters = options.length > 1;
  const isGeneral = activeKey === 'general';
  const placeholder = isGeneral
    ? hasChapters
      ? 'Ideas sobre el libro entero.\n\nCada capítulo tiene además su propio cuaderno: elígelo arriba o simplemente avanza en la lectura.'
      : 'Tus ideas, resúmenes y esquemas sobre este libro.\n\nConsejo: selecciona un párrafo y pulsa «Citar» para traerlo aquí con su página.'
    : `Notas de «${heading}».\n\nAl pasar al capítulo siguiente empieza un cuaderno nuevo; los anteriores siguen en el desplegable.\n\nConsejo: selecciona un párrafo y pulsa «Citar».`;
  return (
    <div className="notebook">
      {hasChapters && (
        <div className="notebook-head">
          <select
            className="tr-select notebook-pick"
            value={activeKey}
            onChange={(e) => onPick(e.target.value === readingKey ? null : e.target.value)}
            aria-label="Elegir cuaderno"
            title="Cada capítulo tiene su cuaderno; ● = tiene notas"
          >
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.hasContent ? '● ' : ''}
                  {o.label}
                  {o.key === readingKey && !following ? ' (leyendo)' : ''}
                </option>
              ))}
          </select>
          {following ? (
            <span className="notebook-follow muted" title="El cuaderno cambia solo cuando pasas de capítulo">
              Sigue la lectura
            </span>
          ) : (
            <button className="link-btn notebook-follow" onClick={() => onPick(null)} title="Volver al cuaderno del capítulo que estás leyendo">
              Ir al capítulo actual
            </button>
          )}
        </div>
      )}
      <textarea
        ref={area}
        key={activeKey}
        className="notebook-text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck
        lang="es"
        aria-label={isGeneral ? 'Mi cuaderno' : `Mi cuaderno: ${heading}`}
      />
      <footer className="notebook-foot muted">
        <span>
          {words} palabra{words === 1 ? '' : 's'} · {saved ? 'guardado' : 'guardando…'}
        </span>
        <button className="link-btn" onClick={onExport} title="Descarga todos los cuadernos, los subrayados y las notas en un archivo .md">
          Descargar todo (.md)
        </button>
      </footer>
    </div>
  );
});
