import { describe, expect, it } from 'vitest';
import { buildIndex, findMatches, normalizeQuery, snippet, toSourceRange } from '../src/lib/textSearch';
import { fractionFromDestTop } from '../src/lib/pdf-dest';
import { commandFor } from '../src/lib/shortcuts';

describe('búsqueda de texto', () => {
  it('ignora mayúsculas, tildes y ligaduras', () => {
    const idx = buildIndex(['La Política ﬁscal del BCE']);
    expect(findMatches(idx, normalizeQuery('politica'))).toHaveLength(1);
    expect(findMatches(idx, normalizeQuery('FISCAL'))).toHaveLength(1);
  });

  it('encuentra frases que cruzan dos trozos de texto (salto de línea)', () => {
    const items = ['the interest', 'rate rose'];
    const idx = buildIndex(items);
    const [m] = findMatches(idx, normalizeQuery('interest rate'));
    expect(m).toBeDefined();
    const r = toSourceRange(idx, m[0], m[1])!;
    expect(r).toEqual({ startItem: 0, startOffset: 4, endItem: 1, endOffset: 4 });
    expect(items[r.startItem].slice(r.startOffset)).toBe('interest');
    expect(items[r.endItem].slice(0, r.endOffset)).toBe('rate');
  });

  it('colapsa espacios repetidos', () => {
    const idx = buildIndex(['word ', '  ', ' next']);
    expect(findMatches(idx, normalizeQuery('word next'))).toHaveLength(1);
  });

  it('traduce bien posiciones tras caracteres con tilde', () => {
    const items = ['Économie et société'];
    const idx = buildIndex(items);
    const [m] = findMatches(idx, normalizeQuery('societe'));
    const r = toSourceRange(idx, m[0], m[1])!;
    expect(items[0].slice(r.startOffset, r.endOffset)).toBe('société');
  });

  it('respeta el límite de resultados y la consulta vacía', () => {
    const idx = buildIndex(['aa aa aa aa aa']);
    expect(findMatches(idx, 'aa', 3)).toHaveLength(3);
    expect(findMatches(idx, '')).toHaveLength(0);
  });

  it('fragmento de contexto con el texto original', () => {
    const idx = buildIndex(['Una frase larga sobre la Inflación subyacente en España']);
    const [m] = findMatches(idx, normalizeQuery('inflacion'));
    const s = snippet(idx, m[0], m[1], 10);
    expect(s.match).toBe('Inflación');
    expect(s.before.startsWith('…')).toBe(true);
  });

  it('textos vacíos o nulos no rompen nada', () => {
    const idx = buildIndex(['', '', '']);
    expect(idx.text).toBe('');
    expect(toSourceRange(idx, 0, 1)).toBeNull();
  });
});

describe('destinos del índice', () => {
  it('convierte la coordenada del PDF en fracción desde arriba', () => {
    expect(fractionFromDestTop(842, [0, 0, 595, 842])).toBe(0);
    expect(fractionFromDestTop(421, [0, 0, 595, 842])).toBeCloseTo(0.5);
    expect(fractionFromDestTop(null, [0, 0, 595, 842])).toBe(0);
    expect(fractionFromDestTop(5000, [0, 0, 595, 842])).toBe(0);
  });
});

describe('atajos', () => {
  const k = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });
  it('letras simples fuera de un campo de texto', () => {
    expect(commandFor(k('o'), false)).toBe('outline');
    expect(commandFor(k('F'), false)).toBe('focus');
    expect(commandFor(k('?'), false)).toBe('help');
  });
  it('no interfieren al escribir', () => {
    expect(commandFor(k('o'), true)).toBeNull();
    expect(commandFor(k('Escape'), true)).toBe('escape');
  });
  it('Ctrl+F abre la búsqueda y Ctrl+letra desconocida no hace nada', () => {
    expect(commandFor(k('f', { ctrlKey: true }), false)).toBe('search');
    expect(commandFor(k('s', { ctrlKey: true }), false)).toBeNull();
  });
});
