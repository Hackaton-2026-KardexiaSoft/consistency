// Motor de clasificación (RF-CLA-01 a 04, RF-CLA-07, RF-CLA-08, RN-14 a RN-16, RN-23).
// Funciones puras: no tocan Firestore, así se prueban con Vitest.
import type { Client } from '../../../models'
import type { ClassificationRule, DetectionLevel, ProcessKey, TrackerBlock, TrackerEvent, WorkOrder } from '../types'

export interface ClassifyContext {
  userId: string // dueño de los eventos: la orden planeada que se propone es la suya (RF-CLA-04)
  clients: Client[]
  rules: ClassificationRule[]
  orders: WorkOrder[] // órdenes del usuario y sin asignar (para Trabajo en servidor)
  inheritWindowMin: number
  excludedApps?: string[]
  excludedDomains?: string[]
}

export interface ClassifiedEvent extends TrackerEvent {
  clientId: string
  process: ProcessKey
  orderId: string
  detection: DetectionLevel
  ambiguousClients?: string[] // RN-15
}

const norm = (s: string | undefined) =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\\/g, '/')

// ===== Exclusiones (RF-CAP-05, RN-08) =====
export function isExcluded(ev: Pick<TrackerEvent, 'app' | 'url'>, apps: string[] = [], domains: string[] = []): boolean {
  const app = norm(ev.app)
  if (apps.some((a) => a && app === norm(a))) return true
  const url = norm(ev.url)
  if (!url) return false
  let host = ''
  try {
    host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname
  } catch {
    host = url
  }
  return domains.some((d) => {
    const dn = norm(d).replace(/^\*\./, '')
    return dn && (host === dn || host.endsWith(`.${dn}`))
  })
}

