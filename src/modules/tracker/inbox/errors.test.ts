import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorText, isUnexpectedError } from './errors'

const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })

describe('errores de la bandeja (#8)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('una validación no es inesperada; Firebase, los de programación y lo que no es Error sí', () => {
    expect(isUnexpectedError(new Error('No se puede confirmar el día: 1 bloque(s) sin cliente.'))).toBe(false)
    expect(isUnexpectedError(denied()), 'trae code como FirebaseError').toBe(true)
    expect(isUnexpectedError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(true)
    expect(isUnexpectedError('falló')).toBe(true)
    expect(isUnexpectedError(undefined)).toBe(true)
  })

  it('errorText manda a la consola solo lo inesperado y siempre devuelve un texto', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(errorText(new Error('Escribe el motivo del ajuste.'))).toBe('Escribe el motivo del ajuste.')
    expect(log).not.toHaveBeenCalled()
    const e = denied()
    expect(errorText(e)).toBe('Missing or insufficient permissions.')
    expect(log).toHaveBeenCalledWith(e)
    expect(errorText('falló')).toBe('No se pudo completar la acción.')
    expect(errorText(new Error(''), 'Sin detalle.')).toBe('Sin detalle.')
    expect(log).toHaveBeenCalledTimes(2)
  })
})
