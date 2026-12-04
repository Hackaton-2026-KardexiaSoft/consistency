import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { AuthForm } from '../components/AuthForm'
import { Field } from '../components/ui'
import { ArrowLeft, MailCheck, Send } from 'lucide-react'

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
      <div className="grid gap-1.5">
        <p className="eyebrow">Acceso</p>
        <h1 className="m-0">Recuperar contraseña</h1>
        <p className="m-0 text-sm text-muted">Te enviaremos un enlace para crear una nueva contraseña.</p>
      </div>
      {sent ? (
        <p role="status" className="alert alert-success m-0 flex items-start gap-2"><MailCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0" />Revisa tu correo para continuar con la recuperación.</p>
      ) : (
        <>
          {error && <div role="alert" className="alert alert-error mb-0">{error}</div>}
          <Field label="Correo electrónico">
            <input className="field min-h-11 w-full text-base" type="email" name="email" autoComplete="email" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <button className="btn min-h-11 w-full" type="submit" disabled={busy}><Send size={16} aria-hidden="true" />{busy ? 'Enviando…' : 'Enviar enlace'}</button>
        </>
      )}
      <Link className="inline-flex items-center gap-1.5 self-center text-sm font-semibold text-action underline-offset-4 hover:underline" to="/login"><ArrowLeft size={15} aria-hidden="true" /> Volver a iniciar sesión</Link>
    </AuthForm>
  )
}
