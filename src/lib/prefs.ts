// Preferencias globales guardadas en el navegador (tema de lectura).
export type Theme = 'light' | 'sepia' | 'dark';

export const THEMES: Theme[] = ['light', 'sepia', 'dark'];
export const THEME_LABEL: Record<Theme, string> = { light: 'Claro', sepia: 'Papel', dark: 'Oscuro' };

const KEY = 'lector-pdf:theme';

export function loadTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'sepia' || t === 'dark') return t;
  } catch {
    /* almacenamiento bloqueado: tema por defecto */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function saveTheme(t: Theme): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* sin almacenamiento: el tema no se recordará */
  }
}

export function nextTheme(t: Theme): Theme {
  return THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
}
