# API simulada del proveedor (RF-ADM-07, IE-03)

Servidor local que hace las veces del sistema del proveedor: publica el catálogo maestro de clientes y colaboradores y recibe las horas aprobadas del mes. No tiene dependencias: solo Node 18 o más nuevo.

```bash
node provider-mock/server.mjs                 # http://127.0.0.1:4010/v1
PORT=4020 node provider-mock/server.mjs       # otro puerto (en PowerShell: $env:PORT=4020; node provider-mock/server.mjs)
```

La app lo busca en `VITE_PROVIDER_URL` (ver `.env.example`). Si la variable no existe usa `http://127.0.0.1:4010/v1`. Después de cambiarla hay que reiniciar `npm run dev`.

## Rutas

| Método | Ruta | Qué hace |
| --- | --- | --- |
| GET | `/v1` | Índice con las rutas disponibles |
| GET | `/v1/contrato` | El contrato completo (`contrato/v1.json`) |
| GET | `/v1/clientes` | `{ version, generadoEn, datos: Cliente[] }` |
| GET | `/v1/colaboradores` | `{ version, generadoEn, datos: Colaborador[] }` |
| POST | `/v1/horas-aprobadas` | Recibe el envío del mes y responde un acuse |
| GET | `/v1/horas-aprobadas?periodo=AAAA-MM` | Lo que el proveedor ya recibió (para comprobar la demo) |

Errores: 400 (envío mal formado), 404 (ruta inexistente), 405 (método equivocado), 413 (más de 2 MB) y 500 (un JSON de `datos/` está roto). Cada error trae `{ version, error }` con el motivo en español.

El envío es idempotente por `blockId`: un registro que llega igual otra vez cuenta como `duplicado` y no se suma dos veces; si llega con algún dato distinto (minutos, costo, cliente…) cuenta como `actualizado`. Los registros inválidos se rechazan uno por uno, con su índice y el motivo, sin tirar el resto del envío. Las horas recibidas viven en memoria y se pierden al reiniciar el servidor.

## Contrato y versiones

`contrato/v1.json` es la fuente de verdad: describe los campos (JSON Schema en `$defs`), las reglas de mapeo hacia la plataforma y un ejemplo de cada mensaje. Cada respuesta lleva `version` y la cabecera `X-Contrato-Version`.

- Agregar un campo opcional sube la versión menor (1.0 → 1.1). La app la sigue aceptando.
- Quitar o cambiar un campo es una versión mayor y se publica en otra ruta (`/v2`). La app rechaza una versión mayor que no conoce, con un mensaje claro, en lugar de importar datos a medias.

Las pruebas de la app comparan los campos que envía contra `$defs.RegistroHoras` y `$defs.EnvioHorasAprobadas`, así que el contrato y el código no pueden separarse sin que falle una prueba.

## Datos de prueba

`datos/clientes.json` y `datos/colaboradores.json` se leen en cada petición: se pueden editar en vivo durante la demo y basta con pulsar «Revisar de nuevo» en la app.

**Clientes (14)**
- 4 con la misma razón social que los clientes del seed (`seed-cli-1` a `seed-cli-4`), que no tienen RFC. Se reconocen por razón social y se actualizan con su RFC y regímenes, sin duplicarse.
- La iguala de cada cliente no va en `clients`: se guarda en `clientFees/{clientId}` (el `ClientFee` de `src/modules/tracker/types.ts`), que solo leen y escriben ADMIN y SUPERUSER. Si el cliente ya tiene documento, solo cambian `monthlyFee`, `updatedAt` y `updatedBy` (con merge); si no, se crea completo como lo hace la app (`feePackage` vacío, `extraHourlyRate` 0 y `annualAdjustment` vacío, o lo que el cliente aún traiga en `clients`). `cfdiPerMonth` sigue en `clients` y la importación no lo toca. Si `clientFees` no se deja leer, la app importa los clientes y avisa que la iguala no se tocó.
- 9 nuevos: personas morales y físicas, RESICO, una asociación civil, un cliente `SUSPENDIDO` (queda en Pausa) y uno en `BAJA` (queda Inactivo).
- La Panadería El Trigal trae su RFC en minúsculas y con guiones, para probar la normalización.
- El Ing. Roberto Sánchez trae el régimen 606, que no tiene equivalente en el tracker: se importa con un aviso.
- Servicios Integrales Omega trae un RFC inválido y no se importa.

**Colaboradores (11)**
- Los 8 usuarios del seed, con teléfono, puesto, nivel y horas por semana.
- 2 personas nuevas, que la app lista como «por dar de alta» (no crea cuentas).
- 1 baja sin cuenta en la plataforma, que se omite.

## Flujo de la demo

1. Arranca el simulador: `node provider-mock/server.mjs`.
2. Entra como ADMIN o SUPERUSER y abre la pantalla del proveedor.
3. **Clientes**: revisa la vista previa y aplica. Si importas otra vez, ya no hay cambios.
4. **Colaboradores**: aplica y copia los correos «por dar de alta» para crearles su cuenta en Usuarios.
5. Corre «Completar datos de prueba» en la configuración del tracker. Solo llena lo vacío, así que respeta lo que trajo el proveedor.
6. Con semanas ya aprobadas, abre **Horas aprobadas**, elige el mes, revisa la vista previa y envía. Se muestra el acuse. Si reenvías, el acuse dice que todo era duplicado.
7. Comprueba lo recibido en `http://127.0.0.1:4010/v1/horas-aprobadas?periodo=AAAA-MM`.

Conviene importar antes del paso 5. Si «Completar datos de prueba» corre primero, inventa RFC para los clientes del seed y la importación los marca «Por decidir»: elige «Es «…»: actualizarlo» en cada uno y queda el RFC del proveedor.

Cada importación y cada envío, también los que fallan, deja una entrada en la bitácora (`auditLog`) con el uid de quien lo corrió.

## Pruebas

```bash
node --test provider-mock/server.test.mjs           # el servidor
npx vitest run src/modules/tracker/integration      # mapeo, importación, exportación, pantalla y prueba de punta a punta
```

La prueba `simulador.test.ts` levanta este mismo servidor en un puerto libre y recorre importación y exportación por HTTP.

## Hacia el proveedor real

- Las credenciales del proveedor no van en variables `VITE_*`, porque terminan dentro del JavaScript que descarga el navegador. Con la API real conviene un backend (por ejemplo, una Cloud Function) que guarde el token y reenvíe estas mismas rutas. La app solo cambia `VITE_PROVIDER_URL`.
- El contrato, el mapeo y las pruebas no cambian. Si el proveedor usa otros nombres de campo, se ajusta `src/modules/tracker/integration/mapping.ts` y su prueba.
- El simulador responde con CORS abierto y acepta las solicitudes de Private Network Access de Chrome y Brave, por si la app se sirve desde `https`. Un servidor real debería limitar el origen a la dirección de la app.
