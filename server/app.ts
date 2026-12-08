// Servidor de producción del Lector (app Node.js en Hostinger): sirve la web compilada (dist/)
// y la API de cuentas. Se arranca con `npm start` (Node 24 ejecuta TypeScript directamente).
//
// Variables de entorno (en Hostinger se ponen en el panel, nunca en el código):
//   PORT            puerto que asigna Hostinger (en local, 8353)
//   ORIGEN          dirección pública, p. ej. https://lector.kalculia.com (en local, http://localhost:PORT)
//   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME     → MySQL (si faltan: memoria, se pierde al reiniciar)
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, CORREO_DE → correo (si faltan: el enlace sale en el registro)
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { AlmacenMemoria, type Almacen } from './almacen.ts';
import { AlmacenMysql, configMysqlDesdeEntorno } from './almacen-mysql.ts';
import { CorreoConsola, crearApiCuentas, type Correo } from './cuentas.ts';
import { CorreoSmtp, configSmtpDesdeEntorno } from './correo-smtp.ts';

const env = process.env;
// Hostinger puede dar un número de puerto o la ruta de un «socket»; las dos valen para listen().
const PORT: number | string = env.PORT && !/^\d+$/.test(env.PORT) ? env.PORT : Number(env.PORT) || 8353;
const ORIGEN = (env.ORIGEN?.trim() || `http://localhost:${typeof PORT === 'number' ? PORT : 8353}`).replace(/\/+$/, '');
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ORIGEN);
const DIST = join(import.meta.dirname, '..', 'dist');
const MAX_CUERPO = 64_000;

// Mismas cabeceras de seguridad que el .htaccess (se leen de ahí para no tenerlas en dos sitios).
function cabecerasSeguridad(): Record<string, string> {
  let csp = "default-src 'self'";
  try {
    const ht = readFileSync(join(DIST, '.htaccess'), 'utf8');
    csp = /Content-Security-Policy "([^"]+)"/.exec(ht)?.[1] ?? csp;
  } catch {
    console.warn('[lector] No encuentro dist/.htaccess: ¿has ejecutado npm run build?');
  }
  return {
    'Content-Security-Policy': csp,
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    ...(LOCAL ? {} : { 'Strict-Transport-Security': 'max-age=31536000' }),
  };
}
const SEGURIDAD = cabecerasSeguridad();

const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.icc': 'application/octet-stream',
};

/** Archivo de dist/ para una ruta, o null (nunca sale de dist/ ni sirve archivos ocultos). */
export function rutaSegura(dist: string, pathname: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (p.includes('\0')) return null;
  if (p === '/' || p === '') p = '/index.html';
  const completa = normalize(join(dist, p));
  if (!completa.startsWith(dist + sep)) return null;
  if (completa.slice(dist.length).split(sep).some((parte) => parte.startsWith('.'))) return null;
  return completa;
}

async function servirArchivo(pathname: string, res: ServerResponse, soloCabeceras: boolean) {
  const archivo = rutaSegura(DIST, pathname);
  const info = archivo ? await stat(archivo).catch(() => null) : null;
  if (!archivo || !info?.isFile() || archivo.endsWith(`${sep}muestra.pdf`)) {
    res.writeHead(404, { ...SEGURIDAD, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('No encontrado');
  }
  const cache = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : archivo.endsWith('.html') ? 'no-cache' : 'public, max-age=86400';
  res.writeHead(200, {
    ...SEGURIDAD,
    'Content-Type': TIPOS[extname(archivo).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': String(info.size),
    'Cache-Control': cache,
  });
  if (soloCabeceras) return res.end();
  res.end(await readFile(archivo));
}

/** Lee el cuerpo con un tope; null si se pasa. */
function leerCuerpo(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const trozos: Buffer[] = [];
    let total = 0;
    req.on('data', (t: Buffer) => {
      total += t.length;
      if (total > MAX_CUERPO) {
        resolve(null);
        req.destroy();
      } else trozos.push(t);
    });
    req.on('end', () => resolve(Buffer.concat(trozos)));
    req.on('error', reject);
  });
}

function aRequest(req: IncomingMessage, cuerpo: Buffer | null): Request {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else if (v !== undefined) h.set(k, v);
  }
  const conCuerpo = req.method !== 'GET' && req.method !== 'HEAD' && cuerpo && cuerpo.length > 0;
  return new Request(ORIGEN + (req.url ?? '/'), { method: req.method, headers: h, body: conCuerpo ? new Uint8Array(cuerpo) : undefined });
}

async function enviar(r: Response, res: ServerResponse) {
  const cab: Record<string, string> = { ...SEGURIDAD };
  r.headers.forEach((v, k) => (cab[k] = v));
  const cuerpo = Buffer.from(await r.arrayBuffer());
  res.writeHead(r.status, { ...cab, 'Content-Length': String(cuerpo.length) });
  res.end(cuerpo);
}

export async function arrancar() {
  let almacen: Almacen;
  const cfgDb = configMysqlDesdeEntorno(env);
  if (cfgDb) {
    const db = new AlmacenMysql(cfgDb);
    // Si MySQL falla al arrancar, la web sigue funcionando: solo las cuentas dan error
    // (mensaje claro, sin detalles) y se reintenta cada minuto hasta que conecte.
    const preparar = () =>
      db.prepararTablas().then(
        () => console.log('[lector] Base de datos: MySQL conectada'),
        (e) => {
          console.error('[lector] MySQL no disponible, reintento en 60 s:', e?.message ?? e);
          setTimeout(preparar, 60_000).unref();
        },
      );
    await preparar();
    almacen = db;
  } else {
    almacen = new AlmacenMemoria();
    console.warn('[lector] Sin DB_*: cuentas en memoria (se pierden al reiniciar).');
  }

  let correo: Correo;
  const cfgSmtp = configSmtpDesdeEntorno(env);
  if (cfgSmtp) {
    const smtp = new CorreoSmtp(cfgSmtp);
    await smtp.comprobar().catch((e) => console.error('[lector] El SMTP no responde o rechaza la contraseña:', e?.message ?? e));
    correo = smtp;
    console.log('[lector] Correo: SMTP');
  } else {
    correo = new CorreoConsola();
    console.warn('[lector] Sin SMTP_*: los enlaces de entrada salen en este registro.');
  }

  const cuentas = crearApiCuentas({ almacen, correo, origen: ORIGEN });

  const servidor = createServer(async (req, res) => {
    try {
      // Detrás del proxy de Hostinger: siempre HTTPS.
      if (!LOCAL && req.headers['x-forwarded-proto'] === 'http') {
        res.writeHead(301, { Location: ORIGEN + (req.url ?? '/') });
        return res.end();
      }
      const pathname = new URL(req.url ?? '/', ORIGEN).pathname;
      if (pathname.startsWith('/api/')) {
        const cuerpo = await leerCuerpo(req);
        if (cuerpo === null) return enviar(Response.json({ error: 'Petición demasiado grande.' }, { status: 413 }), res);
        const r = (await cuentas.atender(aRequest(req, cuerpo))) ?? Response.json({ error: 'No existe.' }, { status: 404 });
        return enviar(r, res);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...SEGURIDAD, Allow: 'GET, HEAD' });
        return res.end();
      }
      await servirArchivo(pathname, res, req.method === 'HEAD');
    } catch (e) {
      console.error('[lector]', e);
      if (!res.headersSent) res.writeHead(500, { ...SEGURIDAD, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Error del servidor');
    }
  });
  servidor.listen(PORT, () => console.log(`[lector] Escuchando en ${ORIGEN} (puerto ${PORT})`));
}
