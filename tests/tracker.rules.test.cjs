// Pruebas de las reglas del Time Tracker (RNF-08: autorización validada por rol, 0 accesos indebidos).
// Corren contra el emulador de Firestore (127.0.0.1:8080) con un proyecto propio,
// para no tocar los datos de la demo del proyecto demo-contability-test.
const { test, before, after } = require('node:test')
const fs = require('node:fs')

const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing')

const { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, deleteDoc, deleteField, runTransaction, where, writeBatch } = require('firebase/firestore')

const projectId = 'demo-tracker-rules'
let env

const NOW = Date.now()
const DAY_MS = 24 * 3600000
const dateKey = (ms) => new Date(ms).toISOString().slice(0, 10)
// Lunes de la semana de una fecha, igual que weekKeyOf en engine/dates.ts.
const mondayOf = (ms) => {
  const d = new Date(ms)
  return dateKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)))
}

const OPEN_WEEK = '2026-11-30' // lunes de la semana abierta
const CLOSED_WEEK = '2026-11-23' // semana ya aprobada de op1
const DAY = '2026-12-01' // martes de la semana abierta
const T0 = Date.UTC(2026, 11, 1, 15) // 9:00 en Ciudad de México
const IDLE_START = Date.UTC(2026, 11, 1, 18) // 12:00 en Ciudad de México
const FUTURE = NOW + 3 * DAY_MS
const NEXT_MONDAY = mondayOf(NOW + 7 * DAY_MS)

const USERS = {
  op1: { role: 'OPERATOR', active: true, name: 'Contador Uno', coordinatorId: 'sup1', level: 2 },
  op2: { role: 'OPERATOR', active: true, name: 'Contador Dos', coordinatorId: 'sup2', level: 2 },
  op3: { role: 'OPERATOR', active: true, name: 'Contador Tres', coordinatorId: '', level: 1 },
  inactivo: { role: 'OPERATOR', active: false, name: 'Contador Inactivo' },
  sup1: { role: 'SUPERVISOR', active: true, name: 'Coordinadora Uno' },
  sup2: { role: 'SUPERVISOR', active: true, name: 'Coordinador Dos' },
  admin: { role: 'ADMIN', active: true, name: 'Administradora' },
}

// Evento como lo manda el agente (agente_firestore.py): exactamente estas 14 claves.
const event = (userId, extra = {}) => ({
  userId,
  deviceId: `pc-${userId}`,
  deviceName: `PC-${userId}`,
  kind: 'WINDOW',
  app: 'excel.exe',
  title: 'Balanza ACME',
  url: '',
  path: 'C:/Clientes/ACME/Balanza.xlsx',
  start: T0,
  end: T0 + 60000,
  durationSec: 60,
  date: DAY,
  source: 'AGENT',
  createdAt: T0 + 60000,
  ...extra,
})

// Bloque como lo arma emptyBlock/consolidate.
const block = (userId, extra = {}) => ({
  userId,
  date: DAY,
  weekKey: OPEN_WEEK,
  month: '2026-12',
  clientId: 'c1',
  process: 'CONTABILIDAD',
  orderId: '',
  start: T0,
  end: T0 + 30 * 60000,
  minutesMeasured: 30,
  minutes: 30,
  origin: 'AUTO',
  adjustReason: '',
  status: 'SUGGESTED',
  detection: 'PATH',
  tools: [],
  eventIds: [],
  note: '',
  isRework: false,
  reworkCause: '',
  isExtra: false,
  returnComment: '',
  frozenLevel: null,
  frozenHourlyCost: null,
  frozenCost: null,
  approvedBy: '',
  approvedAt: null,
  createdAt: T0,
  updatedAt: T0,
  ...extra,
})

const idleId = (userId, start = IDLE_START) => `${userId}_${start}`
const idle = (userId, extra = {}) => ({
  userId,
  date: DAY,
  weekKey: OPEN_WEEK,
  start: IDLE_START,
  end: IDLE_START + 10 * 60000,
  minutes: 10,
  reason: '',
  reasonNote: '',
  evidence: null,
  resolution: 'PENDING',
  needsReview: false,
  clientId: '',
  process: '',
  blockId: '',
  createdAt: IDLE_START,
  updatedAt: IDLE_START,
  ...extra,
})

