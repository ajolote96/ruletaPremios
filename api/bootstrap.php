<?php
/**
 * bootstrap.php · utilidades comunes de todos los endpoints.
 * Compatible con PHP 7.4+.
 *
 * - Respuestas siempre JSON (UTF-8) y sin caché.
 * - Errores como excepciones ApiError -> código HTTP + {"ok":false,"error":"..."}.
 * - Todas las consultas usan sentencias preparadas PDO.
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');

const NUMERO_MIN = 1;
const NUMERO_MAX = 99;   // la ruleta tiene tantas casillas como premios cargados (hasta 99)

/** Error controlado de la API con su código HTTP. */
class ApiError extends RuntimeException
{
    private $status;
    private $extra;

    public function __construct(int $status, string $message, array $extra = [])
    {
        parent::__construct($message, $status);
        $this->status = $status;
        $this->extra  = $extra;
    }

    public function getStatus(): int { return $this->status; }
    public function getExtra(): array { return $this->extra; }
}

// Cualquier excepción no capturada termina como JSON (sin filtrar detalles internos).
set_exception_handler(function ($e) {
    if ($e instanceof ApiError) {
        $status = $e->getStatus();
        $body   = array_merge(['ok' => false, 'error' => $e->getMessage()], $e->getExtra());
    } else {
        error_log('[ruleta] ' . get_class($e) . ': ' . $e->getMessage());
        $status = 500;
        $body   = ['ok' => false, 'error' => 'Error interno del servidor.'];
    }
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
});

/** Envía la respuesta JSON y termina. */
function respond($data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** Exige el método HTTP indicado (405 si no coincide). */
function require_method(string $method): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
        header('Allow: ' . $method);
        throw new ApiError(405, 'Método no permitido. Usa ' . $method . '.');
    }
}

/** Lee el cuerpo JSON de la petición (400 si es inválido). */
function json_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        throw new ApiError(400, 'El cuerpo de la petición debe ser JSON válido.');
    }
    return $data;
}

/** Conexión PDO única por petición. */
function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $c   = require __DIR__ . '/config.php';
    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s',
        $c['db_host'], $c['db_port'], $c['db_name'], $c['db_charset']);
    try {
        $pdo = new PDO($dsn, $c['db_user'], $c['db_pass'], [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES   => false,
        ]);
    } catch (PDOException $e) {
        error_log('[ruleta] Conexión MySQL fallida: ' . $e->getMessage());
        throw new ApiError(500, 'No se pudo conectar a la base de datos. Revisa api/config.php.');
    }
    asegurar_version_6($pdo);
    return $pdo;
}

/**
 * Migración automática (una sola vez; queda marcada en config.esquema_version = '3'):
 *  - añade la columna premios.ganador si aún no existe,
 *  - quita la restricción CHECK antigua (0–20 o 1–21) para permitir los premios 1–25.
 * Así el sitio no falla si se despliega antes de ejecutar las migraciones a mano.
 */
function asegurar_esquema(PDO $pdo): void
{
    if (cfg_get($pdo, 'esquema_version') === '3') {
        return;
    }

    $st = $pdo->query("SHOW COLUMNS FROM premios LIKE 'ganador'");
    if ($st->fetch() === false) {
        $pdo->exec("ALTER TABLE premios ADD COLUMN ganador VARCHAR(100) NOT NULL DEFAULT '' AFTER descripcion");
    }

    try {
        $st = $pdo->query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
                           WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'chk_premios_numero'
                             AND CHECK_CLAUSE NOT LIKE '%25%'");
        if ((int)$st->fetchColumn() > 0) {
            try {
                $pdo->exec('ALTER TABLE premios DROP CONSTRAINT chk_premios_numero'); // MySQL 8.0.19+ / MariaDB
            } catch (PDOException $e) {
                $pdo->exec('ALTER TABLE premios DROP CHECK chk_premios_numero');      // MySQL 8.0.16–8.0.18
            }
        }
    } catch (PDOException $e) {
        // MySQL 5.7 no tiene CHECK_CONSTRAINTS (y tampoco aplica los CHECK): nada que hacer.
        error_log('[ruleta] Migración CHECK omitida: ' . $e->getMessage());
    }

    cfg_set($pdo, 'esquema_version', '3');
}

/**
 * Migración v4 (una sola vez):
 *  - la ruleta pasa a tener SOLO los premios, sin casillas grises "sin premio"
 *    (segmentos_sin_premio = 0; se puede volver a activar después en config),
 *  - si la BD aún tiene los 21 premios de EJEMPLO antiguos (0–20, "Premio N"), los cambia por
 *    los 25 de ejemplo (1–25). Si ya importaste premios propios, NO se tocan.
 */
