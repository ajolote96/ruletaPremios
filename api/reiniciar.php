<?php
/**
 * POST api/reiniciar.php   Cabecera: X-PIN
 * REINICIA LA RULETA por completo: todos los premios vuelven a "Disponible",
 * se borran las rondas (historial) y la ruleta queda en reposo (ronda_activa = 0).
 * Conserva la lista de premios cargada (nombre/descripción) y la configuración.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
require_pin(json_body());
$pdo = db();

in_transaction($pdo, function () use ($pdo) {
    lock_ronda_activa($pdo);
    $pdo->exec('UPDATE premios SET entregado = 0, ganador_ronda = NULL');
    $pdo->exec('DELETE FROM rondas');
    cfg_set($pdo, 'ronda_activa', '0');
});

respond(build_estado($pdo));
