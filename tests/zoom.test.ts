import { describe, expect, it } from 'vitest';
import { CSS_UNITS } from '../src/lib/layout';
import { AUTO_MAX_ZOOM, clampZoom, fitPageZoom, fitWidthZoom, MAX_ZOOM, MIN_ZOOM, resolveZoom, safeOutputScale, SIDE_MARGIN, stepZoom } from '../src/lib/zoom';

describe('zoom', () => {
  it('clampZoom recorta y repara valores raros', () => {
    expect(clampZoom(NaN)).toBe(1);
    expect(clampZoom(-2)).toBe(1);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
  });

  it('stepZoom sube y baja por escalones y respeta los límites', () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.03, 1)).toBe(1.1);
    expect(stepZoom(1.03, -1)).toBe(1);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });

  it('ajustar al ancho deja el margen lateral', () => {
    const z = fitWidthZoom(600, 1000);
    expect(600 * CSS_UNITS * z).toBeCloseTo(1000 - 2 * SIDE_MARGIN, 5);
  });

  it('página entera cabe a lo alto y a lo ancho', () => {
    const z = fitPageZoom(600, 800, 2000, 700);
    expect(800 * CSS_UNITS * z).toBeLessThanOrEqual(700 - 2 * SIDE_MARGIN + 1e-6);
  });

  it('automático no pasa del máximo aunque sobre pantalla', () => {
    expect(resolveZoom('auto', 1, { width: 400, height: 600 }, { width: 3000, height: 1000 })).toBe(AUTO_MAX_ZOOM);
    expect(resolveZoom('custom', 2, { width: 400, height: 600 }, { width: 3000, height: 1000 })).toBe(2);
    expect(resolveZoom('width', 1, undefined, { width: 0, height: 0 })).toBe(1);
  });

  it('safeOutputScale limita los píxeles del lienzo', () => {
    expect(safeOutputScale(800, 1000, 2)).toBe(2);
    const s = safeOutputScale(4000, 5000, 2, 16_777_216);
    expect(4000 * s * 5000 * s).toBeLessThanOrEqual(16_777_216 + 1);
    expect(safeOutputScale(100, 100, NaN)).toBe(1);
  });
});
