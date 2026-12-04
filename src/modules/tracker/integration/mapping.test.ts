import { describe, expect, it } from 'vitest'
import { mapProviderClient, mapProviderCollaborator, normalizeEmail, normalizeName, normalizeRfc, rfcProblem } from './mapping'

const cliente = (extra: Record<string, unknown> = {}) => ({
  rfc: 'GTV150312KD4',
  razonSocial: 'Grupo Textil del Valle SA de CV',
  tipoPersona: 'MORAL',
  regimenes: ['601'],
  tieneNomina: true,
  correo: 'contacto1@cliente-demo.test',
  telefono: '55 5000 0001',
  estatus: 'ACTIVO',
  igualaMensual: 12500,
  ...extra,
})

describe('RFC', () => {
  it('normaliza a mayúsculas sin espacios ni guiones', () => {
    expect(normalizeRfc(' ptr-210405 jk2 ')).toBe('PTR210405JK2')
    expect(normalizeRfc(undefined)).toBe('')
  })

  it('valida formato, fecha y RFC genéricos', () => {
    expect(rfcProblem('GTV150312KD4')).toBeNull() // moral, 12
    expect(rfcProblem('VIRH7805149A2')).toBeNull() // física, 13
    expect(rfcProblem('')).toBe('Sin RFC')
    expect(rfcProblem('SIO12345')).toMatch(/formato inválido/)
    expect(rfcProblem('GTV151312KD4')).toMatch(/fecha inválida/)
    expect(rfcProblem('XAXX010101000')).toMatch(/genérico/)
  })
})

describe('nombres y correos', () => {
  it('compara razones sociales sin acentos, signos ni forma jurídica', () => {
    expect(normalizeName('GRUPO TEXTIL DEL VALLE, S.A. DE C.V.')).toBe(normalizeName('Grupo Textil del Valle SA de CV'))
    expect(normalizeName('Café La Esquina SAPI')).toBe('cafe la esquina')
    expect(normalizeName('Despacho Jurídico Ortiz y Asociados, S.C.')).toBe('despacho juridico ortiz y asociados')
    expect(normalizeName('Agrícola Los Altos SPR de RL')).toBe('agricola los altos')
    expect(normalizeName('SA')).toBe('sa') // no deja el nombre vacío
    expect(normalizeName('Empresa')).not.toBe(normalizeName('Empre SA'))
  })

  it('normaliza correos', () => {
    expect(normalizeEmail('  Seed-Op-1@Demo.TEST ')).toBe('seed-op-1@demo.test')
  })
})

describe('mapProviderClient', () => {
  it('lleva los campos del proveedor a los de la plataforma', () => {
    const r = mapProviderClient(cliente())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value).toEqual({
      name: 'Grupo Textil del Valle SA de CV',
      rfc: 'GTV150312KD4',
      type: 'LEGAL_ENTITY',
      status: 'ACTIVE',
      email: 'contacto1@cliente-demo.test',
      phone: '55 5000 0001',
      monthlyFee: 12500,
      taxpayerTypes: ['PM', 'PATRON'],
    })
    expect(r.warnings).toEqual([])
  })

  it('mapea persona física, RESICO y estatus', () => {
    const r = mapProviderClient(cliente({ rfc: 'logm900312hn7', razonSocial: 'María Fernanda López Guzmán', tipoPersona: 'FISICA', regimenes: ['626'], tieneNomina: false, estatus: 'SUSPENDIDO' }))
    expect(r.ok && r.value).toMatchObject({ rfc: 'LOGM900312HN7', type: 'PHYSICAL_PERSON', status: 'PAUSED', taxpayerTypes: ['RESICO'] })
    const baja = mapProviderClient(cliente({ estatus: 'BAJA', igualaMensual: 0 }))
    expect(baja.ok && baja.value).toMatchObject({ status: 'INACTIVE', monthlyFee: 0 })
  })

  it('omite regímenes sin equivalente o que no corresponden al tipo de persona, con aviso', () => {
    const r = mapProviderClient(cliente({ rfc: 'SAMR8211207Q1', razonSocial: 'Ing. Roberto Sánchez Mora', tipoPersona: 'FISICA', regimenes: ['612', '606', '601'], tieneNomina: false }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.taxpayerTypes).toEqual(['PF_AE'])
    expect(r.warnings).toHaveLength(2)
    expect(r.warnings.join(' ')).toMatch(/606/)
    expect(r.warnings.join(' ')).toMatch(/601 es de persona moral/)
  })

  it('no inventa ni borra datos que el proveedor no manda', () => {
    const r = mapProviderClient(cliente({ correo: '', telefono: '   ', igualaMensual: undefined, regimenes: undefined, estatus: 'RARO' }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value).not.toHaveProperty('email')
    expect(r.value).not.toHaveProperty('phone')
    expect(r.value).not.toHaveProperty('monthlyFee')
    expect(r.value).not.toHaveProperty('taxpayerTypes')
    expect(r.value).not.toHaveProperty('status')
    expect(r.warnings.join(' ')).toMatch(/Estatus/)
  })

  it('rechaza RFC inválido, razón social vacía y tipo de persona que no cuadra con el RFC', () => {
    expect(mapProviderClient(cliente({ rfc: 'SIO-12345' }))).toMatchObject({ ok: false, label: 'Grupo Textil del Valle SA de CV' })
    expect(mapProviderClient(cliente({ razonSocial: ' ' }))).toMatchObject({ ok: false, error: 'Falta la razón social' })
    expect(mapProviderClient(cliente({ tipoPersona: 'FISICA' }))).toMatchObject({ ok: false })
    expect(mapProviderClient(null)).toMatchObject({ ok: false })
  })
})

describe('mapProviderCollaborator', () => {
  it('toma correo como llave y solo los campos permitidos', () => {
    const r = mapProviderCollaborator({ correo: 'SEED-OP-1@demo.test', nombre: ' Andrea  Cruz ', telefono: '55 1', puesto: 'Contadora senior', nivel: 4, horasSemana: 40, estatus: 'ACTIVO', rol: 'SUPERUSER' })
    expect(r).toEqual({
      ok: true,
      value: { email: 'seed-op-1@demo.test', fields: { name: 'Andrea Cruz', phone: '55 1', position: 'Contadora senior', level: 4, weeklyHours: 40 }, activeInProvider: true },
      warnings: [],
    })
  })

  it('avisa de nivel u horas fuera de rango y marca las bajas', () => {
    const r = mapProviderCollaborator({ correo: 'a@b.test', nombre: 'A', nivel: 9, horasSemana: 0, estatus: 'BAJA' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.fields).toEqual({ name: 'A' })
    expect(r.value.activeInProvider).toBe(false)
    expect(r.warnings).toHaveLength(2)
  })

  it('rechaza correo inválido o nombre vacío', () => {
    expect(mapProviderCollaborator({ correo: 'sin-arroba', nombre: 'A', estatus: 'ACTIVO' })).toMatchObject({ ok: false })
    expect(mapProviderCollaborator({ correo: 'a@b.test', nombre: '', estatus: 'ACTIVO' })).toMatchObject({ ok: false, error: 'Falta el nombre' })
  })
})
