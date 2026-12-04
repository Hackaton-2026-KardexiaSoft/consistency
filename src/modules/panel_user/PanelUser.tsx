import { PageHeader } from '../../components/PageHeader'
import { useState } from "react";
import { getAuth, updatePassword, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, doc, updateDoc } from "firebase/firestore";
import { useAuth } from "../../hooks/useAuth";
import { Check, Circle, KeyRound, Mail, Phone, ShieldCheck } from "lucide-react";
import { ROLE_LABEL } from "../../services/permissions";
import { Avatar, Field, SectionCard } from "../../components/ui";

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

  const rules = [
    { ok: newPassword.length >= 8, text: 'Al menos 8 caracteres' },
    { ok: !!newPassword && newPassword === confirmPassword, text: 'Las dos contraseñas coinciden' },
    { ok: !!newPassword && newPassword !== currentPassword, text: 'Es distinta de la contraseña actual' },
  ];

  const passwordForm = (submitLabel: string, currentLabel: string) => (
    <form onSubmit={handleUpdatePassword} className="grid gap-4">
      <Field label={currentLabel} required>
        <input className="field w-full" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nueva contraseña" required>
          <input className="field w-full" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
        </Field>
        <Field label="Confirmar nueva contraseña" required>
          <input className="field w-full" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
        </Field>
      </div>
      <ul aria-label="Requisitos de la contraseña" className="m-0 grid list-none gap-1.5 rounded-lg bg-canvas p-3.5 text-sm">
        {rules.map((r) => (
          <li key={r.text} className={`flex items-center gap-2 ${r.ok ? 'text-success-ink' : 'text-muted'}`}>
            {r.ok ? <Check size={15} strokeWidth={2.6} aria-hidden="true" /> : <Circle size={15} aria-hidden="true" />}
            {r.text}<span className="sr-only">{r.ok ? ': cumple' : ': pendiente'}</span>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="alert alert-error m-0">{error}</p>}
      {mensaje && <p role="status" className="alert alert-success m-0">{mensaje}</p>}
      <div><button className="btn" type="submit" disabled={busy}><KeyRound size={16} aria-hidden="true" />{busy ? 'Actualizando…' : submitLabel}</button></div>
    </form>
  );

  if (!isForced) {
    const fact = (label: string, value: React.ReactNode) => (
      <div className="grid gap-1"><dt className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</dt><dd className="m-0 text-sm">{value}</dd></div>
    );
    return (
      <div className="mx-auto min-w-0 max-w-[760px]">
        <PageHeader eyebrow="Cuenta" title="Mi perfil" description="Información de tu cuenta y configuración de seguridad." />

        <section aria-label="Datos de la cuenta" className="mb-5 grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={profile?.name || 'Usuario'} size={64} />
            <div className="grid gap-1">
              <h2 className="m-0 text-[1.5rem]">{profile?.name || 'Usuario'}</h2>
              <p className="m-0 text-muted">{profile?.position || 'Sin puesto asignado'}</p>
            </div>
            <span className={'pill ml-auto ' + (profile?.active ? 'ok' : 'off')}>{profile?.active ? 'Activo' : 'Inactivo'}</span>
          </div>
          <dl className="m-0 grid gap-4 border-0 border-t border-solid border-border pt-5 sm:grid-cols-3">
            {fact('Correo electrónico', <span className="inline-flex items-center gap-1.5 break-all"><Mail size={14} aria-hidden="true" className="shrink-0 text-muted" />{profile?.email || '—'}</span>)}
            {fact('Teléfono', <span className="inline-flex items-center gap-1.5 font-mono"><Phone size={14} aria-hidden="true" className="text-muted" />{profile?.phone || '—'}</span>)}
            {fact('Rol en el sistema', profile ? ROLE_LABEL[profile.role] : '—')}
          </dl>
        </section>

        <SectionCard title="Seguridad y contraseña" description="Para cambiar tu contraseña confirma primero la actual." actions={<ShieldCheck size={18} aria-hidden="true" className="text-muted" />}>
          {passwordForm('Actualizar contraseña', 'Contraseña actual')}
        </SectionCard>
      </div>
    );
  }

  return (
    <SectionCard title="Crea tu contraseña" description="Ingresa la contraseña temporal que te asignaron y elige una nueva para continuar.">
      {passwordForm('Guardar y continuar', 'Contraseña temporal')}
    </SectionCard>
  );
}
