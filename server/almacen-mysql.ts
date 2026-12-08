// Almacén en MySQL (la base de datos de Hostinger). Mismas reglas que AlmacenMemoria.
// Datos de conexión en variables de entorno: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
// Todas las fechas se guardan en UTC.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import type { Almacen, Usuario } from './almacen.ts';

export interface ConfigMysql {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export function configMysqlDesdeEntorno(env: Record<string, string | undefined>): ConfigMysql | null {
  const host = env.DB_HOST?.trim();
  const user = env.DB_USER?.trim();
  const database = env.DB_NAME?.trim();
  const password = env.DB_PASSWORD ?? '';
  const port = Number(env.DB_PORT ?? 3306);
  if (!host || !user || !database || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port, user, password, database };
}

type Fila = mysql.RowDataPacket;

const aUsuario = (f: Fila): Usuario => ({ id: String(f.id), email: f.email, creado: new Date(f.creado).toISOString() });

export class AlmacenMysql implements Almacen {
  private pool: mysql.Pool;

  constructor(cfg: ConfigMysql) {
    this.pool = mysql.createPool({
      ...cfg,
      timezone: 'Z',
      charset: 'utf8mb4',
      connectionLimit: 5, // el plan comparte procesos y conexiones con las otras webs
      waitForConnections: true,
      connectTimeout: 10_000,
    });
  }

  /** Crea las tablas si no existen (idempotente). */
  async prepararTablas(): Promise<void> {
    const sql = readFileSync(join(import.meta.dirname, 'esquema.sql'), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    for (const orden of sql.split(';').map((s) => s.trim()).filter(Boolean)) await this.pool.query(orden);
  }

  async cerrar(): Promise<void> {
    await this.pool.end();
  }

  async usuarioPorEmail(email: string) {
    const [f] = await this.pool.execute<Fila[]>('SELECT id, email, creado FROM usuarios WHERE email = ?', [email]);
    return f[0] ? aUsuario(f[0]) : null;
  }

  async usuario(id: string) {
    if (!/^\d{1,19}$/.test(id)) return null;
    const [f] = await this.pool.execute<Fila[]>('SELECT id, email, creado FROM usuarios WHERE id = ?', [id]);
    return f[0] ? aUsuario(f[0]) : null;
  }

  async crearUsuario(email: string, ahora: Date) {
    // INSERT IGNORE: si dos enlaces del mismo correo llegan a la vez, solo se crea una cuenta.
    await this.pool.execute('INSERT IGNORE INTO usuarios (email, creado) VALUES (?, ?)', [email, ahora]);
    const u = await this.usuarioPorEmail(email);
    if (!u) throw new Error('No se pudo crear el usuario');
    return u;
  }

  async guardarEnlace(e: { huella: string; email: string; caduca: Date }) {
    await this.pool.execute('INSERT INTO enlaces_entrada (huella, email, caduca) VALUES (?, ?, ?)', [e.huella, e.email, e.caduca]);
  }

  async consumirEnlace(huella: string, ahora: Date) {
    const con = await this.pool.getConnection();
    try {
      await con.beginTransaction();
      // FOR UPDATE bloquea la fila: dos clics a la vez no pueden gastar el mismo enlace dos veces.
      const [f] = await con.execute<Fila[]>('SELECT email, caduca FROM enlaces_entrada WHERE huella = ? FOR UPDATE', [huella]);
      if (f[0]) await con.execute('DELETE FROM enlaces_entrada WHERE huella = ?', [huella]);
      await con.commit();
      if (!f[0] || new Date(f[0].caduca).getTime() <= ahora.getTime()) return null;
      return { email: String(f[0].email) };
    } catch (e) {
      await con.rollback().catch(() => {});
      throw e;
    } finally {
      con.release();
    }
  }

  async crearSesion(s: { huella: string; usuarioId: string; caduca: Date }) {
    await this.pool.execute('INSERT INTO sesiones (huella, usuario_id, caduca) VALUES (?, ?, ?)', [s.huella, s.usuarioId, s.caduca]);
  }

  async sesion(huella: string, ahora: Date) {
    const [f] = await this.pool.execute<Fila[]>('SELECT usuario_id FROM sesiones WHERE huella = ? AND caduca > ?', [huella, ahora]);
    return f[0] ? { usuarioId: String(f[0].usuario_id) } : null;
  }

  async borrarSesion(huella: string) {
    await this.pool.execute('DELETE FROM sesiones WHERE huella = ?', [huella]);
  }

  /** Limpieza de enlaces y sesiones caducados (para la tarea programada). */
  async limpiar(ahora: Date): Promise<void> {
    await this.pool.execute('DELETE FROM enlaces_entrada WHERE caduca < ?', [ahora]);
    await this.pool.execute('DELETE FROM sesiones WHERE caduca < ?', [ahora]);
  }

  // Fases 3 y 4.
  async suscripcion() {
    return null;
  }
  async uso() {
    return { veces: {}, costeUSD: 0 };
  }
}
