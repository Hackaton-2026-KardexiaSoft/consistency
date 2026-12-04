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
        <main className="grid min-h-dvh place-items-center bg-ink p-6 font-sans text-white">
          <div role="alert" className="grid w-full max-w-[560px] gap-3 rounded-xl border border-solid border-white/10 bg-white/5 p-8">
            <p className="m-0 font-mono text-xs font-semibold tracking-[0.12em] text-brass uppercase">Siscount</p>
            <h1 className="m-0 font-display text-[1.5rem] text-white">No se pudo iniciar la aplicación</h1>
            <p className="m-0 font-mono text-sm leading-relaxed whitespace-pre-wrap text-[#F3A6A0]">{this.state.error.message}</p>
            <p className="m-0 text-sm text-nav-text">Revisa también la consola del navegador (F12) para más detalle.</p>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}
