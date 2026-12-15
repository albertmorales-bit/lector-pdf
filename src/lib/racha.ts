// Racha de lectura en este navegador. Las reglas están en server/racha.ts (las comparte el servidor,
// que lleva la racha de la cuenta para el premio).
import { registrarDia, diaDe, sanear, VACIA, type Racha } from '../../server/racha';

export { diaDe, HITOS, rachaActual, registrarDia, sanear, siguienteHito, RACHA_PREMIO, DIAS_PREMIO, type Racha } from '../../server/racha';

const CLAVE = 'lector-racha';

export function leerRacha(): Racha {
  try {
    return sanear(JSON.parse(localStorage.getItem(CLAVE) ?? 'null'));
  } catch {
    return { ...VACIA };
  }
}

/** Apunta el día de hoy y avisa a quien escuche (la biblioteca). */
export function apuntarLecturaDeHoy(ahora = new Date()): Racha {
  const r = registrarDia(leerRacha(), diaDe(ahora));
  try {
    localStorage.setItem(CLAVE, JSON.stringify(r));
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
  return r;
}

/** Cuenta el tiempo de lectura con el libro abierto y dice cuándo apuntar el día: tras un minuto a la
 * vista, una vez por día. Si la pestaña sigue abierta al pasar la medianoche, el día nuevo vuelve a
 * contar desde cero (antes se paraba tras el primer minuto y el día siguiente no se apuntaba). */
export function contadorDeLectura(segundosParaContar = 60) {
  let dia = '';
  let segundos = 0;
  let apuntado = false;
  return (ahora: Date, visible: boolean, paso: number): boolean => {
    const hoy = diaDe(ahora);
    if (hoy !== dia) {
      dia = hoy;
      segundos = 0;
      apuntado = false;
    }
    if (!visible || apuntado || !(paso > 0)) return false;
    segundos += paso;
    if (segundos < segundosParaContar) return false;
    apuntado = true;
    return true;
  };
}
