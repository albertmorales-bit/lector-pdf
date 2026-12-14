// El plan elegido antes de entrar debe sobrevivir a que el enlace del correo se abra en otra
// pestaña (por eso va en localStorage), pero no para siempre ni con datos raros.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarPlanElegido, tomarPlanElegido } from '../src/lib/cuenta';

const CLAVE = 'lector-pdf:plan-elegido';

beforeEach(() => {
  const datos = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, String(v)),
    removeItem: (k: string) => void datos.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('plan elegido antes de entrar', () => {
  const t = Date.parse('2026-12-14T10:00:00Z');

  it('se recupera una vez y después se borra', () => {
    guardarPlanElegido('plus', 'mes', t);
    expect(tomarPlanElegido(t + 5 * 60_000)).toEqual({ plan: 'plus', periodo: 'mes' });
    expect(tomarPlanElegido(t + 5 * 60_000)).toBeNull();
  });

  it('caduca a los 30 minutos', () => {
    guardarPlanElegido('pro', 'anual', t);
    expect(tomarPlanElegido(t + 30 * 60_000)).toBeNull();
  });

  it('datos raros o fechas del futuro: nada', () => {
    for (const v of ['basura', '{"plan":"oro","periodo":"mes","t":1}', JSON.stringify({ plan: 'plus', periodo: 'semana', t }), JSON.stringify({ plan: 'plus', periodo: 'mes' })]) {
      localStorage.setItem(CLAVE, v);
      expect(tomarPlanElegido(t)).toBeNull();
    }
    guardarPlanElegido('plus', 'mes', t + 60_000);
    expect(tomarPlanElegido(t)).toBeNull();
  });

  it('sin almacenamiento no rompe nada', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => guardarPlanElegido('plus', 'mes')).not.toThrow();
    expect(tomarPlanElegido()).toBeNull();
  });
});
