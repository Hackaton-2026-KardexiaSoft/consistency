# Time Tracker: cómo correr y presentar la demo

Guía corta para preparar y presentar el Time Tracker (ERS v0.3, `docs/ERS-Time-Tracker-v0.3.md`) sobre Siscount 0.6.0, la plataforma contable.
Todo el tracker vive en `src/modules/tracker/` y usa Firebase (Auth + Firestore); no hay backend propio.

## 1. Qué hay y dónde

| Rol (ERS) | Rol en la app | Pantallas del tracker |
|---|---|---|
| Contador | `OPERATOR` | **Mi bandeja del día** (`/operator/inbox`) |
| Coordinador | `SUPERVISOR` | Bandeja, **Aprobación semanal**, **Planeación y carga**, **Monitor en vivo** |
| Administradora | `ADMIN` / `SUPERUSER` | Todo lo anterior + **Margen por cliente**, **Configuración del tracker** y **Sincronizar con el proveedor** |

En el menú lateral todo esto va en la sección **Time Tracker** (la primera). El botón junto al logo contrae el menú a solo iconos (el nombre sale al pasar el ratón) y la búsqueda de la barra superior (**Ctrl+K**) abre cualquier pantalla por su nombre, por ejemplo «margen» → *Margen por cliente*. Las migas de la barra superior dicen «Time Tracker › pantalla». Usuarios, Aplicaciones, Tarifas por cliente y Costo por hora quedaron agrupados en **Administración → Configuración**.

Flujo del ERS que cubre la demo: captura → clasificación y englobe → bandeja diaria (con motivo de inactividad) → aprobación semanal → margen por cliente.

## 2. Correr la app

```powershell
npm install
npm run dev
```

La app abre en http://localhost:5173 (el puerto es estricto: si ya hay otra `npm run dev` abierta, arranca la segunda con `npm run dev -- --port 5174`). La configuración de Firebase va en `.env` (no se sube al repositorio); las claves son las de `.env.example` con los valores del proyecto `siscount-f5915`.

## 3. Preparar `siscount-f5915` (una sola vez)

1. **Publicar las reglas de Firestore.** El archivo `firestore.rules` trae las reglas que ya tenía la plataforma más las del tracker. Sin este paso las pantallas del tracker no pueden leer ni escribir. Los dos comandos se corren en la carpeta del repo (donde está `firebase.json`); el login abre el navegador y hay que entrar con la cuenta dueña de `siscount-f5915`.

   ```powershell
   npx firebase-tools login
   ```

   ```powershell
   npx firebase-tools deploy --only firestore:rules --project siscount-f5915
   ```

   También se puede copiar el contenido de `firestore.rules` en la consola de Firebase → Firestore → Reglas → Publicar.

2. **Usuarios.** Cada persona necesita su perfil en `users/{uid}` con `role` y `active: true`: se crea en **Administración → Configuración → Usuarios** (`/admin/users`) con **+ Nuevo usuario**. Los correos «por dar de alta» que deje la importación de Colaboradores del proveedor se crean aquí con ese mismo correo.

