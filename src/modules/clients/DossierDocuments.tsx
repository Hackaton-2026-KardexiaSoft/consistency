import { useCallback, useEffect, useState } from 'react'
import { connectStorageEmulator, getBlob, getMetadata, getStorage, listAll, ref, uploadBytes, type FullMetadata } from 'firebase/storage'
import { app } from '../../firebase/config'
import type { AppUser, Client } from '../../models'
import { Download, FileText, Upload } from 'lucide-react'
import { Field, SectionCard } from '../../components/ui'

const local = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'
const storage = local ? getStorage(app, 'gs://demo-contability-test.appspot.com') : getStorage(app)
if (local) connectStorageEmulator(storage, '127.0.0.1', 9199)

export default function DossierDocuments({ client, profile }: { client: Client; profile: AppUser }) {
  const [files, setFiles] = useState<FullMetadata[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const folder = 'clients/' + client.id + '/documents'
  const load = useCallback(async () => {
    const listing = await listAll(ref(storage, folder))
    return (await Promise.all(listing.items.map(item => getMetadata(item))))
      .sort((a,b) => b.timeCreated.localeCompare(a.timeCreated))
  }, [folder])
  useEffect(() => {
    let current = true
    load().then(items => { if (current) setFiles(items) })
      .catch(() => { if (current) setError('No se pudieron consultar los documentos. Verifica Storage y los permisos.') })
      .finally(() => { if (current) setLoaded(true) })
    return () => { current = false }
  }, [load])

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const file = new FormData(form).get('file')
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 || file.name.length > 255)
      return setError('Selecciona un archivo de hasta 10 MiB con un nombre de hasta 255 caracteres.')
    setBusy(true)
    setError('')
    try {
      const result = await uploadBytes(ref(storage, folder + '/' + crypto.randomUUID()), file, {
        contentDisposition: 'attachment', customMetadata: { filename: file.name, authorId: profile.id, authorName: profile.name },
      })
      setFiles(items => [result.metadata, ...items.filter(item => item.fullPath !== result.metadata.fullPath)])
      form.reset()
    } catch { setError('No se pudo adjuntar el documento. Verifica la conexión y tus permisos.') }
    finally { setBusy(false) }
  }

  async function download(item: FullMetadata) {
    try {
      const url = URL.createObjectURL(await getBlob(ref(storage, item.fullPath)))
      const link = document.createElement('a')
      link.href = url
      link.download = item.customMetadata?.filename || item.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch { setError('No se pudo descargar. Comprueba los permisos y la configuración CORS del bucket.') }
  }
  const canUpload = profile.role !== 'OPERATOR' || profile.id === client.responsibleUserId
  return <SectionCard title="Documentos del expediente" description="Archivos de hasta 10 MiB. Se descargan con su nombre original.">
    {canUpload &&
      <form className="mb-4 flex flex-wrap items-end gap-3 rounded-lg bg-canvas p-3.5" onSubmit={upload}>
        <Field label="Archivo" className="min-w-0 flex-1">
          <input className="field w-full min-w-0 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-surface file:px-3 file:py-1.5 file:font-semibold file:text-ink" name="file" type="file" required disabled={busy || !loaded} />
        </Field>
        <button type="submit" className="btn" disabled={busy || !loaded}><Upload size={16} aria-hidden="true" />{busy ? 'Subiendo…' : 'Adjuntar'}</button>
      </form>}
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {!loaded && <p role="status" className="text-sm text-muted">Cargando documentos…</p>}
    {loaded && !error && !files.length && <p className="m-0 text-sm text-muted">Sin documentos adjuntos.</p>}
    <ul className="m-0 list-none p-0">{files.map(item => <li key={item.fullPath} className="flex flex-wrap items-center gap-3 border-0 border-t border-solid border-subtle py-3 first:border-t-0">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-subtle text-ink"><FileText size={17} strokeWidth={1.75} /></span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm font-semibold">{item.customMetadata?.filename || item.name}</span>
        <span className="text-xs text-muted"><span className="font-mono">{new Date(item.timeCreated).toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>{item.customMetadata?.authorName && ` · ${item.customMetadata.authorName}`}</span>
      </span>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => download(item)}><Download size={14} aria-hidden="true" /> Descargar</button>
    </li>)}</ul>
  </SectionCard>
}
