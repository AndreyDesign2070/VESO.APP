import { useSkinConditions } from '../lib/skinConditions';
import React, { useState } from 'react';
import { X, Lock, UserPlus, LogIn, QrCode, KeyRound, CheckCircle2, MessageCircle } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { PasswordInput } from './PasswordInput';
import type { PublicUser, RegistrationFormField, SiteConfig } from '../lib/types';

interface AuthModalProps {
  config: SiteConfig;
  registrationFields: RegistrationFormField[];
  initialMode?: 'login' | 'register';
  fullScreen?: boolean;
  onOpenScanner?: () => void;
  onClose?: () => void;
  onSuccess: (user: PublicUser, token: string) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  config,
  registrationFields,
  initialMode = 'login',
  fullScreen = false,
  onOpenScanner,
  onClose,
  onSuccess,
}) => {
  // Catálogo editable de condiciones de la piel (Configuración > Condiciones).
  const { conditions: skinConditions } = useSkinConditions();
  const [mode, setMode] = useState<'login' | 'register' | 'updatePassword'>(initialMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Login fields
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');

  // Forgot-password request fields (Option 1: no sign-in required)
  const [updUser, setUpdUser] = useState('');
  const [updNationalId, setUpdNationalId] = useState('');
  const [updNote, setUpdNote] = useState('');
  const [resetSubmitted, setResetSubmitted] = useState(false);

  // Registration fields
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [regNationalId, setRegNationalId] = useState('');
  const [password, setPassword] = useState('');
  const [isMinor, setIsMinor] = useState(false);
  const [guardianName, setGuardianName] = useState('');
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [acceptedDataHandling, setAcceptedDataHandling] = useState(false);
  const [formResponses, setFormResponses] = useState<Record<string, string>>({});

  // La cédula es un campo fijo del registro de pacientes (no editable desde el panel).
  const normalizeCedula = (raw: string) => raw.replace(/\D/g, '').slice(0, 10);
  const regCedulaDigits = normalizeCedula(regNationalId);
  const dynamicRegistrationFields = registrationFields.filter((fld) => fld.key !== 'cedula');
  const requiredDynamicFilled = dynamicRegistrationFields.every((fld) =>
    !fld.required || Boolean((formResponses[fld.key] || '').trim())
  );
  const minorValid = !isMinor || (guardianName.trim().length >= 2 && guardianConsent);
  const canSubmitRegister =
    username.trim().length >= 3 &&
    fullName.trim().length >= 2 &&
    phone.trim().length >= 6 &&
    regCedulaDigits.length === 10 &&
    password.length >= 6 &&
    requiredDynamicFilled &&
    minorValid &&
    acceptedPolicies &&
    acceptedDataHandling;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        retries: 0,
        useETag: false,
        body: JSON.stringify({ username: loginUser, password: loginPass }),
      });
      setAuthToken(res.token);
      onSuccess(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/password-reset/request', {
        method: 'POST',
        retries: 0,
        useETag: false,
        body: JSON.stringify({
          username: updUser.trim(),
          nationalId: updNationalId.trim(),
          note: updNote.trim() || undefined,
        }),
      });
      setLoginUser(updUser.trim());
      setUpdNationalId('');
      setUpdNote('');
      setResetSubmitted(true);
      setSuccessMsg(
        res.message ||
          'Si los datos coinciden con una cuenta activa, registramos tu solicitud para el equipo de VESO.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos enviar tu solicitud.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    if (!acceptedPolicies || !acceptedDataHandling) {
      setError('Debes aceptar las políticas de VESO y el manejo correcto de tus datos personales.');
      return;
    }
    if (isMinor && (!guardianName.trim() || !guardianConsent)) {
      setError('Para menores de edad se requiere nombre y autorización expresa del representante.');
      return;
    }
    const cedula = normalizeCedula(regNationalId);
    if (cedula.length !== 10) {
      setError('La cédula debe tener exactamente 10 dígitos.');
      return;
    }
    setLoading(true);
    try {
      const diseasesRaw = formResponses.enfermedades || '';
      const diseases = diseasesRaw
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiRequest<{ token: string; user: PublicUser }>('/api/auth/register-patient', {
        method: 'POST',
        retries: 0,
        useETag: false,
        body: JSON.stringify({
          username,
          fullName,
          email: '',
          phone,
          nationalId: cedula,
          password,
          isMinor,
          guardianName: isMinor ? guardianName : undefined,
          guardianConsent: isMinor ? guardianConsent : false,
          acceptedPolicies: true,
          acceptedDataHandling: true,
          diseases,
          formResponses: { ...formResponses, cedula },
        }),
      });
      setAuthToken(res.token);
      onSuccess(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar el registro.');
    } finally {
      setLoading(false);
    }
  };

  const wrapperClass = fullScreen
    ? 'relative overflow-hidden min-h-screen w-full flex flex-col items-center justify-center bg-[#412a56] px-4 py-8 veso-mesh-bg'
    : 'fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/65 p-0 sm:items-center sm:p-4';

  return (
    <div
      className={wrapperClass}
      role={fullScreen ? 'main' : 'dialog'}
      aria-modal={fullScreen ? undefined : 'true'}
      aria-label={mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta de paciente'}
    >
      {fullScreen && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-20 top-10 h-64 w-64 rounded-full bg-[#ffb5c0]/25 blur-3xl veso-parallax-orb"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 bottom-12 h-72 w-72 rounded-full bg-[#e290a5]/25 blur-3xl veso-parallax-orb-slow"
          />
        </>
      )}
      {fullScreen && (
        <div className="mb-5 flex w-full max-w-lg items-center justify-center gap-3 px-1">
          <div className="flex items-center gap-3 text-white">
            <img
              src={config.appIconUrl || '/pwa-192x192.png'}
              alt={config.appName}
              className="h-16 w-16 sm:h-[72px] sm:w-[72px] rounded-full border-2 border-[#e290a5] object-cover shadow-md"
              referrerPolicy="no-referrer"
            />
            <div>
              <h1 className="text-xl font-bold tracking-tight">{config.appName}</h1>
              <p className="font-veso-script text-base text-[#e290a5]">{config.tagline}</p>
            </div>
          </div>
        </div>
      )}

      <div className={`relative z-10 ${fullScreen ? 'max-h-none rounded-3xl' : 'max-h-[92vh] rounded-t-3xl sm:rounded-3xl'} w-full max-w-lg overflow-y-auto bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in veso-glass-light`}>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {!fullScreen && (
              <img
                src={config.appIconUrl || '/pwa-192x192.png'}
                alt={config.appName}
                className="h-13 w-13 rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            )}
            <div>
              <h2 className="text-lg font-bold text-[#412a56]">
                {mode === 'login'
                  ? 'Iniciar sesión'
                  : mode === 'register'
                    ? 'Crear cuenta de paciente'
                    : '¿Olvidaste tu contraseña?'}
              </h2>
              <p className="text-xs text-[#1d1822]/70">
                {mode === 'login'
                  ? 'Ingresa con tu usuario y contraseña'
                  : mode === 'register'
                    ? config.appName
                    : 'Solicita una clave temporal verificada con tu cédula'}
              </p>
            </div>
          </div>
          {!fullScreen && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#412a56] hover:bg-[#fff0f3]"
              aria-label="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Selector */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-2xl bg-[#fff0f3] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
              mode === 'login' ? 'bg-[#412a56] text-white shadow-sm' : 'text-[#412a56]/75'
            }`}
          >
            <LogIn className="h-4 w-4" />
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
              mode === 'register' ? 'bg-[#412a56] text-white shadow-sm' : 'text-[#412a56]/75'
            }`}
          >
            <UserPlus className="h-4 w-4" />
            Registrarme
          </button>
        </div>

        {successMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] px-4 py-3 text-sm font-semibold text-[#412a56]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#412a56]" />
            <span>{successMsg}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-2xl border border-[#e290a5] bg-[#fdf4f6] px-4 py-3 text-sm font-medium text-[#412a56]">
            {error}
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Usuario</label>
              <input
                type="text"
                required
                autoComplete="username"
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                placeholder="Escribe tu usuario"
                className="mt-1.5 w-full min-h-[46px] rounded-xl border border-[#e5dce9] bg-white px-4 text-sm text-[#1d1822] focus:border-[#412a56] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Contraseña</label>
              <PasswordInput
                required
                autoComplete="current-password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                placeholder="Tu contraseña"
                wrapperClassName="mt-1.5"
                className="w-full min-h-[46px] rounded-xl border border-[#e5dce9] bg-white pl-4 text-sm text-[#1d1822] focus:border-[#412a56] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white transition-colors hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
            >
              <Lock className="h-4 w-4 text-[#ffb5c0]" />
              {loading ? 'Verificando…' : 'Ingresar a VESO Integral'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('updatePassword');
                setUpdUser(loginUser);
                setResetSubmitted(false);
                setError(null);
                setSuccessMsg(null);
              }}
              className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#ffb5c0] bg-[#fff0f3] text-xs font-bold text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              ¿Olvidaste tu contraseña? Solicitar clave temporal
            </button>
          </form>
        ) : mode === 'updatePassword' ? (
          resetSubmitted ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] p-4 text-xs leading-relaxed text-[#412a56]">
                <p className="font-bold">Siguiente paso:</p>
                <p className="mt-1">
                  Un <strong>Gerente o Admin</strong> confirmará tu identidad y consentimiento (por WhatsApp o en recepción) y te entregará una clave temporal única tipo <strong>VESO-XXXX-XXXX</strong> válida por <strong>24 horas</strong>. Apenas entres, podrás crear tu contraseña personal definitiva.
                </p>
              </div>
              {config.contactWhatsapp && (
                <a
                  href={`https://wa.me/${config.contactWhatsapp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
                    `Hola VESO Integral, solicité una clave temporal para acceder a mi cuenta (@${updUser.trim() || loginUser.trim() || 'mi_usuario'}). Quiero confirmar mi identidad y consentimiento.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147]"
                >
                  <MessageCircle className="h-4 w-4 text-[#ffb5c0]" />
                  Confirmar por WhatsApp con VESO
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setResetSubmitted(false);
                  setError(null);
                }}
                className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Volver a iniciar sesión
              </button>
            </div>
          ) : (
            <form onSubmit={handleRequestPasswordReset} className="mt-5 space-y-4">
              <p className="rounded-xl border border-[#ffb5c0]/80 bg-[#fff0f3] px-3.5 py-2.5 text-xs leading-relaxed text-[#412a56]">
                No necesitas iniciar sesión. Ingresa tu <strong>usuario</strong> y tu <strong>cédula</strong>; nuestro equipo confirmará tu consentimiento y te enviará una clave temporal única (<strong>VESO-XXXX-XXXX</strong>) válida por 24 horas.
              </p>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Usuario *</label>
                <input
                  type="text"
                  required
                  value={updUser}
                  onChange={(e) => setUpdUser(e.target.value)}
                  placeholder="Escribe tu nombre de usuario"
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-[#e5dce9] bg-white px-4 text-sm text-[#1d1822] focus:border-[#412a56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Número de cédula *</label>
                <input
                  type="text"
                  required
                  value={updNationalId}
                  onChange={(e) => setUpdNationalId(e.target.value)}
                  placeholder="Ej: 1712345678"
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-[#e5dce9] bg-white px-4 text-sm text-[#1d1822] focus:border-[#412a56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Nota opcional (ej. horario para contacto)</label>
                <input
                  type="text"
                  maxLength={240}
                  value={updNote}
                  onChange={(e) => setUpdNote(e.target.value)}
                  placeholder="Opcional"
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-4 text-sm text-[#1d1822] focus:border-[#412a56] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
              >
                <KeyRound className="h-4 w-4 text-[#ffb5c0]" />
                {loading ? 'Enviando solicitud…' : 'Solicitar clave temporal'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Volver a iniciar sesión
              </button>
            </form>
          )
        ) : (
          <form onSubmit={handleRegister} className="mt-5 space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Nombre completo *</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ej: María Pérez"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Usuario *</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="maria.perez"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Teléfono *</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+593 99 000 0000"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Número de cédula *</label>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={10}
                value={regNationalId}
                onChange={(e) => setRegNationalId(normalizeCedula(e.target.value))}
                placeholder="Ej: 1712345678"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[#1d1822]/60">10 dígitos. La necesitas para recuperar tu clave.</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Contraseña (mín. 6) *</label>
              <PasswordInput
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                wrapperClassName="mt-1"
                className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] pl-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>

            {/* Campos dinámicos editables desde el panel de administración */}
            {dynamicRegistrationFields.map((fld) => {
              const isDiseases = fld.key === 'enfermedades';
              const isSkin = fld.key === 'tipoPiel';
              const resolvedOptions = isDiseases
                ? skinConditions
                : isSkin && !fld.options.includes('No estoy seguro')
                  ? [...fld.options, 'No estoy seguro']
                  : fld.options;

              return (
                <div key={fld.id}>
                  <label className="block text-xs font-semibold text-[#412a56]">
                    {fld.label} {fld.required ? '*' : ''}
                  </label>
                  {isDiseases ? (
                    <>
                      <input
                        required={fld.required}
                        list="skin-conditions-registro"
                        value={formResponses[fld.key] || ''}
                        onChange={(e) => setFormResponses((p) => ({ ...p, [fld.key]: e.target.value }))}
                        placeholder="Busca o escribe tu condición"
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
                      />
                      <datalist id="skin-conditions-registro">
                        {skinConditions.map((c) => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                      <p className="mt-1 text-[11px] text-[#1d1822]/60">
                        Elige de la lista o escribe tu condición si no aparece.
                      </p>
                    </>
                  ) : fld.type === 'select' ? (
                    <select
                      required={fld.required}
                      value={formResponses[fld.key] || ''}
                      onChange={(e) => setFormResponses((p) => ({ ...p, [fld.key]: e.target.value }))}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
                    >
                      <option value="">
                        {isDiseases ? 'Ninguna / Selecciona una condición' : 'Selecciona una opción'}
                      </option>
                      {resolvedOptions.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : fld.type === 'textarea' ? (
                    <textarea
                      rows={2}
                      required={fld.required}
                      value={formResponses[fld.key] || ''}
                      onChange={(e) => setFormResponses((p) => ({ ...p, [fld.key]: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3.5 py-2.5 text-sm focus:border-[#412a56] focus:outline-none"
                    />
                  ) : (
                    <input
                      type={fld.type}
                      required={fld.required}
                      value={formResponses[fld.key] || ''}
                      onChange={(e) => setFormResponses((p) => ({ ...p, [fld.key]: e.target.value }))}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
                    />
                  )}
                </div>
              );
            })}

            {/* Protección de menores */}
            <label className="flex items-start gap-2.5 rounded-2xl bg-[#f6f3f8] p-3 text-xs text-[#1d1822]">
              <input
                type="checkbox"
                checked={isMinor}
                onChange={(e) => setIsMinor(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#412a56]"
              />
              <span>La cuenta corresponde a un menor de edad (requiere permiso del representante).</span>
            </label>
            {isMinor && (
              <div className="space-y-2 rounded-2xl border border-[#e5dce9] p-3">
                <input
                  type="text"
                  required
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  placeholder="Nombre completo del padre, madre o representante"
                  className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                <label className="flex items-start gap-2 text-xs text-[#1d1822]">
                  <input
                    type="checkbox"
                    checked={guardianConsent}
                    onChange={(e) => setGuardianConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#412a56]"
                  />
                  <span>Confirmo autorización explícita como representante legal.</span>
                </label>
              </div>
            )}

            {/* Dos checks obligatorios editables por Gerente/Admin */}
            <div className="space-y-2.5 rounded-2xl bg-[#fdf4f6] p-3.5">
              <label className="flex items-start gap-2.5 text-xs text-[#1d1822]">
                <input
                  type="checkbox"
                  checked={acceptedPolicies}
                  onChange={(e) => setAcceptedPolicies(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#412a56]"
                />
                <span>
                  <strong className="text-[#412a56]">Acepto las políticas de VESO:</strong>{' '}
                  {config.policyText}
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-[#1d1822]">
                <input
                  type="checkbox"
                  checked={acceptedDataHandling}
                  onChange={(e) => setAcceptedDataHandling(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#412a56]"
                />
                <span>
                  <strong className="text-[#412a56]">Acepto el manejo correcto de mis datos personales:</strong>{' '}
                  {config.dataHandlingText}
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loading || !canSubmitRegister}
              className={`w-full min-h-[48px] rounded-xl text-sm font-semibold transition-all duration-200 ${
                canSubmitRegister
                  ? 'bg-[#412a56] text-white hover:bg-[#352147] cursor-pointer shadow-sm'
                  : 'border border-[#412a56]/25 bg-[#412a56]/15 text-[#412a56]/45 cursor-not-allowed'
              }`}
            >
              {loading ? 'Creando cuenta…' : 'Crear mi cuenta VESO'}
            </button>
          </form>
        )}
      </div>

      {fullScreen && onOpenScanner && (
        <button
          type="button"
          onClick={onOpenScanner}
          className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-white/15 px-4 text-xs font-semibold text-white hover:bg-white/25 cursor-pointer"
        >
          <QrCode className="h-4 w-4 text-[#e290a5]" />
          <span>¿Eres colaborador aliado? Abrir escáner QR</span>
        </button>
      )}
    </div>
  );
};
