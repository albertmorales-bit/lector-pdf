// Cálculo del zoom: límites, pasos y modos de ajuste (al ancho, página entera, automático).
import { CSS_UNITS } from './layout';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;
/** En modo automático no pasamos de este zoom aunque haya sitio, para que la letra no quede enorme. */
export const AUTO_MAX_ZOOM = 1.5;
/** Margen lateral en px CSS entre el borde del visor y la página. */
export const SIDE_MARGIN = 24;
/** En pantallas estrechas (móvil) el margen se reduce para ganar tamaño de letra. */
export const NARROW_MARGIN = 6;

function marginFor(containerWidth: number): number {
  return containerWidth < 600 ? NARROW_MARGIN : SIDE_MARGIN;
}

export type ZoomMode = 'auto' | 'width' | 'page' | 'custom';

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export function clampZoom(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** Siguiente escalón de zoom hacia arriba (dir = 1) o hacia abajo (dir = -1). */
export function stepZoom(z: number, dir: 1 | -1): number {
  const cur = clampZoom(z);
  if (dir > 0) {
    const next = STEPS.find((s) => s > cur + 1e-3);
    return next ?? MAX_ZOOM;
  }
  for (let i = STEPS.length - 1; i >= 0; i--) {
    if (STEPS[i] < cur - 1e-3) return STEPS[i];
  }
  return MIN_ZOOM;
}

export function fitWidthZoom(pageWidthPt: number, containerWidth: number): number {
  if (!(pageWidthPt > 0) || !(containerWidth > 0)) return 1;
  return clampZoom((containerWidth - marginFor(containerWidth) * 2) / (pageWidthPt * CSS_UNITS));
}

export function fitPageZoom(pageWidthPt: number, pageHeightPt: number, containerWidth: number, containerHeight: number): number {
  if (!(pageHeightPt > 0) || !(containerHeight > 0)) return fitWidthZoom(pageWidthPt, containerWidth);
  const byHeight = (containerHeight - SIDE_MARGIN * 2) / (pageHeightPt * CSS_UNITS);
  return clampZoom(Math.min(fitWidthZoom(pageWidthPt, containerWidth), byHeight));
}

export function resolveZoom(
  mode: ZoomMode,
  customZoom: number,
  page: { width: number; height: number } | undefined,
  container: { width: number; height: number },
): number {
  if (mode === 'custom' || !page) return clampZoom(customZoom);
  if (mode === 'width') return fitWidthZoom(page.width, container.width);
  if (mode === 'page') return fitPageZoom(page.width, page.height, container.width, container.height);
  return Math.min(AUTO_MAX_ZOOM, fitWidthZoom(page.width, container.width));
}

/**
 * Factor de nitidez (píxeles reales por píxel CSS) limitado para que un lienzo
 * no supere `maxPixels`: con zoom muy alto el navegador podría quedarse sin memoria.
 */
export function safeOutputScale(cssWidth: number, cssHeight: number, dpr: number, maxPixels = 16_777_216): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const area = cssWidth * cssHeight;
  if (!(area > 0)) return ratio;
  const limit = Math.sqrt(maxPixels / area);
  return Math.max(0.1, Math.min(ratio, limit));
}
