// Datos de prueba para la demo (ERS: "Todos los datos son de prueba").
// Solo completa campos vacíos; no sobrescribe nada que ya tenga valor.
import { doc, getDoc, getDocs, collection, query, where } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import type { AppUser, Client } from '../../../models'
import type { ClientFee, LevelCost, ProcessKey, TaxpayerType, TrackerBlock, TrackerParams } from '../types'
import { DEFAULT_PARAMS } from '../types'
import { audit, clearClientFeeFields, COL, commitInChunks, FEE_FIELDS, feeDoc, saveParams, withFees } from '../data'
import { emptyBlock } from '../engine/consolidate'
import { lastDayOfMonth, parseDateKey, todayKey } from '../engine/dates'
import { freezeCost, levelCostAt } from '../engine/costing'
import { demoFee, missingFeeFields, previousValues } from './demoPlan'

const STOP = new Set(['grupo', 'comercializadora', 'servicios', 'sa', 'de', 'cv', 'sc', 'la', 'el', 'los', 'las', 'y', 'del', 'cia', 'industrias', 'distribuidora', 'constructora', 'despacho', 'sapi', 'srl', 's.a.', 'c.v.'])

const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .trim()

export const DEFAULT_LEVEL_COSTS: [number, number][] = [
  [1, 180],
  [2, 240],
  [3, 320],
  [4, 420],
  [5, 550],
  [6, 750],
]

// Se lee todo al pulsar el botón, no lo que tenga la pantalla: si las igualas (clientFees) aún no
// cargaban, se verían vacías y se reemplazarían con valores de prueba.
async function loadDemoContext(): Promise<{ clients: Client[]; plainClients: Client[]; fees: Map<string, ClientFee>; users: AppUser[]; costs: LevelCost[] }> {
  const [clientsSnap, feesSnap, usersSnap, costsSnap] = await Promise.all([
    getDocs(collection(db, 'clients')),
    getDocs(collection(db, COL.fees)),
    getDocs(collection(db, 'users')),
    getDocs(collection(db, COL.levelCosts)),
  ])
  // Mismo orden que la pantalla (useClients ordena por nombre): de él salen los valores de prueba.
  const plainClients = clientsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Client).sort((a, b) => a.name.localeCompare(b.name))
  const fees = new Map(feesSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() } as ClientFee]))
  return {
    clients: withFees(plainClients, fees), // la iguala se guarda aparte en clientFees (PRIV-05)
    plainClients,
    fees,
    users: usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AppUser),
    costs: costsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LevelCost),
  }
}

// La bitácora detalla hasta 50 clientes por corrida; el resumen dice cuántos quedaron sin detalle.
const AUDIT_DETAIL_MAX = 50

