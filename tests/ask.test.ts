import { describe, expect, it } from 'vitest';
import {
  assembleContext,
  chapterRange,
  costUSD,
  estimateFirstCost,
  formatUSD,
  parseAnswer,
  plainAnswer,
  readNdjson,
  scopeRange,
  type AskEvent,
} from '../src/lib/ask';
import type { OutlineEntry } from '../src/lib/pdf';
import { buildMessages, validateAsk } from '../server/asistente';
import { countWords } from '../server/traductor';
import { translateKind, wordCount, TRANSLATE_MAX_WORDS } from '../src/lib/translate';
import { commandFor } from '../src/lib/shortcuts';

const entry = (title: string, page: number | null, children: OutlineEntry[] = []): OutlineEntry => ({ title, page, fraction: 0, children });

describe('alcance del asistente', () => {
  const outline = [entry('Uno', 0), entry('Dos', 10), entry('Tres', 25)];

  it('encuentra el capítulo de la página actual', () => {
    expect(chapterRange(outline, 12, 40)).toEqual({ from: 10, to: 24, title: 'Dos' });
    expect(chapterRange(outline, 30, 40)).toEqual({ from: 25, to: 39, title: 'Tres' });
  });

  it('si arriba solo está el título del libro, usa el nivel de debajo', () => {
    const o = [entry('Libro', 0, [entry('A', 2), entry('B', 8), entry('C', 15)])];
    expect(chapterRange(o, 9, 20)?.title).toBe('B');
  });

  it('sin índice o antes del primer capítulo no hay capítulo', () => {
    expect(chapterRange(null, 3, 10)).toBeNull();
    expect(chapterRange([entry('X', 5), entry('Y', 6), entry('Z', 7)], 2, 10)).toBeNull();
  });

  it('un capítulo enorme se recorta a 80 páginas', () => {
    const r = chapterRange([entry('A', 0), entry('B', 1), entry('C', 2)], 5, 500);
    expect(r?.to).toBe(2 + 79);
  });

  it('páginas cercanas no se salen del libro y los datos raros no rompen', () => {
    expect(scopeRange('cercanas', 0, 10, null)).toEqual({ from: 0, to: 2 });
    expect(scopeRange('cercanas', 9, 10, null)).toEqual({ from: 7, to: 9 });
    expect(scopeRange('pagina', NaN, 10, null)).toEqual({ from: 0, to: 0 });
    expect(scopeRange('pagina', 99, 10, null)).toEqual({ from: 9, to: 9 });
    expect(scopeRange('libro', 0, 0, null)).toBeNull();
  });

  it('marca las páginas y avisa si no cabe o si no hay texto', () => {
    const a = assembleContext([
      { page: 0, text: 'Hello   world' },
      { page: 1, text: 'Second' },
    ]);
    expect(a.text).toBe('[p. 1]\nHello world\n\n[p. 2]\nSecond');
    expect(a.pages).toBe(2);
    expect(assembleContext([{ page: 0, text: 'x'.repeat(50) }, { page: 1, text: 'y'.repeat(50) }], 80).truncated).toBe(true);
    expect(assembleContext([{ page: 0, text: '  ' }]).empty).toBe(true);
  });
});

describe('coste', () => {
  it('calcula con los precios de cada modo', () => {
    expect(costUSD('rapida', { input: 1_000_000 })).toBeCloseTo(0.1);
    expect(costUSD('fondo', { output: 1_000_000 })).toBeCloseTo(10);
    expect(costUSD('rapida', { cacheRead: 1_000_000 })).toBeCloseTo(0.01);
    expect(costUSD('rapida', { input: NaN, output: -5 })).toBe(0);
  });

  it('un capítulo de 20 páginas en modo rápido cuesta menos de un céntimo', () => {
    expect(estimateFirstCost('rapida', 20 * 2800)).toBeLessThan(0.01);
  });

  it('se muestra en formato español', () => {
    expect(formatUSD(0.0042)).toBe('0,42 céntimos de dólar');
    expect(formatUSD(0.125)).toBe('0,125 $');
    expect(formatUSD(NaN)).toBe('0 $');
  });
});

