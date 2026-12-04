// Simulador de jornadas (ERS 8.2, "simulador de jornadas"): genera los eventos
// que enviaría el agente durante un día típico, para poblar la demo cuando no
// hay una PC capturando. Los ids son deterministas: correrlo dos veces no duplica.
import { doc } from 'firebase/firestore'
import { db } from '../../firebase/config'
import type { Client } from '../../models'
import type { EventKind, TrackerEvent } from './types'
import { COL, commitInChunks } from './data'
import { parseDateKey } from './engine/dates'

interface Step {
  min: number
  app: string
  title: string
  url?: string
  path?: string
  kind?: EventKind
}

function label(c: Client): string {
  return c.aliases?.[0] ?? c.name
}

function folder(c: Client): string {
  return c.paths?.[0] ?? `C:/Clientes/${label(c).replace(/[^A-Za-z0-9 ]/g, '').trim()}`
}

export function buildSimulatedDay(clients: Client[], userId: string, date: string, deviceName = 'PC-DEMO'): TrackerEvent[] {
  const pool = clients.filter((c) => c.status === 'ACTIVE')
  const mine = pool.filter((c) => c.accountantId === userId || (!c.accountantId && c.responsibleUserId === userId))
  const pick = [...mine, ...pool.filter((c) => !mine.includes(c))].slice(0, 4)
  while (pick.length < 4 && pool.length) pick.push(pool[pick.length % pool.length])
  const [a, b, c, d] = pick
  if (!a) return []

  const steps: Step[] = [
    { min: 6, app: 'OUTLOOK.EXE', title: 'Bandeja de entrada - Outlook' },
    { min: 38, app: 'EXCEL.EXE', title: `Balanza noviembre ${label(a)}.xlsx - Excel`, path: `${folder(a)}/Contabilidad/Balanza noviembre.xlsx` },
    { min: 3, app: 'WhatsApp.exe', title: 'WhatsApp' },
    { min: 27, app: 'EXCEL.EXE', title: `Conciliacion bancaria ${label(a)}.xlsx - Excel`, path: `${folder(a)}/Contabilidad/Conciliacion bancaria.xlsx` },
    { min: 2, app: 'explorer.exe', title: 'Descargas', kind: 'IDLE' }, // pausa corta: no cuenta ni pide motivo
    { min: 24, app: 'brave.exe', title: `Declaraciones - SAT ${b?.rfc ?? label(b ?? a)}`, url: 'https://ptscdecprov.clouda.sat.gob.mx/declaraciones' },
    { min: 18, app: 'EXCEL.EXE', title: `Papel de trabajo ISR ${label(b ?? a)}.xlsx - Excel` },
    { min: 55, app: 'mstsc.exe', title: 'SRV-CONTA - Conexión a Escritorio remoto', kind: 'SERVER' },
    { min: 62, app: '', title: '', kind: 'IDLE' }, // comida
    { min: 4, app: 'brave.exe', title: 'Mi banco personal', url: 'https://www.mibanco-personal.com/inicio' }, // excluido
    { min: 35, app: 'EXCEL.EXE', title: `Nomina 2a quincena ${label(c ?? a)}.xlsx - Excel`, path: `${folder(c ?? a)}/Nominas/Nomina 2a quincena.xlsx` },
    { min: 16, app: 'brave.exe', title: `IDSE - Movimientos afiliatorios ${label(c ?? a)}`, url: 'https://idse.imss.gob.mx/imss/' },
    { min: 4, app: 'WhatsApp.exe', title: 'WhatsApp' },
    { min: 75, app: '', title: '', kind: 'IDLE' }, // trámite fuera del despacho
    { min: 21, app: 'brave.exe', title: `Facturación CFDI - ${label(d ?? a)}`, url: 'https://portal.facturacion.demo/emitir' },
    { min: 12, app: 'WINWORD.EXE', title: 'Propuesta de servicios 2027.docx - Word' },
    { min: 9, app: 'chrome.exe', title: 'YouTube', url: 'https://www.youtube.com/watch' },
    { min: 14, app: 'EXCEL.EXE', title: `Auxiliares ${label(a)}.xlsx - Excel`, path: `${folder(a)}/Contabilidad/Auxiliares.xlsx` },
  ]

  const out: TrackerEvent[] = []
  let t = parseDateKey(date).getTime() + 9 * 3600 * 1000 + 7 * 60 * 1000
  const now = Date.now()
  for (const s of steps) {
    const durationSec = s.min * 60
    out.push({
      id: `sim_${userId}_${t}`,
      userId,
      deviceId: `sim-${userId}`,
      deviceName,
      app: s.app,
      title: s.title,
      url: s.url ?? '',
      path: s.path ?? '',
      start: t,
      end: t + durationSec * 1000,
      durationSec,
      kind: s.kind ?? 'WINDOW',
      date,
      source: 'SIMULATOR',
      createdAt: now,
    })
    t += durationSec * 1000
  }
  return out
}

export async function writeSimulatedDay(events: TrackerEvent[]): Promise<number> {
  await commitInChunks(
    events.map((e) => (b) => {
      const { id, ...data } = e
      b.set(doc(db, COL.events, id), data)
    })
  )
  return events.length
}
