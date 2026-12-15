// Iconos de trazo fino (SVG propio, sin librerías).
const PATHS: Record<string, string> = {
  back: 'M15 6l-6 6 6 6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  outline: 'M4 6h16M8 12h12M8 18h12M4 12h.01M4 18h.01',
  theme: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z',
  focus: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01',
  close: 'M6 6l12 12M18 6L6 18',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  chevron: 'M9 6l6 6-6 6',
  open: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3',
  fit: 'M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3',
  cursor: 'M6 4l12 7-5.5 1.5L10 18z',
  highlighter: 'M4 20h7M14.5 4.5l5 5-8 8H6.5v-5z',
  eraser: 'M9 20h11M4.6 14.6l9-9a2 2 0 0 1 2.8 0l2 2a2 2 0 0 1 0 2.8L10 19H8.4l-3.8-3.8a2 2 0 0 1 0-2.8zM8.5 10.5l5 5',
  note: 'M5 4h14v10l-6 6H5zM13 20v-6h6',
  translate: 'M4 6h9M8.5 4v2c0 4-2 7-4.5 8.5M6 10c1.5 2.5 3.5 4 6 4.5M13 20l3.5-8 3.5 8M14.2 17.5h4.6',
  quote: 'M7 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6',
  notebook: 'M6 4h12v16H6zM9 8h6M9 12h6M9 16h3',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  panel: 'M4 5h16v14H4zM15 5v14',
  sparkle: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18.5 15l.8 2 2 .8-2 .7-.8 2-.7-2-2-.7 2-.8z',
  send: 'M5 12l14-7-5 15-2.5-5.5zM11.5 14.5L19 5',
  stop: 'M7 7h10v10H7z',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  speaker: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
  vocab: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6',
};

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
