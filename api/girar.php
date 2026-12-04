<?php
/**
 * POST api/girar.php   Body: { "numero": 0-20 }
 * La tablet la llama cuando la ruleta SE DETIENE: registra una ronda 'pendiente'.
 *  - 409 si ya hay una ronda pendiente de asignar (no se puede girar de nuevo).
 *  - 422 si el número no corresponde a ningún premio cargado.
 * Responde 201 con el estado completo.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
$body = json_body();
$pdo  = db();

$numero = $body['numero'] ?? null;
if (is_string($numero) && preg_match('/^\d{1,2}$/', $numero) === 1) {
    $numero = (int)$numero;
}
if (!is_int($numero) || $numero < NUMERO_MIN || $numero > NUMERO_MAX) {
    throw new ApiError(400, 'El campo "numero" debe ser un entero entre 0 y 20.');
}

in_transaction($pdo, function () use ($pdo, $numero) {
    $activa = lock_ronda_activa($pdo);

    if ($activa > 0) {
        $st = $pdo->prepare('SELECT estado FROM rondas WHERE id = ? FOR UPDATE');
        $st->execute([$activa]);
        if ($st->fetchColumn() === 'pendiente') {
            throw new ApiError(409, 'Hay un premio pendiente de asignar. Espera al operador.');
        }
    }

    $st = $pdo->prepare('SELECT COUNT(*) FROM premios WHERE numero = ?');
    $st->execute([$numero]);
    if ((int)$st->fetchColumn() === 0) {
        throw new ApiError(422, 'El número ' . $numero . ' no tiene premio cargado.');
    }

    $st = $pdo->prepare("INSERT INTO rondas (numero_ganador, estado) VALUES (?, 'pendiente')");
    $st->execute([$numero]);
    cfg_set($pdo, 'ronda_activa', (string)$pdo->lastInsertId());
});

respond(build_estado($pdo), 201);
