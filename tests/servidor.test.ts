import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rutaSegura } from '../server/app';
import { configMysqlDesdeEntorno } from '../server/almacen-mysql';
import { configSmtpDesdeEntorno } from '../server/correo-smtp';

describe('servidor: archivos de la web', () => {
  const dist = join(sep, 'srv', 'dist');

  it('la raíz es index.html y las rutas normales funcionan', () => {
    expect(rutaSegura(dist, '/')).toBe(join(dist, 'index.html'));
    expect(rutaSegura(dist, '/assets/index-abc.js')).toBe(join(dist, 'assets', 'index-abc.js'));
  });

  it('nunca sale de dist/ ni sirve archivos ocultos (.htaccess)', () => {
    for (const malo of ['/../package.json', '/..%2f..%2f.env', '/assets/../../server/app.ts', '/.htaccess', '/pdfjs/.oculto', '/%00', '/%E0%A4%A']) {
      expect(rutaSegura(dist, malo)).toBeNull();
    }
  });
});

describe('servidor: configuración por entorno', () => {
  it('MySQL: completo, incompleto o con puerto raro', () => {
    expect(configMysqlDesdeEntorno({ DB_HOST: 'h', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'd' })).toEqual({ host: 'h', port: 3306, user: 'u', password: 'p', database: 'd' });
    expect(configMysqlDesdeEntorno({ DB_HOST: 'h', DB_USER: 'u' })).toBeNull();
    expect(configMysqlDesdeEntorno({ DB_HOST: 'h', DB_USER: 'u', DB_NAME: 'd', DB_PORT: 'abc' })).toBeNull();
  });

  it('SMTP: completo (465 por defecto), remitente por defecto, incompleto', () => {
    expect(configSmtpDesdeEntorno({ SMTP_HOST: 's', SMTP_USER: 'hola@x.com', SMTP_PASS: 'p' })).toEqual({ host: 's', port: 465, user: 'hola@x.com', pass: 'p', de: 'Lecturia <hola@x.com>' });
    expect(configSmtpDesdeEntorno({ SMTP_HOST: 's', SMTP_USER: 'u' })).toBeNull();
    expect(configSmtpDesdeEntorno({ SMTP_HOST: 's', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_PORT: '99999' })).toBeNull();
  });
});
