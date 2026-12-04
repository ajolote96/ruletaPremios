<?php
/**
 * POST api/asignar.php   Cabecera: X-PIN
 *   Body: { "premio_id": <premios.id> }   ó   { "sin_premio": true }
 * El operador resuelve la ronda pendiente (la ruleta está girando):
 *  - premio_id : premio.entregado = 1, premio.ganador_ronda = id ronda, ronda.premio_id = premio,
 *                ronda.numero_ganador = número del premio (donde frena la ruleta), estado 'asignado'.
 *  - sin_premio: la ruleta frenará en una casilla sin premio; ronda 'asignado' sin premio.
 *  - 401 PIN incorrecto · 409 no hay ronda pendiente / premio ya entregado · 404 premio inexistente.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
$body = json_body();
require_pin($body);
$pdo = db();

$sinPremio = !empty($body['sin_premio']);
$premioId = $body['premio_id'] ?? null;
if (!$sinPremio) {
    if (is_string($premioId) && ctype_digit($premioId)) {
        $premioId = (int)$premioId;
    }
    if (!is_int($premioId) || $premioId <= 0) {
        throw new ApiError(400, 'Indica "premio_id" o "sin_premio": true.');
    }
}

in_transaction($pdo, function () use ($pdo, $premioId, $sinPremio) {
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

    if ($sinPremio) {
        $pdo->prepare("UPDATE rondas SET sin_premio = 1, estado = 'asignado' WHERE id = ?")
            ->execute([(int)$ronda['id']]);
        return;
    }

    $st = $pdo->prepare('SELECT id, numero, entregado FROM premios WHERE id = ? FOR UPDATE');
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
    $pdo->prepare("UPDATE rondas SET premio_id = ?, numero_ganador = ?, estado = 'asignado' WHERE id = ?")
        ->execute([$premioId, (int)$premio['numero'], (int)$ronda['id']]);
});

respond(build_estado($pdo));
