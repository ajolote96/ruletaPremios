<?php
/**
 * POST api/girar.php   (sin cuerpo)
 * La tablet la llama al PULSAR GIRAR: registra una ronda 'pendiente' (resultado aún sin decidir).
 * El operador decide después con asignar.php si la ruleta da premio o no.
 *  - 409 si ya hay una ronda pendiente de asignar (no se puede girar de nuevo).
 * Responde 201 con el estado completo.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
$pdo = db();

in_transaction($pdo, function () use ($pdo) {
    $activa = lock_ronda_activa($pdo);

    if ($activa > 0) {
        $st = $pdo->prepare('SELECT estado FROM rondas WHERE id = ? FOR UPDATE');
        $st->execute([$activa]);
        if ($st->fetchColumn() === 'pendiente') {
            throw new ApiError(409, 'Hay una ronda pendiente de resolver. Espera al operador.');
        }
    }

    $pdo->exec("INSERT INTO rondas (numero_ganador, sin_premio, estado) VALUES (NULL, 0, 'pendiente')");
    cfg_set($pdo, 'ronda_activa', (string)$pdo->lastInsertId());
});

respond(build_estado($pdo), 201);
