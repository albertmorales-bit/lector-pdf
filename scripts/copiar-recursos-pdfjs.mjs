// Copia a public/pdfjs/ los recursos que el motor de PDF carga aparte:
// tablas de caracteres (cmaps), fuentes estándar, decodificadores wasm y perfiles de color.
// Se ejecuta solo antes de `npm run dev` y `npm run build`.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const origen = join(raiz, 'node_modules', 'pdfjs-dist');
const destino = join(raiz, 'public', 'pdfjs');

if (!existsSync(origen)) {
  console.error('No encuentro node_modules/pdfjs-dist. Ejecuta antes: npm install');
  process.exit(1);
}

mkdirSync(destino, { recursive: true });
for (const carpeta of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(origen, carpeta), join(destino, carpeta), { recursive: true });
}
console.log('Recursos de PDF.js copiados en public/pdfjs/');
