# Ruleta de premios


hola

Dos páginas sincronizadas por MySQL (vía PHP + PDO) con polling cada 1,2 s:

| Página | Archivo | Dispositivo | Quién la usa |
|---|---|---|---|
| Ruleta | `index.html` | Tablet | Participantes |
| Panel de operador | `operador.html` | Teléfono | Organizador |

Stack: HTML5, CSS3, JavaScript vanilla, PHP (PDO) y MySQL. Sin frameworks, sin CDN, sin Node.js.

## Estructura de archivos

```
ruletaPremios/
├── index.html            Ruleta (tablet)
├── operador.html         Panel de operador (teléfono)
├── schema.sql            Base de datos + 25 premios de ejemplo + PIN
├── css/styles.css
├── js/ruleta.js
├── js/operador.js
├── api/
│   ├── config.php        Credenciales de MySQL
│   ├── bootstrap.php     Utilidades comunes (PDO, errores JSON, PIN, parser CSV)
│   ├── estado.php        GET  estado actual
│   ├── girar.php         POST registra el número ganador (ronda pendiente)
│   ├── asignar.php       POST asigna premio a la ronda pendiente
│   ├── nueva_ronda.php   POST limpia la ronda actual
│   ├── importar_csv.php  POST importa premios desde CSV
│   └── verificar_pin.php POST comprueba el PIN (pantalla de acceso)
└── datos/premios_ejemplo.csv
```

## Requisitos

PHP 7.4+ (con `pdo_mysql`) y MySQL 5.7+/8 o MariaDB 10.3+. Lo más simple: **XAMPP**, WAMP o MAMP.

## 1. Crear la base de datos

```powershell
mysql -u root -p < schema.sql
```

(o importa `schema.sql` desde phpMyAdmin). Crea la base `ruleta_premios`, las tablas `premios`, `rondas`, `config`, los 25 premios de ejemplo y el PIN `1234`.
**Atención:** el script borra las tablas si ya existían.

Cambiar el PIN:

```sql
UPDATE config SET valor = '9876' WHERE clave = 'pin';
```

## 2. Configurar la conexión

Edita `api/config.php` (host, puerto, base, usuario y contraseña). En XAMPP el valor por defecto (`root`, sin contraseña) ya funciona.

## 3. Publicar y abrir las páginas

