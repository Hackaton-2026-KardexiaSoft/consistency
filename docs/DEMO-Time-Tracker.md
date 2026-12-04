# Time Tracker: cómo correr y presentar la demo

Guía corta para preparar y presentar el Time Tracker (ERS v0.3) sobre la plataforma contable.
Todo el tracker vive en `src/modules/tracker/` y usa Firebase (Auth + Firestore); no hay backend propio.

## 1. Qué hay y dónde

| Rol (ERS) | Rol en la app | Pantallas del tracker |
|---|---|---|
| Contador | `OPERATOR` | **Mi bandeja del día** (`/operator/inbox`) |
| Coordinador | `SUPERVISOR` | Bandeja, **Aprobación semanal**, **Planeación y carga**, **Monitor en vivo** |
| Administradora | `ADMIN` / `SUPERUSER` | Todo lo anterior + **Margen por cliente** y **Configuración del tracker** |

Flujo del ERS que cubre la demo: captura → clasificación y englobe → bandeja diaria (con motivo de inactividad) → aprobación semanal → margen por cliente.

## 2. Correr la app

```powershell
npm install
npm run dev
```

La app abre en http://localhost:5173. La configuración de Firebase va en `.env` (no se sube al repositorio); las claves son las de `.env.example` con los valores del proyecto `siscount-f5915`.

## 3. Preparar `siscount-f5915` (una sola vez)

1. **Publicar las reglas de Firestore.** El archivo `firestore.rules` trae las reglas que ya tenía la plataforma más las del tracker. Sin este paso las pantallas del tracker no pueden leer ni escribir.

   ```powershell
   npx firebase-tools login
   ```

   ```powershell
   npx firebase-tools deploy --only firestore:rules --project siscount-f5915
   ```

   También se puede copiar el contenido de `firestore.rules` en la consola de Firebase → Firestore → Reglas → Publicar.

2. **Usuarios.** Cada persona necesita su perfil en `users/{uid}` con `role` y `active: true` (lo crea el alta de usuarios de la plataforma).

3. **Datos de prueba** (entra como administradora → *Configuración del tracker*):
   - **1. Completar datos de prueba**: llena solo lo vacío. RFC, alias, rutas, iguala, tipo de contribuyente y contador de cartera en clientes; nivel, coordinador y horas en colaboradores; costos por nivel y exclusiones de ejemplo.
   - **2. Simular mes aprobado**: elige el mes anterior. Crea bloques ya aprobados para que el margen tenga contenido (un cliente sale con margen negativo y otro sin iguala).
   - Luego en *Planeación y carga* → **Generar órdenes del mes**. Cada orden va al contador de cartera del cliente; si no tiene el nivel requerido (RN-11) queda sin asignar para el coordinador.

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

**Administradora** (*Margen por cliente*)
1. Mes simulado: margen por cliente de menor a mayor, cliente con margen negativo, cliente sin iguala e iguala sugerida.
2. Mes actual: solo aparecen las horas que el coordinador aprobó.
3. Pestañas por servicio, planeado contra real y extras por cobrar; exportar a Excel o CSV y el reporte de evidencia por cliente.
4. *Monitor en vivo*: los equipos con agente y su última sincronización (solo metadatos de ventana, sin capturas).
5. Privacidad (RNF-10): en *Configuración del tracker* la tarjeta de retención muestra que los eventos crudos se borran a los 90 días y que los bloques aprobados se conservan.

## 5. Ensayo local con emuladores (sin tocar producción)

```powershell
npx firebase-tools emulators:start --only auth,firestore --project demo-contability-test
```

En otra terminal:

```powershell
npm run seed
```

```powershell
$env:VITE_USE_FIREBASE_EMULATORS='true'; npm run dev
```

Usuarios de prueba: `seed-admin@demo.test`, `seed-sup-1@demo.test`, `seed-sup-2@demo.test` y `seed-op-1@demo.test` a `seed-op-5@demo.test`. La contraseña está en `scripts/seed.mjs`. El coordinador de cada contador se ve en *Configuración del tracker → Colaboradores*.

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

Para las URLs y títulos de pestaña, carga la extensión en `brave://extensions` → *Modo de desarrollador* → *Cargar descomprimida* → carpeta `agent\extension`. Si ya estaba cargada, pulsa ↻ en su tarjeta para pasar a la versión 1.2.

## 7. Fuera del alcance de esta versión

- Recordatorio push a las 18:00 de días sin conciliar (RF-CON-07): la bandeja avisa en pantalla.
- Tarea programada en un servidor para la retención de 90 días (RNF-10): como no hay backend, la purga la corre la primera sesión de administración de cada día; también se puede aplicar a mano en *Configuración del tracker → Parámetros y exclusiones*.
- Importación de Google Calendar (RF-PLA-06, opcional).
