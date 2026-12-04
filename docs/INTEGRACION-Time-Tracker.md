# Rama `integration/time-tracker`: qué trae y cómo unirla a `develop`

Rama unificadora para el equipo de frontend: **todo lo que hay en `develop` (Siscount 0.8.0, el diseño nuevo) más el Time Tracker** (ERS v0.3, `docs/ERS-Time-Tracker-v0.3.md`). Ya incluye `main` 0.8.0 y `develop` (`cc733a6`) sin conflictos, así que se une a `develop` con un merge limpio (PR o `git merge --no-ff integration/time-tracker`). `develop` y `main` no se tocaron desde este lado.

## Qué trae

| Área | Dónde |
|---|---|
| Pantallas del tracker (bandeja, aprobación, planeación, monitor, margen, configuración, proveedor) | `src/modules/tracker/**` (una carpeta por pantalla; `ui.tsx` con piezas compartidas) |
| Motor: clasificación, englobe, costeo, importación del proveedor | `src/modules/tracker/engine/**`, `src/modules/tracker/integration/**` |
| Estilos propios del tracker (sobre Tailwind y `styles.css`) | `src/modules/tracker/tracker.css` |
| Menú: sección **Time Tracker** y marca `admin` | `src/components/navigationConfig.ts` |
| Rutas por rol (`/operator`, `/supervisor`, `/admin`) | `src/App.tsx` |
| Mantenimiento diario (retención 90 días, igualas a `clientFees`) | `src/components/AppLayout.tsx` (`runAdminMaintenance`) |
| Modelos extendidos (`AppUser`, `Client`) | `src/models/index.ts`, `src/modules/tracker/types.ts` |
| Reglas de Firestore (bloque *TIME TRACKER*) | `firestore.rules` (ya publicadas en `siscount-f5915`) |
| Agente de captura para Windows + extensión 1.3 | `agent/` |
| Simulador del proveedor (RF-ADM-07) | `provider-mock/` (`npm run provider:mock`, http://127.0.0.1:4010/v1) |
| Pruebas | `npm test` (vitest, 176), `npm run test:rules:tracker` (74 reglas por rol), `npm run test:e2e` |
| Guía de la demo | `docs/DEMO-Time-Tracker.md` |

## Cómo levantarlo

```powershell
npm install
npm run dev
```

Abre http://localhost:5173 con el `.env` de `siscount-f5915` (plantilla en `.env.example`). Para no tocar producción:

```powershell
npx firebase-tools emulators:start --only auth,firestore --project demo-contability-test
npm run seed
$env:VITE_USE_FIREBASE_EMULATORS='true'; npm run dev -- --port 5174
```

Usuarios de prueba `seed-admin@demo.test`, `seed-sup-1@demo.test`, `seed-op-1@demo.test` (contraseña en `scripts/seed.mjs`). Si cambias `vite.config.ts` o instalas dependencias con el servidor abierto, reinícialo.

## Qué se puede rediseñar y qué no

- **Libre**: todo lo visual de `src/modules/tracker/**/*.tsx` y `tracker.css`. Las pantallas usan `module-page`, `.card`, `.btn`, `.pill`, `.tab` y las tarjetas `.stat-card`; conviene migrarlas a `PageHeader`, `KpiCard` y los componentes de `src/components/ui` del rediseño. Las pruebas de vitest buscan textos (etiquetas y botones), no clases.
- **Avisar antes de tocar**: `firestore.rules` (cada cambio hay que volver a publicarlo y pasar `npm run test:rules:tracker`), la colección `clientFees` (igualas confidenciales, solo administración), `agent/` y el formato de `trackerEvents` y `devices` (el agente instalado en las PC depende de él), y `src/modules/tracker/engine/**` (motor de clasificación y costeo con pruebas).

## Notas

- Los estilos de `develop` prevalecen: las fusiones se resolvieron tomando siempre la versión del rediseño y conservando solo la lógica del tracker.
- `docs/demo-time-tracker.webm` (video de la demo) no está en git por tamaño.
