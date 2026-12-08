// Utilidad pura para los destinos del índice (separada para poder probarla sin navegador).

/** Fracción vertical (0 = arriba) a partir de la coordenada «top» de un destino PDF. */
export function fractionFromDestTop(top: unknown, view: number[]): number {
  if (typeof top !== 'number' || !Number.isFinite(top) || view.length < 4) return 0;
  const y1 = Math.min(view[1], view[3]);
  const y2 = Math.max(view[1], view[3]);
  const h = y2 - y1;
  if (!(h > 0)) return 0;
  return Math.min(1, Math.max(0, (y2 - top) / h));
}
