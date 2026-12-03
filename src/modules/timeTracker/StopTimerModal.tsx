import React, { useEffect, useState } from 'react'
import ActivityPicker, { PickerValue } from './ActivityPicker'
import { useTimer } from './useTimer'
import { clientsService } from '../clients/clientsService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { formatClock } from '../../services/billing'
import { Client, Project, Task } from '../../models'

type Timer = ReturnType<typeof useTimer>

// Se abre al detener un cronómetro que se inició sin cliente, proyecto ni tarea.
// "Seguir contando" lo deja corriendo; el cronómetro no se detiene hasta guardar.
export default function StopTimerModal({ timer, onClose }: { timer: Timer; onClose: () => void }) {
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [pick, setPick] = useState<PickerValue>({ clientId: '', projectId: '', taskId: '' })
  const [description, setDescription] = useState(timer.active?.description ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const u1 = clientsService.subscribe(setClients)
    const u2 = projectsService.subscribe(setProjects)
    const u3 = tasksService.subscribe(setTasks)
    return () => { u1(); u2(); u3() }
  }, [])

  // Esc cierra; si el cronómetro se detuvo desde otro lado, el diálogo ya no tiene sentido.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => { if (!timer.active) onClose() }, [timer.active, onClose])

  const save = async (assign: boolean) => {
    setBusy(true)
    try {
      if (assign) await timer.stopAndAssign({ ...pick, description: description.trim() })
      else await timer.stop()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const hasPick = !!(pick.clientId || pick.projectId || pick.taskId)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand/45 p-4 print:hidden" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-[420px] overflow-y-auto rounded-[14px] bg-white p-[1.4rem] shadow-[0_20px_50px_rgba(1,7,41,0.35)]" role="dialog" aria-modal="true" aria-label="Guardar tiempo" onClick={(e) => e.stopPropagation()}>
        <h2 className="mx-0 mt-0 mb-[0.3rem]">Guardar tiempo</h2>
        <div className="mb-[0.2rem] font-clock text-[2rem] font-bold text-brand">{formatClock(timer.elapsed)}</div>
        <p className="text-muted mx-0 mt-0 mb-[0.8rem] text-[0.85rem]">Asigna este tiempo a un cliente, proyecto o tarea.</p>
        <div className="grid gap-[0.6rem] [&_input]:w-full [&_select]:w-full">
          <ActivityPicker clients={clients} projects={projects} tasks={tasks} value={pick} onChange={setPick} />
          <input className="field" placeholder="Descripción (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn" disabled={busy || !hasPick} onClick={() => save(true)}>Guardar</button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => save(false)}>Guardar sin asignar</button>
          <button className="btn btn-ghost" disabled={busy} onClick={onClose}>Seguir contando</button>
        </div>
        <p className="text-[0.78rem] text-muted mt-[0.7rem]">Si lo guardas sin asignar, el registro aparecerá sin cliente ni proyecto.</p>
      </div>
    </div>
  )
}