export async function seedDemoData(actor: AppUser): Promise<string> {
  const [{ clients, plainClients, fees, users, costs }, paramsSnap] = await Promise.all([loadDemoContext(), getDoc(doc(db, COL.settings, 'params'))])
  // Los parámetros también se leen ahora: la pantalla empieza con los de omisión mientras carga.
  const params: TrackerParams = { ...DEFAULT_PARAMS, ...(paramsSnap.data() as Partial<TrackerParams> | undefined) }
  const ops: Parameters<typeof commitInChunks>[0] = []
  const operators = users.filter((u) => u.active && u.role === 'OPERATOR')
  const supervisors = users.filter((u) => u.active && u.role === 'SUPERVISOR')
  const usedAliases = new Set(clients.flatMap((c) => (c.aliases ?? []).map((a) => a.toLowerCase())))
  const usedRfc = new Set(clients.map((c) => c.rfc).filter(Boolean))
  let changedClients = 0
  let changedFees = 0
  const today = todayKey()
  const details: { id: string; before: Record<string, unknown>; after: Record<string, unknown> }[] = []

  clients.forEach((c, i) => {
    const data: Partial<Client> = {}
    const words = clean(c.name).split(/\s+/).filter((w) => w && !STOP.has(w.toLowerCase()))
    if (!c.rfc) {
      const letters = (words.map((w) => w[0]).join('') + 'XXXX').toUpperCase().slice(0, c.type === 'LEGAL_ENTITY' ? 3 : 4)
      const pad2 = (n: number) => String(n).padStart(2, '0')
      let rfc = ''
      for (let k = 0; !rfc || usedRfc.has(rfc); k++) {
        const n = i + k * 31
        rfc = `${letters}${pad2(10 + (n % 80))}${pad2(1 + (n % 12))}${pad2(1 + (n % 28))}A${n % 10}${'BCDEFGHJK'[n % 9]}`
      }
      usedRfc.add(rfc)
      data.rfc = rfc
    }
    if (!c.aliases?.length && words.length) {
      let alias = words[0].toLowerCase()
      if (alias.length < 4 || usedAliases.has(alias)) alias = words.slice(0, 2).join(' ').toLowerCase()
      if (!usedAliases.has(alias)) {
        usedAliases.add(alias)
        data.aliases = [alias]
      }
    }
    if (!c.paths?.length) data.paths = [`C:/Clientes/${(words[0] ?? 'Cliente') + (words[1] ? ` ${words[1]}` : '')}`]
    if (!c.taxpayerTypes?.length) {
      const t: TaxpayerType[] = c.type === 'LEGAL_ENTITY' ? (i % 3 === 2 ? ['PM'] : ['PM', 'PATRON']) : i % 2 ? ['RESICO'] : ['PF_AE']
      data.taxpayerTypes = t
      if (t.includes('PATRON') && !c.employees) data.employees = 5 + ((i * 7) % 40)
    }
    // Iguala (clientFees): solo los campos vacíos y con merge; nunca reemplaza un valor (#19).
    // Uno de cada siete queda sin iguala para mostrar el aviso (HU-32).
    const fill = missingFeeFields(c, demoFee(c, i, today, i % 7 === 6))
    if (Object.keys(fill).length) {
      // Sin documento se crea completo con lo que el cliente aún traiga en clients (como withFees).
      const fee = fees.has(c.id) ? { ...fill, updatedAt: Date.now(), updatedBy: actor.id } : feeDoc({ ...c, ...fill }, actor)
      ops.push((b) => b.set(doc(db, COL.fees, c.id), fee, { merge: true }))
      if (FEE_FIELDS.some((k) => plainClients[i][k] !== undefined)) ops.push((b) => b.update(doc(db, 'clients', c.id), clearClientFeeFields()))
      changedFees += 1
    }
    if (!c.monthlyFee && !c.cfdiPerMonth) data.cfdiPerMonth = 20 + ((i * 13) % 300)
    // Cartera fija (RF-PLA-07): si el responsable general ya es un contador se respeta; si es un coordinador, se reparte.
    if (!c.accountantId && operators.length) data.accountantId = operators.find((o) => o.id === c.responsibleUserId)?.id ?? operators[i % operators.length].id
    if (Object.keys(data).length) {
      changedClients += 1
      ops.push((b) => b.update(doc(db, 'clients', c.id), { ...data, updatedAt: Date.now() }))
    }
    const after = { ...data, ...fill }
    if (Object.keys(after).length) details.push({ id: c.id, before: previousValues(c, after), after })
  })

  let changedUsers = 0
  users
    .filter((u) => u.active && !(actor.role === 'ADMIN' && u.role === 'SUPERUSER'))
    .forEach((u, i) => {
      const data: Partial<AppUser> = {}
      if (!u.level) data.level = u.role === 'OPERATOR' ? (i % 4) + 1 : u.role === 'SUPERVISOR' ? 5 : 6
      if (!u.coordinatorId && u.role === 'OPERATOR' && supervisors.length) data.coordinatorId = supervisors[i % supervisors.length].id
      if (!u.weeklyHours) data.weeklyHours = 40
      if (Object.keys(data).length) {
        changedUsers += 1
        ops.push((b) => b.update(doc(db, 'users', u.id), data))
      }
    })

  let newCosts = 0
  if (!costs.length) {
    const year = new Date().getFullYear()
    for (const [level, hourlyCost] of DEFAULT_LEVEL_COSTS) {
      newCosts += 1
      const c: Omit<LevelCost, 'id'> = { level, hourlyCost, validFrom: `${year - 1}-01-01`, validTo: '', createdAt: Date.now(), createdBy: actor.id }
      ops.push((b) => b.set(doc(collection(db, COL.levelCosts)), c))
    }
  }

  await commitInChunks(ops)

  if (!params.excludedDomains.length && !params.excludedApps.length) {
    await saveParams({ ...params, excludedDomains: ['mibanco-personal.com', 'facebook.com', 'netflix.com'], excludedApps: ['spotify.exe'] }, actor)
  }
  // RF-ADM-06: qué clientes y qué campos se llenaron, con su valor anterior.
  await Promise.all(details.slice(0, AUDIT_DETAIL_MAX).map((d) => audit(actor, 'cliente', d.id, 'completar datos de prueba', d.before, d.after)))
  const sinDetalle = Math.max(0, details.length - AUDIT_DETAIL_MAX)
  await audit(actor, 'datos de prueba', 'demo', 'completar', null, { clientes: changedClients, igualas: changedFees, usuarios: changedUsers, costos: newCosts, ...(sinDetalle ? { sinDetalle } : {}) })
  return `Listo: ${changedClients} clientes, ${changedFees} igualas y ${changedUsers} colaboradores completados${newCosts ? `, ${newCosts} costos por nivel creados` : ''}.`
}

