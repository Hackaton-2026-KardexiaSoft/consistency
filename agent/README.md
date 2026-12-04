# Agente de captura del Time Tracker

Programa para Windows que registra en qué aplicación, ventana y sitio trabaja cada
colaborador, para conciliar sus horas por cliente en la app web (ERS v0.3, CU-01). Escribe
directo en Firestore con la sesión del propio colaborador, igual que la app web.

## Qué captura y qué no

Captura, mientras la PC está en uso:

- El nombre de la aplicación al frente (`excel.exe`, `brave.exe`, `mstsc.exe`…).
- El título de esa ventana.
- En Brave, Chrome o Edge (con la extensión instalada): el sitio y la ruta de la pestaña
  activa, **sin parámetros** (`https://sat.gob.mx/aplicacion`, nunca lo que va después de `?`,
  `#` o `;`, como `;jsessionid=…`). La URL solo se usa si el título de esa pestaña coincide con
  el de la ventana al frente; si no (incógnito, otro perfil u otro navegador), va vacía.
- En Excel, Word y PowerPoint, la **ruta completa** del documento activo (por ejemplo
  `C:\Clientes\ACME\Contabilidad\Balanza noviembre.xlsx`); en otros programas, la del archivo
  con el que se abrieron, si su nombre está en el título. Sirve para clasificar por cliente.
- Los periodos de inactividad (sin teclado ni ratón, o con la sesión de Windows bloqueada).
- Un estado en vivo del equipo para el monitor (cada ~15 s): solo la aplicación al frente, sin
  título ni URL.

**No** toma capturas de pantalla, **no** registra teclas, **no** lee el contenido de las
páginas ni de los documentos. Las aplicaciones y dominios excluidos por la administradora
(`trackerSettings/params`) nunca salen de la PC (ni en los eventos ni en el estado en vivo), y
con la pausa privada no se registra nada. En un navegador cuya URL no se conoce (incógnito,
Firefox, sin extensión) un dominio excluido se reconoce por el título: «Facebook - Brave»
cuenta como `facebook.com`.

**Ventanas privadas o de incógnito (PRIV-10):** no se registran. Edge (InPrivate) y Firefox
(navegación privada) las marcan en el título; en Chrome y Brave solo la pestaña nueva lleva la
marca, así que el resto lo reconoce la extensión: con permiso en incógnito (ver abajo) avisa
que la pestaña es privada, sin mandar su URL, y el agente no registra esa ventana. Sin ese
permiso, una ventana de un navegador con la extensión que no corresponde a ninguna pestaña
reportada (incógnito u otro perfil) se registra solo con el nombre de la aplicación, sin
título, URL ni ruta.

**Sin exclusiones no hay títulos (PRIV-10):** mientras el agente no ha podido leer las
exclusiones (por ejemplo, arrancó sin red), registra solo el nombre de la aplicación: ni
título, ni URL, ni ruta, tampoco en el respaldo local. En cuanto las lee, el tramo abierto ya
lleva título y ruta, con las exclusiones aplicadas.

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
4. En **Detalles** de la extensión, activa el permiso para incógnito («Permitir en modo
   incógnito»; en Brave es el de ventanas privadas y en Edge, «Permitir en InPrivate»). Así el
   agente reconoce esas ventanas y no las registra.

En Chrome o Edge es igual con `chrome://extensions` o `edge://extensions`. La extensión
("Time Tracker: pestaña activa", versión 1.3) solo manda el sitio, la ruta y el título de la
pestaña activa del navegador que tiene el foco a `http://127.0.0.1:8765`, donde escucha el
agente; no lee el contenido de las páginas. De una pestaña de incógnito solo manda el título y
la marca `incognito`, nunca la URL. Al actualizar el repositorio, recárgala con el botón ↻ de
su tarjeta en `brave://extensions` **antes** de darle el permiso para incógnito: la 1.2
mandaría la URL de esas pestañas como si fueran normales (la 1.1 sigue funcionando, pero sin
título la URL se puede pegar a otra ventana del navegador).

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
   `refreshToken`, nunca la contraseña ni el `idToken`. En Windows siempre va cifrado con
   DPAPI (solo la misma cuenta de Windows lo puede abrir): con `pywin32` o, si falta, directo
   con la API de Windows; si no se puede cifrar, no se guarda y al volver a arrancar hay que
   iniciar sesión otra vez. Solo fuera de Windows (desarrollo) queda en texto plano.
3. Verifica que el usuario exista y esté activo (`users/{uid}.active`).

El login por consola **solo** ocurre al arrancar: sin sesión guardada, con `--login` o con
`--configurar`. Si el agente arranca sin consola (acceso de Inicio) y falta el aviso o la
sesión, muestra un cuadro con las instrucciones y termina. Los cuadros que explican por qué el
agente se detiene quedan en pantalla hasta que se cierran.

