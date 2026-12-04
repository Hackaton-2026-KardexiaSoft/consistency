# Agente de captura del Time Tracker

Programa para Windows que registra en qué aplicación, ventana y sitio trabaja cada
colaborador, para conciliar sus horas por cliente en la app web (ERS v0.3, CU-01). Escribe
directo en Firestore con la sesión del propio colaborador, igual que la app web.

## Qué captura y qué no

Captura, mientras la PC está en uso:

- El nombre de la aplicación al frente (`excel.exe`, `brave.exe`, `mstsc.exe`…).
- El título de esa ventana.
- En Brave, Chrome o Edge (con la extensión instalada): el sitio y la ruta de la pestaña
  activa, **sin parámetros** (`https://sat.gob.mx/aplicacion`, nunca lo que va después de `?` o `#`).
- Los periodos de inactividad (sin teclado ni ratón, o con la sesión de Windows bloqueada).
- Un estado en vivo del equipo para el monitor (cada ~15 s).

**No** toma capturas de pantalla, **no** registra teclas, **no** lee el contenido de las
páginas ni de los documentos. Las aplicaciones y dominios excluidos por la administradora
(`trackerSettings/params`) nunca salen de la PC, y con la pausa privada no se registra nada.

## Requisitos

- Windows 10 u 11 (sin permisos de administrador).
- Python 3.11 o mayor ([python.org](https://www.python.org/downloads/windows/); marcar
  "Add python.exe to PATH" o dejar el lanzador `py`).
- Para las URLs: Brave, Chrome o Edge 120 o mayor con la extensión de `extension\`.
  En otros navegadores (Firefox) se registran la aplicación y el título, sin URL.
- La `apiKey` y el `projectId` de Firebase: se toman del `.env` de la raíz del repositorio
  (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`) o de `config.json` (ver abajo).

## Instalación

Desde la raíz del repositorio, en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1
```

El instalador:

1. Busca Python 3.11+ y crea un entorno en `%LOCALAPPDATA%\TimeTrackerAgent\venv` con las
   dependencias de `requirements.txt` (si el agente ya estaba corriendo, lo detiene para
   actualizarlo y lo vuelve a arrancar).
2. Crea el acceso directo **Time Tracker - agente** en la carpeta Inicio del usuario
   (`shell:startup`): arranca el agente con `pythonw` (sin ventana) al entrar a Windows.
3. Crea en el menú Inicio > Time Tracker: **Time Tracker - agente** (para abrirlo a mano) y
   **Time Tracker - iniciar sesión** (aviso de privacidad y login).
4. Corre el primer inicio (ver abajo) y deja el agente corriendo en segundo plano.
5. Muestra cómo cargar la extensión y copia su carpeta al portapapeles.

Opciones: `-ApiKey` y `-ProjectId` (si no hay `.env`; se guardan en `config.json`),
`-Python C:\ruta\python.exe`, `-SinConfigurar` (no pide aviso ni login) y `-SinIniciar`
(no arranca el agente). Se puede volver a correr para actualizar.

El agente corre desde esta carpeta del repositorio: si la mueves, vuelve a correr el instalador.

### Extensión del navegador (Brave)

1. Abre `brave://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Clic en **Cargar descomprimida** y elige la carpeta `agent\extension` de este repositorio.

En Chrome o Edge es igual con `chrome://extensions` o `edge://extensions`. La extensión
("Time Tracker: pestaña activa") solo manda el sitio y la ruta de la pestaña activa a
`http://127.0.0.1:8765`, donde escucha el agente; no lee el contenido de las páginas.

### Desinstalación

```powershell
powershell -ExecutionPolicy Bypass -File .\agent\desinstalar.ps1
```

Detiene el agente y borra los accesos directos y el entorno de Python. Conserva
`%APPDATA%\TimeTrackerAgent` (sesión y eventos pendientes) salvo que pases `-BorrarDatos`.
La extensión se quita a mano desde `brave://extensions`.

## Primer inicio: aviso y login

La primera vez (`instalar.ps1` lo hace con `--configurar`) el agente:

1. Muestra el **aviso de privacidad** y no captura nada hasta que el colaborador lo acepta
   (se guarda `consentAt`).