Copia la carpeta del proyecto en la raíz web (en XAMPP: `C:\xampp\htdocs\ruleta\`) y arranca Apache + MySQL. Para probar sin Apache también sirve el servidor integrado de PHP:

```powershell
php -S 0.0.0.0:8080
```

Averigua la IP de tu PC en la red (`ipconfig`, p. ej. `192.168.1.20`). **Ambos dispositivos deben estar en la misma red Wi‑Fi** (y el firewall debe permitir el puerto).

- **Tablet:** `http://192.168.1.20/ruleta/index.html`
- **Teléfono:** `http://192.168.1.20/ruleta/operador.html` → escribe el PIN. Opcionalmente `operador.html?pin=1234` entra directo (el PIN se quita de la barra de direcciones al leerlo).

## 4. Importar el CSV

En el teléfono pulsa **IMPORTAR CSV**, elige el archivo, revisa el resumen (válidos / rechazados) y confirma. Hay un ejemplo en `datos/premios_ejemplo.csv`.

Formato exacto, con encabezado:

```csv
numero,nombre,descripcion
1,Premio 1,Descripción del premio 1
2,Premio 2,Descripción del premio 2
...
25,Premio 25,Descripción del premio 25
```

Reglas:

- Separador coma o punto y coma; se toleran BOM, saltos de línea Windows (`\r\n`) y campos entre comillas (`"Hola, mundo"`).
- `numero`: entero 1–99, sin duplicados. Filas con otro número se **rechazan**.
- `nombre` obligatorio (máx. 100); `descripcion` máx. 255.
- Las filas que solo traen número y nombre (descripción y ganador vacíos, p. ej. "24,Premio 24,," que Excel deja al borrar datos) **se omiten**: la ruleta queda con las filas que sí tienen premio.
- Archivos de Excel en ANSI (Windows‑1252) se convierten solos a UTF‑8.
- Máximo 256 KB. El servidor vuelve a validar todo (no confía en el cliente).

Efecto: la lista actual se **reemplaza**. Los números presentes se actualizan conservando si ya estaban entregados; los que no vienen en el CSV se eliminan. La casilla *"Reiniciar entregas e historial"* deja todo disponible y borra las rondas.

## 5. Probar el flujo completo

1. Abre las dos páginas. Ambas muestran "En línea".
2. Tablet: pulsa **GIRAR** (o ENTER / ESPACIO). La ruleta **gira sin parar** (el botón queda deshabilitado) mientras el operador no asigne el premio.
3. Teléfono: en ≤ 2 s la cabecera muestra *Número ganador: X* · **PENDIENTE**.
4. Teléfono: elige un premio de la lista y pulsa **ASIGNAR PREMIO**.
5. Tablet: sin recargar, muestra número + nombre del premio con confeti, y el historial se actualiza. El premio pasa a *Entregado* (gris) en el teléfono.
6. Intenta asignar otra vez: *"No hay una ronda pendiente"*. Intenta elegir un premio entregado: no se puede.
7. Teléfono: **NUEVA RONDA** deja la ruleta lista (también se puede girar directamente tras asignar).

## Contrato de API

Todas las respuestas son `application/json`. Errores: `{ "ok": false, "error": "mensaje" }` con código 400 (datos), 401 (PIN), 404, 405, 409 (conflicto de estado), 413, 422 o 500.

| Endpoint | Auth | Entrada | Notas |
|---|---|---|---|
| `GET api/estado.php` | no | – | `{ ronda_activa, numero_ganador, estado, premio_asignado, premios[], historial[] }` |
| `POST api/girar.php` | no | `{ numero }` | 409 si ya hay una ronda pendiente |
| `POST api/asignar.php` | PIN | `{ premio_id }` | 409 sin ronda pendiente o premio ya entregado |
| `POST api/nueva_ronda.php` | PIN | – | descarta la ronda pendiente, `ronda_activa = 0` |
| `POST api/importar_csv.php` | PIN | `{ csv, reiniciar }` | responde también `importacion: { importados, rechazados, errores[] }` |
| `POST api/verificar_pin.php` | PIN | – | auxiliar de la pantalla de acceso |

El PIN viaja en la cabecera `X-PIN`. Todas las respuestas de escritura devuelven el mismo estado completo que `estado.php`.

## Supuestos y decisiones (ambigüedades resueltas con la opción más simple)

- **Sincronización:** polling cada 1,2 s (sin WebSockets ni SSE).
- **El número ganador es independiente del premio.** La ruleta saca un número al azar entre los cargados; el operador elige libremente qué premio se entrega (el que le indica otra persona). Se enlaza premio ↔ ronda al asignar.
- **`premios.ganador_ronda`** guarda el **id de la ronda** en la que se entregó el premio.
- **El ganador se elige en el navegador** al pulsar GIRAR y se guarda de inmediato como ronda *pendiente* (`girar.php`); la ruleta gira sin parar y solo frena (4–6 s, exactamente en ese número) cuando el operador asigna el premio o pulsa NUEVA RONDA. El operador ya ve el número en su teléfono mientras la ruleta gira. El servidor rechaza un giro si ya hay una ronda pendiente.
- **NUEVA RONDA** elimina la ronda *pendiente* sin asignar y deja `ronda_activa = 0`; las rondas ya asignadas se conservan para el historial.
- **Tras asignar**, la tablet permite girar de nuevo sin pulsar NUEVA RONDA (solo se bloquea mientras hay una ronda *pendiente*).
- **Cantidad de segmentos:** igual al número de premios cargados (de 1 a 99) más las casillas sin premio. La ruleta es dinámica: si importas un CSV con 26 filas, pasa sola a 26 casillas (en ≤ 2 s, sin recargar).
- **Seguridad mínima:** el PIN está en la tabla `config` en texto plano y se envía por HTTP en la red local; es una barrera simple, no seguridad fuerte. `girar.php` y `estado.php` no piden PIN (los usa la tablet). Para uso en Internet, sirve todo por HTTPS.
- **Estados "pendiente/asignado"** son los únicos del enum; "sin ronda" se representa con `ronda_activa = 0`.
- **Sin PHP** el navegador no puede hablar con MySQL; si tu hosting no permite PHP, habría que reimplementar los mismos seis endpoints en otro lenguaje de servidor con el mismo contrato JSON.

## Casillas "sin premio"

Además de los premios, la ruleta añade casillas grises con la leyenda **NO PREMIO**, repartidas a intervalos regulares. **Por defecto hay una cada 5 premios** (`segmentos_sin_premio = 'auto'`): 25 premios → 5 casillas NO PREMIO (30 en total); 26 premios → 5 (31 en total). Se ajusta solo al importar otro CSV. Para fijar otra cantidad:

```sql
UPDATE config SET valor = '3' WHERE clave = 'segmentos_sin_premio';      -- 0 las quita
UPDATE config SET valor = 'auto' WHERE clave = 'segmentos_sin_premio';   -- vuelve a una cada 5
```

El **operador decide el resultado** desde el teléfono mientras la ruleta gira: **1)** pulsa "SÍ, GANA PREMIO" o "NO, SIN PREMIO"; **2)** si es SÍ, elige el premio de la lista y pulsa ASIGNAR PREMIO (la ruleta frena en el número de ese premio); si es NO, pulsa CONFIRMAR: SIN PREMIO (frena en una casilla gris). Ya no hay número al azar.

