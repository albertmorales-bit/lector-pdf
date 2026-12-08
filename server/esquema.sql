-- Base de datos del Lector (MySQL de Hostinger). Fase 2: cuentas, enlaces de entrada y sesiones.
-- Las tablas de suscripciones y uso llegan en las fases 3 y 4.
-- Enlaces y sesiones se guardan como huella SHA-256 (64 caracteres hex), nunca tal cual.

CREATE TABLE IF NOT EXISTS usuarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  creado DATETIME NOT NULL,
  UNIQUE KEY uq_usuarios_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS enlaces_entrada (
  huella CHAR(64) NOT NULL PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  caduca DATETIME NOT NULL,
  KEY ix_enlaces_caduca (caduca)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sesiones (
  huella CHAR(64) NOT NULL PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  caduca DATETIME NOT NULL,
  KEY ix_sesiones_usuario (usuario_id),
  KEY ix_sesiones_caduca (caduca),
  CONSTRAINT fk_sesiones_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Consumir un enlace (una sola vez), en una transacción:
--   SELECT email, caduca FROM enlaces_entrada WHERE huella = ? FOR UPDATE;
--   DELETE FROM enlaces_entrada WHERE huella = ?;
-- Limpieza periódica (tarea programada de Hostinger):
--   DELETE FROM enlaces_entrada WHERE caduca < UTC_TIMESTAMP();
--   DELETE FROM sesiones WHERE caduca < UTC_TIMESTAMP();
