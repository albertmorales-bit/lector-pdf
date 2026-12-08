// Chuleta de atajos de teclado (tecla ?).
import { useEffect, useRef } from 'react';
import { SHORTCUT_HELP } from '../lib/shortcuts';

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="help-dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label="Atajos de teclado">
      <h2>Atajos de teclado</h2>
      <dl>
        {SHORTCUT_HELP.map((s) => (
          <div key={s.label} className="help-row">
            <dt>
              {s.keys.map((k, i) => (
                <span key={k}>
                  {i > 0 && <span className="muted"> · </span>}
                  <kbd>{k}</kbd>
                </span>
              ))}
            </dt>
            <dd>{s.label}</dd>
          </div>
        ))}
      </dl>
      <p className="muted help-foot">Ctrl + rueda del ratón (o pellizcar en el panel táctil) también cambia el zoom.</p>
      <form method="dialog">
        <button className="btn">Cerrar</button>
      </form>
    </dialog>
  );
}