**Arranque sin red** (al entrar a Windows antes de que conecte el Wi-Fi, o en la oficina de
un cliente): con una sesión ya guardada el agente no espera; captura a la cola cifrada y
verifica la sesión, el usuario y las exclusiones en cuanto hay conexión. Hasta entonces no
envía nada. Si al conectarse resulta que el usuario está inactivo, se descarta lo capturado
desde el arranque.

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

### Ícono en la bandeja del sistema

El color dice qué está haciendo el agente: **verde** capturando, **gris** en pausa privada,
**ámbar** sin sesión o sin conexión (los eventos esperan en la cola) o con eventos que
Firestore rechazó (se apartan con su motivo; ver `agente.log`) y **rojo** detenido por
usuario inactivo. Al pasar el ratón se ve el detalle. Con clic derecho:

- **Pausa privada:** no se registra nada mientras está marcada; el monitor muestra `PAUSED` y
  ese tiempo no cuenta como inactividad. Sin ícono, se pausa creando el archivo
  `%APPDATA%\TimeTrackerAgent\PAUSA` (bórralo para reanudar).
- **Abrir la bandeja de conciliación:** abre la web en la bandeja del rol del usuario
  (`/operator/inbox`, `/supervisor/inbox` o `/admin/inbox`). La dirección sale de `webUrl` en
  `config.json` o, si no está, de Firebase Hosting (`https://{projectId}.web.app`).
- **Iniciar sesión…** (solo si la sesión venció): abre la consola de inicio de sesión; el
  agente toma la sesión nueva sin reiniciarse.
- **Salir:** cierra el tramo abierto, envía lo pendiente y termina.

**Aviso al volver de la inactividad** (RF-CAP-10): al regresar después del umbral o más sin
teclado ni ratón, aparece un globo con la duración y el horario («Estuviste inactivo 12 min
(10:01–10:13)…») y las tres opciones para indicar el motivo en la bandeja de conciliación. Si
se ignora, el periodo ya quedó como `IDLE` pendiente en la web.

El ícono necesita `pystray` y `Pillow` (`instalar.ps1` los instala). Sin ellos el agente
funciona igual, sin ícono, y los avisos van a la consola o a la bitácora.

### Otros detalles

- **Sin red:** los eventos se guardan en `%APPDATA%\TimeTrackerAgent\cola.db` (SQLite, cada
  evento cifrado con DPAPI) y se reenvían solos cuando vuelve la conexión. El id del evento es
  `{deviceId}_{inicio}`, así que reenviar nunca duplica.
- **Un evento rechazado no detiene la cola:** si Firestore rechaza un envío y el usuario sigue
  activo, el agente envía por mitades hasta dar con los eventos que no cumplen las reglas, los
  aparta y manda los demás. Cada evento rechazado se guarda con lo que respondió Firestore al
  enviarlo solo (columna `motivo` de la tabla `rechazados` en `cola.db`) y, mientras haya
  alguno, el ícono de la bandeja queda en ámbar: «capturando; 3 eventos rechazados por
  Firestore (ver agente.log)». Lo apartado (eventos rechazados, de otra cuenta o que ya no se
  pueden descifrar) se borra a los 7 días.
- **Apagado sin cerrar el agente:** después de cada muestra el tramo abierto se respalda
  cifrado en la cola. Si Windows se apaga, se cierra la sesión o el proceso muere, al volver a
  arrancar se recupera: si pasó menos de 1 min sigue el mismo tramo; si no, se cierra en la
  última muestra + 5 s. Se pierden como mucho 5 s.
- **Una sola instancia** (mutex de Windows): si ya hay un agente corriendo, otro que se abra
  termina solo. Si otro programa ocupa el puerto 8765, el agente captura igual, sin URLs, y lo
  avisa.
- **Bitácora:** con `pythonw` los mensajes van a `%APPDATA%\TimeTrackerAgent\agente.log`
  (se rota al pasar de 1 MB).
- **Cambiar de cuenta en la misma PC:** `--login` con la otra cuenta (o `--logout` y luego
  `--login`). El agente que ya corre cierra lo capturado con la cuenta anterior y sigue con la
  nueva en menos de un minuto; con `--logout` deja de capturar hasta que alguien inicie sesión.
  Antes del cambio, lo pendiente de la cuenta anterior se envía con su propia sesión; lo que no
  se pueda enviar (sin red) se descarta, para no guardar la actividad de otra persona en el equipo.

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
- Mientras la ventana (app + título + URL) no cambia, es un mismo tramo. Al cambiar de ventana
  se busca la ruta del documento (`path`): por COM en Excel, Word y PowerPoint, solo si el
  nombre del documento aparece en el título (con varias instancias abiertas, COM podría dar el
  de otra); en otros programas, el archivo de su línea de comandos si su nombre está en el
  título. La búsqueda tiene un límite de 1.5 s para que un Office colgado no detenga el
  muestreo; si no se encuentra, `path` va vacío.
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
  retrocede), el tramo se cierra en la última muestra + 5 s y se empieza uno nuevo; el tiempo
  dormido no cuenta como trabajo ni como inactividad. Si Windows se durmió solo porque nadie
  usaba el equipo (la última entrada fue más de 1 min antes de dormirse y, contando la
  suspensión, la ausencia llega al umbral), lo que va de la última entrada a la suspensión
  queda como `IDLE` y no como trabajo.
