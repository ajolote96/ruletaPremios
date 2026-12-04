-- Migración: añade el nombre del ganador a cada premio (NO borra datos).
-- Opcional: la API también la aplica sola la primera vez que se conecta.
ALTER TABLE premios ADD COLUMN ganador VARCHAR(100) NOT NULL DEFAULT '' AFTER descripcion;