3. **Catálogos del proveedor (RF-ADM-07), antes de los datos de prueba.** En este orden:
   1. En otra terminal levanta el simulador: `npm run provider:mock` (queda en http://127.0.0.1:4010/v1; detalle en `provider-mock/README.md`).
   2. Entra como administradora → *Sincronizar con el proveedor* → pestaña **Clientes**: revisa la vista previa y pulsa **Aplicar importación**. Si un cliente sale «por decidir» (ya existe con otro RFC), elige *actualizarlo* para que quede vinculado por RFC. La iguala de cada cliente se guarda en `clientFees` con su historial; `cfdiPerMonth` sigue en `clients`.
   3. Pestaña **Colaboradores**: revisa y pulsa **Aplicar importación** (actualiza nombre, teléfono, puesto, nivel y horas; no crea cuentas: los correos que no existan quedan «por dar de alta»).
   4. Solo después pasa al punto 4: **Completar datos de prueba** llena únicamente lo vacío, así que si corre antes inventa RFC e igualas que la importación tendría que corregir.

4. **Datos de prueba**, después del paso 3 (entra como administradora → *Configuración del tracker*):
   - **1. Completar datos de prueba**: llena solo lo vacío. RFC, alias, rutas, tipo de contribuyente y contador de cartera en clientes; iguala en `clientFees` (solo administración); nivel, coordinador y horas en colaboradores; costos por nivel y exclusiones de ejemplo.
   - Revisa después en la pestaña *Colaboradores: nivel y coordinador* el coordinador de cada contador: decide quién ve sus datos (sección 7).
   - **2. Simular mes aprobado**: elige el mes anterior. Crea bloques ya aprobados para que el margen tenga contenido (un cliente sale con margen negativo y otro sin iguala).
   - Luego en *Planeación y carga* (pestaña *Órdenes del mes*, elige el mes con ◀ ▶) → **Generar órdenes de «mes»** (el botón lleva el nombre del mes, por ejemplo «Generar órdenes de diciembre 2026»). Cada orden va al contador de cartera del cliente; si no tiene el nivel requerido (RN-11) queda sin asignar para el coordinador.

## 4. Guion sugerido (10 minutos)

**Contador** (*Mi bandeja del día*)
1. Con el agente corriendo en la PC la actividad llega sola. Sin agente, usa **Simular jornada (demo)**: crea una jornada típica y la clasifica al momento.
2. Muestra el nivel de detección de cada bloque (ruta, RFC o razón social, alias, herencia, regla aprendida) y el detalle de herramientas.
3. Resuelve la inactividad: la comida se descarta; el trámite en el SAT se registra como actividad del cliente con evidencia (foto o PDF).
4. Asigna cliente a los bloques en ámbar. Al reasignar, la app ofrece guardar una regla (RF-CLA-07).
5. Fusiona dos bloques del mismo cliente y proceso; divide uno si hace falta. La suma de tiempo se conserva.
6. **Confirmar todo el día**: no deja confirmar si hay bloques sin cliente o inactividad sin motivo.

**Coordinador** (*Aprobación semanal*)
1. Ve por persona las horas confirmadas, días pendientes, planeado contra real y salidas sin evidencia.
2. Devuelve un bloque con comentario: vuelve a la bandeja del contador y la semana no se puede aprobar hasta que la corrija.
3. **Aprobar semana**: congela nivel y costo en cada bloque y cierra la semana.
4. Ojo al ensayar: aprobar la semana en curso bloquea la bandeja del contador para esa semana (desaparecen «Simular jornada (demo)» y «Confirmar todo el día»). Si ensayas antes de la demo real, pulsa **Reabrir para corrección** en *Aprobación semanal* antes de empezar.

**Administradora** (*Margen por cliente*)
1. Mes simulado: margen por cliente de menor a mayor, cliente con margen negativo, cliente sin iguala e iguala sugerida.
2. Mes actual: solo aparecen las horas que el coordinador aprobó.
3. Pestañas *Por cliente*, *Por servicio*, *Planeado vs real* y *Extras por cobrar*; exportar a CSV o Excel, el resumen para facturar y el reporte de evidencia por cliente.
4. *Monitor en vivo*: los equipos con agente, su última sincronización, la aplicación activa y los eventos que esperan en la cola de la PC (sin títulos, URLs ni capturas).
5. Privacidad (RNF-10): en *Configuración del tracker* la tarjeta de retención muestra que los eventos crudos se borran a los 90 días y que los bloques aprobados se conservan.
6. *Sincronizar con el proveedor* → pestaña **Horas aprobadas**: elige el mes simulado con ◀ ▶, pulsa **Actualizar vista previa** y luego **Enviar al proveedor**; el acuse del proveedor queda en la bitácora. Si reenvías, todo sale como duplicado.

## 5. Ensayo local con emuladores (sin tocar producción)

```powershell
npx firebase-tools emulators:start --only auth,firestore --project demo-contability-test
```

En otra terminal:

```powershell
npm run seed
```

```powershell
$env:VITE_USE_FIREBASE_EMULATORS='true'; npm run dev -- --port 5174
```

La app en modo emulador queda en http://localhost:5174, así convive con la de producción en 5173. Usuarios de prueba: `seed-admin@demo.test`, `seed-sup-1@demo.test`, `seed-sup-2@demo.test` y `seed-op-1@demo.test` a `seed-op-5@demo.test`. La contraseña está en `scripts/seed.mjs`. El coordinador de cada contador se ve en *Configuración del tracker → Colaboradores: nivel y coordinador*.

Con el emulador corriendo, las pruebas de las reglas del tracker por rol (RNF-08) usan su propio proyecto y no tocan los datos de la demo:

```powershell
npm run test:rules:tracker
```

## 6. Agente de captura

El agente para Windows está en `agent/` (detalle en `agent/README.md`). Escribe en `trackerEvents` y manda un latido a `devices` con el usuario de la plataforma; respeta las exclusiones y el umbral de inactividad de *Configuración del tracker* (si nadie ha guardado los parámetros, el agente usa 5 min, igual que la app).

En la PC de cada colaborador:

```powershell
powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1
```

Para las URLs y títulos de pestaña, carga la extensión en `brave://extensions` → *Modo de desarrollador* → *Cargar descomprimida* → carpeta `agent\extension`. Si ya estaba cargada, pulsa ↻ en su tarjeta para pasar a la versión 1.3 **antes** de darle el permiso para ventanas privadas (*Detalles* → permitir en incógnito): así el agente reconoce esas ventanas y no las registra.

Si una escritura se rechaza, el agente aparta ese evento (se borra a los 7 días) y sigue con los demás; la bandeja del agente lo avisa en ámbar. El latido pide la hora del servidor, así que un reloj de PC desviado no marca el equipo como sin conexión.

## 7. Seguridad y privacidad

No hay backend: las reglas de Firestore (`firestore.rules`, bloque *TIME TRACKER*) son la única defensa del lado del servidor. `npm run test:rules:tracker` comprueba cada rol contra el emulador.

**Qué protegen las reglas**
- **Cada quien ve lo suyo.** El contador lee solo sus eventos, bloques, inactividad, aprobaciones y equipos. El coordinador lee además los de su equipo: los contadores que lo tienen como coordinador y los que no tienen coordinador asignado. La administradora lee todo. Las pantallas piden los datos persona por persona para cumplir esas reglas.
- **Igualas confidenciales.** Iguala mensual, paquete, tarifa de extras y ajuste anual viven en `clientFees/{clientId}`, que solo lee y escribe la administración. La primera sesión de administración mueve ahí las igualas que estuvieran en `clients` y las quita de ahí (queda en la bitácora).
- **Costo congelado verificable.** Al aprobar, cada bloque guarda nivel, costo por hora y la vigencia de *Costo por nivel* que se usó; las reglas comprueban que el nivel sea el del contador, que la vigencia cubra la fecha y que el costo sea minutos × costo por hora. Reabrir borra la aprobación y descongela los bloques en una sola operación.
- **Semana aprobada cerrada.** Nadie cambia bloques ni inactividad de una semana aprobada salvo la administradora; el coordinador solo puede reabrirla. Nadie aprueba su propia semana.
- **Evidencia segura.** Solo JPEG (las fotos se comprimen al subirlas) o PDF de unos 700 KB como máximo; un enlace `javascript:` u otro formato se rechaza.

**Límites conocidos**
- El coordinador puede leer *Costo por nivel* y ve el costo de los bloques que aprueba, porque el costo se congela en su navegador. Ocultarlo requiere congelarlo en un servidor (Cloud Function).
- El contador puede leer el costo congelado de sus propios bloques aprobados (la pantalla no lo muestra).
- Las reglas aprendidas y las órdenes de trabajo las leen todos los usuarios activos.
- Las exclusiones de aplicaciones y dominios las aplica el agente, no las reglas (si el agente no puede cargarlas, solo registra el nombre de la aplicación).
- El consentimiento del agente se guarda en la PC y se copia al equipo en cada latido; no hay un registro inmutable en el servidor.
- El agente usa la sesión completa de la persona (no hay token por equipo sin un backend); la guarda cifrada con DPAPI en `%APPDATA%\TimeTrackerAgent`. Conviene instalarlo solo con cuentas de contador.

## 8. Fuera del alcance de esta versión

- Recordatorio push a las 18:00 de días sin conciliar (RF-CON-07): la bandeja avisa en pantalla.
- Tarea programada en un servidor para la retención de 90 días (RNF-10): como no hay backend, la purga la corre la primera sesión de administración de cada día; también se puede aplicar a mano en *Configuración del tracker → Parámetros y exclusiones*.
- Importación de Google Calendar (RF-PLA-06, opcional).
