<?php
/**
 * POST api/nueva_ronda.php   Cabecera: X-PIN
 * Deja la ruleta lista para el siguiente participante:
 *  - descarta una ronda 'pendiente' sin asignar (si la hubiera),
 *  - pone ronda_activa = 0 (las rondas ya asignadas se conservan en el historial).
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
require_pin(json_body());
$pdo = db();

in_transaction($pdo, function () use ($pdo) {
    lock_ronda_activa($pdo);
    $pdo->exec("DELETE FROM rondas WHERE estado = 'pendiente'");
    cfg_set($pdo, 'ronda_activa', '0');
});

respond(build_estado($pdo));
