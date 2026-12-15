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

- **Retirado el 15-12:** un solo cuaderno por libro, más sencillo. Al abrir un libro, lo escrito en cuadernos de capítulo se añade al final del cuaderno con el título de cada capítulo (`unirCuadernos`).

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

## Freemium y suscripciones (fase 1 hecha el 8-12)

- Planes, límites y reglas en un único archivo: `server/planes.ts` (lo usarán la página y el servidor). Pruebas en `tests/planes.test.ts`.
- Solo se cuenta lo que cuesta dinero al servicio: preguntas Rápidas y A fondo con Claude y traducciones con Claude. Leer, subrayar, notas, vocabulario y Gemini con clave propia: gratis y sin límite.
- **Sin decidir (Albert):** precios de Plus y Pro (`precioMesCent: null`), cifras de cupos y topes de gasto (provisionales), días de gracia (3), tope global de gasto al mes, forma de iniciar sesión, dominio propio y consulta al gestor (IVA, condiciones, desistimiento, RGPD).
- Servidor: app Node.js en Hostinger (plan Unlimited la admite, con MySQL). Límites a tener en cuenta: 120 s por petición, 120 procesos compartidos con Kalculia y Relojia, la app se apaga sin visitas.
- **Fase 2 hecha el 8-12 (cuentas):** entrar con enlace por correo, sin contraseñas (`server/cuentas.ts`); datos detrás de una interfaz (`server/almacen.ts`, hoy en memoria) y tablas MySQL en `server/esquema.sql`. Enlace de un solo uso (15 min) que confirma la página, no el clic (los antivirus del correo no lo gastan); sesión de 30 días en cookie protegida; máximo 3 enlaces por correo/15 min y 10 por IP/hora; no revela quién tiene cuenta. Pruebas en `tests/cuentas.test.ts`.
- **Fase 2 completada el 8-12:** dependencias aprobadas nodemailer y mysql2 (0 vulnerabilidades). `server/correo-smtp.ts` (envío real), `server/almacen-mysql.ts` (MySQL; crea las tablas al arrancar; enlace consumido con bloqueo de fila) y `server/app.ts` (`npm start`): sirve dist/ con las mismas cabeceras de seguridad y la API de cuentas. Sin variables DB_*/SMTP_* funciona en memoria y escribe el enlace en el registro. Probado de verdad en local (vista previa «lector-servidor», puerto 8353). La app Node servirá también la web: ya no hace falta subir archivos sueltos a public_html/lector.
- **En producción desde el 8-12 en https://lector.kalculia.com:** app Node.js de Hostinger (empezó en el dominio temporal `framed-goldenrod-ferret-65.hostingersite.com`, que ya da 403), conectada a GitHub (cada push a `main` se publica solo). Ajustes: preajuste Other, Node 24, `npm run build`, entrada `server/arranque.mjs`. Variables: ORIGEN (`https://lector.kalculia.com`; Hostinger la cambió solo al conectar el dominio), DB_HOST=localhost (con `srv1579.hstgr.io` MySQL rechaza la conexión), DB_USER, DB_NAME (`u643670918_lector`), DB_PASSWORD. Probado: web, PDF, enlace de un solo uso y sesión que sobrevive a un reinicio (guardada en MySQL).
- **Correo:** SMTP de Hostinger desde albert@kalculia.com (SMTP_HOST, SMTP_PORT=465, SMTP_USER, SMTP_PASS, CORREO_DE con nombre «Albert»); probado: llega a la bandeja.
- **Pendiente:** limitar el acceso de Hostinger en GitHub solo a lector-pdf (ahora ve todos los repositorios, también Kalculia).
- **Fases 3-5 hechas en código el 8-12 (sin commit):** precios Plus 4,99 €/mes y Pro 9,99 €/mes, −30 % al año (41,88 € y 83,88 €); cupos y tope de gasto por persona en `server/planes.ts`; IA de pago con cupo atómico (`server/ia.ts`); Stripe sin SDK con pago, portal y webhook firmado (`server/pagos.ts`); pantallas #/precios, #/entrar y #/cuenta; `public/condiciones.html` y `public/privacidad.html` (vigiladas por `tests/legal.test.ts`). 159 pruebas.
- **Más diferencia entre planes (8-12, sin commit):** Gratis = 3 preguntas rápidas, 20 traducciones y máximo 3 libros (`maxLibros` en planes.ts; lo aplica la página al abrir un PDF nuevo); tarjetas con ✓/✕, «×100» y Pro en tinta, más tabla «Compara los planes». Desde el mismo día la restauración de copia también respeta el límite (`librosQueCaben` en backup.ts; las anotaciones de los libros que no entran sí se guardan). Solo se puede saltar tocando el código en el navegador.
- **Gratis sin IA pagada por el servicio (9-12, sin commit):** las condiciones de la API de Gemini (vigentes desde el 23-3-2026) solo permiten el nivel de pago en apps para usuarios de la UE, así que no se usa una clave gratuita de Gemini del servicio. Gratis = 0 preguntas y 0 traducciones de la IA de Lector; la IA va con la clave de Gemini de cada persona y se traduce con el traductor de Chrome. Claude solo para Plus y Pro (la clave de Anthropic se pondrá cuando haya clientes). Textos de planes, Mi cuenta, avisos y condiciones/privacidad al día. 169 pruebas.
- Falta para lanzar (fase 6): cuenta de Stripe con los 4 precios, portal y webhook a /api/pago/webhook; variables STRIPE_*, ANTHROPIC_API_KEY y TOPE_GASTO_MES_USD en Hostinger; probar en modo prueba de Stripe y con MySQL real; revisar textos legales e IVA (OSS) con el gestor.
