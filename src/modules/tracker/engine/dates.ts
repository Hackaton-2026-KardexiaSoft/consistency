// Fechas en hora local (America/Mexico_City en las PCs del despacho, RNF-13).

const pad = (n: number) => String(n).padStart(2, '0')

export function toDateKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(key: string, days: number): string {
  const d = parseDateKey(key)
  d.setDate(d.getDate() + days)
  return toDateKey(d.getTime())
}

// Semana de lunes a domingo; la llave es el lunes.
export function weekKeyOf(dateKey: string): string {
  const d = parseDateKey(dateKey)
  const dow = (d.getDay() + 6) % 7 // lunes = 0
  d.setDate(d.getDate() - dow)
  return toDateKey(d.getTime())
}

export function weekDays(weekKey: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekKey, i))
}

export function monthOf(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function todayKey(): string {
  return toDateKey(Date.now())
}

// Día pedido por la URL: uno que no existe (2026-13-45, «foo») o futuro (RN-04) se cambia por hoy.
export function dayFromParam(key: string | null, today = todayKey()): string {
  const real = !!key && /^\d{4}-\d{2}-\d{2}$/.test(key) && toDateKey(parseDateKey(key).getTime()) === key
  return real && key <= today ? key : today
}

export function dayStartMs(dateKey: string): number {
  return parseDateKey(dateKey).getTime()
}

// Minutos a "H:MM" (RNF-13).
export function fmtHM(minutes: number): string {
  const m = Math.round(minutes)
  const sign = m < 0 ? '-' : ''
  const abs = Math.abs(m)
  return `${sign}${Math.floor(abs / 60)}:${pad(abs % 60)}`
}

export function fmtClock(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const DAY_NAMES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const MONTHS_LONG = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export function fmtDay(dateKey: string): string {
  const d = parseDateKey(dateKey)
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export function fmtMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTHS_LONG[m - 1]} ${y}`
}

export function fmtWeek(weekKey: string): string {
  const end = addDays(weekKey, 6)
  return `${fmtDay(weekKey)} – ${fmtDay(end)}`
}

export function lastDayOfMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
