import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { Briefcase, ClipboardList, CornerDownLeft, FileSearch, Search, UsersRound, type LucideIcon } from 'lucide-react'
import type { Client, Project, Role, Task } from '../models'
import { clientsService } from '../modules/clients/clientsService'
import { projectsService } from '../modules/projects/projectsService'
import { tasksService } from '../modules/tasks/tasksService'
import { HOME_ITEM, SETTINGS_ITEMS, isAdminRole, sectionsFor } from './navigationConfig'

type Result = { id: string; label: string; hint: string; to: string; icon: LucideIcon }

const normalize = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Buscador de la barra superior: páginas del sistema, clientes, proyectos y tareas.
 * Los datos se cargan la primera vez que se usa. Ctrl+K (⌘K) lo enfoca.
 */
export function GlobalSearch({ base, role, userId }: { base: string; role: Role; userId: string }) {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [data, setData] = useState<{ clients: Client[]; projects: Project[]; tasks: Task[] } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const load = async () => {
    if (data) return
    const safe = async <T,>(p: Promise<T[]>) => { try { return await p } catch { return [] as T[] } }
    const operator = role === 'OPERATOR'
    const [clients, projects, tasks] = await Promise.all([
      safe(clientsService.list()),
      operator ? Promise.resolve([] as Project[]) : safe(projectsService.list()),
      safe(tasksService.list(operator ? [where('assignedUserId', '==', userId)] : [])),
    ])
    setData({ clients, projects, tasks })
  }

  const pages: Result[] = [HOME_ITEM, ...sectionsFor(role).flatMap(s => s.items), ...(isAdminRole(role) ? SETTINGS_ITEMS : [])]
    .filter((item, i, all) => all.findIndex(x => x.label === item.label) === i)
    .map(item => ({ id: 'page' + item.label, label: item.label, hint: 'Página', to: base + item.path, icon: item.icon }))

  const q = normalize(query.trim())
  const results: Result[] = !q ? [] : [
    ...pages.filter(r => normalize(r.label).includes(q)),
    ...(data?.clients ?? []).filter(c => normalize(c.name).includes(q)).slice(0, 5)
      .map(c => ({ id: 'c' + c.id, label: c.name, hint: 'Cliente · expediente', to: `${base}/expedientes/${c.id}`, icon: UsersRound })),
    ...(data?.projects ?? []).filter(p => normalize(p.name).includes(q)).slice(0, 4)
      .map(p => ({ id: 'p' + p.id, label: p.name, hint: 'Proyecto', to: `${base}/projects/${p.id}`, icon: Briefcase })),
    ...(data?.tasks ?? []).filter(t => normalize(t.title).includes(q)).slice(0, 6)
      .map(t => ({ id: 't' + t.id, label: t.title, hint: 'Tarea', to: `${base}/tasks/${t.id}`, icon: ClipboardList })),
  ].slice(0, 12)

  const go = (r: Result) => {
    navigate(r.to)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }

  const expanded = open && q.length > 0

  return (
    <div className="relative w-full max-w-[460px] min-w-0">
      <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label="Buscar en Siscount"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && results[active] ? `${listId}-${active}` : undefined}
        placeholder="Buscar páginas, clientes, proyectos o tareas…"
        className="field w-full pr-14 pl-9"
        value={query}
        onFocus={() => { setOpen(true); void load() }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={e => { setQuery(e.target.value); setActive(0); setOpen(true) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, results.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
          else if (e.key === 'Enter' && results[active]) { e.preventDefault(); go(results[active]) }
          else if (e.key === 'Escape') { setQuery(''); setOpen(false) }
        }}
      />
      <kbd aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-solid border-border bg-subtle px-1.5 font-mono text-[0.65rem] text-muted sm:block">Ctrl K</kbd>
      {expanded && (
        <ul id={listId} role="listbox" aria-label="Resultados" className="absolute inset-x-0 top-full z-40 m-0 mt-1.5 max-h-[60vh] list-none overflow-y-auto rounded-[10px] border border-solid border-border bg-surface p-1.5 shadow-[0_16px_40px_rgba(20,28,46,0.16)]">
          {results.length === 0 ? (
            <li className="flex items-center gap-2 px-3 py-3 text-sm text-muted"><FileSearch size={16} aria-hidden="true" />{data ? 'Sin resultados.' : 'Buscando…'}</li>
          ) : results.map((r, i) => {
            const Icon = r.icon
            return (
              <li
                key={r.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={e => { e.preventDefault(); go(r) }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm ${i === active ? 'bg-subtle' : ''}`}
              >
                <Icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">{r.label}</span>
                <span className="text-xs text-muted">{r.hint}</span>
                {i === active && <CornerDownLeft size={13} aria-hidden="true" className="text-muted" />}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
