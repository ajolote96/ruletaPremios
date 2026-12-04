<?php
/**
 * GET api/estado.php
 * Estado actual: { ronda_activa, numero_ganador (null hasta que el operador resuelve), sin_premio, estado, premio_asignado, premios:[...], historial:[...] }
 * Lo consultan por polling la tablet (index.html) y el teléfono (operador.html).
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('GET');
respond(build_estado(db()));
