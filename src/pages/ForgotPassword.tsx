import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { AuthForm } from '../components/AuthForm'

export default function ForgotPassword() {
  const { resetPassword } = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await resetPassword(email)
      setSent(true)
    } catch {
      setError('No se pudo enviar el correo de recuperación.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthForm onSubmit={handleSubmit}>
      <h1 className="m-0">Recuperar contraseña</h1>
      {sent ? (
        <p role="status" className="alert alert-success m-0">Revisa tu correo para continuar con la recuperación.</p>
      ) : (
        <>
          {error && <div role="alert" className="alert alert-error mb-0">{error}</div>}
          <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
            Correo electrónico
            <input className="field min-h-11 text-base" type="email" name="email" autoComplete="email" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <button className="btn min-h-11" type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Enviar enlace'}</button>
        </>
      )}
      <Link className="self-center text-sm font-semibold text-action underline-offset-4 hover:underline" to="/login">Volver a iniciar sesión</Link>
    </AuthForm>
  )
}
