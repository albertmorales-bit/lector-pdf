// Almacén en MySQL (la base de datos de Hostinger). Mismas reglas que AlmacenMemoria.
// Datos de conexión en variables de entorno: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
// Todas las fechas se guardan en UTC.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import { costeSeguro, mesUTC, rachaSegura, type Almacen, type RachaCuenta, type Usuario } from './almacen.ts';
import { PLANES, type Accion, type EstadoStripe, type PlanId, type Suscripcion } from './planes.ts';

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

  async suscripcion(usuarioId: string): Promise<Suscripcion | null> {
    if (!/^\d{1,19}$/.test(usuarioId)) return null;
    const [f] = await this.pool.execute<Fila[]>('SELECT plan, estado, periodo_inicio, periodo_fin FROM suscripciones WHERE usuario_id = ?', [usuarioId]);
    if (!f[0] || !(String(f[0].plan) in PLANES)) return null;
    return {
      plan: String(f[0].plan) as PlanId,
      estado: String(f[0].estado) as EstadoStripe,
      periodoInicio: new Date(f[0].periodo_inicio).toISOString(),
      periodoFin: new Date(f[0].periodo_fin).toISOString(),
    };
  }

  async guardarSuscripcion(usuarioId: string, s: Suscripcion & { stripeId: string }, ahora: Date) {
    await this.pool.execute(
      'INSERT INTO suscripciones (usuario_id, plan, estado, periodo_inicio, periodo_fin, stripe_id, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON DUPLICATE KEY UPDATE plan = VALUES(plan), estado = VALUES(estado), periodo_inicio = VALUES(periodo_inicio), ' +
        'periodo_fin = VALUES(periodo_fin), stripe_id = VALUES(stripe_id), actualizado = VALUES(actualizado)',
      [usuarioId, s.plan, s.estado, new Date(s.periodoInicio), new Date(s.periodoFin), s.stripeId, ahora],
    );
  }

  async clienteStripe(usuarioId: string) {
    const [f] = await this.pool.execute<Fila[]>('SELECT cliente FROM clientes_stripe WHERE usuario_id = ?', [usuarioId]);
    return f[0] ? String(f[0].cliente) : null;
  }
  async guardarClienteStripe(usuarioId: string, cliente: string) {
    await this.pool.execute('INSERT INTO clientes_stripe (usuario_id, cliente) VALUES (?, ?) ON DUPLICATE KEY UPDATE cliente = VALUES(cliente)', [usuarioId, cliente]);
  }
  async usuarioPorClienteStripe(cliente: string) {
    const [f] = await this.pool.execute<Fila[]>('SELECT usuario_id FROM clientes_stripe WHERE cliente = ?', [cliente]);
    return f[0] ? String(f[0].usuario_id) : null;
  }

  async uso(usuarioId: string, periodoInicio: Date) {
    const [f] = await this.pool.execute<Fila[]>('SELECT accion, veces FROM uso WHERE usuario_id = ? AND periodo_inicio = ?', [usuarioId, periodoInicio]);
    const [c] = await this.pool.execute<Fila[]>('SELECT coste_usd FROM uso_coste WHERE usuario_id = ? AND periodo_inicio = ?', [usuarioId, periodoInicio]);
    const veces: Partial<Record<Accion, number>> = {};
    for (const x of f) veces[String(x.accion) as Accion] = Number(x.veces) || 0;
    return { veces, costeUSD: c[0] ? Number(c[0].coste_usd) || 0 : 0 };
  }

  async reservarUso(usuarioId: string, periodoInicio: Date, accion: Accion, limite: number) {
    if (!(limite > 0)) return false;
    // Fila a 0 si no existe; luego +1 solo si queda cupo. La actualización es atómica en InnoDB.
    await this.pool.execute('INSERT IGNORE INTO uso (usuario_id, periodo_inicio, accion, veces) VALUES (?, ?, ?, 0)', [usuarioId, periodoInicio, accion]);
    const [r] = await this.pool.execute<mysql.ResultSetHeader>(
      'UPDATE uso SET veces = veces + 1 WHERE usuario_id = ? AND periodo_inicio = ? AND accion = ? AND veces < ?',
      [usuarioId, periodoInicio, accion, Math.floor(limite)],
    );
    return r.affectedRows === 1;
  }

  async liberarUso(usuarioId: string, periodoInicio: Date, accion: Accion) {
    await this.pool.execute('UPDATE uso SET veces = veces - 1 WHERE usuario_id = ? AND periodo_inicio = ? AND accion = ? AND veces > 0', [usuarioId, periodoInicio, accion]);
  }

  async sumarCoste(usuarioId: string, periodoInicio: Date, costeUSD: number, ahora: Date) {
    const c = costeSeguro(costeUSD);
    if (!c) return;
    await this.pool.execute(
      'INSERT INTO uso_coste (usuario_id, periodo_inicio, coste_usd) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE coste_usd = coste_usd + VALUES(coste_usd)',
      [usuarioId, periodoInicio, c],
    );
    await this.pool.execute('INSERT INTO gasto_mes (mes, coste_usd) VALUES (?, ?) ON DUPLICATE KEY UPDATE coste_usd = coste_usd + VALUES(coste_usd)', [mesUTC(ahora), c]);
  }

  async gastoGlobal(ahora: Date) {
    const [f] = await this.pool.execute<Fila[]>('SELECT coste_usd FROM gasto_mes WHERE mes = ?', [mesUTC(ahora)]);
    return f[0] ? Number(f[0].coste_usd) || 0 : 0;
  }

  async racha(usuarioId: string): Promise<RachaCuenta> {
    if (!/^\d{1,19}$/.test(usuarioId)) return rachaSegura(null);
    const [f] = await this.pool.execute<Fila[]>('SELECT ultimo, dias, mejor, premio_hasta FROM rachas WHERE usuario_id = ?', [usuarioId]);
    if (!f[0]) return rachaSegura(null);
    return rachaSegura({
      ultimo: f[0].ultimo,
      dias: Number(f[0].dias),
      mejor: Number(f[0].mejor),
      premioHasta: f[0].premio_hasta ? new Date(f[0].premio_hasta).toISOString() : null,
    });
  }

  async guardarRacha(usuarioId: string, r: RachaCuenta, ahora: Date) {
    const x = rachaSegura(r);
    await this.pool.execute(
      'INSERT INTO rachas (usuario_id, ultimo, dias, mejor, premio_hasta, actualizado) VALUES (?, ?, ?, ?, ?, ?) ' +
        'ON DUPLICATE KEY UPDATE ultimo = VALUES(ultimo), dias = VALUES(dias), mejor = VALUES(mejor), premio_hasta = VALUES(premio_hasta), actualizado = VALUES(actualizado)',
      [usuarioId, x.ultimo, x.dias, x.mejor, x.premioHasta ? new Date(x.premioHasta) : null, ahora],
    );
  }
}
