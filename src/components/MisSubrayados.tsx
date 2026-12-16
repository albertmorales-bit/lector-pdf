// «Mis subrayados»: todo lo que has subrayado en todos tus libros, con buscador y filtro por color.
// Al pulsar uno se abre el libro en esa página.
import { useEffect, useMemo, useState } from 'react';
import { listAllHighlights, type BookRecord } from '../lib/db';
import { COLOR_LABEL, HIGHLIGHT_COLORS, type Highlight, type HighlightColor } from '../lib/annotations';

interface Props {
  books: BookRecord[];
  onAbrir: (bookId: string, pagina: number) => void;
}

const POR_PAGINA = 30;

/** Quita tildes y mayúsculas para que «economia» encuentre «Economía». */
const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function MisSubrayados({ books, onAbrir }: Props) {
  const [todos, setTodos] = useState<Highlight[] | null>(null);
  const [busca, setBusca] = useState('');
  const [color, setColor] = useState<HighlightColor | null>(null);
  const [cuantos, setCuantos] = useState(POR_PAGINA);

  useEffect(() => {
    listAllHighlights()
      .then(setTodos)
      .catch(() => setTodos([]));
  }, []);

  const titulos = useMemo(() => new Map(books.map((b) => [b.id, b.title])), [books]);

  // Un subrayado que cruza de página se guarda en trozos con el mismo texto: se enseña una vez.
  const lista = useMemo(() => {
    if (!todos) return [];
    const vistos = new Set<string>();
    const q = normalizar(busca.trim());
    return todos
      .filter((h) => titulos.has(h.bookId) && typeof h.text === 'string' && h.text.trim())
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .filter((h) => {
        const clave = `${h.bookId}|${h.createdAt}|${h.text}`;
        if (vistos.has(clave)) return false;
        vistos.add(clave);
        return (!color || h.color === color) && (!q || normalizar(h.text).includes(q) || normalizar(titulos.get(h.bookId) ?? '').includes(q));
      });
  }, [todos, busca, color, titulos]);

  if (!todos || todos.length === 0) return null;

  return (
    <section className="lib-subrayados" aria-label="Mis subrayados">
      <h2>
        <span aria-hidden="true">🖍️ </span>Mis subrayados
      </h2>
      <div className="subr-filtros">
        <input
          type="search"
          className="subr-busca"
          placeholder="Busca una frase o un libro"
          aria-label="Buscar en tus subrayados"
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setCuantos(POR_PAGINA);
          }}
        />
        <div className="subr-colores" role="radiogroup" aria-label="Filtrar por color">
          <button className={'chip' + (color === null ? ' is-on' : '')} role="radio" aria-checked={color === null} onClick={() => setColor(null)}>
            Todos
          </button>
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              className={'chip subr-chip' + (color === c ? ' is-on' : '')}
              role="radio"
              aria-checked={color === c}
              onClick={() => {
                setColor(color === c ? null : c);
                setCuantos(POR_PAGINA);
              }}
            >
              <i className={`dot dot--${c}`} aria-hidden="true" /> {COLOR_LABEL[c]}
            </button>
          ))}
        </div>
      </div>

      {lista.length === 0 ? (
        <p className="muted">Ningún subrayado coincide.</p>
      ) : (
        <ul className="subr-lista">
          {lista.slice(0, cuantos).map((h) => (
            <li key={h.id}>
              <button className="subr-item" onClick={() => onAbrir(h.bookId, Math.max(0, Math.floor(h.page) || 0))}>
                <span className={`subr-texto subr-texto--${h.color}`}>{h.text.replace(/\s+/g, ' ').trim()}</span>
                <span className="muted subr-meta">
                  {titulos.get(h.bookId)} · p. {(Math.floor(h.page) || 0) + 1}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {lista.length > cuantos && (
        <button className="link-btn" onClick={() => setCuantos((n) => n + POR_PAGINA)}>
          Ver más ({lista.length - cuantos} más)
        </button>
      )}
    </section>
  );
}
