// Pruebas del proveedor simulado: node --test provider-mock/server.test.mjs
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createProviderServer, MAX_BODY_BYTES, validarEnvio, validarRegistro } from './server.mjs'

const contrato = JSON.parse(readFileSync(new URL('./contrato/v1.json', import.meta.url), 'utf8'))
const clientes = JSON.parse(readFileSync(new URL('./datos/clientes.json', import.meta.url), 'utf8'))
const colaboradores = JSON.parse(readFileSync(new URL('./datos/colaboradores.json', import.meta.url), 'utf8'))

const registro = (extra = {}) => ({
  blockId: 'b1',
  userId: 'seed-op-1',
  userEmail: 'seed-op-1@demo.test',
  clientId: 'seed-cli-1',
  clientRfc: 'GTV150312KD4',
  date: '2026-11-03',
  minutes: 90,
  process: 'CONTABILIDAD',
  frozenLevel: 4,
  frozenHourlyCost: 420,
  frozenCost: 630,
  approvedBy: 'seed-sup-1',
  approvedAt: 1796400000000,
  ...extra,
})

const envio = (registros, extra = {}) => ({
  version: '1.0',
  periodo: '2026-11',
  enviadoEn: new Date().toISOString(),
  enviadoPor: 'seed-admin',
  registros,
  totales: {
    registros: registros.length,
    minutos: registros.reduce((s, r) => s + (r.minutes ?? 0), 0),
    costo: registros.reduce((s, r) => s + (r.frozenCost ?? 0), 0),
  },
  ...extra,
})

describe('datos de prueba y contrato', () => {
  it('los ejemplos y los datos usan los campos requeridos del contrato', () => {
    const req = (def) => contrato.$defs[def].required
    for (const c of clientes) for (const k of req('Cliente')) assert.ok(k in c, `cliente ${c.razonSocial} sin ${k}`)
    for (const c of colaboradores) for (const k of req('Colaborador')) assert.ok(k in c, `colaborador ${c.nombre} sin ${k}`)
    const ej = contrato.ejemplos.EnvioHorasAprobadas
    assert.equal(validarEnvio(ej), null)
    for (const r of ej.registros) {
      assert.deepEqual(Object.keys(r).sort(), [...req('RegistroHoras')].sort())
      assert.equal(validarRegistro(r, ej.periodo), null)
    }
  })

  it('valida cada registro', () => {
    assert.equal(validarRegistro(registro(), '2026-11'), null)
    assert.match(validarRegistro(registro({ blockId: '' }), '2026-11'), /blockId/)
    assert.match(validarRegistro(registro({ date: '2026-12-01' }), '2026-11'), /no cae en el periodo/)
    assert.match(validarRegistro(registro({ minutes: -5 }), '2026-11'), /minutes/)
    assert.match(validarRegistro(registro({ frozenLevel: 7 }), '2026-11'), /frozenLevel/)
    assert.match(validarRegistro(registro({ frozenCost: undefined }), '2026-11'), /frozenCost/)
    assert.equal(validarRegistro(registro({ frozenLevel: null, frozenHourlyCost: null, frozenCost: null, clientId: '', clientRfc: '' }), '2026-11'), null)
  })
})

describe('servidor', () => {
  let server
  let base

  before(async () => {
    server = createProviderServer({ log: false })
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
    base = `http://127.0.0.1:${server.address().port}/v1`
  })
  after(() => new Promise((ok) => server.close(ok)))

  const post = (cuerpo) =>
    fetch(`${base}/horas-aprobadas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) })

  it('entrega los catálogos con versión y CORS', async () => {
    const r = await fetch(`${base}/clientes`)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('x-contrato-version'), '1.0')
    assert.equal(r.headers.get('access-control-allow-origin'), '*')
    const j = await r.json()
    assert.equal(j.version, '1.0')
    assert.equal(j.datos.length, clientes.length)
    const c = await (await fetch(`${base}/colaboradores`)).json()
    assert.equal(c.datos.length, colaboradores.length)
    const k = await (await fetch(`${base}/contrato`)).json()
    assert.equal(k.version, '1.0.0')
  })

  it('responde el preflight de CORS y de red privada', async () => {
    const r = await fetch(`${base}/horas-aprobadas`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' },
    })
    assert.equal(r.status, 204)
    assert.match(r.headers.get('access-control-allow-methods'), /POST/)
    assert.match(r.headers.get('access-control-allow-headers'), /Content-Type/)
    assert.equal(r.headers.get('access-control-allow-private-network'), 'true')
  })

  it('recibe horas aprobadas sin duplicar por blockId', async () => {
    const a = registro({ blockId: 'idem-1' })
    const b = registro({ blockId: 'idem-2', minutes: 30, frozenCost: 210 })
    let j = await (await post(envio([a, b]))).json()
    assert.deepEqual([j.recibidos, j.nuevos, j.actualizados, j.duplicados, j.rechazados.length], [2, 2, 0, 0, 0])
    assert.match(j.acuse, /^ACU-2026-11-\d{4}$/)
    assert.deepEqual(j.advertencias, [])

    j = await (await post(envio([a, b]))).json()
    assert.deepEqual([j.nuevos, j.actualizados, j.duplicados], [0, 0, 2])

    j = await (await post(envio([a, { ...b, minutes: 45, frozenCost: 315 }]))).json()
    assert.deepEqual([j.nuevos, j.actualizados, j.duplicados], [0, 1, 1])

    const lista = await (await fetch(`${base}/horas-aprobadas?periodo=2026-11`)).json()
    const mios = lista.datos.filter((r) => r.blockId.startsWith('idem-'))
    assert.equal(mios.length, 2)
    assert.equal(mios.find((r) => r.blockId === 'idem-2').minutes, 45)
  })

  it('rechaza solo los registros inválidos y avisa si los totales no cuadran', async () => {
    const buenos = registro({ blockId: 'parcial-1' })
    const malo = registro({ blockId: 'parcial-2', date: '2026-10-31' })
    const cuerpo = envio([buenos, malo])
    cuerpo.totales.costo += 1000
    const j = await (await post(cuerpo)).json()
    assert.equal(j.nuevos, 1)
    assert.deepEqual(j.rechazados, [{ indice: 1, blockId: 'parcial-2', error: 'La fecha 2026-10-31 no cae en el periodo 2026-11' }])
    assert.equal(j.advertencias.length, 1)
  })

  it('responde errores claros', async () => {
    let r = await post('{no es json')
    assert.equal(r.status, 400)
    assert.match((await r.json()).error, /JSON/)

    r = await post(envio([registro()], { version: '2.0' }))
    assert.equal(r.status, 400)
    assert.match((await r.json()).error, /Versión de contrato no soportada/)

    r = await post(envio([]))
    assert.equal(r.status, 400)

    r = await post('x'.repeat(MAX_BODY_BYTES + 10))
    assert.equal(r.status, 413)

    r = await fetch(`${base}/clientes`, { method: 'DELETE' })
    assert.equal(r.status, 405)

    r = await fetch(`${base}/no-existe`)
    assert.equal(r.status, 404)
  })
})
