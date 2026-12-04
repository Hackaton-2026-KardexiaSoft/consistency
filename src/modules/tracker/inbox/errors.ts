// Errores de las acciones de la bandeja. Las validaciones (Error con el mensaje para el usuario) solo
// se muestran en pantalla; a la consola van los inesperados: los de Firebase (traen code), los de
// programación (TypeError y similares) y lo que no es un Error.
export function isUnexpectedError(e: unknown): boolean {
  return !(e instanceof Error) || 'code' in e || e.name !== 'Error'
}

// Texto para mostrar en pantalla; registra en consola solo lo inesperado.
export function errorText(e: unknown, fallback = 'No se pudo completar la acción.'): string {
  if (isUnexpectedError(e)) console.error(e)
  return (e instanceof Error && e.message) || fallback
}
