# Lector: análisis de mejoras (8 de diciembre de 2026)

Valoración de las 8 ideas propuestas el 7-12. «Esfuerzo» es orientativo: bajo = una tarde corta, medio = una sesión, alto = varias.

| # | Idea | Para qué sirve | Esfuerzo | Decisión |
|---|------|----------------|----------|----------|
| 1 | Copia de seguridad completa (exportar/importar un archivo con libros y anotaciones) | Si el navegador borra sus datos o cambias de ordenador, no pierdes nada. Hoy todo vive solo en el navegador. | Medio | **Hecho el 8-12**: en la biblioteca, «Descargar copia» (con o sin los PDF) y «Restaurar una copia…». Restaurar añade y actualiza, nunca borra. |
| 2 | Subrayar palabras enteras | Evita subrayados cortados («n explains…») si la selección empieza a mitad de palabra. | Bajo | **Hecho el 8-12**: al arrastrar, la selección se amplía a la palabra completa (subrayar, citar, traducir y preguntar). |
| 3 | Mi vocabulario (palabras guardadas y repaso) | Convierte las traducciones de palabras en aprendizaje. | Medio | **Hecho el 8-12**: botón «A mi vocabulario» al traducir una palabra; pestaña «Mi vocabulario» (tecla D) con la frase del libro, búsqueda, repaso con tarjetas (5 niveles: hoy, mañana, 3, 7 y 21 días) y CSV para Excel o Anki. Entra en la copia de seguridad y no se borra al quitar un libro. |
| 4 | Diccionario rápido con doble clic | Traducir una palabra sin abrir paneles. | Bajo | **Hecho el 8-12** (doble clic o «Traducir» → tarjeta junto al texto). |
| 5 | Buscar en tus notas y filtrar por color | Útil cuando un libro tiene muchas marcas. | Bajo | Después, cuando un libro pase de ~30 marcas. |
| 6 | Progreso: tiempo leído y ritmo | Motivación y saber cuánto falta. | Bajo | Opcional. No mejora la lectura en sí. |
| 7 | Documento de apoyo al lado | Leer dos PDF a la vez (p. ej., libro + apuntes). | Alto | Aparcada: cambia mucho la pantalla y el asistente de IA cubre parte de la necesidad. |
| 8 | Resumen de capítulo con Claude | Repasar un capítulo en un minuto. | Bajo con el asistente | **Hecho el 8-12** dentro del asistente («Este capítulo» + «Resúmelo»). |

## Cuaderno por capítulo (decisión del 8-12)

- Cada capítulo del índice del PDF tiene su propio cuaderno; el panel cambia solo al pasar de capítulo («Sigue la lectura»).
- Un desplegable deja abrir cualquier otro capítulo o el **General del libro** (ahí queda lo que ya estaba escrito antes del cambio).
- «Citar», «Guardar traducción» y «Guardar respuesta» van al cuaderno del capítulo de esa página.
- Sin índice en el PDF: un solo cuaderno general, como antes.
- «Descargar todo (.md)» saca una sección por cuaderno con texto.

## Traducción (decisión del 8-12)

- **Desde el 8-12, con Gemini gratis** (mismo modelo y clave que el asistente) como motor por defecto; Claude solo aparece si hay su clave; Chrome queda de reserva.

- Pensada para **palabras y frases**: máximo **40 palabras** por traducción.
- 1-3 palabras: modo diccionario (equivalente en este contexto, categoría, otros sentidos, falsos amigos).
- Frase: traducción natural con notas de expresiones.
- Más de 40 palabras: no se traduce; se ofrece **«Explícamelo»** en el asistente de IA, que resume y explica en español.
- Motor: Claude Haiku 5.5 (con contexto de la frase de alrededor); si no hay clave, el traductor integrado de Chrome.

## Asistente de IA (decisión del 8-12)

- **Modo Gratis (añadido el 8-12, a petición):** Gemini 3.5 Flash-Lite con la clave gratuita de Google AI Studio. Es el modo por defecto si hay `GEMINI_API_KEY`. Suficiente para preguntas sencillas; a cambio, Google puede usar el texto para mejorar sus productos. Los modos de Claude solo aparecen si hay clave de Claude.

- Botón **«IA»** en la barra (tecla A) que despliega un panel de preguntas.
- Alcance elegible en un desplegable: lo seleccionado, esta página, páginas cercanas, este capítulo o todo el libro (si cabe).
- Dos modos: **Rápido** (Claude Haiku 5.5, céntimos de céntimo) y **A fondo** (Claude Sonnet 5.5, más caro, mejor razonamiento).
- El texto del libro se guarda en la memoria temporal de Claude, así las preguntas siguientes sobre el mismo texto cuestan ~10 veces menos.
- Límite de ~240.000 caracteres por envío (unas 120-150 páginas) para quedarse en la tarifa barata de Haiku (≤ 100.000 tokens).
- Cada respuesta muestra lo que ha costado de verdad.
