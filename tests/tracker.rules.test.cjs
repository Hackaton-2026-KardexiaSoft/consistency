// Pruebas de las reglas del Time Tracker (RNF-08: autorización validada por rol, 0 accesos indebidos).
// Corren contra el emulador de Firestore (127.0.0.1:8080) con un proyecto propio,
// para no tocar los datos de la demo del proyecto demo-contability-test.
const { test, before, after } = require('node:test')
const fs = require('node:fs')

const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing')

const { doc, getDoc, setDoc, updateDoc, deleteDoc } = require('firebase/firestore')

const projectId = 'demo-tracker-rules'
let env

const OPEN_WEEK = '2026-11-30' // lunes de la semana abierta
const CLOSED_WEEK = '2026-11-23' // semana ya aprobada de op1

const USERS = {
  op1: { role: 'OPERATOR', active: true, name: 'Contador Uno', coordinatorId: 'sup1', level: 2 },
  op2: { role: 'OPERATOR', active: true, name: 'Contador Dos', coordinatorId: 'sup2', level: 2 },
  inactivo: { role: 'OPERATOR', active: false, name: 'Contador Inactivo' },
  sup1: { role: 'SUPERVISOR', active: true, name: 'Coordinadora Uno' },
  admin: { role: 'ADMIN', active: true, name: 'Administradora' },
}

const event = (userId, extra = {}) => ({
  userId,
  deviceId: `pc-${userId}`,
  kind: 'WINDOW',
  app: 'excel.exe',
  title: 'Balanza ACME',
  url: '',
  start: 1000,
  end: 2000,
  durationSec: 1,
  date: '2026-12-01',
  ...extra,
})

const block = (userId, extra = {}) => ({
  userId,
  date: '2026-12-01',
  weekKey: OPEN_WEEK,
  month: '2026-12',
  clientId: 'c1',
  process: 'CONTABILIDAD',
  orderId: '',
  status: 'SUGGESTED',
  minutes: 30,
  minutesMeasured: 30,
  frozenLevel: null,
  frozenHourlyCost: null,
  frozenCost: null,
  approvedBy: '',
  approvedAt: null,
  ...extra,
})

const idle = (userId, extra = {}) => ({
  userId,
  date: '2026-12-01',
  weekKey: OPEN_WEEK,
  start: 1000,
  end: 601000,
  minutes: 10,
  status: 'PENDING',
  reason: '',
  evidence: null,
  ...extra,
})

const device = (userId, extra = {}) => ({ userId, name: `PC de ${userId}`, os: 'Windows 11', lastSync: 1000, consentAt: 1000, ...extra })

const as = (uid) => env.authenticatedContext(uid).firestore()

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync('firestore.rules', 'utf8') },
  })
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    for (const [id, data] of Object.entries(USERS)) await setDoc(doc(db, 'users', id), { ...data, email: `${id}@demo.test`, createdAt: 0 })
    await setDoc(doc(db, 'trackerEvents', 'ev-op1'), event('op1'))
    await setDoc(doc(db, 'trackerEvents', 'ev-op2'), event('op2'))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1'), block('op1'))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-descartado'), block('op1', { status: 'DISCARDED' }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-aprobado'), block('op1', { status: 'APPROVED', frozenLevel: 2, frozenHourlyCost: 240, frozenCost: 120, approvedBy: 'sup1', approvedAt: 1 }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-cerrado'), block('op1', { status: 'CONFIRMED', date: '2026-11-24', weekKey: CLOSED_WEEK, month: '2026-11' }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op2'), block('op2'))
    await setDoc(doc(db, 'weekApprovals', `op1_${CLOSED_WEEK}`), { userId: 'op1', weekKey: CLOSED_WEEK, approvedBy: 'sup1', approvedAt: 1 })
    await setDoc(doc(db, 'idlePeriods', 'i-op1'), idle('op1'))
    await setDoc(doc(db, 'idlePeriods', 'i-op2'), idle('op2'))
    await setDoc(doc(db, 'devices', 'op1_pc-op1'), device('op1'))
    await setDoc(doc(db, 'levelCosts', 'n2'), { level: 2, hourlyCost: 240, validFrom: '2026-01-01' })
    await setDoc(doc(db, 'classificationRules', 'r1'), { pattern: 'ACME', clientId: 'c1', learned: false, createdBy: 'admin' })
    await setDoc(doc(db, 'workOrders', 'o1'), { clientId: 'c1', assignedUserId: 'op1', month: '2026-12', status: 'ASSIGNED' })
    await setDoc(doc(db, 'auditLog', 'a1'), { entity: 'bloque', action: 'confirmar', userId: 'op1', at: 1 })
    await setDoc(doc(db, 'trackerSettings', 'params'), { idleThresholdMin: 5, inheritWindowMin: 5, excludedApps: [], excludedDomains: [] })
  })
})