- Los parámetros (`trackerSettings/params`) se releen cada 10 min y antes de enviar si los
  leídos ya son viejos (por ejemplo, tras un rato sin red). Mientras no se han leído nunca, no
  se envía nada; al enviar se descartan de la cola los eventos que las exclusiones vigentes
  cubren. Los tiempos internos (envío, heartbeat, parámetros) usan un reloj monotónico, así
  que un cambio de hora no los adelanta ni los congela.

## Formato en Firestore

### `trackerEvents/{deviceId}_{startMs}`

| Campo | Tipo | Contenido |
|---|---|---|
| `userId` | string | uid del colaborador |
| `deviceId` | string | `equipo-usuario` en minúsculas |
| `deviceName` | string | nombre del equipo |
| `app` | string ≤ 300 | proceso al frente; vacío en `IDLE` |
| `title` | string ≤ 2000 | título de la ventana; vacío en `IDLE` |
| `url` | string ≤ 2000 | origen + ruta, sin query; vacío si no es navegador o en `IDLE` |
| `path` | string ≤ 1000 | ruta completa del documento activo si se pudo obtener (Office por COM u otro programa por su línea de comandos; OneDrive sin query); vacío en `IDLE`, `SERVER`, navegadores y apps sin documento |
| `start`, `end` | int (ms) | `end ≥ start`, `end − start ≤ 300 000` |
| `durationSec` | int | segundos completos del trozo |
| `kind` | string | `WINDOW`, `IDLE` o `SERVER` |
| `date` | string | `YYYY-MM-DD`, fecha local del `start` |
| `source` | string | `AGENT` |
| `createdAt` | int (ms) | cuándo se encoló |

Los largos se cuentan en unidades UTF-16, como en las reglas: un emoji vale 2. El agente recorta
sin partir caracteres, así un título largo nunca hace que Firestore rechace el evento.

### `devices/{uid}_{deviceId}` (heartbeat cada ~15 s)

`userId`, `userName`, `name`, `os`, `agentVersion`, `lastSync` (ms), `status`
(`CAPTURING` | `PAUSED`), `currentApp` (vacío si lo actual está excluido o en pausa),
`currentTitle` y `currentUrl` (siempre vacíos: el monitor en vivo solo ve la aplicación; el
título y la URL van únicamente en los eventos), `idle` (bool), `consentAt` (ms o null) y
`queued` (eventos en cola).

Además de esos 13 campos va `serverSync` (timestamp), que no sale del reloj de Windows: el
agente pide a Firestore que ponga la hora de su reloj al recibir la escritura
(`updateTransforms` con `setToServerValue: REQUEST_TIME`). Mientras las reglas acepten solo los
13 campos, Firestore rechaza ese latido (403): el agente lo reintenta enseguida sin
`serverSync`, lo anota una vez en `agente.log` y sigue sin él hasta que se reinicie. Si sin
`serverSync` tampoco sale, el problema es otro y se sigue pidiendo. Un latido que falla (sin
red, reglas, fecha u hora de Windows con más de 10 min de diferencia con el servidor) no
detiene la captura: en `agente.log` quedan el primer fallo de la racha y cuando se vuelve a
publicar.

Las reglas (`firestore.rules`) solo aceptan estos documentos del propio usuario activo.

Un documento por usuario y equipo. Los documentos anteriores con id `{deviceId}` quedan sin actualizar; la administradora los puede borrar.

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
- Solo Windows. Las URLs solo en Brave, Chrome y Edge con la extensión; en Firefox, Opera o
  Vivaldi se registran la aplicación y el título, y las exclusiones de dominio se aplican por
  el título.
- Una página abierta en incógnito en Chrome o Brave no lleva marca en el título: si el
  navegador no tiene la extensión, el agente no la distingue de una ventana normal. Con la
  extensión sin permiso en incógnito, la primera ventana de ese navegador en la corrida (antes
  de que la extensión confirme alguna) tampoco se distingue.
- Si dos pestañas de navegadores distintos tienen exactamente el mismo título, la URL puede
  ser la de cualquiera de las dos.
- El ícono de la bandeja (pausa, avisos, salir) requiere `pystray` y `Pillow` (vienen en
  `requirements.txt`); si faltan, queda el archivo `PAUSA`.
- La ruta del documento solo se obtiene en Excel, Word y PowerPoint de escritorio y en
  programas que reciben el archivo al abrirse; si se abre otro archivo desde el mismo
  programa (Archivo > Abrir), esos programas no la exponen y `path` va vacío.
