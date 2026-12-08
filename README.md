# Lector

Lector de PDF personal, local y sin anuncios. Los libros y la posición de lectura se guardan solo en el navegador (IndexedDB).

## Arrancar

```
npm install
npm run dev
```

Se abre en http://localhost:8350. Desde la carpeta raíz de webs también arranca con el servidor de vista previa `lector-pdf`.

## Comprobar

```
npm test          # tests de cálculo (zoom, posición, búsqueda, atajos)
npm run build     # comprobación de tipos + versión final en dist/
```

`python scripts/crear-pdf-muestra.py` regenera `public/muestra.pdf`, el libro de prueba que aparece en modo desarrollo.

## Asistente gratis con Gemini

1. Entra en https://aistudio.google.com con tu cuenta de Google y pulsa «Get API key» (no pide tarjeta).
2. Crea `lector-pdf/.env` (o añade a él) la línea `GEMINI_API_KEY=…` y vuelve a arrancar.

La misma clave sirve para **traducir gratis** (motor por defecto del traductor si hay clave; si no, Claude o el traductor de Chrome). El modo **Gratis** del asistente usa `gemini-3.5-flash-lite` (`server/gemini.ts`, API «Interactions», sin librerías). En el nivel gratuito Google puede usar el texto enviado para mejorar sus productos, y tiene límites por minuto y por día.

## Traducir con Claude

Crea `lector-pdf/.env` con la línea `ANTHROPIC_API_KEY=…` y vuelve a arrancar. La clave solo la lee el servidor local (`server/traductor.ts` y `server/asistente.ts`); el navegador nunca la ve.

- **Traducir** (doble clic en una palabra, o seleccionar y «Traducir»): palabras y frases de hasta 40 palabras, con `claude-haiku-5-5`. Sin clave se usa el traductor integrado de Chrome si el navegador lo trae.
- **Preguntar a la IA** (botón «IA» o tecla A): Rápido = `claude-haiku-5-5`, A fondo = `claude-sonnet-5-5`. Se envía solo el texto del alcance elegido (selección, página, cercanas, capítulo o libro, máx. 240.000 caracteres) y tus preguntas. Cada respuesta muestra su coste real.

Decisiones y análisis de mejoras: `MEJORAS.md`.

## Estructura

- `src/lib/`: lógica sin pantalla (geometría, zoom, búsqueda, guardado, PDF.js).
- `src/components/`: pantallas y piezas visuales.
- `tests/`: tests con Vitest.

## Fases

1. ✅ Lectura: visor virtualizado, zoom y ajuste, temas, enfoque, atajos, índice, buscador, seguir donde lo dejé.
2. ✅ Subrayados en 4 colores y notas adhesivas (mover, redimensionar, color, letra, plegar).
3. ✅ Panel lateral: cuaderno (uno por capítulo + uno general), traductor, mi vocabulario y buscador. Para quitar subrayados: la goma de la barra (tecla E; pulsa y pasa por encima, solo borra subrayados) o clic sobre uno → «Quitar». Pendiente: documento de apoyo.
4. ✅ Traductor EN→ES para palabras y frases (tarjeta junto al texto) y asistente de IA con alcance elegible. Mi vocabulario (tecla D o pestaña «Mi vocabulario»): las palabras guardadas con «A mi vocabulario», su frase del libro, repaso con tarjetas por niveles y descarga en CSV.
5. ✅ Exportación a Markdown y copia de seguridad completa (.json, con o sin los PDF) con restauración desde la biblioteca.

Solo para ordenador: por debajo de 760 px se muestra un aviso.

## Licencia

Código bajo licencia MIT (ver `LICENSE`). Las fuentes Anybody y Onest van con su propia licencia SIL OFL 1.1 (`src/assets/fonts/OFL-*.txt`).
