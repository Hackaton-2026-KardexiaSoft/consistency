import React, { useState } from 'react';
import { getAuth, EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { getFirestore, doc, updateDoc } from 'firebase/firestore';

interface PanelUserProps {
  isForced?: boolean;
  onSuccessChange?: () => void;
}

export default function PanelUser({ isForced = false, onSuccessChange }: PanelUserProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const auth = getAuth();
  const db = getFirestore();

  // Evaluador de requisitos de seguridad de la contraseña
  const passwordCriteria = {
    length: newPassword.length >= 8,
    uppercase: /[A-Z]/.test(newPassword),
    lowercase: /[a-z]/.test(newPassword),
    number: /[0-9]/.test(newPassword),
    specialChar: /[@$!%*?&]/.test(newPassword),
  };

  const isPasswordSecure = Object.values(passwordCriteria).every(Boolean);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!isPasswordSecure) {
      setError('La nueva contraseña no cumple con todos los requisitos de seguridad obligatorios.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Las nuevas contraseñas no coinciden.');
      return;
    }

    if (currentPassword === newPassword) {
      setError('La nueva contraseña debe ser diferente a la actual.');
      return;
    }

    const user = auth.currentUser;
    if (!user || !user.email) {
      setError('No hay una sesión activa válida.');
      return;
    }

    setLoading(true);

    try {
      // 1. Reautenticar al usuario por seguridad antes de cambiar credenciales
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);

      // 2. Actualizar la contraseña en Firebase Auth
      await updatePassword(user, newPassword);

      // 3. Si el cambio era forzado, desactivar el indicador en Firestore
      if (isForced) {
        const userRef = doc(db, 'users', user.uid);
        await updateDoc(userRef, { mustChangePassword: false });
      }

      setSuccess('¡Contraseña actualizada con éxito!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');

      // Notificar al guardián que ya puede dejar pasar al usuario
      if (onSuccessChange) {
        onSuccessChange();
      }
    } catch (err: any) {
      console.error(err);
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setError('La contraseña actual es incorrecta.');
      } else if (err.code === 'auth/weak-password') {
        setError('La contraseña es demasiado débil.');
      } else {
        setError('Ocurrió un error al actualizar la contraseña. Inténtalo de nuevo.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white p-[25px] rounded-[8px] shadow-[0_4px_12px_rgba(0,0,0,0.1)]">
      <h2>Cambio de Contraseña</h2>
      {isForced && (
        <p className="text-[#d9534f] text-[14px] mb-[15px]">
          Por motivos de seguridad y políticas de la plataforma, debes cambiar tu contraseña temporal para continuar.
        </p>
      )}

      {error && <div className="bg-[#f8d7da] text-[#721c24] p-2.5 rounded-[4px] mb-[15px]">{error}</div>}
      {success && <div className="bg-[#d4edda] text-[#155724] p-2.5 rounded-[4px] mb-[15px]">{success}</div>}

      <form onSubmit={handlePasswordChange}>
        <div className="mb-[15px]">
          <label className="block mb-[5px] font-medium">Contraseña Actual:</label>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            className="w-full p-2 rounded-[4px] border border-solid border-[#ccc]"
          />
        </div>

        <div className="mb-[15px]">
          <label className="block mb-[5px] font-medium">Nueva Contraseña:</label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            className="w-full p-2 rounded-[4px] border border-solid border-[#ccc]"
          />
          
          {/* Indicadores visuales de seguridad en tiempo real */}
          <div className="text-[12px] mt-2 bg-[#f9f9f9] p-2.5 rounded-[4px]">
            <span className="font-bold block mb-1">Requisitos de seguridad:</span>
            <div className={passwordCriteria.length ? 'text-success-ink' : 'text-muted'}>✓ Mínimo 8 caracteres</div>
            <div className={passwordCriteria.uppercase ? 'text-success-ink' : 'text-muted'}>✓ Al menos una letra mayúscula (A-Z)</div>
            <div className={passwordCriteria.lowercase ? 'text-success-ink' : 'text-muted'}>✓ Al menos una letra minúscula (a-z)</div>
            <div className={passwordCriteria.number ? 'text-success-ink' : 'text-muted'}>✓ Al menos un número (0-9)</div>
            <div className={passwordCriteria.specialChar ? 'text-success-ink' : 'text-muted'}>✓ Al menos un carácter especial (@$!%*?&)</div>
          </div>
        </div>

        <div className="mb-5">
          <label className="block mb-[5px] font-medium">Confirmar Nueva Contraseña:</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            className="w-full p-2 rounded-[4px] border border-solid border-[#ccc]"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !isPasswordSecure}
          className="btn w-full border-0 p-2.5 font-bold"
        >
          {loading ? 'Actualizando...' : 'Guardar Nueva Contraseña'}
        </button>
      </form>
    </div>
  );
}