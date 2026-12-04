// RF-INA-02/03: la evidencia se guarda como data URL. Solo se acepta JPEG (las fotos se comprimen
// en el navegador) o PDF en base64; cualquier otra cosa (javascript:, HTML) no se muestra como enlace,
// porque la sube el colaborador y la abren el coordinador y la administradora.
export const EVIDENCE_MIMES = ['image/jpeg', 'application/pdf'] as const

const SAFE_EVIDENCE = /^data:(image\/jpeg|application\/pdf);base64,[A-Za-z0-9+/=]*$/

export function isSafeEvidence(evidence: { mime: string; dataUrl: string } | null | undefined): boolean {
  if (!evidence || typeof evidence.dataUrl !== 'string' || typeof evidence.mime !== 'string') return false
  return (EVIDENCE_MIMES as readonly string[]).includes(evidence.mime) && evidence.dataUrl.startsWith(`data:${evidence.mime};base64,`) && SAFE_EVIDENCE.test(evidence.dataUrl)
}