// Mes simulado con horas ya aprobadas (anexo A.4, frente 1): da contenido al tablero de margen.
const PROCESS_MIX: ProcessKey[] = ['CONTABILIDAD', 'CONTABILIDAD', 'IMPUESTOS', 'NOMINAS', 'FACTURACION', 'COMUNICACION', 'IMPUESTOS', 'NOMINAS']

export async function simulateApprovedMonth(actor: AppUser, month: string): Promise<string> {
  const { clients, users, costs } = await loadDemoContext()
  const staff = users.filter((u) => u.active && u.role === 'OPERATOR')
  const active = clients.filter((c) => c.status === 'ACTIVE')
  if (!staff.length || !active.length) throw new Error('Se necesitan contadores y clientes activos.')
  const existing = await getDocs(query(collection(db, COL.blocks), where('month', '==', month)))
  const already = new Set(existing.docs.map((d) => d.id))
  const ops: Parameters<typeof commitInChunks>[0] = []
  const workdays = Array.from({ length: lastDayOfMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`).filter((d) => {
    const dow = parseDateKey(d).getDay()
    return dow !== 0 && dow !== 6
  })
  const cursor = new Map<string, number>() // usuario+día → siguiente hora libre
  let count = 0
  active.forEach((client, ci) => {
    const user = staff.find((u) => u.id === (client.accountantId || client.responsibleUserId)) ?? staff[ci % staff.length]
    const hourly = levelCostAt(costs, user.level ?? 1, workdays[0]) ?? 300
    const fee = client.monthlyFee || 4000
    // La mayoría deja margen; uno de cada cinco consume más horas de las que paga (margen negativo).
    const factor = ci % 5 === 0 ? 1.4 : 0.45 + (ci % 4) * 0.1
    let remaining = Math.max(120, Math.round((fee / hourly) * 60 * factor))
    let k = 0
    while (remaining > 0) {
      const date = workdays[(ci * 3 + k * 2) % workdays.length]
      const minutes = Math.min(remaining, 30 + ((ci * 17 + k * 23) % 75))
      remaining -= minutes
      const id = `simblk_${client.id}_${month}_${k}`
      k += 1
      if (already.has(id)) continue
      const slot = `${user.id}_${date}`
      const t = cursor.get(slot) ?? parseDateKey(date).getTime() + 9 * 3600000
      cursor.set(slot, t + (minutes + 10) * 60000)
      const block: Omit<TrackerBlock, 'id'> = {
        ...emptyBlock(user.id, date),
        clientId: client.id,
        process: PROCESS_MIX[(ci + k) % PROCESS_MIX.length],
        start: t,
        end: t + minutes * 60000,
        minutes,
        minutesMeasured: minutes,
        status: 'APPROVED',
        detection: (['PATH', 'ALIAS', 'HEADER', 'LEARNED'] as const)[(ci + k) % 4],
        tools: [{ app: 'EXCEL.EXE', title: `Papel de trabajo ${client.aliases?.[0] ?? client.name}.xlsx`, minutes }],
        isRework: (ci + k) % 13 === 0,
        reworkCause: (ci + k) % 13 === 0 ? 'Información del cliente fuera de plazo' : '',
        isExtra: (ci + k) % 17 === 0,
        approvedBy: actor.id,
        approvedAt: Date.now(),
        ...freezeCost({ minutes, date }, user.level ?? 1, costs),
      }
      count += 1
      ops.push((b) => b.set(doc(db, COL.blocks, id), block))
    }
  })
  await commitInChunks(ops)
  await audit(actor, 'datos de prueba', month, 'simular mes aprobado', null, { bloques: count })
  return count ? `Se simularon ${count} bloques aprobados de ${month}.` : `El mes ${month} ya estaba simulado.`
}
