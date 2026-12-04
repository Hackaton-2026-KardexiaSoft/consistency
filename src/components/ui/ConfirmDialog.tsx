import type { ReactNode } from 'react'
import { Modal } from './Modal'

export interface ConfirmOptions {
  title: string
  message?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Acción destructiva: el botón de confirmar se muestra en rojo. */
  danger?: boolean
}

/** Diálogo de confirmación con el estilo del sistema (sustituye a window.confirm). */
export function ConfirmDialog({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, onConfirm, onCancel }: ConfirmOptions & {
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width={420}
      footer={<>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : ''}`} onClick={onConfirm} autoFocus>{confirmLabel}</button>
      </>}
    >
      {message && <p className="m-0 text-sm leading-relaxed text-muted">{message}</p>}
    </Modal>
  )
}
