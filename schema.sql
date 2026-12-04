-- =====================================================================
--  schema.sql · Ruleta de premios
--  Ejecutar con:  mysql -u root -p < schema.sql
--  Compatible con MySQL 5.7+ / 8.x y MariaDB 10.3+
-- =====================================================================

CREATE DATABASE IF NOT EXISTS ruleta_premios
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ruleta_premios;

-- Se recrean las tablas (¡borra datos existentes!). Orden por las claves foráneas.
DROP TABLE IF EXISTS rondas;
DROP TABLE IF EXISTS premios;
DROP TABLE IF EXISTS config;

-- ---------------------------------------------------------------------
-- premios: un registro por número de la ruleta (1-99; la ruleta tiene tantas casillas como premios).
--   ganador_ronda = id de la ronda en la que se entregó el premio.
-- ---------------------------------------------------------------------
CREATE TABLE premios (
  id             INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  numero         TINYINT UNSIGNED NOT NULL,
  nombre         VARCHAR(100)     NOT NULL,
  descripcion    VARCHAR(255)     NOT NULL DEFAULT '',
  ganador        VARCHAR(100)     NOT NULL DEFAULT '',   -- nombre de la persona ganadora (columna opcional del CSV)
  entregado      TINYINT(1)       NOT NULL DEFAULT 0,
  ganador_ronda  INT UNSIGNED     NULL,
  actualizado_en TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_premios_numero (numero),
  CONSTRAINT chk_premios_numero CHECK (numero BETWEEN 1 AND 99)  -- se aplica en MySQL 8.0.16+
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- rondas: cada giro de la ruleta.
-- ---------------------------------------------------------------------
CREATE TABLE rondas (
  id             INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  numero_ganador TINYINT UNSIGNED NULL,          -- NULL cuando cayó en una casilla sin premio
  sin_premio     TINYINT(1)       NOT NULL DEFAULT 0,
  premio_id      INT UNSIGNED     NULL,
  estado         ENUM('pendiente','asignado') NOT NULL DEFAULT 'pendiente',
  creada_en      TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_rondas_estado (estado),
  CONSTRAINT fk_rondas_premio FOREIGN KEY (premio_id)
    REFERENCES premios (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- config: estado global clave/valor.
--   ronda_activa = id de la ronda en curso ('0' = ninguna)
--   pin          = PIN del panel de operador
-- ---------------------------------------------------------------------
CREATE TABLE config (
  clave VARCHAR(50)  NOT NULL,
  valor VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (clave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO config (clave, valor) VALUES
  ('ronda_activa', '0'),
  ('segmentos_sin_premio', 'auto'), -- casillas NO PREMIO: 'auto' = una cada 5 premios; un número la fija
  ('esquema_version', '6'),        -- versión del esquema (la API migra sola si es menor)
  ('pin',         '1234');   -- CÁMBIALO:  UPDATE config SET valor='9876' WHERE clave='pin';

-- ---------------------------------------------------------------------
-- Datos de ejemplo: 25 premios (1-25)
-- ---------------------------------------------------------------------
INSERT INTO premios (numero, nombre, descripcion) VALUES
  (1,  'Premio 1',  'Descripción del premio 1'),
  (2,  'Premio 2',  'Descripción del premio 2'),
  (3,  'Premio 3',  'Descripción del premio 3'),
  (4,  'Premio 4',  'Descripción del premio 4'),
  (5,  'Premio 5',  'Descripción del premio 5'),
  (6,  'Premio 6',  'Descripción del premio 6'),
  (7,  'Premio 7',  'Descripción del premio 7'),
  (8,  'Premio 8',  'Descripción del premio 8'),
  (9,  'Premio 9',  'Descripción del premio 9'),
  (10, 'Premio 10', 'Descripción del premio 10'),
  (11, 'Premio 11', 'Descripción del premio 11'),
  (12, 'Premio 12', 'Descripción del premio 12'),
  (13, 'Premio 13', 'Descripción del premio 13'),
  (14, 'Premio 14', 'Descripción del premio 14'),
  (15, 'Premio 15', 'Descripción del premio 15'),
  (16, 'Premio 16', 'Descripción del premio 16'),
  (17, 'Premio 17', 'Descripción del premio 17'),
  (18, 'Premio 18', 'Descripción del premio 18'),
  (19, 'Premio 19', 'Descripción del premio 19'),
  (20, 'Premio 20', 'Descripción del premio 20'),
  (21, 'Premio 21', 'Descripción del premio 21'),
  (22, 'Premio 22', 'Descripción del premio 22'),
  (23, 'Premio 23', 'Descripción del premio 23'),
  (24, 'Premio 24', 'Descripción del premio 24'),
  (25, 'Premio 25', 'Descripción del premio 25');
