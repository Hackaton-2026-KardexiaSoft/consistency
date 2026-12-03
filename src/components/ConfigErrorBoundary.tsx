import React from 'react'

interface State { error: Error | null }

// Atrapa errores de arranque (típicamente: Firebase mal configurado) y
// muestra un mensaje legible en vez de dejar la pantalla en blanco.
export class ConfigErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('Error de arranque de la aplicación:', error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#111827] text-white [font-family:system-ui,_sans-serif] p-8">
          <div className="max-w-[560px] bg-[#1f2937] p-8 rounded-[12px]">
            <h1 className="mt-0 text-[1.2rem] text-[#f87171]">No se pudo iniciar la aplicación</h1>
            <p className="whitespace-pre-wrap leading-[1.5]">{this.state.error.message}</p>
            <p className="text-[#9ca3af] text-[0.85rem]">Revisa también la consola del navegador (F12) para más detalle.</p>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
