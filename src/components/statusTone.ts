import { Check, CircleAlert, Clock3, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import type { ObligationTone } from '../modules/obligations/obligationTone'

type ToneStyle = { label: string; badge: string; cell: string; icon: LucideIcon; cellIcon: LucideIcon }

/* Cada estado cambia de luminosidad y de icono, no solo de tono. */
export const TONE_STYLE: Record<ObligationTone, ToneStyle> = {
  done: { label: 'Cumplida', badge: 'bg-success-soft text-success-ink', cell: 'bg-success text-white', icon: Check, cellIcon: Check },
  progress: { label: 'En curso', badge: 'bg-info-soft text-info-ink', cell: 'bg-[#DCE4F3] text-info-ink', icon: Clock3, cellIcon: Clock3 },
  soon: { label: 'Por vencer', badge: 'bg-warning-soft text-warning-ink', cell: 'bg-warning text-ink', icon: TriangleAlert, cellIcon: TriangleAlert },
  late: { label: 'Vencida', badge: 'bg-danger-soft text-danger-ink', cell: 'bg-danger text-white', icon: CircleAlert, cellIcon: X },
}

export const TONE_SWATCH: Record<ObligationTone, string> = {
  done: 'bg-success',
  progress: 'bg-[#8FA6D3]',
  soon: 'bg-warning',
  late: 'bg-danger',
}