after(async () => {
  if (env) await env.cleanup()
})

test('Eventos crudos (trackerEvents)', async (t) => {
  await t.test('el contador escribe y lee sus eventos', async () => {
    await assertSucceeds(setDoc(doc(as('op1'), 'trackerEvents', 'nuevo-op1'), event('op1')))
    await assertSucceeds(getDoc(doc(as('op1'), 'trackerEvents', 'ev-op1')))
  })
  await t.test('no escribe ni lee eventos de otra persona', async () => {
    await assertFails(setDoc(doc(as('op1'), 'trackerEvents', 'falso-op2'), event('op2')))
    await assertFails(getDoc(doc(as('op1'), 'trackerEvents', 'ev-op2')))
  })
  await t.test('no se apropia del evento de otra persona', async () => {
    await assertFails(setDoc(doc(as('op2'), 'trackerEvents', 'ev-op1'), event('op2')))
    await assertFails(updateDoc(doc(as('op2'), 'trackerEvents', 'ev-op1'), { userId: 'op2' }))
  })
  await t.test('valida el formato del evento', async () => {
    await assertFails(setDoc(doc(as('op1'), 'trackerEvents', 'malo-1'), event('op1', { kind: 'SCREENSHOT' })))
    await assertFails(setDoc(doc(as('op1'), 'trackerEvents', 'malo-2'), event('op1', { title: 'x'.repeat(1001) })))
    await assertFails(setDoc(doc(as('op1'), 'trackerEvents', 'malo-3'), event('op1', { start: 3000, end: 2000 })))
  })
  await t.test('sin sesión o con usuario inactivo no hay acceso', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'trackerEvents', 'ev-op1')))
    await assertFails(setDoc(doc(as('inactivo'), 'trackerEvents', 'ev-inactivo'), event('inactivo')))
  })
  await t.test('la coordinadora lee los eventos para revisar', async () => {
    await assertSucceeds(getDoc(doc(as('sup1'), 'trackerEvents', 'ev-op1')))
  })
  await t.test('la retención (RNF-10): la administradora borra eventos ajenos y el contador no', async () => {
    await assertFails(deleteDoc(doc(as('op1'), 'trackerEvents', 'ev-op2')))
    await assertSucceeds(deleteDoc(doc(as('admin'), 'trackerEvents', 'ev-op2')))
  })
})

test('Bloques (trackerBlocks)', async (t) => {
  await t.test('el contador crea bloques propios sin costo en semana abierta', async () => {
    await assertSucceeds(setDoc(doc(as('op1'), 'trackerBlocks', 'nuevo-op1'), block('op1')))
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'con-costo'), block('op1', { frozenCost: 100 })))
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'ya-aprobado'), block('op1', { status: 'APPROVED' })))
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'de-op2'), block('op2')))
  })
  await t.test('no crea bloques en una semana aprobada (RF-APR-03)', async () => {
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'en-cerrada'), block('op1', { date: '2026-11-24', weekKey: CLOSED_WEEK, month: '2026-11' })))
  })
  await t.test('confirma, reasigna y descarta los suyos', async () => {
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { status: 'CONFIRMED', clientId: 'c2' }))
  })
  await t.test('no toca el costo congelado ni se aprueba solo', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { frozenCost: 1 }))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { status: 'APPROVED' }))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { approvedBy: 'op1' }))
  })
  await t.test('no mueve un bloque de semana para esquivar el cierre', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-cerrado'), { weekKey: OPEN_WEEK, date: '2026-12-01' }))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { weekKey: '2026-12-07' }))
  })
  await t.test('no edita bloques aprobados ni de semanas cerradas', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-aprobado'), { minutes: 5 }))
    await assertFails(deleteDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-aprobado')))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-cerrado'), { minutes: 5 }))
  })
  await t.test('descartar no se deshace (RN-18)', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-descartado'), { status: 'CONFIRMED' }))
  })
  await t.test('no lee ni cambia bloques de otra persona', async () => {
    await assertFails(getDoc(doc(as('op1'), 'trackerBlocks', 'b-op2')))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op2'), { status: 'DISCARDED' }))
  })
  await t.test('la coordinadora aprueba y congela el costo', async () => {
    await assertSucceeds(
      updateDoc(doc(as('sup1'), 'trackerBlocks', 'b-op1'), { status: 'APPROVED', frozenLevel: 2, frozenHourlyCost: 240, frozenCost: 120, approvedBy: 'sup1', approvedAt: 2 })
    )
  })
})

