import { describe, expect, it } from 'vitest';
import { diaDe, rachaActual, registrarDia, sanear, siguienteHito } from '../src/lib/racha';
import { idiomaDe, trocear } from '../src/lib/voz';
import { leerTest } from '../src/lib/quiz';

describe('racha de lectura (solo días)', () => {
  const vacia = sanear(null);

  it('días seguidos suman; el mismo día no suma dos veces', () => {
    let r = registrarDia(vacia, '2026-12-14');
    r = registrarDia(r, '2026-12-14');
    r = registrarDia(r, '2026-12-15');
    r = registrarDia(r, '2026-12-16');
    expect(r).toEqual({ ultimo: '2026-12-16', dias: 3, mejor: 3 });
  });

  it('saltarse un día la reinicia a 1, pero guarda la mejor', () => {
    let r = registrarDia(registrarDia(vacia, '2026-12-01'), '2026-12-02');
    r = registrarDia(r, '2026-12-05');
    expect(r).toEqual({ ultimo: '2026-12-05', dias: 1, mejor: 2 });
  });

  it('cambia de mes y de año sin problemas', () => {
    expect(registrarDia({ ultimo: '2026-12-31', dias: 9, mejor: 9 }, '2027-01-01').dias).toBe(10);
    expect(registrarDia({ ultimo: '2027-02-28', dias: 4, mejor: 4 }, '2027-03-01').dias).toBe(5);
  });

  it('la racha actual sigue viva si leíste ayer; a los dos días es 0', () => {
    const r = { ultimo: '2026-12-14', dias: 6, mejor: 6 };
    expect(rachaActual(r, '2026-12-14')).toBe(6);
    expect(rachaActual(r, '2026-12-15')).toBe(6);
    expect(rachaActual(r, '2026-12-16')).toBe(0);
  });

  it('datos raros o un reloj hacia atrás no rompen nada', () => {
    expect(sanear({ ultimo: 'ayer', dias: -3, mejor: NaN })).toEqual({ ultimo: null, dias: 0, mejor: 0 });
    expect(sanear({ ultimo: '2026-12-14', dias: 1e12, mejor: 2 })).toEqual({ ultimo: '2026-12-14', dias: 100_000, mejor: 100_000 });
    const r = { ultimo: '2026-12-14', dias: 5, mejor: 5 };
    expect(registrarDia(r, '2026-12-10')).toBe(r);
  });

  it('metas y formato del día', () => {
    expect(siguienteHito(0)).toBe(7);
    expect(siguienteHito(7)).toBe(30);
    expect(siguienteHito(400)).toBeNull();
    expect(diaDe(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('leer en voz alta', () => {
  it('reconoce inglés y español', () => {
    expect(idiomaDe('Interest rates are the price of time and that is why investors look at real returns.')).toBe('en');
    expect(idiomaDe('Los tipos de interés son el precio del tiempo y por eso los inversores miran la rentabilidad.')).toBe('es');
    expect(idiomaDe('')).toBe('en');
  });

  it('trocea por frases sin pasarse del máximo y sin perder texto', () => {
    const t = 'Primera frase corta. Segunda frase. ' + 'palabra '.repeat(80);
    const trozos = trocear(t, 100);
    expect(trozos.every((x) => x.length <= 100)).toBe(true);
    expect(trozos.join(' ').replace(/\s+/g, ' ')).toBe(t.replace(/\s+/g, ' ').trim());
    expect(trocear('   ')).toEqual([]);
  });
});

describe('ponme a prueba', () => {
  const respuesta = `P: ¿Qué son los tipos de interés según el autor?
A) Un impuesto
B) El precio del tiempo
C) Una comisión
D) Un índice bursátil
Correcta: B
Por qué: Lo dice al empezar el capítulo 1 (p. 1).

**P2:** ¿Por qué se miran las rentabilidades reales?
A) Porque son más altas
B) Por la inflación
Correcta: **B**
Por qué: La inflación come el poder de compra.`;

  it('lee las preguntas, las opciones, la correcta y el porqué', () => {
    const t = leerTest(respuesta)!;
    expect(t).toHaveLength(2);
    expect(t[0]).toEqual({ pregunta: '¿Qué son los tipos de interés según el autor?', opciones: ['Un impuesto', 'El precio del tiempo', 'Una comisión', 'Un índice bursátil'], correcta: 1, porque: 'Lo dice al empezar el capítulo 1 (p. 1).' });
    expect(t[1].correcta).toBe(1);
  });

  it('si la IA no sigue el formato, no hay test (se enseña como texto)', () => {
    expect(leerTest('Aquí tienes un resumen del capítulo.')).toBeNull();
    expect(leerTest('P: Sola\nA) x\nB) y\nCorrecta: C')).toBeNull();
  });
});

describe('contador de lectura (racha a medianoche)', () => {
  it('apunta tras un minuto a la vista, una vez por día, y vuelve a contar el día siguiente', async () => {
    const { contadorDeLectura } = await import('../src/lib/racha');
    const contar = contadorDeLectura(60);
    const t = (h: number, m: number, s: number, d = 15) => new Date(2026, 11, d, h, m, s);
    const marcas: boolean[] = [];
    for (let s = 5; s <= 60; s += 5) marcas.push(contar(t(23, 58, s), true, 5));
    expect(marcas.filter(Boolean)).toHaveLength(1);
    expect(marcas.at(-1)).toBe(true);
    // Sigue abierto: el mismo día no vuelve a apuntar.
    expect(contar(t(23, 59, 30), true, 5)).toBe(false);
    // Pasada la medianoche, sin recargar: un minuto más y apunta el día nuevo.
    const manana: boolean[] = [];
    for (let s = 5; s <= 60; s += 5) manana.push(contar(t(0, 5, s, 16), true, 5));
    expect(manana.filter(Boolean)).toHaveLength(1);
  });

  it('con la pestaña oculta no cuenta; pasos raros no rompen nada', async () => {
    const { contadorDeLectura } = await import('../src/lib/racha');
    const contar = contadorDeLectura(60);
    const d = new Date(2026, 11, 15, 10, 0, 0);
    for (let i = 0; i < 30; i++) expect(contar(d, false, 5)).toBe(false);
    expect(contar(d, true, NaN)).toBe(false);
    expect(contar(d, true, -5)).toBe(false);
    expect(contar(d, true, 60)).toBe(true);
  });
});
