// Las tablas del tracker desbordaban la página a 360 y 768 px: cada una va dentro del contenedor con scroll.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const WRAP = '<div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table'
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.tsx') ? [join(dir, d.name)] : []))

describe('tablas del tracker en pantallas angostas', () => {
  it('cada data-table está dentro de un contenedor con scroll horizontal', () => {
    const bare = files(join(__dirname))
      .filter((f) => !f.endsWith('.test.tsx'))
      .filter((f) => {
        const src = readFileSync(f, 'utf8')
        return src.split('<table className="data-table').length !== src.split(WRAP).length
      })
    expect(bare).toEqual([])
  })
})