// Evidencia como la arma fileToEvidence.
const jpeg = (extra = {}) => ({ name: 'acuse.jpg', mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', uploadedAt: NOW, ...extra })
const pdf = (extra = {}) => ({ name: 'acuse.pdf', mime: 'application/pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', uploadedAt: NOW, ...extra })

const approval = (userId, approvedBy, extra = {}) => ({
  userId,
  weekKey: OPEN_WEEK,
  status: 'APPROVED',
  approvedBy,
  approvedByName: USERS[approvedBy].name,
  approvedAt: Date.now(),
  totalMinutes: 30,
  totalCost: 120,
  ...extra,
})

// Regla aprendida como la manda learnRule.
const learned = (userId, extra = {}) => ({
  kind: 'KEYWORD',
  pattern: 'nómina acme',
  clientId: 'c1',
  process: '',
  learned: true,
  active: true,
  createdBy: userId,
  createdByName: USERS[userId].name,
  createdAt: Date.now(),
  ...extra,
})

const order = (extra = {}) => ({
  clientId: 'c1',
  templateKey: 'IVA',
  name: 'Declaración de IVA',
  process: 'IMPUESTOS',
  period: '2026-12',
  dueDate: '2026-12-17',
  assignedUserId: 'op1',
  requiredLevel: 2,
  standardHours: 1.5,
  status: 'ASSIGNED',
  isExtra: false,
  createdAt: NOW,
  updatedAt: NOW,
  ...extra,
})

// Entrada como la escribe audit() en data.ts.
const entry = (userId, extra = {}) => ({
  entity: 'bloque',
  entityId: 'b-op1',
  action: 'confirmar',
  before: '',
  after: '{"status":"CONFIRMED"}',
  userId,
  userName: USERS[userId].name,
  at: Date.now(),
  ...extra,
})

// Latido como lo manda el agente (heartbeat en agente_firestore.py).
const device = (userId, extra = {}) => ({
  userId,
  userName: USERS[userId].name,
  name: `PC de ${userId}`,
  os: 'Windows 11',
  agentVersion: '1.2.0',
  lastSync: Date.now(),
  status: 'CAPTURING',
  currentApp: 'excel.exe',
  currentTitle: 'Balanza ACME',
  currentUrl: '',
  idle: false,
  consentAt: NOW,
  queued: 0,
  ...extra,
})

const as = (uid) => env.authenticatedContext(uid).firestore()

// Aprobación como la hace ApprovalPage: bloques y semana en un solo lote.
const approveBatch = (uid, blockId, ownerId, freeze = {}) => {
  const db = as(uid)
  const batch = writeBatch(db)
  batch.update(doc(db, 'trackerBlocks', blockId), {
    status: 'APPROVED',
    frozenLevel: 2,
    frozenHourlyCost: 240,
    frozenCost: 120,
    frozenCostId: 'n2',
    approvedBy: uid,
    approvedAt: Date.now(),
    returnComment: '',
    updatedAt: Date.now(),
    ...freeze,
  })
  batch.set(doc(db, 'weekApprovals', `${ownerId}_${OPEN_WEEK}`), approval(ownerId, uid))
  return batch.commit()
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || 8080), rules: fs.readFileSync('firestore.rules', 'utf8') },
  })
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    for (const [id, data] of Object.entries(USERS)) await setDoc(doc(db, 'users', id), { ...data, email: `${id}@demo.test`, createdAt: 0 })
    await setDoc(doc(db, 'clients', 'c1'), { name: 'ACME SA de CV', rfc: 'ACM010101AAA', active: true })
    await setDoc(doc(db, 'trackerEvents', 'ev-op1'), event('op1'))
    await setDoc(doc(db, 'trackerEvents', 'ev-op1-cerrado'), event('op1', { date: '2026-11-24', start: Date.UTC(2026, 10, 24, 15), end: Date.UTC(2026, 10, 24, 15, 1) }))
    await setDoc(doc(db, 'trackerEvents', 'ev-op2'), event('op2'))
    await setDoc(doc(db, 'trackerEvents', 'ev-op2-b'), event('op2', { start: T0 + 600000, end: T0 + 660000 }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op3'), block('op3', { status: 'CONFIRMED' }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1'), block('op1'))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-descartado'), block('op1', { status: 'DISCARDED', eventIds: ['ev-op1'] }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-aprobado'), block('op1', { status: 'APPROVED', frozenLevel: 2, frozenHourlyCost: 240, frozenCost: 120, approvedBy: 'sup1', approvedAt: 1 }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op1-cerrado'), block('op1', { status: 'CONFIRMED', date: '2026-11-24', weekKey: CLOSED_WEEK, month: '2026-11' }))
    await setDoc(doc(db, 'trackerBlocks', 'b-op2'), block('op2', { status: 'CONFIRMED' }))
    await setDoc(doc(db, 'trackerBlocks', 'b-sup1'), block('sup1', { status: 'CONFIRMED' }))
    await setDoc(doc(db, 'weekApprovals', `op1_${CLOSED_WEEK}`), approval('op1', 'sup1', { weekKey: CLOSED_WEEK }))
    await setDoc(doc(db, 'idlePeriods', idleId('op1')), idle('op1'))
    await setDoc(doc(db, 'idlePeriods', idleId('op2')), idle('op2'))
    await setDoc(doc(db, 'devices', 'op1_pc-op1'), device('op1'))
    await setDoc(doc(db, 'levelCosts', 'n2'), { level: 2, hourlyCost: 240, validFrom: '2026-01-01' })
    await setDoc(doc(db, 'levelCosts', 'n2-vieja'), { level: 2, hourlyCost: 200, validFrom: '2025-01-01', validTo: '2025-12-31' })
    await setDoc(doc(db, 'levelCosts', 'n5'), { level: 5, hourlyCost: 550, validFrom: '2026-01-01', validTo: '' })
    await setDoc(doc(db, 'classificationRules', 'r1'), { kind: 'KEYWORD', pattern: 'acme', clientId: 'c1', process: '', learned: false, active: true, createdBy: 'admin' })
    await setDoc(doc(db, 'workOrders', 'o1'), order())
    await setDoc(doc(db, 'auditLog', 'a1'), entry('op1', { at: 1 }))
    await setDoc(doc(db, 'trackerSettings', 'params'), { idleThresholdMin: 5, inheritWindowMin: 5, excludedApps: [], excludedDomains: [] })
  })
})

after(async () => {
  if (env) await env.cleanup()
})

test('Eventos crudos (trackerEvents)', async (t) => {
  await t.test('el contador escribe y lee sus eventos', async () => {
    await assertSucceeds(setDoc(doc(as('op1'), 'trackerEvents', 'nuevo-op1'), event('op1', { start: T0 + 120000, end: T0 + 180000 })))
    await assertSucceeds(setDoc(doc(as('op1'), 'trackerEvents', 'titulo-largo'), event('op1', { title: 'x'.repeat(2000), url: 'https://sat.gob.mx/' + 'a'.repeat(1981) })))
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
    const db = as('op1')
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-1'), event('op1', { kind: 'SCREENSHOT' })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-2'), event('op1', { title: 'x'.repeat(2001) })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-3'), event('op1', { start: T0 + 120000, end: T0 })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-4'), event('op1', { durationSec: 61 })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-5'), event('op1', { durationSec: 1.5 })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-6'), event('op1', { start: T0 + 3 * DAY_MS, end: T0 + 3 * DAY_MS + 60000 })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'malo-7'), event('op1', { date: '2026-13-01' })))
  })
  await t.test('solo las claves del agente, con tipo y tamaño acotados', async () => {
    const db = as('op1')
    const { deviceName, path, ...minimo } = event('op1', { start: T0 + 240000, end: T0 + 300000 })
    await assertSucceeds(setDoc(doc(db, 'trackerEvents', 'sin-opcionales'), minimo))
    await assertSucceeds(setDoc(doc(db, 'trackerEvents', 'simulador'), event('op1', { source: 'SIMULATOR', deviceId: 'sim-op1', start: T0 + 300000, end: T0 + 360000 })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-1'), event('op1', { screenshot: 'data:image/png;base64,AAAA' })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-2'), event('op1', { source: 'DEMO' })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-3'), event('op1', { deviceName: 'x'.repeat(201) })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-4'), event('op1', { path: 'x'.repeat(2001) })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-5'), event('op1', { createdAt: String(T0) })))
    await assertFails(setDoc(doc(db, 'trackerEvents', 'extra-6'), event('op1', { deviceId: 12 })))
  })
  await t.test('reenviar es idempotente y reescribir no cambia dueño, equipo, inicio, fecha ni origen', async () => {
    const db = as('op1')
    await assertSucceeds(setDoc(doc(db, 'trackerEvents', 'ev-op1'), event('op1', { createdAt: T0 + 90000 })))
    await assertSucceeds(updateDoc(doc(db, 'trackerEvents', 'ev-op1'), { end: T0 + 120000, durationSec: 120 }))
    await assertFails(updateDoc(doc(db, 'trackerEvents', 'ev-op1'), { start: T0 - 60000 }))
    await assertFails(updateDoc(doc(db, 'trackerEvents', 'ev-op1'), { deviceId: 'otra-pc' }))
    await assertFails(updateDoc(doc(db, 'trackerEvents', 'ev-op1'), { date: '2026-12-02' }))
    await assertFails(updateDoc(doc(db, 'trackerEvents', 'ev-op1'), { source: 'DEMO' }))
  })
  await t.test('no reescribe eventos de una semana aprobada (TT-07)', async () => {
    const db = as('op1')
    await assertFails(updateDoc(doc(db, 'trackerEvents', 'ev-op1-cerrado'), { end: Date.UTC(2026, 10, 24, 17), durationSec: 7200 }))
    await assertSucceeds(updateDoc(doc(db, 'trackerEvents', 'ev-op1-cerrado'), { createdAt: NOW }))
  })
  await t.test('sin sesión o con usuario inactivo no hay acceso', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'trackerEvents', 'ev-op1')))
    await assertFails(setDoc(doc(as('inactivo'), 'trackerEvents', 'ev-inactivo'), event('inactivo')))
  })
  await t.test('la coordinadora lee los eventos para revisar', async () => {
    await assertSucceeds(getDoc(doc(as('sup1'), 'trackerEvents', 'ev-op1')))
  })
  await t.test('la retención (RNF-10): solo la administradora borra eventos', async () => {
    await assertFails(deleteDoc(doc(as('op1'), 'trackerEvents', 'ev-op1')))
    await assertFails(deleteDoc(doc(as('op1'), 'trackerEvents', 'ev-op2')))
    await assertSucceeds(deleteDoc(doc(as('admin'), 'trackerEvents', 'ev-op2')))
  })
})

