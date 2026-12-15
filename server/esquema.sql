-- Base de datos de Lecturia (MySQL de Hostinger): cuentas, enlaces de entrada, sesiones,
-- suscripciones de Stripe y uso de la IA de pago. Solo CREATE TABLE IF NOT EXISTS: se puede
-- ejecutar en cada arranque sin tocar los datos.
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

CREATE TABLE IF NOT EXISTS suscripciones (
  usuario_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  plan VARCHAR(10) NOT NULL,
  estado VARCHAR(24) NOT NULL,
  periodo_inicio DATETIME NOT NULL,
  periodo_fin DATETIME NOT NULL,
  stripe_id VARCHAR(255) NOT NULL,
  actualizado DATETIME NOT NULL,
  CONSTRAINT fk_suscripciones_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clientes_stripe (
  usuario_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  cliente VARCHAR(255) NOT NULL,
  UNIQUE KEY uq_clientes_cliente (cliente),
  CONSTRAINT fk_clientes_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Veces que cada persona ha usado cada acción de pago en un periodo (mes natural o periodo pagado).
CREATE TABLE IF NOT EXISTS uso (
  usuario_id BIGINT UNSIGNED NOT NULL,
  periodo_inicio DATETIME NOT NULL,
  accion VARCHAR(24) NOT NULL,
  veces INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, periodo_inicio, accion),
  CONSTRAINT fk_uso_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lo que ha costado la IA a cada persona en el periodo (dólares).
CREATE TABLE IF NOT EXISTS uso_coste (
  usuario_id BIGINT UNSIGNED NOT NULL,
  periodo_inicio DATETIME NOT NULL,
  coste_usd DECIMAL(12,6) NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, periodo_inicio),
  CONSTRAINT fk_coste_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Gasto de todo el servicio por mes natural (UTC), para el tope global.
CREATE TABLE IF NOT EXISTS gasto_mes (
  mes CHAR(7) NOT NULL PRIMARY KEY,
  coste_usd DECIMAL(12,6) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Racha de lectura de cada cuenta (solo el último día leído y los contadores, no el historial)
-- y hasta cuándo dura el premio de una semana de Plus.
CREATE TABLE IF NOT EXISTS rachas (
  usuario_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  ultimo CHAR(10) NULL,
  dias INT UNSIGNED NOT NULL DEFAULT 0,
  mejor INT UNSIGNED NOT NULL DEFAULT 0,
  premio_hasta DATETIME NULL,
  actualizado DATETIME NOT NULL,
  CONSTRAINT fk_rachas_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Consumir un enlace (una sola vez), en una transacción:
--   SELECT email, caduca FROM enlaces_entrada WHERE huella = ? FOR UPDATE;
--   DELETE FROM enlaces_entrada WHERE huella = ?;
-- Limpieza periódica (tarea programada de Hostinger):
--   DELETE FROM enlaces_entrada WHERE caduca < UTC_TIMESTAMP();
--   DELETE FROM sesiones WHERE caduca < UTC_TIMESTAMP();
