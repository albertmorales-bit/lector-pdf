import { describe, expect, it } from 'vitest';
import { clampNote, createNote, hitHighlight, mergeLineRects, normalizeRects, toMarkdown, NOTE_MIN_W, FONT_MAX, type Highlight } from '../src/lib/annotations';
import { parseModelOutput } from '../server/traductor';
import { contextAround } from '../src/lib/translate';
import { commandFor } from '../src/lib/shortcuts';

const page = { left: 100, top: 50, width: 600, height: 800 };

describe('subrayados', () => {
  it('pasa los rectángulos de pantalla a posiciones relativas a la página', () => {
    const [r] = normalizeRects([{ left: 160, top: 130, width: 300, height: 16 }], page);
    expect(r.x).toBeCloseTo(0.1);
    expect(r.y).toBeCloseTo(0.1);
    expect(r.w).toBeCloseTo(0.5);
    expect(r.h).toBeCloseTo(0.02);
  });

  it('une los trozos de una misma línea y separa líneas distintas', () => {
    const rects = normalizeRects(
      [
        { left: 160, top: 130, width: 100, height: 16 },
        { left: 262, top: 131, width: 120, height: 15 },
        { left: 160, top: 150, width: 200, height: 16 },
      ],
      page,
    );
    expect(rects).toHaveLength(2);
    expect(rects[0].w).toBeCloseTo((382 - 160) / 600, 3);
  });

  it('descarta rectángulos vacíos, gigantes o fuera de la página', () => {
    const rects = normalizeRects(
      [
        { left: 160, top: 130, width: 0, height: 16 },
        { left: 100, top: 50, width: 600, height: 800 },
        { left: 2000, top: 2000, width: 50, height: 10 },
      ],
      page,
    );
    expect(rects).toEqual([]);
    expect(normalizeRects([{ left: 1, top: 1, width: 5, height: 5 }], { left: 0, top: 0, width: 0, height: 0 })).toEqual([]);
  });

  it('mergeLineRects no une líneas muy separadas', () => {
    const out = mergeLineRects([
      { x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
      { x: 0.6, y: 0.1, w: 0.1, h: 0.02 },
    ]);
    expect(out).toHaveLength(2);
  });

  it('detecta el clic sobre un subrayado', () => {
    const h: Highlight = { id: 'a', bookId: 'b', page: 0, rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.02 }], text: 't', color: 'amarillo', createdAt: 0 };
    expect(hitHighlight([h], 0.2, 0.11)?.id).toBe('a');
    expect(hitHighlight([h], 0.5, 0.11)).toBeNull();
  });
});

describe('notas adhesivas', () => {
  it('se mantienen dentro de la página y con tamaño mínimo', () => {
    const n = clampNote({ x: 0.95, y: -1, w: 0.01, h: 5, fontSize: 999 });
    expect(n.w).toBe(NOTE_MIN_W);
    expect(n.h).toBe(1);
    expect(n.x + n.w).toBeLessThanOrEqual(1);
    expect(n.y).toBe(0);
    expect(n.fontSize).toBe(FONT_MAX);
  });

  it('valores corruptos no rompen nada', () => {
    const n = clampNote({ x: NaN, y: Infinity, w: NaN, h: NaN, fontSize: NaN });
    expect([n.x, n.y, n.w, n.h, n.fontSize].every(Number.isFinite)).toBe(true);
  });

  it('una nota nueva junto al borde derecho cabe en la página', () => {
    const n = createNote('b', 3, 0.99, 0.99);
    expect(n.x + n.w).toBeLessThanOrEqual(1);
    expect(n.y + n.h).toBeLessThanOrEqual(1);
    expect(n.page).toBe(3);
  });
});

describe('exportación a Markdown', () => {
  it('ordena por página e incluye el cuaderno', () => {
    const md = toMarkdown(
      'Libro',
      'Mi idea',
      [{ id: '1', bookId: 'b', page: 4, rects: [{ x: 0, y: 0.5, w: 0.1, h: 0.02 }], text: 'segundo', color: 'menta', createdAt: 0 }],
      [{ ...createNote('b', 1, 0.1, 0.1), text: 'primera\nnota' }],
    );
    expect(md).toContain('# Libro');
    expect(md).toContain('## Mis notas');
    expect(md.indexOf('p. 2 · nota: primera / nota')).toBeLessThan(md.indexOf('p. 5 · menta: «segundo»'));
  });
});

describe('traductor', () => {
  it('separa traducción y notas', () => {
    const r = parseModelOutput('TRADUCCIÓN:\nLos tipos de interés suben.\nNOTAS:\n- «rate hike»: subida de tipos\n- (ninguna)');
    expect(r.translation).toBe('Los tipos de interés suben.');
    expect(r.notes).toEqual(['«rate hike»: subida de tipos']);
  });

  it('si el modelo no sigue el formato, devuelve todo como traducción', () => {
    expect(parseModelOutput('Hola mundo').translation).toBe('Hola mundo');
    expect(parseModelOutput('TRADUCCIÓN:\nHola\nNOTAS:\n- (ninguna)').notes).toEqual([]);
  });

  it('el contexto rodea la selección y no se pasa de largo', () => {
    const page = 'a '.repeat(1000) + 'the key sentence here ' + 'b '.repeat(1000);
    const ctx = contextAround(page, 'the key sentence here', 50);
    expect(ctx).toContain('the key sentence here');
    expect(ctx.length).toBeLessThanOrEqual(50 * 2 + 'the key sentence here'.length + 1);
    expect(contextAround('', 'x')).toBe('');
  });
});

describe('atajos nuevos', () => {
  const k = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false });
  it('herramientas y panel', () => {
    expect(commandFor(k('h'), false)).toBe('highlighter');
    expect(commandFor(k('N'), false)).toBe('note');
    expect(commandFor(k('t'), false)).toBe('translate');
    expect(commandFor(k('\\'), false)).toBe('panel');
    expect(commandFor(k('h'), true)).toBeNull();
  });
});
