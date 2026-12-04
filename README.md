# Plataforma de Gestión — Contable / Fiscal (MVP)

Stack: React + TypeScript + Vite + Firebase (Authentication + Firestore).

## 1. Configuración inicial

```bash
npm install
cp .env.example .env
# Completa .env con las credenciales web de tu proyecto Firebase 
# (Configuración del proyecto → General → Tus apps → SDK de Firebase)
npm run dev
```

## 2. Firebase

1. En la consola de Firebase, habilita **Authentication → Email/Password**.
2. Habilita **Cloud Firestore** (modo producción).
3. Despliega las reglas incluidas en `firestore.rules`:
   ```bash
   firebase deploy --only firestore:rules
   ```
4. Crea el **primer usuario SUPERUSER** manualmente (paso único, hasta tener
   panel de invitaciones):
   - Crea el usuario en Authentication (correo/contraseña).
   - Copia su UID.
   - En Firestore, crea un documento en la colección `users` con **ese mismo UID
     como ID del documento**, con los campos:
     ```json
     { "name": "Admin", "email": "admin@empresa.com", "role": "SUPERUSER", "active": true, "createdAt": 0 }
     ```
   - A partir de ahí, puedes crear más usuarios desde `/admin/users`, pero
     recuerda que esa pantalla sólo guarda el **perfil** en Firestore: dar de
     alta el acceso en Authentication (para que puedan iniciar sesión) se hace
     aparte, hasta que se conecte una Cloud Function que lo automatice.

## 3. Estructura del proyecto

```
src/
├── components/      # AppLayout (sidebar/topbar), ProtectedRoute
├── pages/           # Login, ForgotPassword
├── hooks/           # useAuth (sesión + perfil + rol)
├── services/        # createFirestoreService: CRUD genérico reutilizable
├── models/          # Tipos de todas las colecciones
├── firebase/         # Inicialización de Firebase
└── modules/
    ├── users/        # CRUD de usuarios (sólo SUPERUSER)
    ├── clients/      # CRUD de clientes (persona física / moral)
    ├── projects/     # CRUD de proyectos
    ├── tasks/        # CRUD de tareas, vista "Mis tareas" para OPERATOR
    ├── timeTracker/   # Cronómetro persistido en Firestore + registro manual + resumen semanal (40h)
    ├── obligations/  # Obligaciones con semáforo visual (datos de ejemplo)
    ├── notifications/# Estructura base de notificaciones
    ├── dashboards/   # Dashboard adaptado por rol
    └── reports/      # Reportes de horas, obligaciones y rentabilidad (datos reales), con descarga CSV y Excel
```

## 4. Rutas y roles

Según el documento oficial de Historias de Usuario (HU-06), el sistema tiene
**4 roles** — no hay un rol "Cliente": el cliente del despacho nunca inicia
sesión, solo existe como registro en la colección `clients`.

| Rol (Firestore) | Nombre          | Ruta base | Acceso |
|------------------|-----------------|-----------|--------|
| `OPERATOR`       | Operador / Colaborador | `/operator` | Dashboard propio, sus tareas, time tracker, obligaciones asignadas, notificaciones |
| `SUPERVISOR`     | Supervisor      | `/supervisor` | Todo lo anterior + clientes, proyectos, tareas de equipo, reportes |
| `ADMIN`          | Administrador   | `/admin`  | Todo lo anterior + gestión de usuarios |
| `SUPERUSER`      | Superusuario    | `/admin`  | Mismo alcance que Administrador (acceso total al despacho) |

`SUPERUSER` y `ADMIN` comparten el mismo segmento de rutas (`/admin`) porque,
según el documento de roles, su alcance operativo es prácticamente idéntico
(ambos gestionan usuarios, clientes, proyectos, tareas, obligaciones y
reportes). Si más adelante necesitan diferenciar algún permiso fino entre
ambos (p. ej. configuración avanzada solo para Superusuario), se resuelve
dentro de cada página revisando `profile.role`, sin duplicar rutas.

`ProtectedRoute` valida sesión, que el usuario esté `active` en Firestore, y
que su rol tenga permiso sobre esa sección.

## 5. Time Tracker — punto importante del brief

- `startTime` se guarda en Firestore (no depende del estado de React), así
  que si el usuario cierra el navegador con el cronómetro corriendo, al volver
  a entrar el tiempo transcurrido se recalcula a partir de ese `startTime`.
- El resumen semanal (`Objetivo: 40 h / Registrado / Restante`) se calcula a
  partir de las entradas de la semana en curso (lunes a domingo).

## 6. Qué falta a propósito (según el brief)

No se implementó lógica real de: tipos exactos de declaraciones fiscales,
reglas fiscales, fechas fiscales automáticas, documentación requerida por
obligación, fórmulas definitivas de rentabilidad, ni integraciones con Koy o
LIA Memory. Los módulos de **Obligaciones** y **Reportes → Rentabilidad**
están preparados con datos ficticios para poder ajustarse fácilmente cuando
la empresa entregue esa información.


## Compilación local

Desde la raíz del proyecto, ejecuta `npm ci` para instalar las dependencias
y `npm run build` para comprobar el código TypeScript y generar la aplicación
en la carpeta `dist/`.

## Gitflow y versiones

- `main` contiene las versiones etiquetadas y `develop` reúne los cambios de la siguiente versión.
- Las ramas `feature/*` salen de `develop` y se integran allí con un commit de fusión.
- Las ramas `release/*` salen de `develop`. Cuando termina la validación, se integran en `main` y `develop`. La etiqueta anotada `vX.Y.Z` se crea sobre el commit de fusión en `main`.
- Las correcciones urgentes salen de `main` en ramas `hotfix/*` y se integran en `main` y `develop`.

| Versión | Alcance |
| --- | --- |
| `v0.1.0` | Aplicación contable, configuración de Firebase, reglas de acceso y datos de prueba. |
| `v0.2.0` | Pruebas de integración y navegador, CI para Gitflow, funciones de notificación opcionales y monitoreo local. |

## Publicación en Render

El workflow **Construcción** publica `main` en `siscount-frontend` tras superar las pruebas unitarias y la compilación. Usa el deploy hook guardado en el secreto `RENDER_DEPLOY_HOOK` de GitHub Actions y confirma el commit servido en `/version.json`.

El sitio estático debe servir `/version.json` con `Cache-Control: no-store`. Cada despliegue exitoso invalida el CDN de Render. Siscount consulta el manifiesto al volver a la pestaña y cada 30 segundos. Si detecta una versión nueva, actualiza la pestaña cuando está inactiva. Cuando detecta una edición o un diálogo abierto, muestra el botón **Actualizar** para que se pueda guardar el trabajo antes de cambiar de versión.

## Pruebas locales

- `npm test` ejecuta las pruebas unitarias.
- `firebase emulators:exec --project demo-contability-test --only firestore,storage "npm run test:rules"` prueba los permisos con Firebase Emulator Suite.
- `npm run test:e2e` comprueba el arranque en Chromium. Instala el navegador con `npx playwright install chromium`.
