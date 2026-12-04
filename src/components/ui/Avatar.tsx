import { initials } from '../../services/period'

/** Iniciales en círculo índigo; `size` en px. */
export function Avatar({ name, size = 34, muted = false }: { name: string; size?: number; muted?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center rounded-full font-semibold ${muted ? 'bg-subtle text-muted' : 'bg-action text-white'}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials(name || '?')}
    </span>
  )
}