2. Pide **correo y contraseña** de la cuenta del Time Tracker. Solo se guarda el
   `refreshToken`, cifrado con DPAPI (solo la misma cuenta de Windows lo puede abrir); nunca
   la contraseña ni el `idToken`.
3. Verifica que el usuario exista y esté activo (`users/{uid}.active`).

El login por consola **solo** ocurre al arrancar: sin sesión guardada, con `--login` o con
`--configurar`. Si el agente arranca sin consola (acceso de Inicio) y falta el aviso o la
sesión, muestra un cuadro con las instrucciones y termina.

### Si la sesión vence mientras corre

El agente no pide nada: sigue capturando, guarda los eventos en la cola cifrada, deja de
enviar y avisa una vez (en la bitácora y, sin consola, con un cuadro). Para reanudar el envío,
abre **Time Tracker - iniciar sesión** del menú Inicio (o `python agente_firestore.py --login`):
el agente que ya corre toma la sesión nueva en menos de un minuto y manda lo pendiente.

### Usuario inactivo

Cada 10 minutos (y en cuanto Firestore rechaza un envío por permisos) el agente relee `users/{uid}`. Si el usuario
quedó inactivo (`active == false`), se borró o su cuenta de Auth está deshabilitada, deja de
capturar y termina (RF-CAP-08).

## Uso diario

- **Pausa privada:** desde el ícono de la bandeja (si están `pystray` y `Pillow`) o creando el
  archivo `%APPDATA%\TimeTrackerAgent\PAUSA` (bórralo para reanudar). En pausa no se registra
  nada y el monitor muestra `PAUSED`; ese tiempo no cuenta como inactividad.
- **Sin red:** los eventos se guardan en `%APPDATA%\TimeTrackerAgent\cola.db` (SQLite, cada
  evento cifrado con DPAPI) y se reenvían solos cuando vuelve la conexión. El id del evento es
  `{deviceId}_{inicio}`, así que reenviar nunca duplica. Si al entrar a Windows todavía no hay
  red, el agente espera y reintenta (10 s a 5 min) antes de empezar.
- **Una sola instancia:** si ya hay un agente corriendo, otro que se abra termina solo.
- **Bitácora:** con `pythonw` los mensajes van a `%APPDATA%\TimeTrackerAgent\agente.log`
  (se rota al pasar de 1 MB).
- **Cambiar de cuenta en la misma PC:** `--logout`, luego `--login`. Los eventos pendientes de
  la cuenta anterior se apartan y se envían si esa cuenta vuelve a entrar en el equipo.

### Argumentos

```text
python agente_firestore.py                # captura (pide aviso y login si faltan y hay consola)
python agente_firestore.py --login        # inicia sesión otra vez y captura
python agente_firestore.py --configurar   # aviso y login si hacen falta; termina sin capturar
python agente_firestore.py --logout       # olvida la sesión guardada
python agente_firestore.py --configurar --pausar   # igual, pero espera Enter al final (acceso del menú)
```

## Cómo arma los eventos

- Muestrea cada 5 s la ventana al frente, la URL que manda la extensión y el tiempo sin
  teclado ni ratón (`GetLastInputInfo`, con `GetTickCount` en 32 bits sin signo para que no
  se rompa cuando el contador da la vuelta cada ~49.7 días).
- Mientras la ventana (app + título + URL) no cambia, es un mismo tramo.
- **Inactividad:** al pasar `idleThresholdMin` minutos sin entrada (mínimo 1 min) se abre un
  tramo `IDLE` que empieza en la **última entrada**. Los tramos de ventana posteriores a esa
  entrada se retienen en memoria hasta saber si fueron trabajo (vuelve la entrada antes del
  umbral) o inactividad (se recortan), así nunca se cuenta el mismo tiempo dos veces.
- **Sesión bloqueada** (pantalla de bloqueo, sin ventana al frente): cuenta como `IDLE`
  desde la última entrada, aunque no se llegue al umbral.
- **Escritorio Remoto** (`mstsc.exe` y `msrdc.exe`): tramos `SERVER` con el título de la
  ventana tal cual (normalmente el nombre del servidor).
