// Envío real del enlace de entrada por SMTP (el correo de Hostinger u otro).
// Los datos van en variables de entorno, nunca en el código:
//   SMTP_HOST, SMTP_PORT (465 = conexión cifrada desde el principio), SMTP_USER, SMTP_PASS, CORREO_DE
import nodemailer from 'nodemailer';
import { textoCorreo, type Correo } from './cuentas.ts';

export interface ConfigSmtp {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** Remitente visible, p. ej. «Lecturia <hola@dominio.com>». */
  de: string;
}

/** Lee la configuración del entorno; null si falta algo (entonces se usa el correo de consola). */
export function configSmtpDesdeEntorno(env: Record<string, string | undefined>): ConfigSmtp | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  const port = Number(env.SMTP_PORT ?? 465);
  if (!host || !user || !pass || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port, user, pass, de: env.CORREO_DE?.trim() || `Lecturia <${user}>` };
}

export class CorreoSmtp implements Correo {
  private transporte;
  private cfg: ConfigSmtp;
  constructor(cfg: ConfigSmtp) {
    this.cfg = cfg;
    this.transporte = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      requireTLS: cfg.port !== 465, // en 587 obliga a cifrar antes de enviar la contraseña
      auth: { user: cfg.user, pass: cfg.pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async enviarEnlace(email: string, url: string): Promise<void> {
    const { asunto, texto } = textoCorreo(url);
    await this.transporte.sendMail({ from: this.cfg.de, to: email, subject: asunto, text: texto });
  }

  async enviarConfirmacion(email: string, c: { asunto: string; texto: string }): Promise<void> {
    await this.transporte.sendMail({ from: this.cfg.de, to: email, subject: c.asunto, text: c.texto });
  }

  /** Comprueba conexión y contraseña sin enviar nada (para el arranque). */
  async comprobar(): Promise<void> {
    await this.transporte.verify();
  }
}
