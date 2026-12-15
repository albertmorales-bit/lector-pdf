// «Ponme a prueba»: la IA escribe 5 preguntas tipo test en un formato fijo y aquí se convierten
// en un test interactivo. Si la respuesta no sigue el formato, se enseña como texto normal.

export const QUIZ_Q =
  'Ponme a prueba sobre este texto con 5 preguntas tipo test en español. Usa exactamente este formato para cada una, sin nada antes ni después:\n' +
  'P: (la pregunta)\nA) (opción)\nB) (opción)\nC) (opción)\nD) (opción)\nCorrecta: (letra)\nPor qué: (una frase, con la página si la sabes)\n\n' +
  'Que solo una opción sea correcta y que las preguntas comprueben si he entendido las ideas, no detalles sueltos.';

export interface PreguntaTest {
  pregunta: string;
  opciones: string[];
  correcta: number;
  porque: string;
}

/** Convierte la respuesta de la IA en preguntas. Devuelve null si no hay al menos 2 bien formadas. */
export function leerTest(texto: string): PreguntaTest[] | null {
  const bloques = texto.replace(/\r/g, '').split(/^\s*(?:\*\*)?P(?:regunta)?\s*\d*\s*[:.)](?:\*\*)?\s*/im).slice(1);
  const out: PreguntaTest[] = [];
  for (const b of bloques) {
    const lineas = b.split('\n').map((l) => l.trim()).filter(Boolean);
    const pregunta = lineas[0]?.replace(/\*\*/g, '').trim();
    const opciones: string[] = [];
    let correcta = -1;
    let porque = '';
    for (const l of lineas.slice(1)) {
      const op = /^(?:\*\*)?([A-D])[).:](?:\*\*)?\s*(.+)$/i.exec(l);
      const ok = /^(?:\*\*)?Correcta(?:\*\*)?\s*:\s*(?:\*\*)?\s*([A-D])\b/i.exec(l);
      const pq = /^(?:\*\*)?Por qu[eé](?:\*\*)?\s*:\s*(.+)$/i.exec(l);
      if (ok) correcta = ok[1].toUpperCase().charCodeAt(0) - 65;
      else if (pq) porque = pq[1].replace(/\*\*/g, '').trim();
      else if (op && opciones.length < 4) opciones.push(op[2].replace(/\*\*/g, '').trim());
    }
    if (pregunta && opciones.length >= 2 && correcta >= 0 && correcta < opciones.length) out.push({ pregunta, opciones, correcta, porque });
  }
  return out.length >= 2 ? out.slice(0, 10) : null;
}
