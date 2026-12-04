import React, { useEffect, useState } from 'react'
import ActivityPicker, { PickerValue } from './ActivityPicker'
import { useTimer } from './useTimer'
import { clientsService } from '../clients/clientsService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { formatClock } from '../../services/billing'
import { Modal } from '../../components/ui'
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

  // Si el cronómetro se detuvo desde otro lado, el diálogo ya no tiene sentido.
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
    <Modal
      title="Guardar tiempo"
      description="Asigna este tiempo a un cliente, proyecto o tarea."
      onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" disabled={busy} onClick={onClose}>Seguir contando</button>
        <button className="btn btn-ghost" disabled={busy} onClick={() => save(false)}>Guardar sin asignar</button>
        <button className="btn" disabled={busy || !hasPick} onClick={() => save(true)}>Guardar</button>
      </>}
    >
      <p className="mt-0 mb-4 rounded-lg bg-ink px-4 py-3 text-center font-mono text-[2rem] font-medium text-white tabular-nums">{formatClock(timer.elapsed)}</p>
      <div className="grid gap-2.5 [&_input]:w-full [&_select]:w-full">
        <ActivityPicker clients={clients} projects={projects} tasks={tasks} value={pick} onChange={setPick} />
        <input aria-label="Descripción" className="field" placeholder="Descripción (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <p className="mb-0 mt-3 text-[0.8rem] text-muted">Si lo guardas sin asignar, el registro aparecerá sin cliente ni proyecto.</p>
    </Modal>
  )
}
