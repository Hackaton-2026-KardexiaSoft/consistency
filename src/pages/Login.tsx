import React, { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useAuth, homeRouteForRole } from '../hooks/useAuth'
import { doc, getDoc } from 'firebase/firestore'
import { db, auth } from '../firebase/config'
import { AuthForm } from '../components/AuthForm'
import { Field } from '../components/ui'
import { LogIn } from 'lucide-react'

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
      <div className="grid gap-1.5">
        <p className="eyebrow">Acceso</p>
        <h1 className="m-0">Iniciar sesión</h1>
        <p className="m-0 text-sm text-muted">Ingresa con el correo de tu cuenta.</p>
      </div>
      {error && <div role="alert" className="alert alert-error mb-0">{error}</div>}
      <Field label="Correo electrónico">
        <input className="field min-h-11 w-full text-base" type="email" name="email" autoComplete="username" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      <div className="grid gap-1.5">
        <Field label="Contraseña">
          <input className="field min-h-11 w-full text-base" type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Link className="justify-self-end text-sm font-semibold text-action underline-offset-4 hover:underline" to="/forgot-password">¿Olvidaste tu contraseña?</Link>
      </div>
      <button className="btn min-h-11 w-full" type="submit" disabled={busy}><LogIn size={17} aria-hidden="true" />{busy ? 'Ingresando…' : 'Ingresar'}</button>
    </AuthForm>
  )
}
