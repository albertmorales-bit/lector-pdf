import { describe, expect, it } from 'vitest';
import {
  computeLayout,
  CSS_UNITS,
  PAD_TOP,
  PAGE_GAP,
  pageAt,
  positionFromScroll,
  scrollFromPosition,
  visibleRange,
} from '../src/lib/layout';

const A4 = { width: 595, height: 842 };

describe('computeLayout', () => {
  it('coloca las páginas una debajo de otra con hueco', () => {
    const l = computeLayout([A4, A4, A4], 1);
    const h = Math.floor(842 * CSS_UNITS);
    expect(l.tops).toEqual([PAD_TOP, PAD_TOP + h + PAGE_GAP, PAD_TOP + 2 * (h + PAGE_GAP)]);
    expect(l.heights).toEqual([h, h, h]);
    expect(l.maxWidth).toBe(Math.floor(595 * CSS_UNITS));
  });

  it('no se rompe con tamaños raros ni zoom inválido', () => {
    const l = computeLayout([{ width: NaN, height: -3 }, { width: 0, height: Infinity }], NaN);
    expect(l.heights.every((h) => Number.isFinite(h) && h > 0)).toBe(true);
    expect(Number.isFinite(l.total)).toBe(true);
  });

  it('documento vacío', () => {
    const l = computeLayout([], 1);
    expect(l.tops).toEqual([]);
    expect(l.total).toBeGreaterThan(0);
    expect(visibleRange(l, 0, 800)).toEqual([0, -1]);
  });
});

describe('pageAt y visibleRange', () => {
  const l = computeLayout(Array.from({ length: 100 }, () => A4), 1);

  it('encuentra la página de cada coordenada', () => {
    expect(pageAt(l, -50)).toBe(0);
    expect(pageAt(l, l.tops[42] + 5)).toBe(42);
    expect(pageAt(l, l.tops[42] - 1)).toBe(41); // el hueco cuenta para la anterior
    expect(pageAt(l, 1e9)).toBe(99);
  });

  it('monta solo las visibles más dos de margen', () => {
    const [a, b] = visibleRange(l, l.tops[50] + 10, 900, 2);
    expect(a).toBe(48);
    expect(b).toBeLessThanOrEqual(53);
    expect(b - a).toBeLessThan(8);
  });
});

describe('posición de lectura', () => {
  it('ida y vuelta: la misma posición sobrevive a un cambio de zoom', () => {
    const sizes = Array.from({ length: 30 }, () => A4);
    const l1 = computeLayout(sizes, 1);
    const pos = positionFromScroll(l1, l1.tops[12] + l1.heights[12] * 0.4);
    expect(pos.page).toBe(12);
    expect(pos.fraction).toBeCloseTo(0.4, 2);

    const l2 = computeLayout(sizes, 2.5);
    const y = scrollFromPosition(l2, pos);
    const back = positionFromScroll(l2, y);
    expect(back.page).toBe(12);
    expect(back.fraction).toBeCloseTo(0.4, 2);
  });

  it('recorta posiciones fuera de rango o corruptas', () => {
    const l = computeLayout([A4, A4], 1);
    expect(scrollFromPosition(l, { page: 99, fraction: 2 })).toBe(Math.round(l.tops[1] + l.heights[1]));
    expect(scrollFromPosition(l, { page: NaN, fraction: NaN })).toBe(scrollFromPosition(l, { page: 0, fraction: 0 }));
    expect(scrollFromPosition(l, { page: -5, fraction: 0 })).toBeGreaterThanOrEqual(0);
  });
});