function asegurar_version_4(PDO $pdo): void
{
    if (cfg_get($pdo, 'esquema_version') === '4') {
        return;
    }
    asegurar_esquema($pdo);

    in_transaction($pdo, function () use ($pdo) {
        cfg_set($pdo, 'segmentos_sin_premio', '0');

        $filas = $pdo->query('SELECT numero, nombre FROM premios ORDER BY numero')->fetchAll();
        $sonEjemplo = count($filas) === 21;
        foreach ($filas as $i => $f) {
            if ((int)$f['numero'] !== $i || $f['nombre'] !== 'Premio ' . $i) { $sonEjemplo = false; break; }
        }
        if ($sonEjemplo) {
            $pdo->exec('DELETE FROM rondas');
            $pdo->exec('DELETE FROM premios');
            $ins = $pdo->prepare('INSERT INTO premios (numero, nombre, descripcion) VALUES (?, ?, ?)');
            for ($n = 1; $n <= 25; $n++) {
                $ins->execute([$n, 'Premio ' . $n, 'Descripción del premio ' . $n]);
            }
            cfg_set($pdo, 'ronda_activa', '0');
        }
        cfg_set($pdo, 'esquema_version', '4');
    });
}

/**
 * Migración v5 (una sola vez): la cantidad de premios ya no es fija.
 * Quita la restricción CHECK de la columna numero (que limitaba a 1–25); el rango
 * permitido (NUMERO_MIN–NUMERO_MAX) lo valida la API al importar el CSV.
 */
function asegurar_version_5(PDO $pdo): void
{
    if (cfg_get($pdo, 'esquema_version') === '5') {
        return;
    }
    asegurar_version_4($pdo);

    try {
        $st = $pdo->query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
                           WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'chk_premios_numero'");
        if ((int)$st->fetchColumn() > 0) {
            try {
                $pdo->exec('ALTER TABLE premios DROP CONSTRAINT chk_premios_numero'); // MySQL 8.0.19+ / MariaDB
            } catch (PDOException $e) {
                $pdo->exec('ALTER TABLE premios DROP CHECK chk_premios_numero');      // MySQL 8.0.16–8.0.18
            }
        }
    } catch (PDOException $e) {
        // MySQL 5.7 no tiene CHECK_CONSTRAINTS (y tampoco aplica los CHECK): nada que hacer.
        error_log('[ruleta] Migración v5 CHECK omitida: ' . $e->getMessage());
    }
    cfg_set($pdo, 'esquema_version', '5');
}

/** Migración v6 (una sola vez): casillas NO PREMIO automáticas (una cada 5 premios). */
function asegurar_version_6(PDO $pdo): void
{
    if (cfg_get($pdo, 'esquema_version') === '6') {
        return;
    }
    asegurar_version_5($pdo);
    cfg_set($pdo, 'segmentos_sin_premio', 'auto');
    cfg_set($pdo, 'esquema_version', '6');
}

