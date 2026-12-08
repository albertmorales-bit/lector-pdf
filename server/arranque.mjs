// Archivo de entrada del servidor (Hostinger solo acepta .js/.mjs/.cjs como entrada).
// Node 24 ejecuta el TypeScript de app.ts directamente.
import { arrancar } from './app.ts';

arrancar().catch((e) => {
  console.error('[lector] No ha podido arrancar:', e);
  process.exit(1);
});
