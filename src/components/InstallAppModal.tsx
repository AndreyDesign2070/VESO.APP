import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Monitor,
  PlusSquare,
  Smartphone,
  SquareStack,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../lib/pwa';

/** Icono real de Compartir de Safari: cuadro con la flecha hacia arriba saliendo de él. */
const IosShareGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.7}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M12 3.2v10.6" />
    <path d="M8.6 6.4 12 3l3.4 3.4" />
    <path d="M7.2 10.2H5.9A1.6 1.6 0 0 0 4.3 11.8v7.4a1.6 1.6 0 0 0 1.6 1.6h12.2a1.6 1.6 0 0 0 1.6-1.6v-7.4a1.6 1.6 0 0 0-1.6-1.6h-1.3" />
  </svg>
);

/** Recorte de la barra de Safari con el botón Compartir señalado. */
const SafariShareBar: React.FC = () => (
  <div
    className="mt-2.5 rounded-xl border border-[#e5dce9] bg-white px-2.5 pb-2 pt-2.5"
    role="img"
    aria-label="Barra de Safari con el botón Compartir resaltado en el centro"
  >
    <div className="grid grid-cols-5 items-center justify-items-center rounded-lg bg-[#f2eef5] py-2 text-[#412a56]/55">
      <ChevronLeft className="h-4 w-4" />
      <ChevronRight className="h-4 w-4 opacity-40" />
      <span className="relative flex h-8 w-8 items-center justify-center">
        <span className="absolute inset-0 rounded-full bg-[#ffb5c0] ring-2 ring-[#e290a5]" />
        <IosShareGlyph className="relative h-4 w-4 text-[#412a56]" />
      </span>
      <Bookmark className="h-4 w-4" />
      <SquareStack className="h-4 w-4" />
    </div>
    <div className="mt-1 grid grid-cols-5 items-center justify-items-center">
      <span className="col-start-3 flex flex-col items-center text-[#e290a5]">
        <ArrowUp className="h-3.5 w-3.5 animate-bounce" />
        <span className="text-[10px] font-bold leading-none">Compartir</span>
      </span>
    </div>
  </div>
);

interface InstallAppButtonProps {
  label?: string;
  compact?: boolean;
  /** Clases para la etiqueta; sirve para ocultarla en pantallas muy angostas (iPhone). */
  labelClassName?: string;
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
  labelClassName = '',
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
    // En iPhone/iPad Apple no expone ninguna API de instalación (no existe
    // beforeinstallprompt en Safari): ir directo a los pasos, sin confirmación.
    if (isIOS) {
      setStep('guide');
      return;
    }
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
                          {isInAppBrowser ? 'Aquí no se puede crear el icono' : 'Abre este enlace en Safari'}
                        </p>
                        <p>
                          {isInAppBrowser
                            ? 'Estás dentro de WhatsApp, Instagram, Facebook o TikTok, y esas apps no tienen la opción Agregar a pantalla de inicio.'
                            : 'En iPhone y iPad, Apple solo permite crear el icono desde Safari.'}
                        </p>
                        <p>
                          1. Copia el enlace. 2. Ábrelo en <strong>Safari</strong>. 3. Toca{' '}
                          <strong>Crear icono</strong> otra vez y sigue los 3 pasos.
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
                          {isInAppBrowser || !isIOSSafari
                            ? 'Cuando ya estés en Safari'
                            : 'iPhone y iPad (Safari)'}
                        </p>

                        <SafariShareBar />

                        <ol className="mt-3 space-y-2 text-xs sm:text-sm text-[#1d1822]/85">
                          <li className="flex items-start gap-2">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#412a56] text-[10px] font-bold text-white">
                              1
                            </span>
                            <span className="leading-snug">
                              Toca <strong>Compartir</strong>{' '}
                              <IosShareGlyph className="mb-0.5 inline-block h-4 w-4 align-middle text-[#412a56]" /> en la
                              barra de abajo de Safari.
                            </span>
                          </li>
                          <li className="flex items-start gap-2">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#412a56] text-[10px] font-bold text-white">
                              2
                            </span>
                            <span className="leading-snug">
                              <PlusSquare className="mb-0.5 mr-1 inline-block h-4 w-4 align-middle text-[#412a56]" />
                              Desliza la lista y elige <strong>Agregar a pantalla de inicio</strong>.
                            </span>
                          </li>
                          <li className="flex items-start gap-2">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#412a56] text-[10px] font-bold text-white">
                              3
                            </span>
                            <span className="leading-snug">
                              <CheckCircle2 className="mb-0.5 mr-1 inline-block h-4 w-4 align-middle text-[#412a56]" />
                              Pulsa <strong>Agregar</strong> y el icono de{' '}
                              {isCollaboratorOnly ? 'VESO QR (solo colaborador)' : appTitle} queda en tu pantalla.
                            </span>
                          </li>
                        </ol>

                        <p className="mt-2.5 rounded-xl bg-white/70 px-2.5 py-2 text-[11px] leading-snug text-[#412a56]/85">
                          ¿No ves <strong>Agregar a pantalla de inicio</strong>? Toca <strong>Editar acciones</strong> al
                          final de la lista y actívala.
                        </p>
                        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-[#412a56]">
                          <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e290a5]" />
                          <span>
                            El icono queda como una app de verdad: abre a pantalla completa, sin la barra de Safari.
                          </span>
                        </p>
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
        <span className={labelClassName}>{label}</span>
      </button>

      {modalNode}
    </>
  );
};
