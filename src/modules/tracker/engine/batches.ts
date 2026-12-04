// Lotes de escritura que caben en las reglas de Firestore: un lote admite 20 lecturas de documentos distintos
// (get/exists). Crear una orden asignada lee el perfil de quien escribe y el de la persona asignada (RN-11), así que
// cada lote lleva órdenes de pocas personas. Las órdenes sin asignar no leen a nadie.
export const MAX_PEOPLE_PER_BATCH = 15
export const MAX_WRITES_PER_BATCH = 400

export function chunkByPerson<T>(items: T[], personOf: (item: T) => string, maxPeople = MAX_PEOPLE_PER_BATCH, maxItems = MAX_WRITES_PER_BATCH): T[][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const person = personOf(item)
    const list = groups.get(person)
    if (list) list.push(item)
    else groups.set(person, [item])
  }
  const chunks: T[][] = []
  let chunk: T[] = []
  let people = new Set<string>()
  for (const [person, list] of groups) {
    for (const item of list) {
      const newPerson = person !== '' && !people.has(person)
      if (chunk.length >= maxItems || (newPerson && people.size >= maxPeople)) {
        chunks.push(chunk)
        chunk = []
        people = new Set()
      }
      chunk.push(item)
      if (person) people.add(person)
    }
  }
  if (chunk.length) chunks.push(chunk)
  return chunks
}
