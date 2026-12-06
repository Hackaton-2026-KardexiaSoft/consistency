import React, { useEffect, useMemo, useState } from 'react'
import { clientsService } from '../clients/clientsService'
import type { Client } from '../../models'
import type { BlockStatus, DetectionLevel, ProcessKey } from './types'
import { BLOCK_STATUS_LABEL, DETECTION_LABEL, PROCESS_KEYS, PROCESS_LABEL } from './types'
import { isSafeEvidence } from './engine/evidence'
import './tracker.css'

export function useClients(): { clients: Client[]; byId: Map<string, Client> } {
  const [clients, setClients] = useState<Client[]>([])
  useEffect(() => clientsService.subscribe((items) => setClients(items.sort((a, b) => a.name.localeCompare(b.name))), [], () => setClients([])), [])
  const byId = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients])
  return { clients, byId }
}

const STATUS_CLASS: Record<BlockStatus, string> = {
  SUGGESTED: 'info',
  UNCLASSIFIED: 'warn',
  PENDING: 'neutral',
  CONFIRMED: 'ok',
  APPROVED: 'approved',
  DISCARDED: 'off',
}

export function StatusPill({ status }: { status: BlockStatus }) {
  return <span className={`pill tt-${STATUS_CLASS[status]}`}>{BLOCK_STATUS_LABEL[status]}</span>
}

export function DetectionPill({ detection }: { detection: DetectionLevel }) {
  return (
    <span className="pill neutral" title="Cómo se clasificó (RF-CLA-08)">
      {DETECTION_LABEL[detection]}
    </span>
  )
}

export function ProcessSelect({
  value,
  onChange,
  disabled,
  allowEmpty,
}: {
  value: ProcessKey | ''
  onChange: (p: ProcessKey) => void
  disabled?: boolean
  allowEmpty?: boolean
}) {
  return (
    <select className="field" aria-label="Proceso" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as ProcessKey)}>
      {allowEmpty && <option value="">— Proceso —</option>}
      {PROCESS_KEYS.map((p) => (
        <option key={p} value={p}>
          {PROCESS_LABEL[p]}
        </option>
      ))}
    </select>
  )
}

export function ClientSelect({
  clients,
  value,
  onChange,
  disabled,
  placeholder = '— Sin cliente —',
}: {
  clients: Client[]
  value: string
  onChange: (id: string) => void
  disabled?: boolean
  placeholder?: string
}) {
  return (
    <select className={`field ${value ? '' : 'tt-missing'}`} aria-label="Cliente" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {clients
        .filter((c) => c.status !== 'INACTIVE' || c.id === value)
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
    </select>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'tt-modal-wide' : ''}`} role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={`stat-card tt-stat ${tone ? `tt-${tone}` : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

export function ErrorNote({ text }: { text: string }) {
  if (!text) return null
  return (
    <div className="alert alert-error" role="alert">
      {text}
    </div>
  )
}

export function money(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
}

// Comprime una imagen a JPEG (máx. 1280 px) o acepta un PDF pequeño, para guardarlo en Firestore.
export async function fileToEvidence(file: File): Promise<{ name: string; mime: string; dataUrl: string; uploadedAt: number }> {
  const MAX_BYTES = 10 * 1024 * 1024
  if (file.size > MAX_BYTES) throw new Error('El archivo pesa más de 10 MB.')
  const readAsDataUrl = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(new Error('No se pudo leer el archivo.'))
      r.readAsDataURL(blob)
    })
  if (file.type === 'application/pdf') {
    if (file.size > 700 * 1024) throw new Error('El PDF debe pesar menos de 700 KB en esta versión. Toma una foto del acuse.')
    return { name: file.name.slice(0, 200), mime: file.type, dataUrl: await readAsDataUrl(file), uploadedAt: Date.now() }
  }
  if (!file.type.startsWith('image/')) throw new Error('Solo se aceptan imágenes (JPG, PNG, HEIC) o PDF.')
  const src = await readAsDataUrl(file)
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error('El navegador no puede abrir esta imagen (HEIC). Conviértela a JPG o súbela desde el celular.'))
    i.src = src
  })
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  let quality = 0.75
  let dataUrl = canvas.toDataURL('image/jpeg', quality)
  while (dataUrl.length > 900_000 && quality > 0.3) {
    quality -= 0.15
    dataUrl = canvas.toDataURL('image/jpeg', quality)
  }
  return { name: file.name.replace(/\.[^.]+$/, '').slice(0, 196) + '.jpg', mime: 'image/jpeg', dataUrl, uploadedAt: Date.now() }
}

export function EvidenceView({ evidence }: { evidence: { name: string; mime: string; dataUrl: string } | null }) {
  if (!evidence) return <span className="muted">Sin evidencia</span>
  if (!isSafeEvidence(evidence)) return <span className="muted">Evidencia no válida</span>
  if (evidence.mime === 'image/jpeg')
    return (
      <a href={evidence.dataUrl} target="_blank" rel="noreferrer" title={evidence.name}>
        <img src={evidence.dataUrl} alt={evidence.name} className="tt-evidence-thumb" />
      </a>
    )
  return (
    <a href={evidence.dataUrl} download={evidence.name}>
      {evidence.name}
    </a>
  )
}