test('Bloques (trackerBlocks)', async (t) => {
  await t.test('el contador crea bloques propios sin costo en semana abierta', async () => {
    const db = as('op1')
    await assertSucceeds(setDoc(doc(db, 'trackerBlocks', 'nuevo-op1'), block('op1', { eventIds: ['ev-op1'] })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'con-costo'), block('op1', { frozenCost: 100 })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'ya-aprobado'), block('op1', { status: 'APPROVED' })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'con-comentario'), block('op1', { returnComment: 'hola' })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'de-op2'), block('op2')))
  })
  await t.test('fecha, semana y mes coherentes, sin fechas futuras (RN-04)', async () => {
    const db = as('op1')
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'fuera-de-semana'), block('op1', { date: '2026-12-08' })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'otro-mes'), block('op1', { month: '2026-11' })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'semana-martes'), block('op1', { weekKey: '2026-12-01' })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'futuro'), block('op1', { date: dateKey(FUTURE), weekKey: mondayOf(FUTURE), month: dateKey(FUTURE).slice(0, 7) })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'sin-minutos'), block('op1', { minutes: 0 })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'dia-de-mas'), block('op1', { minutes: 1441 })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'fraccion'), block('op1', { minutes: 1.5 })))
  })
  await t.test('no crea bloques en una semana aprobada (RF-APR-03)', async () => {
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'en-cerrada'), block('op1', { date: '2026-11-24', weekKey: CLOSED_WEEK, month: '2026-11' })))
  })
  await t.test('confirma y reasigna los suyos; confirmar pide cliente', async () => {
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { status: 'CONFIRMED', clientId: 'c2' }))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'nuevo-op1'), { status: 'CONFIRMED', clientId: '' }))
  })
  await t.test('ajustar minutos deja rastro (RF-CON-08)', async () => {
    const db = as('op1')
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'nuevo-op1'), { minutes: 25, origin: 'ADJUSTED', adjustReason: 'no' }))
    await assertSucceeds(updateDoc(doc(db, 'trackerBlocks', 'nuevo-op1'), { minutes: 25, origin: 'ADJUSTED', adjustReason: 'Junta interna' }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'nuevo-op1'), { origin: 'AUTO' }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1-descartado'), { eventIds: [] }))
  })
  await t.test('no toca el costo congelado ni se aprueba solo', async () => {
    const db = as('op1')
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { frozenCost: 1 }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { status: 'APPROVED' }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { approvedBy: 'op1' }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { returnComment: 'listo' }))
  })
  await t.test('no mueve un bloque de semana para esquivar el cierre', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-cerrado'), { weekKey: OPEN_WEEK, date: '2026-12-01', month: '2026-12' }))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { weekKey: '2026-12-07' }))
  })
  await t.test('no edita bloques aprobados ni de semanas cerradas', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-aprobado'), { minutes: 5 }))
    await assertFails(deleteDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-aprobado')))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-cerrado'), { minutes: 5 }))
  })
  await t.test('descartar no se deshace ni se borra (RN-18)', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-descartado'), { status: 'CONFIRMED' }))
    await assertFails(deleteDoc(doc(as('op1'), 'trackerBlocks', 'b-op1-descartado')))
  })
  await t.test('no lee ni cambia bloques de otra persona', async () => {
    await assertFails(getDoc(doc(as('op1'), 'trackerBlocks', 'b-op2')))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op2'), { status: 'DISCARDED' }))
  })
  await t.test('la coordinadora no reescribe minutos, cliente ni dueño', async () => {
    const db = as('sup1')
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { minutes: 5 }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { clientId: 'c3' }))
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { userId: 'sup1' }))
  })
  await t.test('aprobar exige la semana aprobada en el mismo lote y el costo correcto (RN-06)', async () => {
    await assertFails(
      updateDoc(doc(as('sup1'), 'trackerBlocks', 'b-op1'), { status: 'APPROVED', frozenLevel: 2, frozenHourlyCost: 240, frozenCost: 120, approvedBy: 'sup1', approvedAt: Date.now(), returnComment: '' })
    )
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenCost: 999 }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenLevel: 3 }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { approvedBy: 'admin' }))
  })
  await t.test('el costo congelado sale de la vigencia del nivel en la fecha del bloque (TT-12)', async () => {
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenHourlyCost: 1, frozenCost: 0.5 }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenCostId: 'n5', frozenHourlyCost: 550, frozenCost: 275 }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenCostId: 'n2-vieja', frozenHourlyCost: 200, frozenCost: 100 }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenCostId: 'no-existe' }))
    await assertFails(approveBatch('sup1', 'b-op1', 'op1', { frozenCostId: null }))
  })
  await t.test('solo el coordinador del equipo aprueba; nadie se aprueba a sí mismo', async () => {
    await assertFails(approveBatch('sup2', 'b-op1', 'op1'))
    await assertFails(approveBatch('op1', 'b-op1', 'op1'))
    await assertFails(approveBatch('sup1', 'b-sup1', 'sup1'))
    await assertSucceeds(approveBatch('sup1', 'b-op1', 'op1'))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { note: 'cambio tardío' }))
  })
  await t.test('reabrir borra el costo congelado y abre la semana', async () => {
    const db = as('sup1')
    const reopened = { status: 'CONFIRMED', frozenCost: null, frozenHourlyCost: null, frozenLevel: null, frozenCostId: null, approvedBy: '', approvedAt: null, updatedAt: Date.now() }
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), { status: 'CONFIRMED', approvedBy: '', approvedAt: null }))
    // Sin borrar la semana en el mismo lote no se desaprueba un bloque suelto (TT-12).
    await assertFails(updateDoc(doc(db, 'trackerBlocks', 'b-op1'), reopened))
    const batch = writeBatch(db)
    batch.update(doc(db, 'trackerBlocks', 'b-op1'), reopened)
    batch.delete(doc(db, 'weekApprovals', `op1_${OPEN_WEEK}`))
    await assertSucceeds(batch.commit())
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { note: 'corregido' }))
  })
  await t.test('devolver exige comentario y el contador lo atiende', async () => {
    await assertFails(updateDoc(doc(as('sup1'), 'trackerBlocks', 'b-op1'), { status: 'PENDING', returnComment: '', updatedAt: Date.now() }))
    await assertFails(updateDoc(doc(as('sup2'), 'trackerBlocks', 'b-op1'), { status: 'PENDING', returnComment: 'Revisa el cliente', updatedAt: Date.now() }))
    await assertSucceeds(updateDoc(doc(as('sup1'), 'trackerBlocks', 'b-op1'), { status: 'PENDING', returnComment: 'Revisa el cliente', updatedAt: Date.now() }))
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { status: 'CONFIRMED', clientId: 'c1', returnComment: '' }))
  })
})