describe('respuesta', () => {
  it('negritas, listas y páginas que se pueden pulsar', () => {
    const blocks = parseAnswer('La **idea** está en la p. 12.\n\n- Uno (p. 3)\n- Dos\n\nFin en p. 999.', 50);
    expect(blocks).toHaveLength(3);
    const p = blocks[0];
    expect(p.kind).toBe('p');
    if (p.kind === 'p') {
      expect(p.inline.some((x) => x.kind === 'bold' && x.text === 'idea')).toBe(true);
      expect(p.inline.find((x) => x.kind === 'page')).toMatchObject({ page: 11 });
    }
    const ul = blocks[1];
    expect(ul.kind === 'ul' && ul.items.length).toBe(2);
    // Página que no existe en el libro: se queda como texto
    const last = blocks[2];
    expect(last.kind === 'p' && last.inline.every((x) => x.kind === 'text')).toBe(true);
    expect(plainAnswer('**Hola** mundo')).toBe('Hola mundo');
    expect(plainAnswer('rendimientos reales (*real returns*)')).toBe('rendimientos reales (real returns)');
  });

  it('cursiva de los términos en inglés, sin tocar asteriscos sueltos', () => {
    const [b] = parseAnswer('rendimientos (*real returns*) en la p. 3; 2 * 3 = 6', 50);
    expect(b.kind).toBe('p');
    if (b.kind !== 'p') return;
    expect(b.inline.find((x) => x.kind === 'italic')).toEqual({ kind: 'italic', text: 'real returns' });
    expect(b.inline.find((x) => x.kind === 'page')).toMatchObject({ page: 2 });
    expect(b.inline.map((x) => x.text).join('')).toContain('2 * 3 = 6');
  });

  it('lee la respuesta a trozos aunque una línea llegue partida', async () => {
    const enc = new TextEncoder();
    const parts = ['{"t":"Ho', 'la"}\n{"t":" mundo"}\n', 'roto\n{"done":true,"usage":{"input":5}}'];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        parts.forEach((p) => c.enqueue(enc.encode(p)));
        c.close();
      },
    });
    const events: AskEvent[] = [];
    await readNdjson(body, (e) => events.push(e));
    expect(events).toEqual([{ t: 'Hola' }, { t: ' mundo' }, { done: true, usage: { input: 5 } }]);
  });
});

describe('servidor del asistente', () => {
  it('rechaza peticiones sin texto, sin pregunta o enormes', () => {
    expect('error' in validateAsk({ context: '', turns: [{ role: 'user', content: 'hola' }] })).toBe(true);
    expect('error' in validateAsk({ context: 'abc', turns: [] })).toBe(true);
    expect('error' in validateAsk({ context: 'x'.repeat(240_001), turns: [{ role: 'user', content: 'q' }] })).toBe(true);
    expect('error' in validateAsk({ context: 'abc', turns: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] })).toBe(true);
  });

  it('el texto del libro va en el primer mensaje, marcado para la caché', () => {
    const v = validateAsk({
      mode: 'fondo',
      title: 'T',
      context: '[p. 1]\nHello',
      turns: [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
    });
    expect('error' in v).toBe(false);
    if ('error' in v) return;
    expect(v.mode).toBe('fondo');
    const msgs = buildMessages(v);
    expect(msgs).toHaveLength(3);
    const first = msgs[0].content as Array<{ type: string; text: string; cache_control?: unknown }>;
    expect(first[0].text).toContain('<libro>');
    expect(first[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(first[1].text).toBe('q1');
    expect(msgs[2]).toEqual({ role: 'user', content: 'q2' });
  });

  it('un modo desconocido se trata como rápido', () => {
    const v = validateAsk({ mode: 'turbo' as never, context: 'a', turns: [{ role: 'user', content: 'q' }] });
    expect('error' in v ? null : v.mode).toBe('rapida');
  });
});

describe('traductor: palabras y frases', () => {
  it('clasifica por número de palabras', () => {
    expect(translateKind('')).toBe('vacio');
    expect(translateKind('rate hike')).toBe('palabra');
    expect(translateKind('the central bank raised its policy rate')).toBe('frase');
    expect(translateKind('word '.repeat(TRANSLATE_MAX_WORDS + 1))).toBe('largo');
    expect(wordCount('  a  b\nc ')).toBe(3);
    expect(countWords('a b c')).toBe(3);
  });

  it('la tecla A abre el asistente', () => {
    expect(commandFor({ key: 'a', ctrlKey: false, metaKey: false, altKey: false }, false)).toBe('ask');
    expect(commandFor({ key: 'a', ctrlKey: false, metaKey: false, altKey: false }, true)).toBeNull();
  });
});
