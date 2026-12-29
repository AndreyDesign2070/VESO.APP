import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, PlusSquare, Smartphone, Monitor, X, CheckCircle2, Copy, Check } from 'lucide-react';
import { usePWAInstall } from '../lib/pwa';

interface InstallAppButtonProps {
  label?: string;
  compact?: boolean;
  appTitle?: string;
  iconUrl?: string;
  variant?: 'purple' | 'white' | 'outline' | 'coral' | 'collab';
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
  isCollaboratorOnly?: boolean;
}

export const InstallAppButton: React.FC<InstallAppButtonProps> = ({
  label = 'Crear icono',
  compact = false,
  appTitle = 'VESO Integral',
  iconUrl = '/pwa-192x192.png',
  variant = 'outline',
  autoOpen = false,
  onAutoOpenConsumed,
  isCollaboratorOnly = false,
}) => {
  const {
    canNativePrompt,
    isInstalled,
    isIOS,
    isAndroid,
    isIOSSafari,
    isInAppBrowser,
    install,
  } = usePWAInstall();
  const [step, setStep] = useState<'closed' | 'confirm' | 'guide'>('closed');
  const [installing, setInstalling] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const shortcutUrl =
    typeof window !== 'undefined'
      ? isCollaboratorOnly
        ? `${window.location.origin}/escaner${
            window.location.search.includes('aliado=')
              ? `?aliado=${encodeURIComponent(new URLSearchParams(window.location.search).get('aliado') || '')}`
              : ''
          }`
        : `${window.location.origin}/`
      : isCollaboratorOnly
        ? '/escaner'
        : '/';

  const handleCopyShortcut = async () => {
    try {
      await navigator.clipboard.writeText(shortcutUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      setCopiedUrl(false);
    }
  };

  const openConfirmModal = () => {
    setStep('confirm');
  };

  useEffect(() => {
    if (!autoOpen || isInstalled) return;
    const timer = window.setTimeout(() => {
      openConfirmModal();
      onAutoOpenConsumed?.();
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, isInstalled]);

  if (isInstalled) {
    return null;
  }

  const handleConfirmInstall = async () => {
    if (installing) return;
    if (canNativePrompt) {
      setInstalling(true);
      try {
        const outcome = await install();
        if (outcome === 'manual') {
          setStep('guide');
        } else {
          setStep('closed');
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setStep('guide');
  };

  const styleMap = {
    purple: 'bg-[#412a56] text-white hover:bg-[#352147]',
    white: 'bg-white text-[#412a56] hover:bg-[#f6f3f8]',
    outline: 'border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#f6f3f8]',
    coral: 'bg-[#ffb5c0] text-[#412a56] hover:bg-[#e290a5] shadow-sm font-bold',
    collab: 'bg-[#ffb5c0] text-[#412a56] border border-[#ffb5c0] hover:bg-[#e290a5] shadow-sm font-bold',
  };

  const isDarkText = variant === 'coral' || variant === 'collab';

  const modalNode =
    step !== 'closed' && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-[#1d1822]/65 p-4 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="veso-install-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !installing) setStep('closed');
            }}
          >
            <div className="my-auto w-full max-w-md rounded-3xl bg-white p-5 sm:p-6 text-[#1d1822] shadow-2xl veso-fade-in">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={iconUrl}
                    alt={appTitle}
                    className="h-12 w-12 shrink-0 rounded-2xl border border-[#e5dce9] object-cover"
                    referrerPolicy="no-referrer"
                  />
                  <div className="min-w-0">
                    <h3 id="veso-install-title" className="text-base sm:text-lg font-bold text-[#412a56]">
                      {step === 'confirm' ? 'Confirmar instalación' : 'Agregar a tu pantalla'}
                    </h3>
                    <p className="text-xs text-[#1d1822]/70 truncate">
                      {isCollaboratorOnly ? 'Acceso exclusivo · Escáner QR' : appTitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={installing}
                  onClick={() => setStep('closed')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#412a56] hover:bg-[#f6f3f8] disabled:opacity-50 cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {step === 'confirm' ? (
                <>
                  <p className="mt-4 text-sm leading-relaxed text-[#1d1822]/85">
                    {isCollaboratorOnly ? (
                      <>
                        ¿Confirmas que deseas instalar el icono de <strong>{appTitle}</strong>? Este acceso directo abre <strong>únicamente la pantalla de colaborador (Escáner QR)</strong> en tu Android, iPhone, tablet o computadora.
                      </>
                    ) : (
                      <>
                        ¿Confirmas que deseas instalar el icono de <strong>{appTitle}</strong> en la pantalla de tu Android, iPhone, tablet o computadora?
                      </>
                    )}
                  </p>
                  <p className="mt-2 rounded-2xl bg-[#fdf4f6] px-3.5 py-2.5 text-xs text-[#412a56]">
                    {canNativePrompt
                      ? 'Al pulsar "Confirmar instalación", tu dispositivo abrirá el aviso directo para crear el icono.'
                      : isIOS
                        ? 'En iPhone y iPad (iOS), al pulsar "Confirmar instalación" verás el paso exacto en Safari para fijar el icono.'
                        : 'Al pulsar "Confirmar instalación", verás el paso exacto de tu navegador para fijar el icono en tu pantalla.'}
                  </p>
                  <div className="mt-5 flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={installing}
                      onClick={() => setStep('closed')}
                      className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-4 text-sm font-semibold text-[#412a56] hover:bg-[#f6f3f8] disabled:opacity-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={installing}
                      onClick={handleConfirmInstall}
                      className="flex-[1.35] inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
                    >
                      <Download className="h-4 w-4 text-[#ffb5c0]" />
                      <span>{installing ? 'Instalando…' : 'Confirmar instalación'}</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-4 space-y-3">
                    {isIOS && !isIOSSafari && (
                      <div className="rounded-2xl border border-[#e290a5] bg-[#fff0f3] p-3.5 text-xs text-[#412a56] space-y-2">
                        <p className="font-bold">
                          Estás dentro de {isInAppBrowser ? 'otra app (WhatsApp / Instagram)' : 'otro navegador'}.
                        </p>
                        <p>
                          En iPhone y iPad, Apple solo permite crear el icono abriendo este enlace en <strong>Safari</strong>.
                        </p>
                        <button
                          type="button"
                          onClick={handleCopyShortcut}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          {copiedUrl ? <Check className="h-3.5 w-3.5 text-[#ffb5c0]" /> : <Copy className="h-3.5 w-3.5 text-[#ffb5c0]" />}
                          {copiedUrl ? 'Enlace copiado' : 'Copiar enlace para Safari'}
                        </button>
                      </div>
                    )}

                    {(isIOS || (!isIOS && !isAndroid)) && (
                      <div className="rounded-2xl bg-[#fdf4f6] p-3.5">
                        <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                          <Smartphone className="h-4 w-4 text-[#e290a5]" />
                          iPhone y iPad (Safari)
                        </p>
                        <ol className="mt-2 space-y-1.5 text-xs sm:text-sm text-[#1d1822]/85">
                          <li className="flex items-start gap-2">
                            <Share className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                            <span>1. Toca el botón <strong>Compartir</strong> en la barra de Safari.</span>
                          </li>
                          <li className="flex items-start gap-2">
                            <PlusSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                            <span>2. Desliza y elige <strong>Agregar a pantalla de inicio</strong>.</span>
                          </li>
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                            <span>
                              3. Pulsa <strong>Agregar</strong> y el icono de{' '}
                              {isCollaboratorOnly ? 'VESO QR (solo colaborador)' : appTitle} quedará listo.
                            </span>
                          </li>
                        </ol>
                      </div>
                    )}

                    {(isAndroid || (!isIOS && !isAndroid)) && (
                      <div className="rounded-2xl bg-[#f6f3f8] p-3.5 space-y-2">
                        <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                          <Smartphone className="h-4 w-4 text-[#e290a5]" />
                          Android (Chrome / Edge / Samsung)
                        </p>
                        <ol className="space-y-1.5 text-xs sm:text-sm text-[#1d1822]/85">
                          <li>1. Toca el menú de tres puntos (<strong>⋮</strong>) arriba a la derecha.</li>
                          <li>2. Elige <strong>Instalar aplicación</strong> o <strong>Agregar a la pantalla principal</strong>.</li>
                          <li>
                            3. Confirma y se creará el icono directo de{' '}
                            {isCollaboratorOnly ? 'VESO QR (solo colaborador)' : appTitle}.
                          </li>
                        </ol>
                        {isInAppBrowser && (
                          <button
                            type="button"
                            onClick={handleCopyShortcut}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                          >
                            {copiedUrl ? <Check className="h-3.5 w-3.5 text-[#ffb5c0]" /> : <Copy className="h-3.5 w-3.5 text-[#ffb5c0]" />}
                            {copiedUrl ? 'Enlace copiado' : 'Copiar enlace para Chrome'}
                          </button>
                        )}
                      </div>
                    )}

                    {!isIOS && !isAndroid && (
                      <div className="rounded-2xl border border-[#e5dce9] bg-white p-3.5">
                        <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                          <Monitor className="h-4 w-4 text-[#e290a5]" />
                          Computadora o tablet (Chrome / Edge)
                        </p>
                        <p className="mt-1.5 text-xs sm:text-sm text-[#1d1822]/85">
                          Haz clic en el icono de <strong>Instalar</strong> en la barra de direcciones del navegador y confirma para fijar el acceso directo de{' '}
                          {isCollaboratorOnly ? 'VESO Colaborador (Escáner QR)' : appTitle}.
                        </p>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setStep('closed')}
                    className="mt-4 w-full min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] cursor-pointer"
                  >
                    Entendido
                  </button>
                </>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={openConfirmModal}
        className={`inline-flex items-center justify-center rounded-xl font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? 'min-h-[34px] gap-1 px-2.5 py-1.5 text-[11px] sm:min-h-[40px] sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs'
            : 'min-h-[42px] gap-2 px-4 py-2.5 text-sm'
        } ${styleMap[variant]}`}
        aria-label={`Crear icono de ${appTitle} en tu dispositivo`}
      >
        <Download
          className={`${compact ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-4 w-4'} ${
            isDarkText ? 'text-[#412a56]' : 'text-[#e290a5]'
          }`}
        />
        <span>{label}</span>
      </button>

      {modalNode}
    </>
  );
};
