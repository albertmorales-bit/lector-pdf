// Atajos de teclado: una letra por herramienta, sin modificadores, y nunca mientras escribes.

export type Command =
  | 'search'
  | 'outline'
  | 'focus'
  | 'theme'
  | 'zoomIn'
  | 'zoomOut'
  | 'fitAuto'
  | 'fitWidth'
  | 'fitPage'
  | 'goto'
  | 'nextPage'
  | 'prevPage'
  | 'help'
  | 'cursor'
  | 'highlighter'
  | 'eraser'
  | 'note'
  | 'translate'
  | 'notebook'
  | 'vocab'
  | 'panel'
  | 'ask'
  | 'escape';

export const SHORTCUT_HELP: Array<{ keys: string[]; label: string }> = [
  { keys: ['V'], label: 'Cursor (seleccionar texto)' },
  { keys: ['H'], label: 'Subrayador: lo que selecciones se subraya' },
  { keys: ['E'], label: 'Goma: pulsa y pasa por encima de un subrayado para borrarlo' },
  { keys: ['N'], label: 'Nota adhesiva: haz clic donde quieras ponerla' },
  { keys: ['T'], label: 'Traductor' },
  { keys: ['A'], label: 'Preguntar a la IA sobre el texto' },
  { keys: ['Doble clic'], label: 'Traducir una palabra al momento' },
  { keys: ['C'], label: 'Mi cuaderno de notas' },
  { keys: ['Clic en un subrayado'], label: 'Cambiarle el color o quitarlo' },
  { keys: ['D'], label: 'Mi vocabulario (palabras guardadas y repaso)' },
  { keys: ['\\'], label: 'Abrir o cerrar el panel lateral' },
  { keys: ['J', 'K'], label: 'Página siguiente / anterior' },
  { keys: ['G'], label: 'Ir a una página' },
  { keys: ['/', 'Ctrl F'], label: 'Buscar en el libro' },
  { keys: ['O'], label: 'Índice' },
  { keys: ['+', '−'], label: 'Más / menos zoom' },
  { keys: ['0'], label: 'Zoom automático' },
  { keys: ['W'], label: 'Ajustar al ancho' },
  { keys: ['P'], label: 'Página entera' },
  { keys: ['M'], label: 'Cambiar tema (claro, papel, oscuro)' },
  { keys: ['F'], label: 'Modo enfoque' },
  { keys: ['?'], label: 'Esta ayuda' },
  { keys: ['Esc'], label: 'Cerrar paneles / salir del enfoque' },
];

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

/** Traduce una pulsación a una orden, o null si no es un atajo. */
export function commandFor(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>, typing: boolean): Command | null {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') return 'escape';
  if (mod && !e.altKey) {
    if (e.key === 'f' || e.key === 'F') return 'search';
    if (e.key === '+' || e.key === '=') return 'zoomIn';
    if (e.key === '-') return 'zoomOut';
    if (e.key === '0') return 'fitAuto';
    return null;
  }
  if (typing || e.altKey) return null;
  switch (e.key) {
    case '/':
      return 'search';
    case 'o':
    case 'O':
      return 'outline';
    case 'f':
    case 'F':
      return 'focus';
    case 'm':
    case 'M':
      return 'theme';
    case '+':
    case '=':
      return 'zoomIn';
    case '-':
      return 'zoomOut';
    case '0':
      return 'fitAuto';
    case 'w':
    case 'W':
      return 'fitWidth';
    case 'p':
    case 'P':
      return 'fitPage';
    case 'g':
    case 'G':
      return 'goto';
    case 'j':
    case 'J':
      return 'nextPage';
    case 'k':
    case 'K':
      return 'prevPage';
    case '?':
      return 'help';
    case 'v':
    case 'V':
      return 'cursor';
    case 'h':
    case 'H':
      return 'highlighter';
    case 'e':
    case 'E':
      return 'eraser';
    case 'n':
    case 'N':
      return 'note';
    case 't':
    case 'T':
      return 'translate';
    case 'c':
    case 'C':
      return 'notebook';
    case 'd':
    case 'D':
      return 'vocab';
    case '\\':
      return 'panel';
    case 'a':
    case 'A':
      return 'ask';
    default:
      return null;
  }
}