test('Inactividad y evidencia (idlePeriods)', async (t) => {
  await t.test('el contador registra el motivo y una evidencia chica', async () => {
    await assertSucceeds(updateDoc(doc(as('op1'), 'idlePeriods', 'i-op1'), { status: 'RESOLVED', reason: 'SALIDA_CLIENTE', evidence: { name: 'acuse.jpg', dataUrl: 'data:image/jpeg;base64,AAAA' } }))
  })
  await t.test('rechaza evidencias de más de 1 MB', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'idlePeriods', 'i-op1'), { evidence: { name: 'grande.jpg', dataUrl: 'x'.repeat(1000001) } }))
  })
  await t.test('no ve ni se apropia de la inactividad de otra persona', async () => {
    await assertFails(getDoc(doc(as('op1'), 'idlePeriods', 'i-op2')))
    await assertFails(setDoc(doc(as('op1'), 'idlePeriods', 'i-op2'), idle('op1')))
  })
  await t.test('no registra inactividad en una semana aprobada', async () => {
    await assertFails(setDoc(doc(as('op1'), 'idlePeriods', 'i-cerrada'), idle('op1', { date: '2026-11-24', weekKey: CLOSED_WEEK })))
  })
  await t.test('solo la administradora borra', async () => {
    await assertFails(deleteDoc(doc(as('op1'), 'idlePeriods', 'i-op1')))
    await assertSucceeds(deleteDoc(doc(as('admin'), 'idlePeriods', 'i-op2')))
  })
})

test('Aprobación semanal (weekApprovals)', async (t) => {
  await t.test('el contador no aprueba su propia semana', async () => {
    await assertFails(setDoc(doc(as('op1'), 'weekApprovals', `op1_${OPEN_WEEK}`), { userId: 'op1', weekKey: OPEN_WEEK, approvedBy: 'op1', approvedAt: 1 }))
  })
  await t.test('la coordinadora aprueba a su nombre', async () => {
    await assertFails(setDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`), { userId: 'op2', weekKey: OPEN_WEEK, approvedBy: 'admin', approvedAt: 1 }))
    await assertSucceeds(setDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`), { userId: 'op2', weekKey: OPEN_WEEK, approvedBy: 'sup1', approvedAt: 1 }))
  })
  await t.test('el contador ve su aprobación pero no la de otros', async () => {
    await assertSucceeds(getDoc(doc(as('op1'), 'weekApprovals', `op1_${CLOSED_WEEK}`)))
    await assertFails(getDoc(doc(as('op2'), 'weekApprovals', `op1_${CLOSED_WEEK}`)))
  })
  await t.test('una aprobación no se edita; se reabre borrándola', async () => {
    await assertFails(updateDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`), { approvedAt: 2 }))
    await assertFails(deleteDoc(doc(as('op2'), 'weekApprovals', `op2_${OPEN_WEEK}`)))
    await assertSucceeds(deleteDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`)))
  })
})

