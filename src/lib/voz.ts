// Leer en voz alta con la voz del propio navegador (speechSynthesis): gratis y sin IA.
// El texto se trocea en frases porque algunos navegadores cortan las locuciones largas.

const PALABRAS_EN = new Set(['the', 'and', 'of', 'to', 'is', 'that', 'in', 'it', 'for', 'with', 'are', 'was', 'this', 'but', 'by', 'not', 'on', 'be', 'as', 'have']);
const PALABRAS_ES = new Set(['el', 'la', 'de', 'que', 'y', 'en', 'los', 'las', 'un', 'una', 'por', 'con', 'para', 'es', 'del', 'se', 'no', 'lo', 'al', 'como']);

/** Idioma probable de un texto ('en' o 'es'), contando palabras muy frecuentes. Por defecto, inglés. */
export function idiomaDe(texto: string): 'en' | 'es' {
  let en = 0;
  let es = 0;
  for (const w of texto.toLowerCase().match(/[a-záéíóúñü]+/g)?.slice(0, 400) ?? []) {
    if (PALABRAS_EN.has(w)) en++;
    if (PALABRAS_ES.has(w)) es++;
  }
  return es > en ? 'es' : 'en';
}

/** Parte un texto en trozos de como mucho `max` caracteres, cortando por frases (o por espacios si una frase es enorme). */
export function trocear(texto: string, max = 220): string[] {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (!limpio) return [];
  const frases = limpio.match(/[^.!?;:]+[.!?;:]*\s*/g) ?? [limpio];
  const trozos: string[] = [];
  let actual = '';
  const meter = (t: string) => {
    if ((actual + t).length > max && actual) {
      trozos.push(actual.trim());
      actual = '';
    }
    actual += t;
  };
  for (const f of frases) {
    if (f.length <= max) meter(f);
    else for (const pal of f.split(/(?<=\s)/)) meter(pal);
  }
  if (actual.trim()) trozos.push(actual.trim());
  return trozos;
}

export const vozDisponible = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

function vozPara(lang: string): SpeechSynthesisVoice | undefined {
  const voces = window.speechSynthesis.getVoices();
  return voces.find((v) => v.lang.toLowerCase().startsWith(lang) && /natural|google|online/i.test(v.name)) ?? voces.find((v) => v.lang.toLowerCase().startsWith(lang));
}

let turno = 0;

/** Lee un texto en voz alta. Devuelve una promesa que se cumple al acabar (true) o al pararlo (false). */
export function leerEnVozAlta(texto: string, lang: 'en' | 'es' = idiomaDe(texto)): Promise<boolean> {
  if (!vozDisponible()) return Promise.resolve(false);
  const synth = window.speechSynthesis;
  synth.cancel();
  const mio = ++turno;
  const trozos = trocear(texto);
  return new Promise((fin) => {
    let i = 0;
    const siguiente = () => {
      if (mio !== turno) return fin(false);
      if (i >= trozos.length) return fin(true);
      const u = new SpeechSynthesisUtterance(trozos[i++]);
      u.lang = lang === 'es' ? 'es-ES' : 'en-US';
      const v = vozPara(lang);
      if (v) u.voice = v;
      u.rate = 1;
      u.onend = siguiente;
      u.onerror = () => fin(false);
      synth.speak(u);
    };
    siguiente();
  });
}

export function pararVoz() {
  turno++;
  if (vozDisponible()) window.speechSynthesis.cancel();
}
