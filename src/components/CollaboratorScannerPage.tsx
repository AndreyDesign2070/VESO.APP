import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  QrCode,
  Search,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Save,
  Ban,
  RefreshCw,
  Plus,
  Minus,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { playVesoNotificationSound } from '../lib/sound';
import { PasswordInput } from './PasswordInput';
import { InstallAppButton } from './InstallAppModal';
import type { PublicUser } from '../lib/types';

interface LookupResult {
  giftCard: {
    id: string;
    code: string;
    ownerUserId?: string;
    ownerName: string;
    isVip: boolean;
    cardType: 'vip' | 'regalo_temporal';
    status: 'activa' | 'desactivada' | 'anulada' | 'vencida';
    points: number;
    balanceUsd: number;
    expiresAt: string | null;
    note?: string;
    imageUrl: string;
  };
  patient: {
    id: string;
    username: string;
    fullName: string;
    phone: string;
    nationalId: string;
    diseases: string[];
    isVip: boolean;
    points: number;
    avatarUrl: string | null;
    isActive: boolean;
  } | null;
  expiredMessage: string | null;
}

interface CollaboratorScannerPageProps {
  onExitToApp?: () => void;
  iconUrl?: string;
  embeddedUser?: PublicUser | null;
}

export const CollaboratorScannerPage: React.FC<CollaboratorScannerPageProps> = ({
  onExitToApp,
  iconUrl = '/pwa-192x192.png',
  embeddedUser = null,
}) => {
  const [user, setUser] = useState<PublicUser | null>(embeddedUser);
  const [password, setPassword] = useState('');
  const [screenClosed, setScreenClosed] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  // Punto 7 del Word: mostrar de antemano cuantos puntos da este aliado por canje.
  const [partnerPoints, setPartnerPoints] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Campos de edición completa de paciente y Gift Card al leer QR
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNationalId, setEditNationalId] = useState('');
  const [editDiseases, setEditDiseases] = useState('');
  const [editVip, setEditVip] = useState(false);
  const [balanceInput, setBalanceInput] = useState<string>('');
  const [pointsInput, setPointsInput] = useState<string>('');
  const [note, setNote] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);

  const collaboratorIdParam = new URLSearchParams(window.location.search).get('aliado') || undefined;
  const isEmbedded = Boolean(embeddedUser);

  useEffect(() => {
    if (embeddedUser) setUser(embeddedUser);
  }, [embeddedUser]);

  const stopCamera = () => {
    setScanning(false);
    cancelAnimationFrame(rafRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  // Punto 7: los puntos que gana el paciente por este colaborador se leen una vez,
  // para mostrarlos en el boton antes de canjear.
  useEffect(() => {
    const collabId = (user as { collaboratorId?: string } | null)?.collaboratorId;
    if (!collabId) {
      setPartnerPoints(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const res = await apiRequest<{ items: Array<{ id: string; defaultPoints?: number }> }>(
          '/api/collaborators',
          { useETag: false }
        );
        const mine = (res.items || []).find((c) => c.id === collabId);
        if (alive) setPartnerPoints(typeof mine?.defaultPoints === 'number' ? mine.defaultPoints : null);
      } catch {
        if (alive) setPartnerPoints(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user]);

  const hydrateEditorFromLookup = (res: LookupResult) => {
    setEditFullName(res.patient?.fullName || res.giftCard.ownerName || '');
    setEditPhone(res.patient?.phone || '');
    setEditNationalId(res.patient?.nationalId || '');
    setEditDiseases((res.patient?.diseases || []).join(', '));
    setEditVip(Boolean(res.patient?.isVip ?? res.giftCard.isVip));
    setBalanceInput('');
    setPointsInput('');
    setNote('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: PublicUser }>('/api/auth/collaborator-login', {
        method: 'POST',
        retries: 0,
        useETag: false,
        body: JSON.stringify({ collaboratorId: collaboratorIdParam, password }),
      });
      setAuthToken(res.token);
      setUser(res.user);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Contraseña no válida.');
    } finally {
      setAuthLoading(false);
    }
  };

  const performLookup = async (codeRaw: string) => {
    const code = codeRaw.trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<LookupResult>(`/api/qr/lookup/${encodeURIComponent(code)}`, {
        useETag: false,
      });
      setLookup(res);
      hydrateEditorFromLookup(res);
      playVesoNotificationSound();
      if (res.expiredMessage) {
        setFeedback({ kind: 'err', text: res.expiredMessage });
      }
    } catch (err) {
      setLookup(null);
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'No encontramos esa tarjeta.' });
    } finally {
      setBusy(false);
    }
  };

  const startCamera = async () => {
    setFeedback(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      window.setTimeout(() => {
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => undefined);

        const scanFrame = () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState < 2) {
            rafRef.current = requestAnimationFrame(scanFrame);
            return;
          }
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height);
            if (decoded?.data) {
              stopCamera();
              setManualCode(decoded.data);
              performLookup(decoded.data);
              return;
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      }, 80);
    } catch {
      setFeedback({
        kind: 'err',
        text: 'No se pudo abrir la cámara. Puedes subir una foto del QR o escribir el código manualmente.',
      });
    }
  };

  const applyQrUpdate = async (payload: {
    balanceDelta?: number;
    pointsDelta?: number;
    status?: 'activa' | 'desactivada' | 'anulada';
    patientUpdates?: {
      fullName?: string;
      phone?: string;
      nationalId?: string;
      diseases?: string[];
      isVip?: boolean;
    };
  }, successText: string) => {
    if (!lookup || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<LookupResult>('/api/qr/manage', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          code: lookup.giftCard.code,
          note: note.trim(),
          ...payload,
        }),
      });
      setLookup(res);
      hydrateEditorFromLookup(res);
      playVesoNotificationSound();
      setFeedback({ kind: 'ok', text: successText });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'No se pudo actualizar la información.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSavePatient = () => {
    const diseases = editDiseases
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    void applyQrUpdate(
      {
        patientUpdates: {
          fullName: editFullName.trim(),
          phone: editPhone.trim(),
          nationalId: editNationalId.trim(),
          diseases,
          isVip: editVip,
        },
      },
      'Datos del paciente actualizados.'
    );
  };

  const handleAdjustBalance = (sign: 1 | -1) => {
    const amt = Math.abs(Number(balanceInput));
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ kind: 'err', text: 'Ingresa un valor en dólares mayor a $0.' });
      return;
    }
    void applyQrUpdate(
      { balanceDelta: sign * Number(amt.toFixed(2)) },
      sign > 0 ? `Se sumaron +$${amt.toFixed(2)} a la Gift Card.` : `Se descontaron -$${amt.toFixed(2)} de la Gift Card.`
    );
  };

  const handleAdjustPoints = (sign: 1 | -1) => {
    const pts = Math.abs(Math.round(Number(pointsInput)));
    if (!Number.isFinite(pts) || pts <= 0) {
      setFeedback({ kind: 'err', text: 'Ingresa una cantidad de puntos mayor a 0.' });
      return;
    }
    void applyQrUpdate(
      { pointsDelta: sign * pts },
      sign > 0 ? `Se sumaron +${pts} puntos.` : `Se descontaron -${pts} puntos.`
    );
  };

  // Canje del beneficio: abona a la tarjeta los puntos configurados del colaborador.
  // El identificador del canje se genera una vez por tarjeta escaneada: si se toca dos
  // veces o se reintenta, el servidor reconoce el mismo canje y no acredita de nuevo.
  const canjeRef = useRef<{ code: string; id: string } | null>(null);
  const canjeIdFor = (code: string) => {
    if (canjeRef.current?.code === code) return canjeRef.current.id;
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    canjeRef.current = { code, id };
    return id;
  };

  const handleRedeemBenefit = async () => {
    if (!lookup || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ awardedPoints: number; partnerName: string; alreadyApplied: boolean }>(
        '/api/qr/redeem',
        {
          method: 'POST',
          retries: 0,
          body: JSON.stringify({
            code: lookup.giftCard.code,
            canjeId: canjeIdFor(lookup.giftCard.code),
            note: note.trim(),
          }),
        }
      );
      playVesoNotificationSound();
      setFeedback({
        kind: 'ok',
        text: res.alreadyApplied
          ? 'Este canje ya estaba registrado. No se abonaron puntos otra vez.'
          : `Canje registrado en ${res.partnerName}: +${res.awardedPoints} puntos a la tarjeta.`,
      });
      await performLookup(lookup.giftCard.code);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'No se pudo registrar el canje.' });
    } finally {
      setBusy(false);
    }
  };

  const handleScanFromImage = async (file?: File) => {
    if (!file) return;
    setFeedback(null);
    setBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo leer la imagen.');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height);
      if (decoded?.data) {
        setManualCode(decoded.data);
        await performLookup(decoded.data);
      } else {
        setFeedback({ kind: 'err', text: 'No detectamos un código QR claro en esa foto. Intenta acercarte más o escribe el código.' });
      }
    } catch {
      setFeedback({ kind: 'err', text: 'No se pudo procesar la foto del QR.' });
    } finally {
      setBusy(false);
    }
  };

  const attemptWindowClose = () => {
    try {
      window.close();
    } catch {
      // ignore
    }
    try {
      onExitToApp?.();
    } catch {
      // ignore
    }
    try {
      window.open('', '_self')?.close();
    } catch {
      // Algunos navegadores bloquean el cierre por script en pestañas normales
    }
  };

  const triggerExitAndClose = () => {
    stopCamera();
    setAuthToken(null);
    setUser(null);
    setLookup(null);
    setPassword('');
    setManualCode('');
    setFeedback(null);
    // Ejecutar window.close() de forma síncrona dentro del clic para conservar el permiso del navegador
    attemptWindowClose();
    setScreenClosed(true);
  };

  const handleLogout = () => {
    stopCamera();
    // Disparar logout en segundo plano sin bloquear window.close() ni perder el gesto del usuario
    void apiRequest('/api/auth/logout', { method: 'POST', retries: 0 }).catch(() => undefined);
    setAuthToken(null);
    setUser(null);
    setLookup(null);
    setPassword('');
    setManualCode('');
    setFeedback(null);
    if (!isEmbedded) {
      attemptWindowClose();
      setScreenClosed(true);
    }
  };

  const handleCloseScreen = () => {
    triggerExitAndClose();
  };

  if (!isEmbedded && screenClosed) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#412a56] px-6 text-center text-white veso-mesh-bg">
        <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0]/40 bg-white p-6 text-[#1d1822] shadow-2xl">
          <img
            src={iconUrl}
            alt="VESO Colaborador"
            className="mx-auto h-14 w-14 rounded-2xl border border-[#ffb5c0] object-cover"
            referrerPolicy="no-referrer"
          />
          <h1 className="text-lg font-bold text-[#412a56]">Aplicación cerrada</h1>
          <p className="text-sm text-[#1d1822]/75">
            Has salido de la pantalla de colaborador y tu sesión fue cerrada por seguridad. Si abriste esta página en una pestaña normal del navegador, puedes cerrarla directamente.
          </p>
          <button
            type="button"
            onClick={attemptWindowClose}
            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white hover:bg-[#352147] cursor-pointer"
          >
            <LogOut className="h-4 w-4 text-[#ffb5c0]" />
            Salir
          </button>
        </div>
      </div>
    );
  }

  const containerClass = isEmbedded
    ? 'space-y-4 veso-fade-in max-w-full overflow-x-clip'
    : 'relative overflow-x-clip overflow-y-auto min-h-screen bg-[#412a56] px-4 py-6 text-white veso-mesh-bg';

  return (
    <div className={containerClass}>
      {!isEmbedded && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-16 top-16 h-60 w-60 rounded-full bg-[#ffb5c0]/25 blur-3xl veso-parallax-orb"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 bottom-16 h-64 w-64 rounded-full bg-[#e290a5]/25 blur-3xl veso-parallax-orb-slow"
          />
        </>
      )}
      <div className={`relative z-10 ${isEmbedded ? 'mx-auto max-w-2xl' : 'mx-auto max-w-lg'}`}>
        {!isEmbedded ? (
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <img src={iconUrl} alt="VESO Escáner QR" className="h-11 w-11 shrink-0 rounded-full border-2 border-[#ffb5c0] object-cover" />
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold">VESO Colaborador</h1>
                <p className="truncate text-xs text-[#ffb5c0]">Acceso exclusivo de escáner QR</p>
              </div>
            </div>
            {/* Punto 5 del Word: boton "Instalar" propio del colaborador. Instala SOLO la
                pantalla del escaner (manifest con start_url y scope /escaner), en color distinto
                al "Crear icono" de la app completa. */}
            <div className="shrink-0">
              <InstallAppButton
                label="Instalar"
                compact
                appTitle="VESO Colaborador"
                iconUrl={iconUrl}
                variant="collab"
                isCollaboratorOnly
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#ffb5c0] text-[#412a56]">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Escáner QR</h2>
              <p className="text-xs text-[#1d1822]/70">
                Lee el QR de un paciente para editar sus datos, sumar o descontar Valor $ y Puntos, o suspender la tarjeta.
              </p>
            </div>
          </div>
        )}

        {!user ? (
          <form onSubmit={handleLogin} className="mt-8 rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-glass-light">
            <h2 className="text-lg font-bold text-[#412a56]">Acceso de colaborador</h2>
            <p className="mt-1 text-sm text-[#1d1822]/75">
              Pantalla exclusiva para colaboradores aliados. Ingresa únicamente tu clave de beneficio asignada (sin usuario ni contraseña).
            </p>
            {authError && (
              <div className="mt-4 rounded-xl border border-[#e290a5] bg-[#fff0f3] px-4 py-3 text-sm font-medium text-[#412a56]">
                {authError}
              </div>
            )}
            <label className="mt-5 block text-xs font-semibold text-[#412a56]">Clave de colaborador</label>
            <PasswordInput
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Escribe la clave de beneficio de tu negocio"
              wrapperClassName="mt-1.5"
              className="w-full min-h-[48px] rounded-xl border border-[#e5dce9] pl-4 text-sm focus:border-[#412a56] focus:outline-none"
            />
            <button
              type="submit"
              disabled={authLoading}
              className="mt-5 w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
            >
              {authLoading ? 'Verificando…' : 'Abrir escáner QR'}
            </button>
            {(onExitToApp || !isEmbedded) && (
              <button
                type="button"
                onClick={handleCloseScreen}
                className="mt-3 flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#e5dce9] bg-[#fff0f3] text-xs font-bold text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Salir
              </button>
            )}
          </form>
        ) : (
          <div className={isEmbedded ? 'space-y-4' : 'mt-6 space-y-4'}>
            {!isEmbedded && (
              <div className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3">
                <div>
                  <p className="text-xs text-[#ffb5c0]">Colaborador aliado activo</p>
                  <p className="text-sm font-bold text-white">{user.fullName}</p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                  Salir
                </button>
              </div>
            )}

            <div className={`rounded-3xl bg-white p-5 text-[#1d1822] ${isEmbedded ? 'border border-[#e5dce9]' : 'shadow-2xl'}`}>
              {!scanning ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={startCamera}
                    className="flex w-full min-h-[108px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#ffb5c0] bg-[#fff0f3] text-[#412a56] transition-colors hover:bg-[#ffb5c0]/35 cursor-pointer"
                  >
                    <Camera className="h-9 w-9 text-[#412a56]" />
                    <span className="text-base font-bold">Escanear QR del cliente</span>
                    <span className="text-xs text-[#1d1822]/70">Solo solicita permiso de cámara al tocar aquí</span>
                  </button>
                  <label className="flex w-full min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#e5dce9] bg-[#f6f3f8] text-xs font-semibold text-[#412a56] hover:border-[#412a56]">
                    <QrCode className="h-4 w-4 text-[#e290a5]" />
                    <span>Tomar o subir foto del código QR</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => handleScanFromImage(e.target.files?.[0])}
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="relative overflow-hidden rounded-2xl bg-[#1d1822]">
                    <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
                    <canvas ref={canvasRef} className="hidden" />
                    <div className="pointer-events-none absolute inset-10 rounded-2xl border-2 border-[#ffb5c0]" />
                  </div>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="w-full min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
                  >
                    Detener cámara
                  </button>
                </div>
              )}

              <div className="mt-4">
                <label className="block text-[11px] font-semibold text-[#412a56] mb-1">Código de Gift Card</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="VESO-XXXX-XXXX"
                    className="flex-1 min-h-[46px] rounded-xl border border-[#e5dce9] px-3.5 text-sm uppercase focus:border-[#412a56] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => performLookup(manualCode)}
                    className="inline-flex min-h-[46px] items-center justify-center rounded-xl bg-[#412a56] px-4 text-white cursor-pointer"
                    aria-label="Buscar tarjeta"
                  >
                    <Search className="h-5 w-5 text-[#ffb5c0]" />
                  </button>
                </div>
              </div>

              {feedback && (
                <div
                  className={`mt-4 flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
                    feedback.kind === 'ok'
                      ? 'bg-[#412a56] text-white'
                      : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                  }`}
                >
                  {feedback.kind === 'ok' ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-[#ffb5c0]" />
                  ) : (
                    <AlertTriangle className="h-5 w-5 shrink-0 text-[#412a56]" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              {lookup && (
                <div className="mt-5 space-y-4 rounded-3xl border border-[#ffb5c0] bg-[#fff0f3]/60 p-4 veso-fade-in">
                  {/* Tarjeta VIP visual */}
                  <div className="relative overflow-hidden rounded-2xl bg-[#412a56] p-4 text-white">
                    {lookup.giftCard.imageUrl && (
                      <>
                        <img
                          src={lookup.giftCard.imageUrl}
                          alt="Gift Card VESO"
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-[#412a56]/75" />
                      </>
                    )}
                    <div className="relative flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#ffb5c0]">
                          {lookup.giftCard.cardType === 'regalo_temporal'
                            ? 'GIFT CARD TEMPORAL (3 DÍAS)'
                            : lookup.giftCard.isVip
                              ? 'CLIENTE VIP VESO'
                              : 'GIFT CARD VESO'}
                        </p>
                        <h3 className="mt-0.5 text-lg font-bold">{lookup.giftCard.ownerName}</h3>
                        <p className="text-xs tracking-wider text-white/80 tabular-nums">{lookup.giftCard.code}</p>
                      </div>
                      <span
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase ${
                          lookup.giftCard.status === 'activa'
                            ? 'bg-[#ffb5c0] text-[#412a56]'
                            : 'bg-white/20 text-white'
                        }`}
                      >
                        {lookup.giftCard.status === 'vencida' ? 'Vencida' : lookup.giftCard.status}
                      </span>
                    </div>
                    <div className="relative mt-4 grid grid-cols-2 gap-3 border-t border-white/15 pt-3">
                      <div>
                        <p className="text-[11px] text-white/75">Valor disponible</p>
                        <p className="text-2xl font-bold tabular-nums">${Number(lookup.giftCard.balanceUsd || 0).toFixed(2)}</p>
                      </div>
                      <div>
                        <p className="text-[11px] text-white/75">Puntos VIP</p>
                        <p className="text-2xl font-bold tabular-nums text-[#ffb5c0]">{lookup.giftCard.points}</p>
                      </div>
                    </div>
                  </div>

                  {/* Punto 7 del Word: confirmacion de que el paciente esta activo */}
                  {lookup.patient ? (
                    <div
                      className={`flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] font-semibold ${
                        lookup.patient.isActive
                          ? 'bg-[#e7f6ec] text-[#1f7a3d]'
                          : 'bg-[#fff0f3] text-[#a3243f]'
                      }`}
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        {lookup.patient.isActive
                          ? `Paciente activo: ${lookup.patient.fullName}`
                          : `Paciente inactivo: ${lookup.patient.fullName}. Revisa antes de sumar puntos.`}
                      </span>
                    </div>
                  ) : null}

                  {/* Nota de operación */}
                  <div>
                    <label className="block text-[11px] font-semibold text-[#412a56]">Motivo / nota del movimiento</label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ej: Consumo en clínica / Recarga / Beneficio"
                      className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                    />
                  </div>

                  {/* Canje del beneficio del aliado */}
                  <div className="rounded-2xl border border-[#e5dce9] bg-white p-3.5">
                    <p className="text-xs font-bold text-[#412a56]">Canjear beneficio</p>
                    <p className="mt-1 text-[11px] text-[#1d1822]/65">
                      Abona a esta tarjeta los puntos configurados de tu aliado. Se registra una sola vez por canje.
                      {lookup.patient && !lookup.patient.isActive
                        ? ' El paciente está inactivo: el canje automático está bloqueado (usa el ajuste manual si hace falta).'
                        : ''}
                    </p>
                    <button
                      type="button"
                      disabled={busy || (lookup.patient ? !lookup.patient.isActive : false)}
                      onClick={() => void handleRedeemBenefit()}
                      className="mt-2.5 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#e290a5] px-3 text-sm font-bold text-white cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {busy
                        ? 'Registrando...'
                        : partnerPoints && partnerPoints > 0
                          ? `Canjear y abonar +${partnerPoints} puntos`
                          : 'Canjear y abonar puntos'}
                    </button>
                  </div>

                  {/* Control de Valor $ y Puntos */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2 rounded-2xl bg-white p-3.5 border border-[#e5dce9]">
                      <label className="block text-xs font-bold text-[#412a56]">Valor $ USD (sumar / restar)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={balanceInput}
                        onChange={(e) => setBalanceInput(e.target.value)}
                        placeholder="0.00"
                        className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm font-bold text-[#412a56] tabular-nums"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAdjustBalance(1)}
                          className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5 text-[#ffb5c0]" />
                          Sumar $
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAdjustBalance(-1)}
                          className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[#e5dce9] bg-white text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                          Restar $
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-2xl bg-white p-3.5 border border-[#e5dce9]">
                      <label className="block text-xs font-bold text-[#412a56]">Puntos VIP (sumar / restar)</label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={pointsInput}
                        onChange={(e) => setPointsInput(e.target.value)}
                        placeholder="0"
                        className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm font-bold text-[#412a56] tabular-nums"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAdjustPoints(1)}
                          className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-[#ffb5c0] text-xs font-bold text-[#412a56] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Sumar pts
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAdjustPoints(-1)}
                          className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[#e5dce9] bg-white text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                          Restar pts
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Estado de la tarjeta */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        applyQrUpdate(
                          { status: lookup.giftCard.status === 'activa' ? 'desactivada' : 'activa' },
                          lookup.giftCard.status === 'activa'
                            ? 'Gift Card suspendida temporalmente.'
                            : 'Gift Card activada nuevamente.'
                        )
                      }
                      className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#412a56] bg-white px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {lookup.giftCard.status === 'activa' ? 'Suspender tarjeta' : 'Activar tarjeta'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => applyQrUpdate({ status: 'anulada' }, 'Gift Card anulada.')}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#1d1822] px-4 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Anular
                    </button>
                  </div>

                  {/* Datos editables del paciente */}
                  {lookup.patient && (
                    <div className="space-y-3 rounded-2xl bg-white p-4 border border-[#e5dce9]">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#412a56]">
                        Datos del paciente (@{lookup.patient.username})
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#412a56]">Nombre completo</label>
                          <input
                            value={editFullName}
                            onChange={(e) => setEditFullName(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#412a56]">Teléfono</label>
                          <input
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#412a56]">Cédula</label>
                          <input
                            value={editNationalId}
                            onChange={(e) => setEditNationalId(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#412a56]">Condiciones cutáneas</label>
                          <input
                            value={editDiseases}
                            onChange={(e) => setEditDiseases(e.target.value)}
                            placeholder="Separadas por coma"
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                          />
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-[#412a56]">
                        <input
                          type="checkbox"
                          checked={editVip}
                          onChange={(e) => setEditVip(e.target.checked)}
                          className="h-4 w-4 accent-[#412a56]"
                        />
                        <span>Paciente con estatus VIP activo</span>
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleSavePatient}
                        className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer"
                      >
                        <Save className="h-4 w-4 text-[#ffb5c0]" />
                        Guardar datos del paciente
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
export default CollaboratorScannerPage;
