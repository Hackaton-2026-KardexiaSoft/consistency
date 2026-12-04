import { PageHeader } from '../../components/PageHeader'
import { useState } from "react";
import { getAuth, updatePassword, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, doc, updateDoc } from "firebase/firestore";
import { useAuth } from "../../hooks/useAuth";
import { initials } from "../../services/period";

interface PanelUserProps {
  isForced?: boolean;
  onSuccessChange?: () => void;
}

export default function PanelUser({ isForced, onSuccessChange }: PanelUserProps) {
    const { profile } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  
  const db = getFirestore();

  const handleUpdatePassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setMensaje("");

   if (newPassword !== confirmPassword) {
      return setError("Las nuevas contraseñas no coinciden.");
    }

    if (newPassword.length < 8) {
      return setError("La contraseña debe tener al menos 8 caracteres.");
    }

    setBusy(true);
    const auth = getAuth();
    const user = auth.currentUser;

   if (user && user.email) {
      try {
        await signInWithEmailAndPassword(auth, user.email, currentPassword);
        // Como el usuario acaba de iniciar sesión con su contraseña temporal,
        // la sesión es reciente y podemos actualizar la contraseña directamente.
        await updatePassword(user, newPassword);

        // Si es un acceso forzado, desactivamos el bloqueo en Firestore
        if (isForced) {
          await updateDoc(doc(db, "users", user.uid), {
            mustChangePassword: false
          });
          if (onSuccessChange) onSuccessChange(); // Desbloquea la PWA al instante
        } else {
          setMensaje("¡Contraseña actualizada con éxito!");
          setNewPassword("");
          setConfirmPassword("");
        }

      } catch (err: any) {
        console.error(err);
        setError("Error al actualizar la contraseña. Por favor, vuelve a iniciar sesión e inténtalo de nuevo.");
      } finally {
        setBusy(false);
      }
    }
  };

if (!isForced) {
    return (
      <div className="min-w-0 max-w-[700px] my-0 mx-auto">
        <PageHeader title="Mi perfil" description="Información general de tu cuenta y configuración de seguridad" />

        {/* Tarjeta con los datos del usuario */}
        <div className="card p-8 flex flex-col gap-6 mt-4">
          <div className="flex items-center gap-6">
            <div className="avatar w-17.5 h-17.5 text-[1.8rem] flex items-center justify-center bg-brand text-white rounded-full font-bold">
              {profile ? initials(profile.name) : 'U'}
            </div>
            <div>
              <h2 className="m-0 text-[1.4rem]">{profile?.name || 'Usuario'}</h2>
              <p className="text-muted mx-0 mt-1 mb-0">{profile?.position || 'Sin puesto asignado'}</p>
            </div>
          </div>

          <hr className="border-0 border-t border-solid border-slate-200" />

          <div className="grid grid-cols-1 gap-[1.2rem] sm:grid-cols-2">
            <div>
              <span className="text-muted text-[0.85rem] block">Correo electrónico</span>
              <strong>{profile?.email || '—'}</strong>
            </div>
            <div>
              <span className="text-muted text-[0.85rem] block">Teléfono</span>
              <strong>{profile?.phone || '—'}</strong>
            </div>
            <div>
              <span className="text-muted text-[0.85rem] block">Rol en el sistema</span>
              <strong>{profile?.role || '—'}</strong>
            </div>
            <div>
              <span className="text-muted text-[0.85rem] block">Estado</span>
              <span className={'pill ' + (profile?.active ? 'ok' : 'off')}>
                {profile?.active ? 'Activo' : 'Inactivo'}
              </span>
            </div>
          </div>
        </div>

        {/* Sección independiente para cambiar contraseña de forma voluntaria */}
        <div className="card p-8 mt-6">
          <h3 className="mt-0 text-[1.2rem]">Seguridad y Contraseña</h3>
          <p className="text-muted text-[0.9rem] mb-[1.2rem]">
            Si deseas actualizar tu contraseña actual por motivos de seguridad, ingresa los datos a continuación.
          </p>

          <form onSubmit={handleUpdatePassword} className="flex flex-col gap-3">
            <label className="form-field">
              <span>Contraseña actual</span>
              <input 
                type="password" 
                value={currentPassword} 
                onChange={(e) => setCurrentPassword(e.target.value)} 
                placeholder="Ingresa tu contraseña actual"
                required 
              />
            </label>

            <label className="form-field">
              <span>Nueva contraseña (mínimo 8 caracteres)</span>
              <input 
                type="password" 
                value={newPassword} 
                onChange={(e) => setNewPassword(e.target.value)} 
                placeholder="Nueva contraseña"
                required 
              />
            </label>

            <label className="form-field">
              <span>Confirmar nueva contraseña</span>
              <input 
                type="password" 
                value={confirmPassword} 
                onChange={(e) => setConfirmPassword(e.target.value)} 
                placeholder="Repite la nueva contraseña"
                required 
              />
            </label>

            {error && <div className="alert alert-error">{error}</div>}
            {mensaje && <div className="alert alert-success">{mensaje}</div>}

            <div className="mt-2">
              <button className="btn" type="submit" disabled={busy}>
                {busy ? 'Actualizando...' : 'Actualizar contraseña'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="card mb-[1.1rem]">
      <h3>Cambiar contraseña obligatoria</h3>
      <form onSubmit={handleUpdatePassword} className="flex flex-col gap-3 mt-[15px]">
        <label className="form-field">
          <span>Contraseña actual (temporal asignada)</span>
          <input 
            type="password" 
            value={currentPassword} 
            onChange={(e) => setCurrentPassword(e.target.value)} 
            required 
          />
        </label>
        
        <label className="form-field">
          <span>Nueva contraseña</span>
          <input 
            type="password" 
            value={newPassword} 
            onChange={(e) => setNewPassword(e.target.value)} 
            required 
          />
        </label>

        <label className="form-field">
          <span>Confirmar nueva contraseña</span>
          <input 
            type="password" 
            value={confirmPassword} 
            onChange={(e) => setConfirmPassword(e.target.value)} 
            required 
          />
        </label>

        {error && <div className="alert alert-error">{error}</div>}
        {mensaje && <div className="alert alert-success">{mensaje}</div>}

        <button className="btn" type="submit">Guardar y desbloquear sistema</button>
      </form>
    </div>
  );
}