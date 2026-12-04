<?php
/**
 * POST api/importar_csv.php   Cabecera: X-PIN
 * Body: { "csv": "<texto del archivo>", "reiniciar": false }
 *
 * Formato (con encabezado):  numero,nombre,descripcion[,ganador]   (coma o punto y coma)
 * Reglas: número 1-99 sin duplicados (la ruleta tendrá tantas casillas como filas), nombre obligatorio (<=100), descripción <=255, ganador <=100 (opcional).
 *
 * Reemplaza la lista de premios:
 *  - actualiza nombre/descripción de los números presentes (conserva su estado de entrega),
 *  - elimina los números que ya no vienen en el CSV,
 *  - si "reiniciar" = true: además marca todo como disponible y borra las rondas.
 * Responde el estado completo + "importacion": { importados, rechazados, errores:[{fila,motivo}] }.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

const CSV_MAX_BYTES = 262144; // 256 KB

require_method('POST');
$body = json_body();
require_pin($body);
$pdo = db();

$csv = $body['csv'] ?? null;
if (!is_string($csv) || trim($csv) === '') {
    throw new ApiError(400, 'Falta el contenido del CSV (campo "csv").');
}
if (strlen($csv) > CSV_MAX_BYTES) {
    throw new ApiError(413, 'El CSV supera el tamaño máximo (256 KB).');
}
$reiniciar = !empty($body['reiniciar']);

$res = parse_premios_csv($csv);
if (count($res['validas']) === 0) {
    throw new ApiError(422, 'No hay filas válidas para importar.', [
        'importacion' => [
            'importados' => 0,
            'rechazados' => count($res['rechazadas']),
            'errores'    => array_slice($res['rechazadas'], 0, 50),
        ],
    ]);
}

in_transaction($pdo, function () use ($pdo, $res, $reiniciar) {
    lock_ronda_activa($pdo);

    // Quita los números que ya no están en el CSV
    $numeros = array_map(function ($r) { return $r[0]; }, $res['validas']);
    $marcas  = implode(',', array_fill(0, count($numeros), '?'));
    $pdo->prepare("DELETE FROM premios WHERE numero NOT IN ($marcas)")->execute($numeros);

    // Inserta o actualiza el resto
    $up = $pdo->prepare('INSERT INTO premios (numero, nombre, descripcion, ganador) VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE nombre = VALUES(nombre), descripcion = VALUES(descripcion),
                                                 ganador = VALUES(ganador)');
    foreach ($res['validas'] as $r) {
        $up->execute($r);
    }

    if ($reiniciar) {
        $pdo->exec('UPDATE premios SET entregado = 0, ganador_ronda = NULL');
        $pdo->exec('DELETE FROM rondas');
        cfg_set($pdo, 'ronda_activa', '0');
    }
});

$estado = build_estado($pdo);
$estado['importacion'] = [
    'importados' => count($res['validas']),
    'rechazados' => count($res['rechazadas']),
    'errores'    => array_slice($res['rechazadas'], 0, 50),
];
respond($estado);
