import { Minus } from 'lucide-react'
import type { ObligationTone } from '../modules/obligations/obligationTone'
import { TONE_STYLE } from './statusTone'

export function StatusBadge({ tone, label }: { tone: ObligationTone; label?: string }) {
  const { badge, icon: Icon, label: text } = TONE_STYLE[tone]
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${badge}`}>
      <Icon size={12} strokeWidth={2.4} aria-hidden="true" />
      {label ?? text}
    </span>
  )
}

/** Celda cuadrada del semáforo (matriz y leyendas). `tone` vacío = no aplica. */
export function ToneCell({ tone, size = 'md', label, decorative = false }: { tone?: ObligationTone; size?: 'sm' | 'md'; label?: string; decorative?: boolean }) {
  const a11y = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const }
  const box = size === 'sm' ? 'size-[18px] rounded' : 'size-[30px] rounded-md'
  const iconSize = size === 'sm' ? 11 : 13
  if (!tone) {
    return (
      <span {...a11y} aria-label={decorative ? undefined : label ?? 'No aplica'} className={`inline-grid place-items-center border border-dashed border-control text-control ${box}`}>
        <Minus size={iconSize} strokeWidth={2.6} aria-hidden="true" />
      </span>
    )
  }
  const { cell, cellIcon: Icon, label: text } = TONE_STYLE[tone]
  return (
    <span {...a11y} aria-label={decorative ? undefined : label ?? text} title={label ?? text} className={`inline-grid place-items-center ${box} ${cell}`}>
      <Icon size={iconSize} strokeWidth={2.8} aria-hidden="true" />
    </span>
  )
}