test('Costos, reglas, órdenes y parámetros', async (t) => {
  await t.test('el contador no ve el costo por nivel', async () => {
    await assertFails(getDoc(doc(as('op1'), 'levelCosts', 'n2')))
    await assertFails(setDoc(doc(as('sup1'), 'levelCosts', 'n3'), { level: 3, hourlyCost: 300, validFrom: '2026-01-01' }))
    await assertSucceeds(setDoc(doc(as('admin'), 'levelCosts', 'n3'), { level: 3, hourlyCost: 300, validFrom: '2026-01-01' }))
  })
  await t.test('el contador guarda reglas aprendidas pero no edita el catálogo (RF-CLA-07)', async () => {
    await assertSucceeds(getDoc(doc(as('op1'), 'classificationRules', 'r1')))
    await assertSucceeds(setDoc(doc(as('op1'), 'classificationRules', 'r-op1'), { pattern: 'Nómina ACME', clientId: 'c1', learned: true, createdBy: 'op1' }))
    await assertFails(setDoc(doc(as('op1'), 'classificationRules', 'r-op1b'), { pattern: 'ACME', clientId: 'c1', learned: false, createdBy: 'op1' }))
    await assertFails(setDoc(doc(as('op1'), 'classificationRules', 'r-op1c'), { pattern: 'AC', clientId: 'c1', learned: true, createdBy: 'op1' }))
    await assertFails(updateDoc(doc(as('op1'), 'classificationRules', 'r1'), { clientId: 'c2' }))
    await assertFails(deleteDoc(doc(as('op1'), 'classificationRules', 'r1')))
    await assertSucceeds(updateDoc(doc(as('admin'), 'classificationRules', 'r-op1'), { active: false }))
  })
  await t.test('las órdenes las escribe la coordinación', async () => {
    await assertSucceeds(getDoc(doc(as('op1'), 'workOrders', 'o1')))
    await assertFails(updateDoc(doc(as('op1'), 'workOrders', 'o1'), { assignedUserId: 'op2' }))
    await assertSucceeds(updateDoc(doc(as('sup1'), 'workOrders', 'o1'), { assignedUserId: 'op2' }))
  })
  await t.test('los parámetros los cambia solo la administradora', async () => {
    await assertSucceeds(getDoc(doc(as('op1'), 'trackerSettings', 'params')))
    await assertFails(updateDoc(doc(as('op1'), 'trackerSettings', 'params'), { idleThresholdMin: 10 }))
    await assertFails(updateDoc(doc(as('sup1'), 'trackerSettings', 'params'), { idleThresholdMin: 10 }))
    await assertSucceeds(setDoc(doc(as('admin'), 'trackerSettings', 'retention'), { lastRunDay: '2026-12-03', lastDeleted: 0 }))
  })
})

test('Bitácora y equipos', async (t) => {
  await t.test('la bitácora es solo de inserción (RF-ADM-06)', async () => {
    await assertSucceeds(setDoc(doc(as('op1'), 'auditLog', 'a-op1'), { entity: 'bloque', action: 'confirmar', userId: 'op1', at: 2 }))
    await assertFails(setDoc(doc(as('op1'), 'auditLog', 'a-falsa'), { entity: 'bloque', action: 'confirmar', userId: 'op2', at: 2 }))
    await assertFails(getDoc(doc(as('op1'), 'auditLog', 'a1')))
    await assertSucceeds(getDoc(doc(as('admin'), 'auditLog', 'a1')))
    await assertFails(updateDoc(doc(as('admin'), 'auditLog', 'a1'), { action: 'otra' }))
    await assertFails(deleteDoc(doc(as('admin'), 'auditLog', 'a1')))
  })
  await t.test('cada quien registra su equipo (RF-CAP-08)', async () => {
    await assertSucceeds(setDoc(doc(as('op2'), 'devices', 'op2_pc-op2'), device('op2')))
    await assertSucceeds(updateDoc(doc(as('op2'), 'devices', 'op2_pc-op2'), { lastSync: 2000 }))
    await assertFails(getDoc(doc(as('op2'), 'devices', 'op1_pc-op1')))
    await assertSucceeds(getDoc(doc(as('sup1'), 'devices', 'op1_pc-op1')))
  })
  await t.test('nadie se apropia del equipo de otra persona', async () => {
    await assertFails(setDoc(doc(as('op2'), 'devices', 'op1_pc-op1'), device('op2')))
    await assertFails(updateDoc(doc(as('op2'), 'devices', 'op1_pc-op1'), { userId: 'op2' }))
    await assertFails(setDoc(doc(as('op2'), 'devices', 'op1_otra-pc'), device('op2')))
  })
  await t.test('el id del equipo empieza con el uid de su dueño', async () => {
    await assertFails(setDoc(doc(as('op1'), 'devices', 'pc-sin-uid'), device('op1')))
    await assertFails(setDoc(doc(as('op1'), 'devices', 'op1_'), device('op1')))
    await assertSucceeds(setDoc(doc(as('op1'), 'devices', 'op1_laptop'), device('op1')))
  })
})
