import { useCallback, useState } from 'react'
import { ConfirmDialog, type ConfirmOptions } from '../components/ui/ConfirmDialog'

/**
 * Confirmación asíncrona: `if (await confirm({ title: '…' })) { … }`.
 * El componente debe renderizar `dialog` en su JSX.
 */
export function useConfirm() {
  const [pending, setPending] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null)
  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ options, resolve })), [])
  const finish = (ok: boolean) => {
    pending?.resolve(ok)
    setPending(null)
  }
  const dialog = pending
    ? <ConfirmDialog {...pending.options} onConfirm={() => finish(true)} onCancel={() => finish(false)} />
    : null
  return { confirm, dialog }
}
