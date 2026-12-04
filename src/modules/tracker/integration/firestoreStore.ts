// CatalogStore sobre Firestore. Las reglas dejan escribir clients y users a ADMIN y SUPERUSER
// (un ADMIN no puede editar a un SUPERUSER; el plan ya lo deja fuera).
import { collection, doc, getDocs, query, where } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import type { AppUser, Client } from '../../../models'
import type { TrackerBlock } from '../types'
import { COL, commitInChunks } from '../data'
import type { CatalogStore } from './store'

type Op = Parameters<typeof commitInChunks>[0][number]

async function readAll<T>(name: string): Promise<T[]> {
  const snap = await getDocs(collection(db, name))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T)
}

export const firestoreStore: CatalogStore = {
  listClients: () => readAll<Client>('clients'),
  listUsers: () => readAll<AppUser>('users'),

  async listApprovedBlocks(month) {
    const snap = await getDocs(query(collection(db, COL.blocks), where('month', '==', month)))
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as TrackerBlock).filter((b) => b.status === 'APPROVED')
  },

  async writeClients(creates, updates) {
    const ops: Op[] = [
      ...creates.map((c): Op => (b) => b.set(doc(db, 'clients', c.id), c.data)),
      ...updates.map((u): Op => (b) => b.update(doc(db, 'clients', u.id), u.data)),
    ]
    await commitInChunks(ops)
  },

  async writeUsers(updates) {
    await commitInChunks(updates.map((u): Op => (b) => b.update(doc(db, 'users', u.id), u.data)))
  },
}
