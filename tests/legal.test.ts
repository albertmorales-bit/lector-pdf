// Las condiciones publicadas deben decir los mismos precios y cupos que server/planes.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLANES } from '../server/planes';

const html = readFileSync(join(import.meta.dirname, '..', 'public', 'condiciones.html'), 'utf8');
const euros = (cent: number) => `${(cent / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

describe('condiciones.html al día con los planes', () => {
  it('precios al mes, al año y su equivalente mensual', () => {
    for (const id of ['plus', 'pro'] as const) {
      const p = PLANES[id];
      expect(html).toContain(`${euros(p.precioMesCent!)} al mes`);
      expect(html).toContain(`${euros(p.precioAnualCent!)} al año (${euros(Math.round(p.precioAnualCent! / 12))} al mes)`);
    }
  });

  it('cupos de cada plan', () => {
    const fila = (nombre: string, clave: 'preguntar-rapida' | 'preguntar-fondo' | 'traducir') => {
      const celdas = (['gratis', 'plus', 'pro'] as const).map((id) => {
        const n = PLANES[id].limites[clave];
        return `<td>${n === 0 ? '—' : n.toLocaleString('es-ES', { useGrouping: 'always' })}</td>`;
      });
      return `<tr><td>${nombre}</td>${celdas.join('')}</tr>`;
    };
    expect(html).toContain(fila('Preguntas rápidas', 'preguntar-rapida'));
    expect(html).toContain(fila('Preguntas a fondo', 'preguntar-fondo'));
    expect(html).toContain(fila('Traducciones con IA', 'traducir'));
    const libros = (['gratis', 'plus', 'pro'] as const).map((id) => `<td>${PLANES[id].maxLibros ?? 'Sin límite'}</td>`).join('');
    expect(html).toContain(`<tr><td>Libros en la biblioteca</td>${libros}</tr>`);
  });
});
