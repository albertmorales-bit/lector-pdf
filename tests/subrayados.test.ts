import { describe, expect, it } from 'vitest';
import { highlightsOverlapping } from '../src/lib/annotations';
import { commandFor, SHORTCUT_HELP } from '../src/lib/shortcuts';
import type { Highlight } from '../src/lib/annotations';

const hl = (id: string, x: number, y: number, w: number, h = 0.02) =>
  ({ id, bookId: 'b', page: 0, color: 'amarillo', text: id, rects: [{ x, y, w, h }], createdAt: 0 }) as unknown as Highlight;

describe('quitar subrayados', () => {
  const list = [hl('a', 0.1, 0.2, 0.3), hl('b', 0.1, 0.5, 0.3)];

  it('una selección encima de un subrayado lo encuentra', () => {
    expect(highlightsOverlapping(list, [{ x: 0.2, y: 0.2, w: 0.05, h: 0.02 }]).map((h) => h.id)).toEqual(['a']);
  });

  it('una selección que abarca dos subrayados encuentra los dos', () => {
    expect(highlightsOverlapping(list, [{ x: 0, y: 0.15, w: 0.9, h: 0.4 }]).map((h) => h.id)).toEqual(['a', 'b']);
  });

  it('la línea de al lado o un roce mínimo no cuentan', () => {
    expect(highlightsOverlapping(list, [{ x: 0.1, y: 0.225, w: 0.3, h: 0.02 }])).toEqual([]);
    expect(highlightsOverlapping(list, [{ x: 0.399, y: 0.2, w: 0.2, h: 0.02 }])).toEqual([]);
    expect(highlightsOverlapping([], [{ x: 0, y: 0, w: 1, h: 1 }])).toEqual([]);
  });

  it('la tecla E activa la goma', () => {
    expect(commandFor({ key: 'e', ctrlKey: false, metaKey: false, altKey: false }, false)).toBe('eraser');
    expect(commandFor({ key: 'E', ctrlKey: false, metaKey: false, altKey: false }, false)).toBe('eraser');
    // Escribiendo en un campo, la E es una letra, no la goma
    expect(commandFor({ key: 'e', ctrlKey: false, metaKey: false, altKey: false }, true)).toBeNull();
  });

  it('ya no hay atajo L ni panel de marcas', () => {
    expect(commandFor({ key: 'l', ctrlKey: false, metaKey: false, altKey: false }, false)).toBeNull();
    expect(SHORTCUT_HELP.some((s) => s.keys.includes('L'))).toBe(false);
  });
});
