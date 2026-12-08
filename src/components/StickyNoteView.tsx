// Nota adhesiva sobre la página: se mueve arrastrando la barra superior, se redimensiona
// desde la esquina, cambia de color y de tamaño de letra, y se pliega en un punto de color.
import { memo, useEffect, useRef } from 'react';
import { clampNote, COLOR_LABEL, FONT_MAX, FONT_MIN, NOTE_COLORS, type StickyNote } from '../lib/annotations';
import { Icon } from './Icon';

interface Props {
  note: StickyNote;
  autoFocus: boolean;
  onChange: (id: string, patch: Partial<StickyNote>) => void;
  onDelete: (id: string) => void;
}

type DragKind = 'move' | 'resize';

function StickyNoteViewImpl({ note, autoFocus, onChange, onDelete }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus && !note.collapsed) area.current?.focus();
  }, [autoFocus, note.collapsed]);

  const startDrag = (kind: DragKind) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const page = root.current?.closest('.page') as HTMLElement | null;
    if (!page) return;
    e.preventDefault();
    e.stopPropagation();
    const box = page.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, note: { ...note } };
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / box.width;
      const dy = (ev.clientY - start.y) / box.height;
      const next =
        kind === 'move'
          ? clampNote({ ...start.note, x: start.note.x + dx, y: start.note.y + dy })
          : clampNote({ ...start.note, w: start.note.w + dx, h: start.note.h + dy });
      onChange(note.id, kind === 'move' ? { x: next.x, y: next.y } : { w: next.w, h: next.h });
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const font = (d: number) => onChange(note.id, { fontSize: Math.min(FONT_MAX, Math.max(FONT_MIN, note.fontSize + d)) });

  if (note.collapsed) {
    return (
      <button
        ref={root as unknown as React.RefObject<HTMLButtonElement>}
        className={`note-pin note--${note.color}`}
        style={{ left: `${note.x * 100}%`, top: `${note.y * 100}%` }}
        onPointerDown={stop}
        onMouseUp={stop}
        onClick={(e) => {
          e.stopPropagation();
          onChange(note.id, { collapsed: false });
        }}
        title={note.text ? note.text.slice(0, 120) : 'Nota vacía'}
        aria-label="Desplegar nota"
      >
        <Icon name="note" size={14} />
      </button>
    );
  }

  return (
    <div
      ref={root}
      className={`note note--${note.color}`}
      style={{
        left: `${note.x * 100}%`,
        top: `${note.y * 100}%`,
        width: `${note.w * 100}%`,
        height: `${note.h * 100}%`,
      }}
      onPointerDown={stop}
      onMouseUp={stop}
      onKeyDown={stop}
    >
      <div className="note-bar" onPointerDown={startDrag('move')} title="Arrastra para mover">
        <span className="note-grip" aria-hidden="true" />
        <div className="note-tools" onPointerDown={stop}>
          {NOTE_COLORS.map((c) => (
            <button
              key={c}
              className={`swatch swatch--${c}` + (c === note.color ? ' is-on' : '')}
              onClick={() => onChange(note.id, { color: c })}
              aria-label={COLOR_LABEL[c]}
              title={COLOR_LABEL[c]}
            />
          ))}
          <span className="note-sep" />
          <button className="note-btn" onClick={() => font(-1)} aria-label="Letra más pequeña" title="Letra más pequeña">
            A−
          </button>
          <button className="note-btn" onClick={() => font(1)} aria-label="Letra más grande" title="Letra más grande">
            A+
          </button>
          <button className="note-btn" onClick={() => onChange(note.id, { collapsed: true })} aria-label="Plegar nota" title="Plegar">
            <Icon name="minus" size={13} />
          </button>
          <button
            className="note-btn"
            onClick={() => {
              if (!note.text.trim() || window.confirm('¿Borrar esta nota?')) onDelete(note.id);
            }}
            aria-label="Borrar nota"
            title="Borrar"
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
      </div>
      <textarea
        ref={area}
        className="note-text"
        value={note.text}
        placeholder="Escribe tu nota…"
        spellCheck
        lang="es"
        style={{ fontSize: `calc(var(--total-scale-factor) * ${note.fontSize}px)` }}
        onChange={(e) => onChange(note.id, { text: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') (e.target as HTMLElement).blur();
        }}
        aria-label="Texto de la nota"
      />
      <span className="note-resize" onPointerDown={startDrag('resize')} title="Arrastra para cambiar el tamaño" aria-hidden="true" />
    </div>
  );
}

export const StickyNoteView = memo(StickyNoteViewImpl);
