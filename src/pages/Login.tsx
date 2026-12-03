import React, { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useAuth, homeRouteForRole } from '../hooks/useAuth'
import { doc, getDoc } from 'firebase/firestore'
import { db, auth } from '../firebase/config'
import { AuthForm } from '../components/AuthForm'

// Antes cualquier fallo decía "correo o contraseña incorrectos", aunque fuera otra cosa.
function loginErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code ?? ''
  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(code)) {
    return 'Correo o contraseña incorrectos.'
  }
  if (code === 'auth/too-many-requests') return 'Demasiados intentos. Espera unos minutos o restablece tu contraseña.'
  if (code === 'auth/user-disabled') return 'Esta cuenta está deshabilitada.'
  if (code === 'auth/network-request-failed') return 'Sin conexión. Revisa tu internet.'
  if (code === 'permission-denied') return 'Tus credenciales son correctas, pero no se pudo leer tu perfil. Revisa las reglas de Firestore.'
  if (code.startsWith('auth/')) return `No se pudo iniciar sesión (${code}).`
  return 'No se pudo iniciar sesión. Inténtalo de nuevo.'
}

export default function Login() {
  const { login, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation() as any
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(location.state?.error ?? null)
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await login(email, password)
      // Tras autenticar, consultamos el perfil para redirigir al home de su rol.
      const uid = auth.currentUser?.uid
      if (uid) {
        const snap = await getDoc(doc(db, 'users', uid))
        if (!snap.exists()) {
          await logout()
          setError('Tus credenciales son correctas, pero tu cuenta no tiene perfil en el sistema. Avisa a un administrador.')
          return
        }
        navigate(homeRouteForRole(snap.data().role as any), { replace: true })
      }
    } catch (err: unknown) {
      setError(loginErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthForm onSubmit={handleSubmit}>
      <img src="/logo.png" alt="Logo" className="size-16 self-center object-contain" onError={(e) => { e.currentTarget.hidden = true }} />
      <h1 className="m-0 text-center text-[1.4rem]">Iniciar sesión</h1>
      <p className="mx-0 -mt-2 mb-2 text-center text-[0.85rem] text-muted">Plataforma de gestión contable / fiscal</p>
      {error && <div role="alert" className="alert alert-error mb-0">{error}</div>}
      <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
        Correo electrónico
        <input className="field px-[0.7rem] py-[0.6rem] text-[0.95rem]" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
        Contraseña
        <input className="field px-[0.7rem] py-[0.6rem] text-[0.95rem]" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      <button className="btn border-0 p-[0.7rem]" type="submit" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
      <Link className="text-center text-[0.85rem] text-brand no-underline" to="/forgot-password">¿Olvidaste tu contraseña?</Link>
    </AuthForm>
  )
}
