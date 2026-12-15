// Cuaderno propio del libro: texto libre que se guarda solo, sin ensuciar el PDF.
// Uno por libro: cada cual lo organiza como quiera.
import { forwardRef, useImperativeHandle, useRef } from 'react';

export interface NotebookHandle {
  focusEnd: () => void;
}

interface Props {
  value: string;
  saved: boolean;
  onChange: (v: string) => void;
  onExport: () => void;
}

export const NotebookPanel = forwardRef<NotebookHandle, Props>(function NotebookPanel(
  { value, saved, onChange, onExport },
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
  return (
    <div className="notebook">
      <textarea
        ref={area}
        className="notebook-text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={'Tus ideas, resúmenes y esquemas sobre este libro, como tú quieras.\n\nConsejo: selecciona un párrafo y pulsa «Citar» para traerlo aquí con su página.'}
        spellCheck
        lang="es"
        aria-label="Mi cuaderno"
      />
      <footer className="notebook-foot muted">
        <span>
          {words} palabra{words === 1 ? '' : 's'} · {saved ? 'guardado' : 'guardando…'}
        </span>
        <button className="link-btn" onClick={onExport} title="Descarga el cuaderno, los subrayados y las notas en un archivo .md">
          Descargar todo (.md)
        </button>
      </footer>
    </div>
  );
});
