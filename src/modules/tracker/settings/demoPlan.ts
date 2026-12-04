// Datos de prueba de la demo: las decisiones sin Firestore (demoData.ts lee y escribe).
import type { Client } from '../../../models'
import type { FeeData } from '../data'

// Iguala de prueba del cliente i (RF-COB-01). Uno de cada siete lleva una iguala baja para el margen
// negativo; el que queda sin iguala muestra el aviso de HU-32.
export function demoFee(c: Pick<Client, 'type'>, i: number, today: string, withoutFee: boolean): FeeData {
  return {
    monthlyFee: withoutFee ? 0 : i % 7 === 0 ? 1800 : c.type === 'LEGAL_ENTITY' ? 6500 + ((i * 1300) % 9000) : 2500 + ((i * 700) % 3000),
    feePackage: c.type === 'LEGAL_ENTITY' ? 'Contabilidad, impuestos y nómina' : 'Contabilidad e impuestos',
    extraHourlyRate: 650,
    annualAdjustment: `${Number(today.slice(0, 4)) + 1}-01-01`,
  }
}

// Solo los campos vacíos de la iguala (0, '' o ausentes): nunca reemplaza un valor (#19).
export function missingFeeFields(current: Partial<FeeData>, demo: FeeData): Partial<FeeData> {
  const out: Partial<FeeData> = {}
  if (!current.monthlyFee && demo.monthlyFee) out.monthlyFee = demo.monthlyFee
  if (!current.feePackage?.trim()) out.feePackage = demo.feePackage
  if (!current.extraHourlyRate) out.extraHourlyRate = demo.extraHourlyRate
  if (!current.annualAdjustment) out.annualAdjustment = demo.annualAdjustment
  return out
}

// Para la bitácora (RF-ADM-06): el valor que tenía cada campo antes de llenarlo.
export function previousValues(current: object, filled: object): Record<string, unknown> {
  return Object.fromEntries(Object.keys(filled).map((k) => [k, (current as Record<string, unknown>)[k] ?? null]))
}
