import React, { useEffect, useState } from 'react';
import { Download, Share, PlusSquare, Smartphone, X, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '../lib/pwa';

interface InstallAppButtonProps {
  label?: string;
  compact?: boolean;
  appTitle?: string;
  iconUrl?: string;
  variant?: 'purple' | 'white' | 'outline' | 'coral' | 'collab';
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
}

export const InstallAppButton: React.FC<InstallAppButtonProps> = ({
  label = 'Crear icono',
  compact = false,
  appTitle = 'VESO Integral',
  iconUrl = '/pwa-192x192.png',
  variant = 'outline',
  autoOpen = false,
  onAutoOpenConsumed,
}) => {
  const { canNativePrompt, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  const triggerInstall = async () => {
    if (canNativePrompt) {
      const outcome = await install();
      if (outcome !== 'manual') return;
    }
    setShowGuide(true);
  };

  useEffect(() => {
    if (!autoOpen || isInstalled) return;
    const timer = window.setTimeout(() => {
      void triggerInstall();
      onAutoOpenConsumed?.();
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, isInstalled]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    await triggerInstall();
  };

  const styleMap = {
    purple: 'bg-[#412a56] text-white hover:bg-[#352147]',
    white: 'bg-white text-[#412a56] hover:bg-[#f6f3f8]',
    outline: 'border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#f6f3f8]',
    coral: 'bg-[#ffb5c0] text-[#412a56] hover:bg-[#e290a5] shadow-sm font-bold',
    collab: 'bg-[#1d1822] text-[#ffb5c0] border-2 border-[#ffb5c0] hover:bg-[#2a2231] shadow-[0_7px_16px_-3px_rgba(29,24,34,0.55)] font-bold',
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'
        } ${styleMap[variant]}`}
        aria-label={`Crear icono de ${appTitle} en tu teléfono`}
      >
        <Download className={`h-4 w-4 ${variant === 'coral' ? 'text-[#412a56]' : variant === 'collab' ? 'text-[#ffb5c0]' : 'text-[#e290a5]'}`} />
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="veso-install-title"
        >
          <div className="w-full max-w-md rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src={iconUrl}
                  alt={appTitle}
                  className="h-12 w-12 rounded-2xl border border-[#e5dce9] object-cover"
                  referrerPolicy="no-referrer"
                />
                <div>
                  <h3 id="veso-install-title" className="text-lg font-bold text-[#412a56]">
                    Crear icono en tu celular
                  </h3>
                  <p className="text-xs text-[#1d1822]/70">
                    Instala {appTitle} en Android o iPhone
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#412a56] hover:bg-[#f6f3f8]"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              {(isIOS || (!isIOS && !isAndroid)) && (
                <div className="rounded-2xl bg-[#fdf4f6] p-4">
                  <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                    <Smartphone className="h-4 w-4 text-[#e290a5]" />
                    iPhone y iPad (Safari)
                  </p>
                  <ol className="mt-2 space-y-2 text-sm text-[#1d1822]/85">
                    <li className="flex items-start gap-2">
                      <Share className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                      <span>1. Toca el botón <strong>Compartir</strong> en la barra inferior de Safari.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <PlusSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                      <span>2. Elige <strong>Agregar a pantalla de inicio</strong>.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#412a56]" />
                      <span>3. Pulsa <strong>Agregar</strong> y el icono de {appTitle} aparecerá listo.</span>
                    </li>
                  </ol>
                </div>
              )}

              {(isAndroid || (!isIOS && !isAndroid)) && (
                <div className="rounded-2xl bg-[#f6f3f8] p-4">
                  <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                    <Smartphone className="h-4 w-4 text-[#e290a5]" />
                    Android (Chrome / Edge / Samsung)
                  </p>
                  <ol className="mt-2 space-y-2 text-sm text-[#1d1822]/85">
                    <li>1. Toca el menú de tres puntos (<strong>⋮</strong>) arriba a la derecha.</li>
                    <li>2. Selecciona <strong>Instalar aplicación</strong> o <strong>Agregar a la pantalla principal</strong>.</li>
                    <li>3. Confirma y se creará el icono directo en tu teléfono.</li>
                  </ol>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[46px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147]"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
