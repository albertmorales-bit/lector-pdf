import { describe, expect, it } from 'vitest';
import { BOX_DAYS, cleanWord, dueEntries, dueLabel, newVocabEntry, review, sentenceWith, splitAround, vocabKey, vocabToCsv } from '../src/lib/vocab';
import { parseBackup } from '../src/lib/backup';
import { commandFor } from '../src/lib/shortcuts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe('mi vocabulario', () => {
  it('la misma palabra con otras mayúsculas o signos es la misma', () => {
    expect(vocabKey('  Lockstep, ')).toBe('lockstep');
    expect(vocabKey('“Rate hike”')).toBe('rate hike');
    expect(vocabKey('investor’s')).toBe("investor's");
    expect(cleanWord('(Volatility).')).toBe('Volatility');
    expect(vocabKey('')).toBe('');
  });

  it('guarda la frase del libro donde salió la palabra', () => {
    const ctx = 'Markets are forward-looking. By holding assets whose prices do not move in lockstep, an investor can reduce risk. Bonds zig.';
    const e = newVocabEntry({ word: 'lockstep,', translation: 'sincronía', context: ctx, bookId: 'b', bookTitle: 'Libro', page: 3 }, NOW);
    expect(e.word).toBe('lockstep');
    expect(e.context).toBe('By holding assets whose prices do not move in lockstep, an investor can reduce risk.');
    expect(e.box).toBe(1);
    expect(e.dueAt).toBe(NOW);
    expect(newVocabEntry({ word: 'x', translation: 'y', bookId: 'b', bookTitle: '', page: -2 }).page).toBeNull();
  });

  it('repaso por cajas: si la sabes sube y tarda más; si no, vuelve a la 1', () => {
    expect(review({ box: 1, reviews: 0 }, true, NOW)).toEqual({ box: 2, dueAt: NOW + BOX_DAYS[2] * DAY, reviews: 1 });
    expect(review({ box: 4, reviews: 3 }, true, NOW)).toEqual({ box: 5, dueAt: NOW + 21 * DAY, reviews: 4 });
    expect(review({ box: 5, reviews: 9 }, true, NOW).box).toBe(5);
    expect(review({ box: 4, reviews: 3 }, false, NOW)).toEqual({ box: 1, dueAt: NOW, reviews: 4 });
    expect(review({ box: NaN, reviews: NaN }, true, NOW)).toMatchObject({ box: 2, reviews: 1 });
  });

  it('solo salen las que tocan, las más atrasadas primero', () => {
    const mk = (id: string, dueAt: number) => ({ ...newVocabEntry({ word: id, translation: id, bookId: 'b', bookTitle: '', page: 0 }, NOW), id, dueAt });
    const list = [mk('a', NOW + DAY), mk('b', NOW - 5), mk('c', NOW - 2 * DAY), mk('d', NaN)];
    expect(dueEntries(list, NOW).map((e) => e.id)).toEqual(['d', 'c', 'b']);
    expect(dueLabel(NOW + DAY, NOW)).toBe('mañana');
    expect(dueLabel(NOW + 7 * DAY, NOW)).toBe('en 7 días');
    expect(dueLabel(NOW - 1, NOW)).toBe('para repasar');
  });

  it('resalta la palabra en la frase sin romper si no está', () => {
    expect(splitAround('Prices move in Lockstep now', 'lockstep')).toEqual({ before: 'Prices move in ', match: 'Lockstep', after: ' now' });
    expect(splitAround('Nada', 'otra')).toEqual({ before: 'Nada', match: '', after: '' });
    expect(sentenceWith('', 'x')).toBe('');
  });

  it('el CSV se abre bien en Excel (punto y coma, comillas escapadas)', () => {
    const e = newVocabEntry({ word: 'yield', translation: 'rentabilidad "real"', context: 'The yield fell; prices rose.', bookId: 'b', bookTitle: 'Libro', page: 9 }, NOW);
    const csv = vocabToCsv([e]);
    expect(csv.startsWith('﻿"Palabra";"Traducción"')).toBe(true);
    expect(csv).toContain('"yield";"rentabilidad ""real""";"The yield fell; prices rose.";"Libro";"10"');
  });

  it('la tecla D abre el vocabulario', () => {
    expect(commandFor({ key: 'd', ctrlKey: false, metaKey: false, altKey: false }, false)).toBe('vocab');
  });

  it('la copia de seguridad guarda el vocabulario y arregla datos raros', () => {
    const good = newVocabEntry({ word: 'hedge', translation: 'cobertura', bookId: 'b', bookTitle: 'L', page: 1 }, NOW);
    const p = parseBackup({ app: 'lector-pdf', version: 1, vocab: [good, { ...good, id: 'x2', box: 99, page: 'p', word: 'Spread' }, { id: 'x3', word: '!!', translation: 'a' }, null] });
    expect('error' in p).toBe(false);
    if ('error' in p) return;
    expect(p.data.vocab).toHaveLength(2);
    expect(p.data.vocab[0]).toEqual(good);
    expect(p.data.vocab[1]).toMatchObject({ box: 5, page: null, key: 'spread' });
    expect(p.skipped).toBe(2);
    // Una copia antigua, sin vocabulario, sigue valiendo
    const old = parseBackup({ app: 'lector-pdf', version: 1, notebooks: [{ bookId: 'b', content: 'x' }] });
    expect('error' in old ? null : old.data.vocab).toEqual([]);
  });
});
