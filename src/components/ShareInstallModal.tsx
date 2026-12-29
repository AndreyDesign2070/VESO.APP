import React, { useState } from 'react';
import { Share2, Copy, Check, X, Smartphone, Download } from 'lucide-react';
import { QrCanvas } from './QrCanvas';

interface ShareInstallModalProps {
  open: boolean;
  onClose: () => void;
  appTitle?: string;
  iconUrl?: string;
}

export const ShareInstallModal: React.FC<ShareInstallModalProps> = ({
  open,
  onClose,
  appTitle = 'VESO Integral',
  iconUrl = '/pwa-192x192.png',
}) => {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const installUrl = `${window.location.origin}/?instalar=1`;
  const waMessage = `Te comparto la app oficial de ${appTitle}. Abre este enlace para crear el icono directo en tu celular:\n${installUrl}`;
  const waHref = `https://wa.me/?text=${encodeURIComponent(waMessage)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/65 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="veso-share-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-5 rounded-3xl border border-[#ffb5c0] bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src={iconUrl}
              alt={appTitle}
              className="h-12 w-12 rounded-2xl border border-[#ffb5c0] object-cover"
              referrerPolicy="no-referrer"
            />
            <div>
              <h3 id="veso-share-modal-title" className="text-lg font-bold text-[#412a56]">
                Compartir e instalar app
              </h3>
              <p className="text-xs text-[#1d1822]/70">
                Envía {appTitle} por WhatsApp o escanea el QR
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* QR de instalación directa */}
        <div className="flex flex-col items-center rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-5 text-center">
          <div className="rounded-2xl bg-white p-3 shadow-sm">
            <QrCanvas value={installUrl} size={190} />
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-sm font-bold text-[#412a56]">
            <Smartphone className="h-4 w-4 text-[#e290a5]" />
            QR para agregar el icono
          </p>
          <p className="mt-1 max-w-xs text-xs text-[#1d1822]/75">
            Al escanear este QR se abren los pasos para agregar el icono a la pantalla de inicio: en iPhone desde
            Safari (Compartir → Agregar a pantalla de inicio) y en Android con un toque.
          </p>
        </div>

        {/* Enlace y acciones */}
        <div className="space-y-2.5">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-bold text-white hover:bg-[#352147]"
          >
            <Share2 className="h-4 w-4 text-[#ffb5c0]" />
            Compartir por WhatsApp
          </a>

          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={installUrl}
              className="flex-1 min-h-[42px] rounded-xl border border-[#e5dce9] bg-[#f6f3f8] px-3 text-xs text-[#412a56]"
              aria-label="Enlace de instalación"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#ffb5c0] px-3.5 text-xs font-bold text-[#412a56] hover:bg-[#e290a5] cursor-pointer"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>

        <p className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[#412a56]/75">
          <Download className="h-3.5 w-3.5 text-[#e290a5]" />
          Funciona en Android (Chrome) y en iPhone (Safari)
        </p>
      </div>
    </div>
  );
};

export default ShareInstallModal;