**Si ya tenías la BD creada**, ejecuta una vez `migracion_sin_premio.sql` (no borra datos) y sube los archivos nuevos (`api/*.php`, `js/*.js`, `css/styles.css`).

## Reiniciar ruleta

El botón **REINICIAR RULETA** del panel (`POST api/reiniciar.php`, pide PIN y confirmación) deja todos los premios como *Disponible*, borra el historial de rondas y pone la ruleta en reposo. Conserva la lista de premios y la configuración. (Supuesto: "reiniciar" = reinicio total; para solo descartar el giro actual usa NUEVA RONDA.)

## Nombre del ganador (columna opcional del CSV)

El CSV acepta una cuarta columna **`ganador`** con el nombre de la persona que recibe cada premio:

```csv
numero,nombre,descripcion,ganador
1,Premio 1,Descripción del premio 1,Ganador 1
7,Premio 7,Descripción del premio 7,Ana López
```

- Es opcional: los CSV de 3 columnas siguen funcionando (el ganador queda vacío). Máximo 100 caracteres.
- **Teléfono:** cada tarjeta muestra "Ganador: …" y, al elegir el premio, la barra inferior dice "Seleccionado: N.º 7 · Premio 7 · Ganador: Ana López".
- **Tablet:** NO muestra el nombre del ganador ni la descripción del premio (solo número y nombre del premio). El ganador solo se ve en el teléfono del operador.
- Ejemplo: `datos/premios_ejemplo_con_ganador.csv`.
- La columna `premios.ganador` se crea sola en la BD la primera vez que la API se conecta (o ejecuta `migracion_ganador.sql`).

## Cantidad de premios (dinámica)

La ruleta tiene **tantas casillas como premios haya en el CSV importado** (números del **1 al 99**). Si cargas 26 premios, la ruleta muestra 26 casillas; si cargas 30, muestra 30. No hay que tocar código ni la BD: la API quita sola la restricción antigua (1–25) la primera vez que se conecta (`esquema_version` 5). El importador reemplaza la lista, así que los números que no vengan en el CSV desaparecen de la ruleta.
