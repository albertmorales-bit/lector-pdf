import { describe, expect, it } from 'vitest';
import { chapterKey, chapterList, chapterRange } from '../src/lib/ask';
import { toMarkdown, unirCuadernos } from '../src/lib/annotations';
import { wordBounds } from '../src/lib/textSelection';
import { base64ToBlob, blobToBase64, buildBackup, librosQueCaben, parseBackup } from '../src/lib/backup';
import type { OutlineEntry } from '../src/lib/pdf';

const entry = (title: string, page: number | null, children: OutlineEntry[] = []): OutlineEntry => ({ title, page, fraction: 0, children });

describe('cuaderno por capítulo', () => {
  const outline = [entry('Uno', 0), entry('Dos', 10), entry('Dos bis', 10), entry('Tres', 25)];

  it('lista los capítulos con el mismo criterio que el capítulo actual', () => {
    const list = chapterList(outline, 40);
    expect(list.map((c) => c.from)).toEqual([0, 10, 25]);
    // Dos entradas en la misma página: vale la última, igual que chapterRange
    expect(list[1].title).toBe('Dos bis');
    expect(chapterKey(chapterRange(outline, 12, 40)!)).toBe(chapterKey(list[1]));
  });

  it('sin índice no hay capítulos y las páginas fuera del libro se ignoran', () => {
    expect(chapterList(null, 10)).toEqual([]);
    expect(chapterList(outline, 0)).toEqual([]);
    expect(chapterList([entry('A', 0), entry('B', 5), entry('C', 99)], 10).map((c) => c.from)).toEqual([0, 5]);
  });

  it('la clave cambia de un capítulo a otro', () => {
    const a = chapterKey({ from: 0, to: 9, title: 'Uno' });
    const b = chapterKey({ from: 10, to: 24, title: 'Dos' });
    expect(a).not.toBe(b);
    expect(a).toContain('|');
  });

  it('el Markdown lleva una sección por cuaderno con texto', () => {
    const md = toMarkdown(
      'Libro',
      [
        { heading: 'General del libro', content: 'idea' },
        { heading: 'Dos (desde la p. 11)', content: '  ' },
        { heading: 'Tres (desde la p. 26)', content: 'nota tres' },
      ],
      [],
      [],
    );
    expect(md).toContain('## Mis notas');
    expect(md).toContain('### General del libro\n\nidea');
    expect(md).toContain('### Tres (desde la p. 26)');
    expect(md).not.toContain('Dos (desde');
  });
});

describe('subrayar palabras enteras', () => {
  const t = 'The central bank raised rates';
  it('amplía el principio y el final a mitad de palabra', () => {
    // «ntral ba» → «central bank»
    expect(wordBounds(t, 6, 14)).toEqual([4, 16]);
  });
  it('no toca lo que ya empieza o acaba en un espacio', () => {
    expect(wordBounds(t, 4, 11)).toEqual([4, 11]);
    expect(wordBounds(t, 3, 12)).toEqual([3, 12]);
  });
  it('respeta acentos, apóstrofos y guiones, y no rompe con datos raros', () => {
    expect(wordBounds('la economía well-known', 6, 8)).toEqual([3, 11]);
    expect(wordBounds('la economía well-known', 15, 17)).toEqual([12, 22]);
    expect(wordBounds('', 3, 9)).toEqual([0, 0]);
    expect(wordBounds('abc', NaN, -4)).toEqual([0, 0]);
  });
});

