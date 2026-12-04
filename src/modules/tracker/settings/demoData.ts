// Datos de prueba para la demo (ERS: "Todos los datos son de prueba").
// Solo completa campos vacíos; no sobrescribe nada que ya tenga valor.
import { doc, getDocs, collection, query, where } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import type { AppUser, Client } from '../../../models'
import type { LevelCost, ProcessKey, TaxpayerType, TrackerBlock, TrackerParams } from '../types'
import { audit, COL, commitInChunks, saveParams } from '../data'
import { emptyBlock } from '../engine/consolidate'
import { lastDayOfMonth, parseDateKey } from '../engine/dates'
import { freezeCost } from '../engine/costing'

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

export async function seedDemoData(actor: AppUser, clients: Client[], users: AppUser[], params: TrackerParams): Promise<string> {
  const ops: Parameters<typeof commitInChunks>[0] = []
  const operators = users.filter((u) => u.active && u.role === 'OPERATOR')
  const supervisors = users.filter((u) => u.active && u.role === 'SUPERVISOR')
  const usedAliases = new Set(clients.flatMap((c) => (c.aliases ?? []).map((a) => a.toLowerCase())))
  const usedRfc = new Set(clients.map((c) => c.rfc).filter(Boolean))
  let changedClients = 0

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
    if (!c.monthlyFee) {
      // Uno de cada siete queda sin iguala para mostrar el aviso (HU-32); otro con iguala baja para el margen negativo.
      if (i % 7 !== 6) data.monthlyFee = i % 7 === 0 ? 1800 : c.type === 'LEGAL_ENTITY' ? 6500 + ((i * 1300) % 9000) : 2500 + ((i * 700) % 3000)
      data.feePackage = c.type === 'LEGAL_ENTITY' ? 'Contabilidad, impuestos y nómina' : 'Contabilidad e impuestos'
      data.extraHourlyRate = 650
      data.cfdiPerMonth = 20 + ((i * 13) % 300)
    }
    if (!c.responsibleUserId && operators.length) data.responsibleUserId = operators[i % operators.length].id
    if (Object.keys(data).length) {
      changedClients += 1
      ops.push((b) => b.update(doc(db, 'clients', c.id), { ...data, updatedAt: Date.now() }))
    }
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

  const existingCosts = await getDocs(collection(db, COL.levelCosts))
  let newCosts = 0
  if (existingCosts.empty) {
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
  await audit(actor, 'datos de prueba', 'demo', 'completar', null, { clientes: changedClients, usuarios: changedUsers, costos: newCosts })
  return `Listo: ${changedClients} clientes y ${changedUsers} colaboradores completados${newCosts ? `, ${newCosts} costos por nivel creados` : ''}.`
}

// Mes simulado con horas ya aprobadas (anexo A.4, frente 1): da contenido al tablero de margen.
const PROCESS_MIX: ProcessKey[] = ['CONTABILIDAD', 'CONTABILIDAD', 'IMPUESTOS', 'NOMINAS', 'FACTURACION', 'COMUNICACION', 'IMPUESTOS', 'NOMINAS']

export async function simulateApprovedMonth(actor: AppUser, month: string, clients: Client[], users: AppUser[], costs: LevelCost[]): Promise<string> {
  const staff = users.filter((u) => u.active && u.role === 'OPERATOR')
  const active = clients.filter((c) => c.status === 'ACTIVE')
  if (!staff.length || !active.length) throw new Error('Se necesitan contadores y clientes activos.')
  const existing = await getDocs(query(collection(db, COL.blocks), where('month', '==', month)))
  const already = new Set(existing.docs.map((d) => d.id))
  const ops: Parameters<typeof commitInChunks>[0] = []
  const days = lastDayOfMonth(month)
  let count = 0
  staff.forEach((u, ui) => {
    const portfolio = active.filter((c) => c.responsibleUserId === u.id)
    const mine = portfolio.length ? portfolio : active.filter((_, i) => i % staff.length === ui)
    const pool = mine.length ? mine : active
    for (let d = 1; d <= days; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`
      const dow = parseDateKey(date).getDay()
      if (dow === 0 || dow === 6) continue
      let t = parseDateKey(date).getTime() + 9 * 3600000
      const perDay = 6 + ((ui + d) % 4)
      for (let k = 0; k < perDay; k++) {
        // El primer cliente de la cartera concentra más horas: así aparece un margen negativo.
        const client = k < 3 ? pool[0] : pool[(d + k) % pool.length]
        const minutes = 25 + (((ui + 3) * (d + 5) * (k + 7)) % 70)
        const id = `simblk_${u.id}_${date}_${k}`
        if (already.has(id)) continue
        const base = emptyBlock(u.id, date)
        const block: Omit<TrackerBlock, 'id'> = {
          ...base,
          clientId: client.id,
          process: PROCESS_MIX[(d + k + ui) % PROCESS_MIX.length],
          start: t,
          end: t + minutes * 60000,
          minutes,
          minutesMeasured: minutes,
          status: 'APPROVED',
          detection: (['PATH', 'ALIAS', 'HEADER', 'LEARNED'] as const)[(k + d) % 4],
          tools: [{ app: 'EXCEL.EXE', title: `Papel de trabajo ${client.aliases?.[0] ?? client.name}.xlsx`, minutes }],
          isRework: (d + k) % 23 === 0,
          reworkCause: (d + k) % 23 === 0 ? 'Información del cliente fuera de plazo' : '',
          isExtra: (d + k + ui) % 29 === 0,
          approvedBy: actor.id,
          approvedAt: Date.now(),
          ...freezeCost({ minutes, date }, u.level ?? 1, costs),
        }
        t += (minutes + 5) * 60000
        count += 1
        ops.push((b) => b.set(doc(db, COL.blocks, id), block))
      }
    }
  })
  await commitInChunks(ops)
  await audit(actor, 'datos de prueba', month, 'simular mes aprobado', null, { bloques: count })
  return count ? `Se simularon ${count} bloques aprobados de ${month}.` : `El mes ${month} ya estaba simulado.`
}

