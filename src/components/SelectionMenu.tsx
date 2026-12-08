// Menú flotante que aparece al seleccionar texto (o al hacer clic en un subrayado):
// colores de subrayado, traducir, preguntar a la IA, nota y citar en el cuaderno.
import { useLayoutEffect, useRef, useState } from 'react';
import { COLOR_LABEL, HIGHLIGHT_COLORS, type HighlightColor } from '../lib/annotations';
import { Icon } from './Icon';

interface Props {
  /** Punto de anclaje en pantalla (centro superior de la selección). */
  x: number;
  y: number;
  /** Color actual si es un subrayado ya existente. */
  current?: HighlightColor;
  onColor: (c: HighlightColor) => void;
  onNote: () => void;
  onTranslate: () => void;
  onAsk: () => void;
  onQuote: () => void;
  onDelete?: () => void;
}

export function SelectionMenu({ x, y, current, onColor, onNote, onTranslate, onAsk, onQuote, onDelete }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, below: false });

  // Que no se salga de la ventana: si no cabe encima, va debajo.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(window.innerWidth - w / 2 - 8, Math.max(w / 2 + 8, x));
    const below = y - h - 12 < 60;
    setPos({ left, top: below ? y + 28 : y - h - 10, below });
  }, [x, y]);

  const keep = (e: React.SyntheticEvent) => {
    e.preventDefault(); // no perder la selección al pulsar
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      className={'sel-menu' + (pos.below ? ' is-below' : '')}
      style={{ left: pos.left, top: pos.top }}
      role="toolbar"
      aria-label="Acciones sobre la selección"
      onMouseDown={keep}
      onMouseUp={(e) => e.stopPropagation()}
    >
      <div className="sel-colors">
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch swatch--${c}` + (c === current ? ' is-on' : '')}
            onClick={() => onColor(c)}
            aria-label={`Subrayar en ${COLOR_LABEL[c].toLowerCase()}`}
            title={`Subrayar en ${COLOR_LABEL[c].toLowerCase()}`}
          />
        ))}
      </div>
      <span className="sel-sep" />
      <button className="sel-btn" onClick={onTranslate} title="Traducir al español (T)">
        <Icon name="translate" size={16} /> Traducir
      </button>
      <button className="sel-btn" onClick={onAsk} title="Preguntar a la IA sobre este texto (A)">
        <Icon name="sparkle" size={16} /> Preguntar
      </button>
      <button className="sel-btn" onClick={onNote} title="Añadir una nota junto a este texto">
        <Icon name="note" size={16} /> Nota
      </button>
      <button className="sel-btn" onClick={onQuote} title="Copiar como cita en mi cuaderno">
        <Icon name="quote" size={16} /> Citar
      </button>
      {onDelete && (
        <>
          <span className="sel-sep" />
          <button className="sel-btn is-danger" onClick={onDelete} title="Quitar el subrayado">
            <Icon name="trash" size={16} /> Quitar
          </button>
        </>
      )}
    </div>
  );
}
