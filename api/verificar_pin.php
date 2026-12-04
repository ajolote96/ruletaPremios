<?php
/**
 * POST api/verificar_pin.php   Cabecera: X-PIN
 * Comprueba el PIN del operador (200 si es correcto, 401 si no).
 * Endpoint auxiliar: no forma parte del contrato mínimo, lo usa la pantalla de acceso.
 */
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

require_method('POST');
require_pin(json_body());
respond(['ok' => true]);