- **5 minutos como máximo:** todo evento (también `IDLE` y `SERVER`) dura ≤ 300 s y no cruza
  la medianoche local. Un tramo largo se manda en trozos contiguos (el `start` de cada uno es
  el `end` del anterior, mismo `deviceId`) para que la web pueda unir un periodo `IDLE`; la
  inactividad larga se va enviando mientras sigue.
- **Suspensión o hibernación:** si entre dos muestras pasan más de 60 s (o el reloj
  retrocede), el tramo se cierra en la última muestra + 5 s y se empieza uno nuevo; ese lapso
  no cuenta como trabajo ni como inactividad.
- Los parámetros (`trackerSettings/params`) se releen cada 10 min. Mientras no se han leído
  nunca, no se envía nada; al enviar se descartan de la cola los eventos que las exclusiones
  vigentes cubren.

## Formato en Firestore

### `trackerEvents/{deviceId}_{startMs}`

| Campo | Tipo | Contenido |
|---|---|---|
| `userId` | string | uid del colaborador |
| `deviceId` | string | `equipo-usuario` en minúsculas |
| `deviceName` | string | nombre del equipo |
| `app` | string ≤ 300 | proceso al frente; vacío en `IDLE` |
| `title` | string ≤ 1000 | título de la ventana; vacío en `IDLE` |
| `url` | string ≤ 1000 | origen + ruta, sin query; vacío si no es navegador o en `IDLE` |
| `path` | string | vacío (reservado) |
| `start`, `end` | int (ms) | `end ≥ start`, `end − start ≤ 300 000` |
| `durationSec` | int | segundos completos del trozo |
| `kind` | string | `WINDOW`, `IDLE` o `SERVER` |
| `date` | string | `YYYY-MM-DD`, fecha local del `start` |
| `source` | string | `AGENT` |
| `createdAt` | int (ms) | cuándo se encoló |

### `devices/{deviceId}` (heartbeat cada ~15 s)

`userId`, `userName`, `name`, `os`, `agentVersion`, `lastSync` (ms), `status`
(`CAPTURING` | `PAUSED`), `currentApp`, `currentTitle`, `currentUrl` (vacíos si lo actual está
excluido o en pausa), `idle` (bool), `consentAt` (ms o null) y `queued` (eventos en cola).

Las reglas (`firestore.rules`) solo aceptan estos documentos del propio usuario activo.

## Probar con los emuladores de Firebase

Con `firebase emulators:start --only auth,firestore` (Firestore en 127.0.0.1:8080, Auth en
127.0.0.1:9099) y los datos de prueba (`npm run seed`, usuarios `seed-...@demo.test`; la
contraseña está en `scripts/seed.mjs`):

```powershell
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:GCLOUD_PROJECT = "demo-contability-test"   # opcional: es el valor por defecto
python .\agent\agente_firestore.py --configurar
python .\agent\agente_firestore.py
```

Con cualquiera de esas variables el agente usa la carpeta
`%APPDATA%\TimeTrackerAgent\emulador` (config, sesión y cola aparte), así una prueba nunca se
mezcla con el agente real. Los eventos se ven en la bandeja de la app web conectada a los
mismos emuladores.

### Pruebas automáticas

```powershell
cd agent
python -m pip install pytest requests psutil
python -m pytest tests -q
```

Cubren la lógica que no depende de Windows (tramos, inactividad, cortes, exclusiones, cola,
sesión, formato); el módulo se importa aunque falte `pywin32`.

## Limitaciones

- **Dentro de Escritorio Remoto solo se ve la conexión:** el agente registra la ventana de
  `mstsc`/`msrdc` con su título (el servidor), pero no qué aplicaciones se usan dentro de la
  sesión remota.
- Solo Windows. Las URLs solo en navegadores Chromium con la extensión.
- Si Windows se apaga o se cierra la sesión sin detener el agente, se pierde el tramo abierto
  (como máximo los últimos 5 min) y lo retenido por inactividad sin resolver.
- La pausa con el ícono de la bandeja requiere `pystray` y `Pillow` (vienen en
  `requirements.txt`); si faltan, queda el archivo `PAUSA`.
- Un cambio de cuenta mientras el agente corre lo detiene; hay que volver a abrirlo.