test('Inactividad y evidencia (idlePeriods)', async (t) => {
  await t.test('el contador resuelve con motivo y evidencia JPEG o PDF', async () => {
    const db = as('op1')
    await assertSucceeds(updateDoc(doc(db, 'idlePeriods', idleId('op1')), { reason: 'SALIDA_CLIENTE', resolution: 'KEEP', evidence: jpeg(), needsReview: false }))
    await assertSucceeds(updateDoc(doc(db, 'idlePeriods', idleId('op1')), { evidence: pdf() }))
  })
  await t.test('una salida sin evidencia queda marcada para el coordinador (RN-20)', async () => {
    const db = as('op1')
    await assertFails(updateDoc(doc(db, 'idlePeriods', idleId('op1')), { reason: 'TRAMITE', evidence: null, needsReview: false }))
    await assertSucceeds(updateDoc(doc(db, 'idlePeriods', idleId('op1')), { reason: 'TRAMITE', evidence: null, needsReview: true }))
    await assertFails(updateDoc(doc(db, 'idlePeriods', idleId('op1')), { reason: 'COMIDA', resolution: 'DISCARD', needsReview: true }))
  })
  await t.test('la evidencia no puede ser HTML, SVG ni javascript: (XSS)', async () => {
    const ref = doc(as('op1'), 'idlePeriods', idleId('op1'))
    const set = (evidence) => updateDoc(ref, { reason: 'SALIDA_CLIENTE', evidence, needsReview: false })
    await assertFails(set(jpeg({ mime: 'text/html', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' })))
    await assertFails(set(jpeg({ dataUrl: 'javascript:alert(1)' })))
    await assertFails(set(jpeg({ mime: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })))
    await assertFails(set(jpeg({ dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' })))
    await assertFails(set(jpeg({ dataUrl: 'data:image/jpeg;base64,AAAA"><script>' })))
    await assertFails(set(jpeg({ onclick: 'alert(1)' })))
    await assertFails(set(jpeg({ name: 'x'.repeat(256) })))
    await assertSucceeds(set(jpeg()))
  })
  await t.test('rechaza evidencias de más de 1 MB', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'idlePeriods', idleId('op1')), { evidence: jpeg({ dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(1000000) }) }))
  })
  await t.test('los minutos, el motivo y la resolución tienen forma válida', async () => {
    const ref = doc(as('op1'), 'idlePeriods', idleId('op1'))
    await assertFails(updateDoc(ref, { minutes: 99 }))
    await assertFails(updateDoc(ref, { reason: 'VACACIONES' }))
    await assertFails(updateDoc(ref, { resolution: 'BORRAR' }))
  })
  await t.test('el id lleva el uid y el inicio; solo crece mientras está pendiente', async () => {
    const db = as('op1')
    const start = IDLE_START + 2 * 3600000
    await assertFails(setDoc(doc(db, 'idlePeriods', 'libre-op1'), idle('op1', { start, end: start + 600000 })))
    await assertFails(setDoc(doc(db, 'idlePeriods', idleId('op2', start)), idle('op1', { start, end: start + 600000 })))
    await assertSucceeds(setDoc(doc(db, 'idlePeriods', idleId('op1', start)), idle('op1', { start, end: start + 600000 })))
    await assertSucceeds(updateDoc(doc(db, 'idlePeriods', idleId('op1', start)), { end: start + 900000, minutes: 15 }))
    await assertFails(updateDoc(doc(db, 'idlePeriods', idleId('op1', start)), { end: start + 300000, minutes: 5 }))
    await assertSucceeds(updateDoc(doc(db, 'idlePeriods', idleId('op1', start)), { reason: 'COMIDA', resolution: 'DISCARD' }))
    await assertFails(updateDoc(doc(db, 'idlePeriods', idleId('op1', start)), { end: start + 1200000, minutes: 20 }))
  })
  await t.test('no cambia el dueño, la fecha ni el inicio', async () => {
    const ref = doc(as('op1'), 'idlePeriods', idleId('op1'))
    await assertFails(updateDoc(ref, { userId: 'op2' }))
    await assertFails(updateDoc(ref, { date: '2026-12-02' }))
    await assertFails(updateDoc(ref, { start: IDLE_START - 60000, minutes: 11 }))
  })
  await t.test('no ve ni se apropia de la inactividad de otra persona', async () => {
    await assertFails(getDoc(doc(as('op1'), 'idlePeriods', idleId('op2'))))
    await assertFails(setDoc(doc(as('op1'), 'idlePeriods', idleId('op2')), idle('op1')))
    await assertFails(updateDoc(doc(as('sup2'), 'idlePeriods', idleId('op2')), { reason: 'COMIDA' }))
  })
  await t.test('no registra inactividad en una semana aprobada', async () => {
    const start = Date.UTC(2026, 10, 24, 18)
    await assertFails(setDoc(doc(as('op1'), 'idlePeriods', idleId('op1', start)), idle('op1', { date: '2026-11-24', weekKey: CLOSED_WEEK, start, end: start + 600000 })))
  })
  await t.test('solo la administradora borra', async () => {
    await assertFails(deleteDoc(doc(as('op1'), 'idlePeriods', idleId('op1'))))
    await assertSucceeds(deleteDoc(doc(as('admin'), 'idlePeriods', idleId('op2'))))
  })
})

test('Aprobación semanal (weekApprovals)', async (t) => {
  await t.test('el contador no aprueba su propia semana', async () => {
    await assertFails(setDoc(doc(as('op1'), 'weekApprovals', `op1_${OPEN_WEEK}`), approval('op1', 'op1')))
  })
  await t.test('solo el coordinador del equipo aprueba (RN-13)', async () => {
    await assertFails(setDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`), approval('op2', 'sup1')))
    await assertSucceeds(setDoc(doc(as('sup2'), 'weekApprovals', `op2_${OPEN_WEEK}`), approval('op2', 'sup2')))
  })
  await t.test('un contador sin coordinador lo aprueba cualquier coordinador', async () => {
    await assertSucceeds(setDoc(doc(as('sup1'), 'weekApprovals', `op3_${OPEN_WEEK}`), approval('op3', 'sup1')))
  })
  await t.test('un coordinador no aprueba a otro coordinador; la administradora sí', async () => {
    await assertFails(setDoc(doc(as('sup1'), 'weekApprovals', `sup2_${OPEN_WEEK}`), approval('sup2', 'sup1')))
    await assertSucceeds(setDoc(doc(as('admin'), 'weekApprovals', `sup2_${OPEN_WEEK}`), approval('sup2', 'admin')))
  })
  await t.test('va a nombre de quien aprueba, con id, lunes y semana ya iniciada', async () => {
    const db = as('sup1')
    await assertFails(setDoc(doc(db, 'weekApprovals', 'op3_2026-11-16'), approval('op3', 'admin', { weekKey: '2026-11-16' })))
    await assertFails(setDoc(doc(db, 'weekApprovals', 'op3_2026-11-09'), approval('op3', 'sup1', { weekKey: '2026-11-16' })))
    await assertFails(setDoc(doc(db, 'weekApprovals', 'op3_2026-11-17'), approval('op3', 'sup1', { weekKey: '2026-11-17' })))
    await assertFails(setDoc(doc(db, 'weekApprovals', `op3_${NEXT_MONDAY}`), approval('op3', 'sup1', { weekKey: NEXT_MONDAY })))
    await assertFails(setDoc(doc(db, 'weekApprovals', 'op3_2026-11-16'), approval('op3', 'sup1', { weekKey: '2026-11-16', status: 'PENDING' })))
    await assertSucceeds(setDoc(doc(db, 'weekApprovals', 'op3_2026-11-16'), approval('op3', 'sup1', { weekKey: '2026-11-16' })))
  })
  await t.test('el contador ve su aprobación pero no la de otros', async () => {
    await assertSucceeds(getDoc(doc(as('op1'), 'weekApprovals', `op1_${CLOSED_WEEK}`)))
    await assertFails(getDoc(doc(as('op2'), 'weekApprovals', `op1_${CLOSED_WEEK}`)))
  })
  await t.test('una aprobación no se edita; la reabre solo quien puede revisar', async () => {
    await assertFails(updateDoc(doc(as('sup2'), 'weekApprovals', `op2_${OPEN_WEEK}`), { approvedAt: 2 }))
    await assertFails(deleteDoc(doc(as('op2'), 'weekApprovals', `op2_${OPEN_WEEK}`)))
    await assertFails(deleteDoc(doc(as('sup1'), 'weekApprovals', `op2_${OPEN_WEEK}`)))
    await assertSucceeds(deleteDoc(doc(as('sup2'), 'weekApprovals', `op2_${OPEN_WEEK}`)))
  })
})

test('Costos, reglas, órdenes y parámetros', async (t) => {
  await t.test('el contador no ve el costo por nivel', async () => {
    await assertFails(getDoc(doc(as('op1'), 'levelCosts', 'n2')))
    await assertFails(setDoc(doc(as('sup1'), 'levelCosts', 'n3'), { level: 3, hourlyCost: 300, validFrom: '2026-01-01' }))
    await assertSucceeds(setDoc(doc(as('admin'), 'levelCosts', 'n3'), { level: 3, hourlyCost: 300, validFrom: '2026-01-01' }))
  })
  await t.test('el contador guarda reglas aprendidas pero no edita el catálogo (RF-CLA-07)', async () => {
    const db = as('op1')
    await assertSucceeds(getDoc(doc(db, 'classificationRules', 'r1')))
    await assertSucceeds(setDoc(doc(db, 'classificationRules', 'r-op1'), learned('op1')))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-b'), learned('op1', { learned: false })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-c'), learned('op1', { pattern: 'ac' })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-d'), learned('op1', { pattern: 'x'.repeat(201) })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-e'), learned('op1', { process: 'NOMINAS' })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-f'), learned('op1', { clientId: 'no-existe' })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-g'), learned('op1', { kind: 'REGEX' })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-h'), learned('op1', { createdBy: 'op2' })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-i'), learned('op1', { active: false })))
    await assertFails(setDoc(doc(db, 'classificationRules', 'r-j'), learned('op1', { priority: 999 })))
    await assertFails(updateDoc(doc(db, 'classificationRules', 'r1'), { clientId: 'c2' }))
    await assertFails(deleteDoc(doc(db, 'classificationRules', 'r1')))
    await assertSucceeds(updateDoc(doc(as('admin'), 'classificationRules', 'r-op1'), { active: false }))
  })
  await t.test('la iguala del cliente solo la ve y edita la administradora (PRIV-05)', async () => {
    const fee = { monthlyFee: 6500, feePackage: 'Contabilidad e impuestos', extraHourlyRate: 650, annualAdjustment: '', updatedAt: NOW, updatedBy: 'admin' }
    await assertSucceeds(setDoc(doc(as('admin'), 'clientFees', 'c1'), fee))
    await assertSucceeds(getDoc(doc(as('admin'), 'clientFees', 'c1')))
    await assertFails(getDoc(doc(as('op1'), 'clientFees', 'c1')))
    await assertFails(getDoc(doc(as('sup1'), 'clientFees', 'c1')))
    await assertFails(getDocs(collection(as('sup1'), 'clientFees')))
    await assertFails(setDoc(doc(as('sup1'), 'clientFees', 'c1'), { ...fee, monthlyFee: 1 }))
  })
  await t.test('la iguala se guarda con su historial en una transacción, como saveClientFee (RN-12)', async () => {
    // Lee la iguala y el cliente, guarda la iguala con la anterior en history y quita los campos de iguala del cliente.
    const save = (uid) => {
      const db = as(uid)
      return runTransaction(db, async (tx) => {
        const feeRef = doc(db, 'clientFees', 'c1')
        const prev = (await tx.get(feeRef)).data()
        await tx.get(doc(db, 'clients', 'c1'))
        const history = [{ until: '2026-11', monthlyFee: prev.monthlyFee, extraHourlyRate: prev.extraHourlyRate, changedAt: Date.now(), changedBy: uid }]
        tx.set(feeRef, { ...prev, monthlyFee: 7000, updatedAt: Date.now(), updatedBy: uid, history })
        tx.update(doc(db, 'clients', 'c1'), { monthlyFee: deleteField(), feePackage: deleteField(), extraHourlyRate: deleteField(), annualAdjustment: deleteField() })
      })
    }
    await assertFails(save('sup1'))
    await assertSucceeds(save('admin'))
  })
  await t.test('las órdenes se asignan a quien tiene el nivel requerido (RN-11)', async () => {
    const db = as('sup1')
    await assertSucceeds(getDoc(doc(as('op1'), 'workOrders', 'o1')))
    await assertFails(updateDoc(doc(as('op1'), 'workOrders', 'o1'), { assignedUserId: 'op2' }))
    await assertFails(updateDoc(doc(db, 'workOrders', 'o1'), { assignedUserId: 'op3' }))
    await assertFails(updateDoc(doc(db, 'workOrders', 'o1'), { requiredLevel: 1 }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o1'), { assignedUserId: 'op2' }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o1'), { assignedUserId: '', status: 'GENERATED' }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o1'), { status: 'DONE' }))
    await assertSucceeds(setDoc(doc(db, 'workOrders', 'o-adhoc'), order({ templateKey: 'ADHOC', assignedUserId: 'op3', requiredLevel: 1 })))
    await assertFails(setDoc(doc(db, 'workOrders', 'o-adhoc-2'), order({ templateKey: 'ADHOC', assignedUserId: 'op3', requiredLevel: 3 })))
    await assertFails(deleteDoc(doc(db, 'workOrders', 'o-adhoc')))
    await assertSucceeds(deleteDoc(doc(as('admin'), 'workOrders', 'o-adhoc')))
  })
  await t.test('la administradora también respeta RN-11 al crear y al reasignar; sin asignar siempre puede', async () => {
    const db = as('admin')
    await assertSucceeds(setDoc(doc(db, 'workOrders', 'o-n3'), order({ templateKey: 'PRIMA_RT', name: 'Prima de riesgo de trabajo', assignedUserId: '', requiredLevel: 3, status: 'GENERATED' })))
    await assertFails(setDoc(doc(db, 'workOrders', 'o-n2-op3'), order({ assignedUserId: 'op3' })))
    await assertFails(setDoc(doc(db, 'workOrders', 'o-n2-fantasma'), order({ assignedUserId: 'fantasma' })))
    await assertSucceeds(setDoc(doc(db, 'workOrders', 'o-n2'), order()))
    // Asignar, reasignar o cambiar el nivel requerido: quien queda asignado debe tener el nivel.
    await assertFails(updateDoc(doc(db, 'workOrders', 'o-n3'), { assignedUserId: 'op1', status: 'ASSIGNED' }))
    await assertFails(updateDoc(doc(db, 'workOrders', 'o-n2'), { assignedUserId: 'op3' }))
    await assertFails(updateDoc(doc(db, 'workOrders', 'o-n2'), { requiredLevel: 3 }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o-n3'), { requiredLevel: 2, assignedUserId: 'op1', status: 'ASSIGNED' }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o-n2'), { requiredLevel: 1, assignedUserId: 'op3' }))
    await assertSucceeds(updateDoc(doc(db, 'workOrders', 'o-n2'), { assignedUserId: '', status: 'GENERATED' }))
    // El nivel requerido solo lo cambia la administradora.
    await assertFails(updateDoc(doc(as('sup1'), 'workOrders', 'o-n2'), { requiredLevel: 2 }))
  })
  await t.test('una orden ya asignada cambia de estado u horas aunque su contador ya no tenga el nivel', async () => {
    // Por ejemplo, si después le bajaron el nivel: RN-11 se revisa al asignar, no en cada cambio.
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'workOrders', 'o-previa'), order({ assignedUserId: 'op3' })))
    await assertSucceeds(updateDoc(doc(as('admin'), 'workOrders', 'o-previa'), { status: 'IN_PROGRESS', standardHours: 2 }))
    await assertSucceeds(updateDoc(doc(as('sup1'), 'workOrders', 'o-previa'), { status: 'DONE' }))
    await assertFails(updateDoc(doc(as('admin'), 'workOrders', 'o-previa'), { requiredLevel: 3 }))
    await assertSucceeds(updateDoc(doc(as('admin'), 'workOrders', 'o-previa'), { assignedUserId: '' }))
  })
  await t.test('generar: un lote con una orden que no cumple RN-11 se rechaza completo', async () => {
    const db = as('admin')
    const batch = writeBatch(db)
    batch.set(doc(db, 'workOrders', 'c1_IVA_2027-01'), order({ period: '2027-01', dueDate: '2027-01-17' }))
    batch.set(doc(db, 'workOrders', 'c1_ISR_PROV_2027-01'), order({ templateKey: 'ISR_PROV', period: '2027-01', dueDate: '2027-01-17', assignedUserId: 'op3' }))
    await assertFails(batch.commit())
    await env.withSecurityRulesDisabled(async (c) => {
      if ((await getDoc(doc(c.firestore(), 'workOrders', 'c1_IVA_2027-01'))).exists()) throw new Error('El lote rechazado no debe escribir ninguna orden.')
    })
  })
  await t.test('generar: un lote con órdenes de 15 personas cabe en las reglas; con 20 se pasa del límite de lecturas', async () => {
    // Cada orden asignada lee a su persona (RN-11) y un lote admite 20 lecturas de documentos distintos:
    // por eso chunkByPerson (engine/batches.ts) arma lotes de hasta 15 personas.
    const people = Array.from({ length: 20 }, (_, i) => `lote-${i}`)
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore()
      for (const id of people) await setDoc(doc(db, 'users', id), { role: 'OPERATOR', active: true, name: id, level: 2, email: `${id}@demo.test`, createdAt: 0 })
    })
    const batchOf = (n) => {
      const db = as('admin')
      const batch = writeBatch(db)
      people.slice(0, n).forEach((p, i) => batch.set(doc(db, 'workOrders', `lote-${n}-${i}`), order({ period: '2027-01', assignedUserId: p })))
      batch.set(doc(db, 'workOrders', `lote-${n}-libre`), order({ period: '2027-01', assignedUserId: '', requiredLevel: 4, status: 'GENERATED' }))
      return batch.commit()
    }
    await assertSucceeds(batchOf(15))
    await assertFails(batchOf(20))
  })
  await t.test('generar lee las órdenes que ya existen en el mes, por periodo (RN-09)', async () => {
    const periods = where('period', 'in', ['2026-12', '2026-12-Q1', '2026-12-Q2'])
    await assertSucceeds(getDocs(query(collection(as('admin'), 'workOrders'), periods)))
    await assertSucceeds(getDocs(query(collection(as('sup1'), 'workOrders'), periods)))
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
    await assertSucceeds(setDoc(doc(as('op1'), 'auditLog', 'a-op1'), entry('op1')))
    await assertFails(setDoc(doc(as('op1'), 'auditLog', 'a-falsa'), entry('op1', { userId: 'op2' })))
    await assertFails(getDoc(doc(as('op1'), 'auditLog', 'a1')))
    await assertSucceeds(getDoc(doc(as('admin'), 'auditLog', 'a1')))
    await assertFails(updateDoc(doc(as('admin'), 'auditLog', 'a1'), { action: 'otra' }))
    await assertFails(deleteDoc(doc(as('admin'), 'auditLog', 'a1')))
  })
  await t.test('la bitácora no acepta entradas con otra fecha ni otra forma (TT-13)', async () => {
    const db = as('op1')
    await assertFails(setDoc(doc(db, 'auditLog', 'a-vieja'), entry('op1', { at: Date.now() - 2 * 3600000 })))
    await assertFails(setDoc(doc(db, 'auditLog', 'a-futura'), entry('op1', { at: Date.now() + 2 * 3600000 })))
    await assertFails(setDoc(doc(db, 'auditLog', 'a-texto'), entry('op1', { at: String(Date.now()) })))
    await assertFails(setDoc(doc(db, 'auditLog', 'a-extra'), entry('op1', { ip: '10.0.0.1' })))
    const { userName, ...sinNombre } = entry('op1')
    await assertFails(setDoc(doc(db, 'auditLog', 'a-sin-nombre'), sinNombre))
    await assertFails(setDoc(doc(db, 'auditLog', 'a-enorme'), entry('op1', { after: 'x'.repeat(2001) })))
  })
  await t.test('cada quien registra su equipo (RF-CAP-08)', async () => {
    await assertSucceeds(setDoc(doc(as('op2'), 'devices', 'op2_pc-op2'), device('op2')))
    await assertSucceeds(updateDoc(doc(as('op2'), 'devices', 'op2_pc-op2'), { lastSync: Date.now(), queued: 3, status: 'PAUSED' }))
    await assertFails(getDoc(doc(as('op2'), 'devices', 'op1_pc-op1')))
    await assertSucceeds(getDoc(doc(as('sup1'), 'devices', 'op1_pc-op1')))
  })
  await t.test('el latido lleva la hora real y solo los campos del agente (TT-15)', async () => {
    const db = as('op2')
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-vieja'), device('op2', { lastSync: Date.now() - 3600000 })))
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-futura'), device('op2', { lastSync: Date.now() + 3600000 })))
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-estado'), device('op2', { status: 'HACKED' })))
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-captura'), device('op2', { screenshot: 'data:image/png;base64,AAAA' })))
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-nombre'), device('op2', { userName: 'x'.repeat(201) })))
  })
  await t.test('con serverSync del servidor, la hora de la PC puede venir desviada', async () => {
    const db = as('op2')
    await assertSucceeds(setDoc(doc(db, 'devices', 'op2_pc-reloj'), device('op2', { lastSync: Date.now() - 3600000, serverSync: serverTimestamp() })))
    await assertSucceeds(setDoc(doc(db, 'devices', 'op2_pc-reloj'), device('op2', { lastSync: Date.now() + 3600000, serverSync: serverTimestamp() })))
    // El emulador da request.time al milisegundo: una hora inventada igual a Date.now() a veces coincidía.
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-reloj'), device('op2', { serverSync: Timestamp.fromMillis(Date.now() + 120000) })))
    await assertFails(setDoc(doc(db, 'devices', 'op2_pc-reloj'), device('op2', { lastSync: Date.now() - 3600000, serverSync: Timestamp.fromMillis(Date.now() - 3600000) })))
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

test('Lecturas por equipo (TT-14)', async (t) => {
  const list = (uid, col, ...filters) => getDocs(query(collection(as(uid), col), ...filters))
  await t.test('el coordinador lee a su equipo filtrando por persona', async () => {
    await assertSucceeds(list('sup1', 'trackerBlocks', where('userId', '==', 'op1'), where('weekKey', '==', OPEN_WEEK)))
    await assertSucceeds(list('sup1', 'idlePeriods', where('userId', '==', 'op1'), where('weekKey', '==', OPEN_WEEK)))
    await assertSucceeds(list('sup1', 'weekApprovals', where('userId', '==', 'op1'), where('weekKey', '==', CLOSED_WEEK)))
    await assertSucceeds(list('sup1', 'devices', where('userId', '==', 'op1')))
    await assertSucceeds(list('sup1', 'trackerBlocks', where('userId', '==', 'op3'), where('weekKey', '==', OPEN_WEEK)))
    await assertSucceeds(list('sup1', 'trackerBlocks', where('userId', '==', 'sup1'), where('weekKey', '==', OPEN_WEEK)))
  })
  await t.test('sin filtrar por persona la consulta del coordinador se rechaza', async () => {
    await assertFails(list('sup1', 'trackerBlocks', where('weekKey', '==', OPEN_WEEK)))
    await assertFails(list('sup1', 'idlePeriods', where('weekKey', '==', OPEN_WEEK)))
    await assertFails(list('sup1', 'weekApprovals', where('weekKey', '==', OPEN_WEEK)))
    await assertFails(list('sup1', 'devices'))
  })
  await t.test('el coordinador no lee a otro equipo: eventos, bloques, inactividad, semanas ni equipos', async () => {
    await assertFails(getDoc(doc(as('sup1'), 'trackerEvents', 'ev-op2-b')))
    await assertFails(getDoc(doc(as('sup1'), 'trackerBlocks', 'b-op2')))
    await assertFails(list('sup1', 'trackerBlocks', where('userId', '==', 'op2'), where('weekKey', '==', OPEN_WEEK)))
    await assertFails(list('sup1', 'idlePeriods', where('userId', '==', 'op2'), where('weekKey', '==', OPEN_WEEK)))
    await assertFails(getDoc(doc(as('sup2'), 'weekApprovals', `op1_${CLOSED_WEEK}`)))
    await assertFails(getDoc(doc(as('sup2'), 'devices', 'op1_pc-op1')))
    await assertFails(getDoc(doc(as('sup2'), 'trackerBlocks', 'b-sup1')))
  })
  await t.test('el coordinador del otro equipo sí lo lee', async () => {
    await assertSucceeds(getDoc(doc(as('sup2'), 'trackerEvents', 'ev-op2-b')))
    await assertSucceeds(getDoc(doc(as('sup2'), 'trackerBlocks', 'b-op2')))
  })
  await t.test('la administradora lee todo con una sola consulta', async () => {
    await assertSucceeds(list('admin', 'trackerBlocks', where('weekKey', '==', OPEN_WEEK)))
    await assertSucceeds(list('admin', 'trackerBlocks', where('month', '==', '2026-12')))
    await assertSucceeds(list('admin', 'devices'))
    await assertSucceeds(list('admin', 'weekApprovals', where('weekKey', '==', OPEN_WEEK)))
  })
  await t.test('el contador solo se lee a sí mismo', async () => {
    await assertSucceeds(list('op1', 'trackerBlocks', where('userId', '==', 'op1'), where('date', '==', DAY)))
    await assertFails(list('op1', 'trackerBlocks', where('userId', '==', 'op3'), where('date', '==', DAY)))
    await assertFails(list('op1', 'trackerBlocks', where('date', '==', DAY)))
  })
})

// QA 2026-12-05: un mapa o un texto enorme en estos campos tumbaba la aprobación y el monitor del coordinador.
test('Tipos de los campos que pintan las pantallas del coordinador', async (t) => {
  await t.test('bloque: note, tools y adjustReason con su tipo', async () => {
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'tipos-1'), block('op1', { note: { html: '<b>x</b>' } })))
    await assertFails(setDoc(doc(as('op1'), 'trackerBlocks', 'tipos-2'), block('op1', { tools: 'no-es-lista' })))
    await assertFails(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { minutes: 25, origin: 'ADJUSTED', adjustReason: { a: 1, b: 2, c: 3 } }))
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'b-op1'), { note: 'Revisé la balanza' }))
  })
  await t.test('inactividad: reasonNote y cliente como texto acotado', async () => {
    await assertFails(updateDoc(doc(as('op1'), 'idlePeriods', idleId('op1')), { reasonNote: { x: 1 } }))
    await assertFails(updateDoc(doc(as('op1'), 'idlePeriods', idleId('op1')), { reasonNote: 'x'.repeat(2001) }))
    await assertFails(updateDoc(doc(as('op1'), 'idlePeriods', idleId('op1')), { clientId: { x: 1 } }))
  })
  await t.test('equipo: nombre y sistema como texto', async () => {
    await assertFails(setDoc(doc(as('op1'), 'devices', 'op1_pc-op1'), device('op1', { name: { x: 1 } })))
    await assertFails(setDoc(doc(as('op1'), 'devices', 'op1_pc-op1'), device('op1', { os: 123 })))
    await assertSucceeds(setDoc(doc(as('op1'), 'devices', 'op1_pc-op1'), device('op1')))
  })
})

// QA 2026-12-06 (RN-17, RF-CON-08): desde la consola se inflaban los minutos de un bloque automático sin rastro.
test('Minutos de un bloque automático', async (t) => {
  const seed = (id, extra = {}) =>
    env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'trackerBlocks', id), block('op1', { eventIds: ['e1', 'e2'], ...extra })))
  await t.test('no se cambian los minutos ni lo medido sin eventos nuevos', async () => {
    await seed('auto-1')
    const ref = doc(as('op1'), 'trackerBlocks', 'auto-1')
    await assertFails(updateDoc(ref, { minutes: 600 }))
    await assertFails(updateDoc(ref, { minutes: 900, minutesMeasured: 900 }))
    await assertFails(updateDoc(ref, { minutes: 900, minutesMeasured: 30, eventIds: ['e1', 'e2', 'e3'] }))
    await assertFails(updateDoc(ref, { origin: 'Ajustado', minutes: 600, adjustReason: 'Junta interna' }))
  })
  await t.test('processDay y fusionar sí suman eventos nuevos, con lo extra intacto', async () => {
    await seed('auto-2')
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'auto-2'), { minutes: 45, minutesMeasured: 45, eventIds: ['e1', 'e2', 'e3'], end: T0 + 45 * 60000 }))
    await seed('auto-extra', { minutes: 35, minutesMeasured: 30 })
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'auto-extra'), { minutes: 50, minutesMeasured: 45, eventIds: ['e1', 'e2', 'e3'] }))
  })
  await t.test('ajustar con motivo sigue permitido', async () => {
    await seed('auto-3')
    await assertSucceeds(updateDoc(doc(as('op1'), 'trackerBlocks', 'auto-3'), { minutes: 600, origin: 'ADJUSTED', adjustReason: 'Junta interna' }))
  })
  await t.test('no se crea un bloque automático sin eventos ni con minutos de más', async () => {
    const db = as('op1')
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'fabricado-1'), block('op1', { minutes: 480, minutesMeasured: 480, eventIds: [] })))
    await assertFails(setDoc(doc(db, 'trackerBlocks', 'fabricado-2'), block('op1', { minutes: 480, minutesMeasured: 30, eventIds: ['e9'] })))
    await assertSucceeds(setDoc(doc(db, 'trackerBlocks', 'manual-ok'), block('op1', { origin: 'MANUAL', minutes: 60, minutesMeasured: 0, status: 'PENDING' })))
  })
})

// QA 2026-12-06: la bitácora mostraba como autor el nombre que mandara el cliente.
test('Bitácora firmada con el nombre del perfil', async (t) => {
  await t.test('no se registra un cambio a nombre de otra persona', async () => {
    await assertFails(setDoc(doc(as('op1'), 'auditLog', 'a-falso'), entry('op1', { userName: USERS.admin.name, entity: 'semana', action: 'reabrir' })))
    await assertSucceeds(setDoc(doc(as('op1'), 'auditLog', 'a-propio'), entry('op1')))
  })
})

// QA 2026-12-06: una iguala negativa dejaba el margen del cliente con ingresos negativos.
test('Iguala y tarifa de extras no negativas', async (t) => {
  const fee = (extra) => ({ monthlyFee: 6500, feePackage: 'BASICO', extraHourlyRate: 650, annualAdjustment: '', updatedAt: Date.now(), updatedBy: 'admin', ...extra })
  await t.test('la administradora no guarda importes negativos ni de otro tipo', async () => {
    await assertFails(setDoc(doc(as('admin'), 'clientFees', 'c-neg'), fee({ monthlyFee: -5000 })))
    await assertFails(setDoc(doc(as('admin'), 'clientFees', 'c-neg'), fee({ extraHourlyRate: -1 })))
    await assertFails(setDoc(doc(as('admin'), 'clientFees', 'c-neg'), fee({ monthlyFee: '6500' })))
    await assertSucceeds(setDoc(doc(as('admin'), 'clientFees', 'c-neg'), fee({ monthlyFee: 0 })))
  })
})
