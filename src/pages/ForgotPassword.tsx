import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { AuthForm } from '../components/AuthForm'

export default function ForgotPassword() {
  const { resetPassword } = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      await resetPassword(email)
      setSent(true)
    } catch {
      setError('No se pudo enviar el correo de recuperación.')
    }
  }

  return (
    <AuthForm onSubmit={handleSubmit}>
      <h1 className="m-0 text-center text-[1.4rem]">Recuperar contraseña</h1>
      {sent ? (
        <p>Revisa tu correo para continuar con la recuperación.</p>
      ) : (
        <>
          {error && <div role="alert" className="alert alert-error mb-0">{error}</div>}
          <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
            Correo electrónico
            <input className="field px-[0.7rem] py-[0.6rem] text-[0.95rem]" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <button className="btn border-0 p-[0.7rem]" type="submit">Enviar enlace</button>
        </>
      )}
      <Link className="text-center text-[0.85rem] text-brand no-underline" to="/login">Volver a iniciar sesión</Link>
    </AuthForm>
  )
}