// ===== Proceso por aplicación, URL y palabras clave (RF-CLA-02) =====
const COMM_APPS = ['whatsapp', 'outlook', 'teams', 'zoom', 'thunderbird', 'telegram', 'slack', 'skype']
const COMM_URLS = ['web.whatsapp.com', 'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'teams.microsoft.com', 'meet.google.com', 'zoom.us']

const KEYWORDS: [ProcessKey, string[]][] = [
  ['DEFENSA_FISCAL', ['requerimiento', 'defensa', 'tfja', 'recurso de revocacion', 'carta invitacion']],
  ['CONSTANCIAS', ['constancia', 'opinion de cumplimiento', '32-d']],
  ['NOMINAS', ['nomina', 'idse', 'imss', 'sua ', 'sipare', 'infonavit', 'aguinaldo', 'ptu', 'finiquito', 'incidencias']],
  ['FACTURACION', ['factura', 'cfdi', 'timbrado', 'complemento de pago', 'xml']],
  ['IMPUESTOS', ['declaracion', 'diot', 'provisional', 'isr', 'iva', 'anual', 'sat.gob.mx', 'pago referenciado']],
  ['CONTABILIDAD', ['balanza', 'poliza', 'conciliacion', 'auxiliar', 'contabilidad', 'estado de cuenta', 'catalogo de cuentas']],
  ['JUNTAS_INTERNAS', ['junta interna', 'reunion interna']],
]

const APP_PROCESS: [string, ProcessKey][] = [
  ['mstsc', 'TRABAJO_SERVIDOR'],
  ['msrdc', 'TRABAJO_SERVIDOR'],
  ['coi', 'CONTABILIDAD'],
  ['contpaq', 'CONTABILIDAD'],
  ['noi', 'NOMINAS'],
  ['sua', 'NOMINAS'],
  ['excel', 'CONTABILIDAD'],
]

export function isCommunication(ev: Pick<TrackerEvent, 'app' | 'url'>): boolean {
  const app = norm(ev.app)
  const url = norm(ev.url)
  return COMM_APPS.some((a) => app.includes(a)) || COMM_URLS.some((u) => url.includes(u))
}

function ruleField(rule: ClassificationRule, ev: TrackerEvent): string {
  switch (rule.kind) {
    case 'APP':
      return norm(ev.app)
    case 'URL':
      return norm(ev.url)
    case 'PATH':
      return norm(ev.path || ev.title)
    default:
      return `${norm(ev.title)} ${norm(ev.path)}`
  }
}

function ruleMatches(rule: ClassificationRule, ev: TrackerEvent): boolean {
  const p = norm(rule.pattern).trim()
  return !!p && rule.active && ruleField(rule, ev).includes(p)
}

export function classifyProcess(ev: TrackerEvent, rules: ClassificationRule[] = []): ProcessKey {
  if (ev.kind === 'SERVER') return 'TRABAJO_SERVIDOR'
  const ruled = rules.find((r) => r.process && ruleMatches(r, ev))
  if (ruled) return ruled.process as ProcessKey
  if (isCommunication(ev)) return 'COMUNICACION'
  const text = ` ${norm(ev.title)} ${norm(ev.url)} ${norm(ev.path)} `
  for (const [proc, words] of KEYWORDS) {
    if (words.some((w) => startsWord(text, w.trim()))) return proc
  }
  const app = norm(ev.app)
  const byApp = APP_PROCESS.find(([a]) => app.includes(a))
  return byApp ? byApp[1] : 'OTROS'
}

// La palabra debe empezar en un límite: "anual" no coincide dentro de "manual".
function startsWord(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9])${escaped}`).test(text)
}

// ===== Cliente (RF-CLA-01, RN-14, RN-15, RN-23) =====
const RFC_RE = /[a-zñ&]{3,4}\d{6}[a-z0-9]{3}/g

function wordMatch(text: string, term: string): boolean {
  if (!term) return false
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text)
}

export function classifyClient(
  ev: TrackerEvent,
  clients: Client[],
  rules: ClassificationRule[] = []
): { clientId: string; detection: DetectionLevel; ambiguous?: string[] } {
  const title = norm(ev.title)
  const path = norm(ev.path)
  const url = norm(ev.url)
  const haystack = `${title} ${path} ${url}`

  // 1. Ruta raíz del cliente en la ruta o el título del archivo. Se compara por carpeta completa y gana la
  // ruta más larga: «C:/Clientes/Beta» no se queda con los archivos de «C:/Clientes/Beta Norte».
  let byPath: { id: string; len: number } | null = null
  for (const c of clients) {
    for (const raw of c.paths ?? []) {
      const p = norm(raw).replace(/\/+$/, '')
      if (p.length >= 3 && (`${path}/`.includes(`${p}/`) || `${title}/`.includes(`${p}/`)) && p.length > (byPath?.len ?? 0)) {
        byPath = { id: c.id, len: p.length }
      }
    }
  }
  if (byPath) return { clientId: byPath.id, detection: 'PATH' }

  // 2. Encabezado: RFC o razón social visible en cualquier título o portal (RN-23).
  const rfcs: string[] = haystack.match(RFC_RE) ?? []
  if (rfcs.length) {
    const hit = clients.find((c) => c.rfc && rfcs.includes(norm(c.rfc)))
    if (hit) return { clientId: hit.id, detection: 'HEADER' }
  }
  const byName = clients.filter((c) => norm(c.name).length >= 6 && haystack.includes(norm(c.name)))
  if (byName.length === 1) return { clientId: byName[0].id, detection: 'HEADER' }

  // 3. Reglas (aprendidas o del administrador). Nunca contradicen una ruta (ya se evaluó arriba).
  const rule = rules.find((r) => r.clientId && ruleMatches(r, ev))
  if (rule) return { clientId: rule.clientId, detection: 'LEARNED' }

  // 4. Alias. Si coincide con dos o más clientes, no se adivina (RN-15).
  const aliasHits = new Set<string>()
  for (const c of clients) {
    for (const a of c.aliases ?? []) {
      const term = norm(a).trim()
      if (term.length >= 2 && wordMatch(haystack, term)) aliasHits.add(c.id)
    }
  }
  if (aliasHits.size === 1) return { clientId: [...aliasHits][0], detection: 'ALIAS' }
  if (aliasHits.size > 1) return { clientId: '', detection: 'NONE', ambiguous: [...aliasHits] }

  return { clientId: '', detection: 'NONE' }
}

// ===== Reglas aprendidas (RF-CLA-07) =====
// Las reglas valen para todo el despacho: un título que aparece en el trabajo de todos reclasificaría
// a todos los colaboradores (toda la bandeja de Outlook, WhatsApp o YouTube a un solo cliente).
const GENERIC_TITLES = new Set([
  // Correo y agenda
  'bandeja de entrada', 'inbox', 'correo', 'correo electronico', 'mail', 'elementos enviados', 'enviados', 'sent items',
  'bandeja de salida', 'outbox', 'borradores', 'drafts', 'calendario', 'calendar', 'contactos', 'gmail', 'outlook', 'microsoft outlook',
  // Mensajería y reuniones
  'whatsapp', 'whatsapp web', 'teams', 'microsoft teams', 'chat', 'chats', 'zoom', 'zoom meeting', 'meet', 'google meet', 'reunion', 'telegram', 'slack', 'skype',
  // Navegador
  'nueva pestana', 'pestana nueva', 'new tab', 'google', 'buscar con google', 'youtube', 'inicio', 'home', 'pagina de inicio', 'favoritos', 'historial',
  'descargas', 'downloads', 'google chrome', 'chrome', 'microsoft edge', 'edge', 'brave', 'firefox', 'mozilla firefox',
  // Office y Windows
  'excel', 'word', 'powerpoint', 'sin titulo', 'untitled', 'escritorio', 'desktop', 'explorador de archivos', 'file explorer', 'este equipo',
  'this pc', 'documentos', 'documents', 'configuracion', 'settings',
])
// Nombres que Office da a lo nuevo: Documento1, Libro1, Presentación1…
const DEFAULT_NAME = /^(documento|document|libro|book|presentacion|presentation|hoja|sheet)\s*\d+$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

// Texto demasiado general para una regla: un título genérico (también con contador, «(3) WhatsApp», o
// seguido de la app o de un correo, «Bandeja de entrada - ana@despacho.mx»), un dominio genérico
// («web.whatsapp.com»), menos de 5 caracteres o el nombre de la app.
export function isGenericPattern(text: string, app = ''): boolean {
  const t = norm(text)
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\.(xlsx?|docx?|pptx?|pdf|xml|csv|txt)$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  const appName = norm(app).trim()
  const appBase = appName.replace(/\.[a-z0-9]+$/, '')
  const generic = (part: string) => {
    const host = part.replace(/^[a-z]+:\/\//, '').replace(/\/$/, '')
    return (
      part.length < 5 ||
      part === appName ||
      part === appBase ||
      GENERIC_TITLES.has(part) ||
      DEFAULT_NAME.test(part) ||
      EMAIL.test(part) ||
      (HOST.test(host) && host.split('.').some((label) => GENERIC_TITLES.has(label)))
    )
  }
  return t.length < 5 || t.split(/\s+[-–—|·]\s+/).every((part) => generic(part.trim()))
}

// Patrón sugerido a partir de la herramienta principal del bloque: el título sin app ni extensión.
// Si es genérico no se sugiere nada: el contador escribe el archivo, el RFC o la razón social.
export function suggestPattern(block: Pick<TrackerBlock, 'tools'>): string {
  const main = block.tools[0]
  const text = (main?.title ?? '')
    .replace(/ - (Excel|Word|Brave|Google Chrome|Microsoft Edge|PowerPoint|Outlook).*$/i, '')
    .replace(/\.(xlsx?|docx?|pdf|xml|csv)$/i, '')
    .trim()
    .slice(0, 60)
  return isGenericPattern(text, main?.app ?? '') ? '' : text
}

// Orden planeada que se propone para Trabajo en servidor (RF-CLA-04, HU-26): la del propio usuario,
// abierta, del mes de la fecha y sin vencer. Las sin asignar solo cuentan si no tiene ninguna;
// las de otra persona, nunca. Empate: la que vence antes y luego el id.
export function plannedOrderFor(dateKey: string, orders: WorkOrder[], userId: string): WorkOrder | undefined {
  const month = dateKey.slice(0, 7)
  const open = orders.filter((o) => o.status !== 'DONE' && o.dueDate >= dateKey && o.period.slice(0, 7) === month)
  const mine = open.filter((o) => o.assignedUserId === userId)
  const pool = mine.length ? mine : open.filter((o) => !o.assignedUserId)
  return [...pool].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))[0]
}

// Orden del periodo que corresponde a cliente + proceso.
export function orderFor(clientId: string, process: ProcessKey, dateKey: string, orders: WorkOrder[]): string {
  if (!clientId) return ''
  const month = dateKey.slice(0, 7)
  const candidates = orders.filter(
    (o) => o.clientId === clientId && o.process === process && o.status !== 'DONE' && o.period.startsWith(month)
  )
  candidates.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  return candidates.find((o) => o.dueDate >= dateKey)?.id ?? candidates[0]?.id ?? ''
}

// Clasifica los eventos de un día (en orden cronológico), aplicando la herencia temporal.
export function classifyEvents(events: TrackerEvent[], ctx: ClassifyContext): ClassifiedEvent[] {
  const sorted = [...events]
    .filter((e) => e.kind !== 'IDLE')
    .filter((e) => !isExcluded(e, ctx.excludedApps, ctx.excludedDomains))
    .sort((a, b) => a.start - b.start)

  const out: ClassifiedEvent[] = sorted.map((ev) => {
    const process = classifyProcess(ev, ctx.rules)
    if (ev.kind === 'SERVER') {
      const order = plannedOrderFor(ev.date, ctx.orders, ctx.userId)
      return order
        ? { ...ev, clientId: order.clientId, process, orderId: order.id, detection: 'ORDER' as DetectionLevel }
        : { ...ev, clientId: '', process, orderId: '', detection: 'NONE' as DetectionLevel }
    }
    const c = classifyClient(ev, ctx.clients, ctx.rules)
    return {
      ...ev,
      clientId: c.clientId,
      process,
      orderId: orderFor(c.clientId, process, ev.date, ctx.orders),
      detection: c.detection,
      ambiguousClients: c.ambiguous,
    }
  })

  // 5. Herencia temporal (RF-CLA-03, RN-16): comunicación corta junto a trabajo de un cliente.
  const windowSec = ctx.inheritWindowMin * 60
  for (let i = 0; i < out.length; i++) {
    const ev = out[i]
    if (ev.clientId || ev.ambiguousClients?.length || ev.process !== 'COMUNICACION') continue
    if (ev.durationSec > windowSec) continue
    const prev = [...out.slice(0, i)].reverse().find((p) => p.clientId && p.process !== 'COMUNICACION')
    if (prev && ev.start - prev.end <= 10 * 60 * 1000) {
      out[i] = { ...ev, clientId: prev.clientId, detection: 'INHERIT' }
    } else {
      const next = out.slice(i + 1).find((n) => n.clientId && n.process !== 'COMUNICACION')
      if (next && next.start - ev.end <= 10 * 60 * 1000 && !prev) out[i] = { ...ev, clientId: next.clientId, detection: 'INHERIT' }
    }
  }
  return out
}
