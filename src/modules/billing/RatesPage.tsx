import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { where } from 'firebase/firestore'
import { clientsService } from '../clients/clientsService'
import { clientRatesService } from './ratesService'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../hooks/useConfirm'
import { formatMoney, toDateStr, validateRatePeriod } from '../../services/billing'
import { Client, ClientRate } from '../../models'
import { Plus, ReceiptText, Trash2 } from 'lucide-react'
import { EmptyState, Field, FilterBar, SectionCard } from '../../components/ui'

// HU-48: tarifa por cliente y periodo. Solo Administrador / Superusuario.
export default function RatesPage() {
  const { profile } = useAuth()
  const [clients, setClients] = useState<Client[]>([])
  const [clientId, setClientId] = useState('')
  const [rates, setRates] = useState<ClientRate[]>([])
  const [form, setForm] = useState({ validFrom: '', validTo: '', hourlyRate: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { confirm, dialog } = useConfirm()

  useEffect(() => clientsService.subscribe(setClients), [])
  useEffect(() => {
    if (!clientId) { setRates([]); return }
    return clientRatesService.subscribe(setRates, [where('clientId', '==', clientId)])
  }, [clientId])

  const sorted = useMemo(() => [...rates].sort((a, b) => b.validFrom.localeCompare(a.validFrom)), [rates])
  const today = toDateStr(Date.now())
  const isCurrent = (r: ClientRate) => r.validFrom <= today && today <= (r.validTo || '9999-12-31')

  if (!profile) return null

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !clientId) return
    const candidate = { clientId, hourlyRate: Number(form.hourlyRate), validFrom: form.validFrom, validTo: form.validTo }
    const problem = validateRatePeriod(rates, candidate)
    if (problem) { setError(problem); return }
    setBusy(true); setError('')
    try {
      await clientRatesService.create({ ...candidate, createdAt: Date.now(), createdBy: profile.id })
      setForm({ validFrom: '', validTo: '', hourlyRate: '' })
    } catch (err) {
      console.error('Error al guardar tarifa:', err)
      setError('No se pudo guardar la tarifa. Verifica tus permisos.')
    } finally { setBusy(false) }
  }

  const handleDelete = async (r: ClientRate) => {
    if (!(await confirm({ title: '¿Eliminar esta tarifa?', message: `${formatMoney(r.hourlyRate)} por hora, del ${r.validFrom} al ${r.validTo || 'sin fecha de fin'}.`, confirmLabel: 'Eliminar', danger: true }))) return
    try { await clientRatesService.remove(r.id) } catch { setError('No se pudo eliminar la tarifa.') }
  }

  const current = sorted.find(isCurrent)

  return (
    <div className="mx-auto min-w-0 max-w-[1000px]">
      {dialog}
      <PageHeader eyebrow="Administración" title="Tarifas por cliente" description="Precio por hora que se cobra a cada cliente. El cobro estimado usa la tarifa vigente en la fecha en que se trabajó." />

      <FilterBar label="Cliente">
        <Field label="Cliente" className="min-w-[16rem]">
          <select className="field w-full" value={clientId} onChange={(e) => { setClientId(e.target.value); setError('') }}>
            <option value="">Selecciona un cliente…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        {clientId && (
          <div className="ml-auto grid gap-0.5 text-right">
            <span className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Tarifa vigente</span>
            <strong className="font-mono text-xl font-medium text-ink">{current ? `${formatMoney(current.hourlyRate)} / h` : 'Sin tarifa'}</strong>
          </div>
        )}
      </FilterBar>

      {!clientId ? (
        <EmptyState icon={ReceiptText} title="Selecciona un cliente">Elige un cliente para consultar y agregar sus tarifas por hora.</EmptyState>
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <SectionCard title="Nueva tarifa" className="flex-[1_1_280px]">
            <form className="grid gap-3.5" onSubmit={handleAdd}>
              <Field label="Desde" required><input className="field w-full font-mono" type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} required /></Field>
              <Field label="Hasta" hint="Déjalo vacío si no tiene fecha de fin."><input className="field w-full font-mono" type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></Field>
              <Field label="Tarifa por hora (MXN)" required>
                <span className="relative block">
                  <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-muted">$</span>
                  <input className="field w-full pl-7 text-right font-mono" type="number" min="1" step="0.01" placeholder="450.00" value={form.hourlyRate} onChange={(e) => setForm({ ...form, hourlyRate: e.target.value })} required />
                </span>
              </Field>
              {error && <p role="alert" className="alert alert-error m-0">{error}</p>}
              <button type="submit" className="btn" disabled={busy}><Plus size={16} aria-hidden="true" /> Agregar tarifa</button>
            </form>
          </SectionCard>

          <SectionCard flush title="Historial de tarifas" className="flex-[2_1_420px]" actions={<span className="font-mono text-sm text-muted">{sorted.length}</span>}>
            {sorted.length === 0 ? (
              <div className="px-5 pb-5"><EmptyState compact title="Este cliente todavía no tiene tarifas">Sus horas no se incluirán en el cobro estimado.</EmptyState></div>
            ) : (
              <div className="min-w-0 overflow-x-auto print:overflow-visible">
                <table className="data-table rounded-none border-x-0 border-b-0">
                  <thead><tr><th>Desde</th><th>Hasta</th><th className="num">Tarifa / hora</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
                  <tbody>
                    {sorted.map((r) => (
                      <tr key={r.id} className={isCurrent(r) ? '[&_td]:bg-success-soft/40' : undefined}>
                        <td className="font-mono text-[0.85rem]">{r.validFrom}</td>
                        <td className="font-mono text-[0.85rem]">{r.validTo || <span className="font-sans text-muted">Sin fin</span>}</td>
                        <td className="num font-semibold">{formatMoney(r.hourlyRate)}</td>
                        <td>{isCurrent(r) ? <span className="status-pill status-active">Vigente</span> : <span className="text-xs text-muted">{r.validFrom > today ? 'Programada' : 'Histórica'}</span>}</td>
                        <td><div className="row-actions justify-end"><button className="inline-flex items-center gap-1" onClick={() => handleDelete(r)}><Trash2 size={13} aria-hidden="true" /> Eliminar</button></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      )}
    </div>
  )
}
