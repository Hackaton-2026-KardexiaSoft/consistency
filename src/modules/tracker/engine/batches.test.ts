import { describe, expect, it } from 'vitest'
import { chunkByPerson } from './batches'

const orders = (people: string[], perPerson: number) => people.flatMap((p) => Array.from({ length: perPerson }, (_, i) => ({ id: `${p || 'libre'}-${i}`, assignedUserId: p })))
const personOf = (o: { assignedUserId: string }) => o.assignedUserId
const peopleIn = (chunk: { assignedUserId: string }[]) => new Set(chunk.map(personOf).filter(Boolean)).size

describe('lotes de órdenes que caben en las reglas (RN-11)', () => {
  it('pocas personas van en un solo lote', () => {
    const list = orders(['op1', 'op2', ''], 10)
    expect(chunkByPerson(list, personOf)).toEqual([list])
  })

  it('con muchas personas ningún lote pasa del máximo y no se pierde ni repite ninguna orden', () => {
    const people = Array.from({ length: 50 }, (_, i) => `op${i}`)
    const list = orders([...people, ''], 3)
    const chunks = chunkByPerson(list, personOf, 15)
    expect(chunks).toHaveLength(4)
    expect(chunks.every((c) => peopleIn(c) <= 15)).toBe(true)
    expect(chunks.flat().map((o) => o.id).sort()).toEqual(list.map((o) => o.id).sort())
  })

  it('las órdenes de una persona quedan juntas mientras quepan', () => {
    const list = [...orders(['op1'], 2), ...orders(['op2'], 2), ...orders(['op1'], 1).map((o) => ({ ...o, id: 'op1-extra' }))]
    const [chunk] = chunkByPerson(list, personOf)
    expect(chunk.map((o) => o.id)).toEqual(['op1-0', 'op1-1', 'op1-extra', 'op2-0', 'op2-1'])
  })

  it('las órdenes sin asignar no cuentan como persona', () => {
    const list = [...orders(['op1', 'op2'], 1), ...orders([''], 5)]
    expect(chunkByPerson(list, personOf, 2)).toHaveLength(1)
  })

  it('respeta el máximo de escrituras por lote', () => {
    const chunks = chunkByPerson(orders(['op1'], 9), personOf, 15, 4)
    expect(chunks.map((c) => c.length)).toEqual([4, 4, 1])
    expect(chunkByPerson([], personOf)).toEqual([])
  })
})
