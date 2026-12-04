-- Migración para una BD ya creada con la versión anterior (NO borra datos).
-- Ejecutar una sola vez en la base de datos de la ruleta (phpMyAdmin → SQL).
ALTER TABLE rondas MODIFY numero_ganador TINYINT UNSIGNED NULL;
ALTER TABLE rondas ADD COLUMN sin_premio TINYINT(1) NOT NULL DEFAULT 0 AFTER numero_ganador;
INSERT IGNORE INTO config (clave, valor) VALUES ('segmentos_sin_premio', '3');
