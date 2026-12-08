// Panel del índice del libro (capítulos y secciones), plegable por niveles.
import { useState } from 'react';
import type { OutlineEntry } from '../lib/pdf';
import { Icon } from './Icon';

interface Props {
  entries: OutlineEntry[] | null;
  currentPage: number;
  onGo: (page: number, fraction: number) => void;
  onClose: () => void;
}

function Item({ entry, depth, currentPage, onGo }: { entry: OutlineEntry; depth: number; currentPage: number; onGo: Props['onGo'] }) {
  const [open, setOpen] = useState(depth === 0 && entry.children.length > 0 && entry.children.length < 12);
  const has = entry.children.length > 0;
  return (
    <li>
      <div className={'toc-row' + (entry.page === currentPage ? ' is-current' : '')} style={{ paddingLeft: 8 + depth * 14 }}>
        {has ? (
          <button className="toc-toggle" aria-label={open ? 'Plegar' : 'Desplegar'} aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className={'toc-chevron' + (open ? ' is-open' : '')}>
              <Icon name="chevron" size={14} />
            </span>
          </button>
        ) : (
          <span className="toc-toggle-spacer" />
        )}
        <button className="toc-link" disabled={entry.page === null} onClick={() => entry.page !== null && onGo(entry.page, entry.fraction)}>
          <span className="toc-title">{entry.title}</span>
          {entry.page !== null && <span className="toc-page">{entry.page + 1}</span>}
        </button>
      </div>
      {has && open && (
        <ul>
          {entry.children.map((c, i) => (
            <Item key={i} entry={c} depth={depth + 1} currentPage={currentPage} onGo={onGo} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function OutlinePanel({ entries, currentPage, onGo, onClose }: Props) {
  return (
    <aside className="side-panel side-left" aria-label="Índice">
      <header className="side-head">
        <h2>Índice</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Cerrar índice" title="Cerrar (Esc)">
          <Icon name="close" />
        </button>
      </header>
      <div className="side-body">
        {entries === null && <p className="muted">Cargando…</p>}
        {entries !== null && entries.length === 0 && (
          <p className="muted">Este PDF no trae índice. Usa la búsqueda (/) o «Ir a página» (G).</p>
        )}
        {entries !== null && entries.length > 0 && (
          <ul className="toc">
            {entries.map((e, i) => (
              <Item key={i} entry={e} depth={0} currentPage={currentPage} onGo={onGo} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