/** Ejecuta $fn dentro de una transacción (rollback automático si falla). */
function in_transaction(PDO $pdo, callable $fn)
{
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/** Lee una clave de la tabla config (null si no existe). */
function cfg_get(PDO $pdo, string $key): ?string
{
    $st = $pdo->prepare('SELECT valor FROM config WHERE clave = ?');
    $st->execute([$key]);
    $v = $st->fetchColumn();
    return $v === false ? null : (string)$v;
}

/** Escribe (inserta o actualiza) una clave de config. */
function cfg_set(PDO $pdo, string $key, string $value): void
{
    $st = $pdo->prepare('INSERT INTO config (clave, valor) VALUES (?, ?)
                         ON DUPLICATE KEY UPDATE valor = VALUES(valor)');
    $st->execute([$key, $value]);
}

/**
 * Bloquea la fila 'ronda_activa' (FOR UPDATE) para serializar girar/asignar/nueva_ronda
 * y devuelve el id de la ronda activa (0 = ninguna). Llamar dentro de una transacción.
 */
function lock_ronda_activa(PDO $pdo): int
{
    $pdo->exec("INSERT IGNORE INTO config (clave, valor) VALUES ('ronda_activa', '0')");
    $st = $pdo->prepare('SELECT valor FROM config WHERE clave = ? FOR UPDATE');
    $st->execute(['ronda_activa']);
    return (int)$st->fetchColumn();
}

/**
 * Cantidad de casillas "sin premio" que se añaden a la ruleta (config 'segmentos_sin_premio').
 * Por defecto 'auto' = una casilla NO PREMIO cada 5 premios (26 premios → 5 casillas).
 * Un número fija la cantidad: UPDATE config SET valor='0' WHERE clave='segmentos_sin_premio';
 */
function segmentos_sin_premio(PDO $pdo, int $nPremios): int
{
    $v = cfg_get($pdo, 'segmentos_sin_premio');
    if ($v === null || $v === 'auto') {
        return intdiv($nPremios, 5);
    }
    return max(0, min(99, (int)$v));
}

/** Valida el PIN del operador (cabecera X-PIN o campo "pin" del JSON). 401 si falla. */
function require_pin(array $body = []): void
{
    $pin   = (string)(cfg_get(db(), 'pin') ?? '');
    $given = $_SERVER['HTTP_X_PIN'] ?? ($body['pin'] ?? '');
    $given = is_scalar($given) ? (string)$given : '';
    if ($pin === '' || !hash_equals($pin, $given)) {
        usleep(400000); // frena la fuerza bruta
        throw new ApiError(401, 'PIN incorrecto.');
    }
}

/** Longitud en caracteres UTF-8. */
function ulen(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
}

/**
 * Estado completo que consumen la tablet y el teléfono.
 * Es la respuesta de estado.php y también de girar/asignar/nueva_ronda/importar_csv.
 */
function build_estado(PDO $pdo): array
{
    // Premios (ordenados por número)
    $premios = [];
    foreach ($pdo->query('SELECT id, numero, nombre, descripcion, ganador, entregado, ganador_ronda
                          FROM premios ORDER BY numero')->fetchAll() as $r) {
        $premios[] = [
            'id'            => (int)$r['id'],
            'numero'        => (int)$r['numero'],
            'nombre'        => (string)$r['nombre'],
            'descripcion'   => (string)$r['descripcion'],
            'ganador'       => (string)$r['ganador'],      // nombre de la persona (columna opcional del CSV)
            'entregado'     => (int)$r['entregado'] === 1,
            'ganador_ronda' => $r['ganador_ronda'] === null ? null : (int)$r['ganador_ronda'],
        ];
    }

    // Ronda activa (si existe)
    $activaId = (int)(cfg_get($pdo, 'ronda_activa') ?? 0);
    $ronda    = null;
    if ($activaId > 0) {
        $st = $pdo->prepare('SELECT id, numero_ganador, premio_id, estado, sin_premio FROM rondas WHERE id = ?');
        $st->execute([$activaId]);
        $ronda = $st->fetch() ?: null;
    }

    $premioAsignado = null;
    if ($ronda && $ronda['premio_id'] !== null) {
        foreach ($premios as $p) {
            if ($p['id'] === (int)$ronda['premio_id']) {
                $premioAsignado = $p;
                break;
            }
        }
    }

    // Últimas 5 rondas ya asignadas
    $historial = [];
    // (LEFT JOIN: las rondas "sin premio" no tienen premio vinculado)
    $rows = $pdo->query("SELECT r.id, r.numero_ganador, r.sin_premio, p.numero AS premio_numero, p.nombre AS premio_nombre, p.ganador AS premio_ganador
                         FROM rondas r LEFT JOIN premios p ON p.id = r.premio_id
                         WHERE r.estado = 'asignado' AND (r.premio_id IS NOT NULL OR r.sin_premio = 1)
                         ORDER BY r.id DESC LIMIT 5")->fetchAll();
    foreach ($rows as $h) {
        $sin = (int)$h['sin_premio'] === 1;
        $historial[] = [
            'ronda_id'       => (int)$h['id'],
            'numero_ganador' => $sin ? null : (int)$h['numero_ganador'],
            'sin_premio'     => $sin,
            'premio_numero'  => $sin ? null : (int)$h['premio_numero'],
            'premio_nombre'  => $sin ? 'No premio' : (string)$h['premio_nombre'],
            'premio_ganador' => $sin ? '' : (string)$h['premio_ganador'],
        ];
    }

    $sinPremio = $ronda && (int)$ronda['sin_premio'] === 1;

    return [
        'ok'              => true,
        'ronda_activa'    => $ronda ? (int)$ronda['id'] : null,
        'numero_ganador'  => ($ronda && !$sinPremio && $ronda['numero_ganador'] !== null) ? (int)$ronda['numero_ganador'] : null,
        'sin_premio'      => $sinPremio,                       // la ronda actual salió en un segmento sin premio
        'segmentos_sin_premio' => segmentos_sin_premio($pdo, count($premios)),  // casillas sin premio que se añaden a la ruleta
        'estado'          => $ronda ? $ronda['estado'] : null, // 'pendiente' | 'asignado' | null
        'premio_asignado' => $premioAsignado,
        'premios'         => $premios,
        'historial'       => $historial,
        'version_app'     => version_app(),   // las páginas se recargan solas si cambia
    ];
}

/**
 * Parsea y valida el texto de un CSV de premios.
 * Devuelve ['validas' => [[numero,nombre,descripcion,ganador],...], 'rechazadas' => [['fila'=>n,'motivo'=>'...'],...]].
 * Lanza ApiError(422) si el encabezado es incorrecto o el archivo está vacío.
 * Tolera BOM, saltos de línea Windows/Mac, separador coma o punto y coma, y campos entre comillas.
 */
function parse_premios_csv(string $text): array
{
    $text = preg_replace('/^\xEF\xBB\xBF/', '', $text);          // BOM UTF-8
    if (preg_match('//u', $text) !== 1) {
        throw new ApiError(422, 'El archivo no está codificado en UTF-8.');
    }
    $text = str_replace(["\r\n", "\r"], "\n", $text);             // saltos de línea Windows/Mac

    // Detecta el separador mirando la primera línea no vacía
    $first = '';
    foreach (explode("\n", $text) as $line) {
        if (trim($line) !== '') { $first = $line; break; }
    }
    if ($first === '') {
        throw new ApiError(422, 'El archivo CSV está vacío.');
    }
    $delim = substr_count($first, ';') > substr_count($first, ',') ? ';' : ',';

    $h = fopen('php://memory', 'r+');
    fwrite($h, $text);
    rewind($h);

    // Encabezado: numero,nombre,descripcion[,ganador] (sin distinguir mayúsculas ni tildes)
    $header = fgetcsv($h, 0, $delim, '"', '');
    $norm   = array_map(function ($c) {
        $c = strtolower(trim((string)$c));
        return strtr($c, ['ó' => 'o', 'Ó' => 'o', 'á' => 'a', 'é' => 'e', 'í' => 'i', 'ú' => 'u']);
    }, $header ?: []);
    $conGanador = $norm === ['numero', 'nombre', 'descripcion', 'ganador'];
    $columnas   = $conGanador ? 4 : 3;
    if (!$conGanador && $norm !== ['numero', 'nombre', 'descripcion']) {
        fclose($h);
        throw new ApiError(422, 'Encabezado inválido. Debe ser: numero,nombre,descripcion,ganador (la columna ganador es opcional)');
    }

    $validas = [];
    $rechazadas = [];
    $vistos = [];
    $fila = 1; // el encabezado es la fila 1
    while (($r = fgetcsv($h, 0, $delim, '"', '')) !== false) {
        $fila++;
        if ($r === [null]) { continue; } // línea en blanco
        if (count(array_filter($r, function ($v) { return trim((string)$v) !== ''; })) === 0) { continue; }

        $motivo = null;
        $numero = trim((string)($r[0] ?? ''));
        $nombre = trim((string)($r[1] ?? ''));
        $desc   = trim((string)($r[2] ?? ''));
        $ganador = $conGanador ? trim((string)($r[3] ?? '')) : '';

        if (count($r) < 2)               { $motivo = 'Faltan columnas (se esperan ' . $columnas . ').'; }
        elseif (count($r) > $columnas)           { $motivo = 'Sobran columnas: si el texto lleva comas, enciérralo entre comillas.'; }
        elseif (preg_match('/^\d{1,2}$/', $numero) !== 1 || (int)$numero < NUMERO_MIN || (int)$numero > NUMERO_MAX) {
                                           $motivo = 'Número inválido o fuera de ' . NUMERO_MIN . '–' . NUMERO_MAX . '.'; }
        elseif (isset($vistos[(int)$numero])) { $motivo = 'Número duplicado.'; }
        elseif ($nombre === '')          { $motivo = 'El nombre está vacío.'; }
        elseif ($desc === '' && $ganador === '') { $motivo = 'Fila sin premio (descripción y ganador vacíos): se omite.'; }
        elseif (ulen($nombre) > 100)     { $motivo = 'El nombre supera 100 caracteres.'; }
        elseif (ulen($desc) > 255)       { $motivo = 'La descripción supera 255 caracteres.'; }
        elseif (ulen($ganador) > 100)   { $motivo = 'El nombre del ganador supera 100 caracteres.'; }

        if ($motivo !== null) {
            $rechazadas[] = ['fila' => $fila, 'motivo' => $motivo];
            continue;
        }
        $vistos[(int)$numero] = true;
        $validas[] = [(int)$numero, $nombre, $desc, $ganador];
    }
    fclose($h);
    return ['validas' => $validas, 'rechazadas' => $rechazadas];
}

/**
 * Versión publicada de la web: el número ?v=N con el que index.html carga ruleta.js.
 * La tablet y el teléfono la comparan con la suya y se recargan solos tras un despliegue.
 */
function version_app(): string
{
    static $v = null;
    if ($v === null) {
        $html = @file_get_contents(__DIR__ . '/../index.html');
        $v = ($html !== false && preg_match('/ruleta\.js\?v=(\d+)/', $html, $m)) ? $m[1] : '';
    }
    return $v;
}
