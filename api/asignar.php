<?php
/**
 * POST api/asignar.php   Cabecera: X-PIN   Body: { "premio_id": <premios.id> }
 * Asigna el premio a la ronda pendiente:
 *   premio.entregado = 1, premio.ganador_ronda = id de la ronda, ronda.premio_id = premio, ronda.estado = 'asignado'.
 *  - 401 PIN incorrecto · 409 no hay ronda pendiente / premio ya entregado · 404 premio inexistente.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
$body = json_body();
require_pin($body);
$pdo = db();

$premioId = $body['premio_id'] ?? null;
if (is_string($premioId) && ctype_digit($premioId)) {
    $premioId = (int)$premioId;
}
if (!is_int($premioId) || $premioId <= 0) {
    throw new ApiError(400, 'El campo "premio_id" es obligatorio.');
}

in_transaction($pdo, function () use ($pdo, $premioId) {
    $activa = lock_ronda_activa($pdo);

    $ronda = null;
    if ($activa > 0) {
        $st = $pdo->prepare('SELECT id, estado FROM rondas WHERE id = ? FOR UPDATE');
        $st->execute([$activa]);
        $ronda = $st->fetch() ?: null;
    }
    if (!$ronda || $ronda['estado'] !== 'pendiente') {
        throw new ApiError(409, 'No hay una ronda pendiente: la ruleta debe girar primero.');
    }

    $st = $pdo->prepare('SELECT id, entregado FROM premios WHERE id = ? FOR UPDATE');
    $st->execute([$premioId]);
    $premio = $st->fetch();
    if (!$premio) {
        throw new ApiError(404, 'El premio no existe.');
    }
    if ((int)$premio['entregado'] === 1) {
        throw new ApiError(409, 'Ese premio ya fue entregado.');
    }

    $pdo->prepare('UPDATE premios SET entregado = 1, ganador_ronda = ? WHERE id = ?')
        ->execute([(int)$ronda['id'], $premioId]);
    $pdo->prepare("UPDATE rondas SET premio_id = ?, estado = 'asignado' WHERE id = ?")
        ->execute([$premioId, (int)$ronda['id']]);
});

respond(build_estado($pdo));