describe('copia de seguridad', () => {
  const book = { id: 'h1', title: 'Libro', fileName: 'l.pdf', size: 10, pageCount: 5, addedAt: 1, lastOpenedAt: 2, position: { page: 2, fraction: 0.5 } };
  const hl = { id: 'a', bookId: 'h1', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }], text: 'x', color: 'menta', createdAt: 1 };

  it('lo que se exporta se vuelve a leer igual', () => {
    const b = buildBackup({ books: [book], files: [], highlights: [hl as never], notes: [], notebooks: [], chapterNotebooks: [], vocab: [] });
    const p = parseBackup(JSON.parse(JSON.stringify(b)));
    expect('error' in p).toBe(false);
    if ('error' in p) return;
    expect(p.data.books[0]).toEqual(book);
    expect(p.data.highlights[0]).toEqual(hl);
    expect(p.skipped).toBe(0);
  });

  it('rechaza archivos que no son copias o de una versión futura', () => {
    expect('error' in parseBackup(null)).toBe(true);
    expect('error' in parseBackup({ app: 'otra', version: 1 })).toBe(true);
    expect('error' in parseBackup({ app: 'lector-pdf', version: 99, books: [book] })).toBe(true);
    expect('error' in parseBackup({ app: 'lector-pdf', version: 1 })).toBe(true);
  });

  it('salta los elementos dañados y corrige los valores raros', () => {
    const p = parseBackup({
      app: 'lector-pdf',
      version: 1,
      books: [book, { id: '', pageCount: 3 }, { id: 'z', pageCount: -1 }, { ...book, id: 'h2', position: { page: 99, fraction: 7 } }],
      highlights: [hl, { ...hl, id: 'b', page: NaN }, { ...hl, id: 'c', rects: [] }, { ...hl, id: 'd', color: 'rosa', rects: [{ x: -1, y: 2, w: 0.5, h: 0.1 }] }],
      notes: [{ id: 'n', bookId: 'h1', page: 0, x: 5, y: -3, w: 'ancho', text: 'hola', color: 'menta' }],
      notebooks: [{ bookId: 'h1', content: 'general' }, { bookId: 'h1' }],
      chapterNotebooks: [{ bookId: 'h1', key: '10|Dos', title: 'Dos', from: 10, content: 'cap' }, { bookId: 'h1', key: '', content: 'x' }],
      files: [{ id: 'h1', data: 'no es base64!!' }],
    });
    expect('error' in p).toBe(false);
    if ('error' in p) return;
    expect(p.data.books.map((b) => b.id)).toEqual(['h1', 'h2']);
    expect(p.data.books[1].position).toBeUndefined();
    expect(p.data.highlights.map((h) => h.id)).toEqual(['a', 'd']);
    expect(p.data.highlights[1]).toMatchObject({ color: 'amarillo', rects: [{ x: 0, y: 1 }] });
    const n = p.data.notes[0];
    expect(n.x).toBeGreaterThanOrEqual(0);
    expect(n.x + n.w).toBeLessThanOrEqual(1);
    expect(n.y).toBe(0);
    expect(p.data.chapterNotebooks[0].id).toBe('h1::10|Dos');
    expect(p.data.files).toEqual([]);
    expect(p.skipped).toBe(7);
  });

  it('el PDF pasa a texto y vuelve sin cambiar ni un byte', async () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    const b64 = await blobToBase64(new Blob([bytes]));
    const back = new Uint8Array(await base64ToBlob(b64, 'application/pdf').arrayBuffer());
    expect(back).toEqual(bytes);
  });
});

describe('restaurar una copia con límite de libros (plan Gratis)', () => {
  const nada = new Set<string>();

  it('sin límite entran todos', () => {
    const r = librosQueCaben(['a', 'b', 'c', 'd', 'e'], nada, 10, null);
    expect([...r.entran]).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.fuera).toEqual([]);
  });

  it('biblioteca vacía y copia con 5 libros: entran los 3 primeros', () => {
    const r = librosQueCaben(['a', 'b', 'c', 'd', 'e'], nada, 0, 3);
    expect([...r.entran]).toEqual(['a', 'b', 'c']);
    expect(r.fuera).toEqual(['d', 'e']);
  });

  it('los que ya están en el navegador entran siempre y no ocupan hueco nuevo', () => {
    const r = librosQueCaben(['a', 'x', 'b', 'c'], new Set(['a', 'b']), 2, 3);
    expect([...r.entran].sort()).toEqual(['a', 'b', 'x']);
    expect(r.fuera).toEqual(['c']);
  });

  it('biblioteca ya llena (o por encima): ningún libro nuevo entra', () => {
    expect(librosQueCaben(['n'], new Set(['a', 'b', 'c']), 3, 3).fuera).toEqual(['n']);
    expect(librosQueCaben(['a', 'n'], new Set(['a', 'b', 'c', 'd']), 4, 3)).toEqual({ entran: new Set(['a']), fuera: ['n'] });
  });

  it('el mismo libro repetido en la copia cuenta una vez', () => {
    const r = librosQueCaben(['a', 'a', 'b', 'b', 'c'], nada, 0, 2);
    expect([...r.entran]).toEqual(['a', 'b']);
    expect(r.fuera).toEqual(['c']);
  });

  it('datos raros: un límite no válido no deja entrar libros nuevos, y un total raro cuenta como 0', () => {
    for (const max of [NaN, -1, Infinity]) expect(librosQueCaben(['n'], nada, 0, max).entran.size).toBe(0);
    expect(librosQueCaben(['a', 'b'], nada, NaN, 1).entran.size).toBe(1);
  });
});

describe('un solo cuaderno por libro (desde el 15-12)', () => {
  it('lo escrito en cuadernos de capítulo pasa al final del general, en orden y con su título', () => {
    const r = unirCuadernos('Idea general.', [
      { title: 'Dos', from: 10, content: 'Nota del dos.' },
      { title: 'Uno', from: 0, content: '  Nota del uno.\n' },
      { title: 'Vacío', from: 5, content: '   ' },
    ]);
    expect(r).toBe('Idea general.\n\n## Uno (desde la p. 1)\n\nNota del uno.\n\n## Dos (desde la p. 11)\n\nNota del dos.\n\n');
  });

  it('sin cuadernos de capítulo con texto, el general no cambia; datos raros no rompen nada', () => {
    expect(unirCuadernos('Hola', [])).toBe('Hola');
    expect(unirCuadernos('', [{ title: null, from: NaN, content: 'x' }, { content: 42 }])).toBe('## Sin título (desde la p. 1)\n\nx\n\n');
  });
});
