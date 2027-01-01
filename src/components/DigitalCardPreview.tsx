import React, { useEffect, useState } from 'react';
import { MessageCircle, Calendar, Share2, ImagePlus, CheckCircle2 } from 'lucide-react';
import type { SpecialtyItem } from '../lib/types';
import { specialtyDoctors } from '../lib/specialtyDoctors';

interface DigitalCardPreviewProps {
  specialty: SpecialtyItem;
  appIconUrl: string;
  doctorPhotoUrl?: string;
  onBookClick?: () => void;
  onUploadCardClick?: () => void;
  canUpload?: boolean;
}

export const DigitalCardPreview: React.FC<DigitalCardPreviewProps> = ({
  specialty,
  doctorPhotoUrl = '',
  onBookClick,
  onUploadCardClick,
  canUpload = false,
}) => {
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [specialty.cardImageUrl]);

  // Punto 11 del Word: hasta 3 doctores por especialidad.
  const doctors = specialtyDoctors(specialty);
  const doctorLabel = doctors[0]?.name || specialty.name;
  const shareText = `Tarjeta digital de ${doctorLabel} · ${specialty.name} — VESO Dermatología Integral`;

  const handleShareCardImage = async () => {
    if (!specialty.cardImageUrl || sharing) return;
    setSharing(true);
    setShareNote(null);
    try {
      const response = await fetch(specialty.cardImageUrl);
      if (!response.ok) throw new Error('No se pudo cargar la imagen.');
      const blob = await response.blob();
      const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
      const safeName = doctorLabel
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .slice(0, 40);
      const file = new File([blob], `Tarjeta_VESO_${safeName}.${ext}`, {
        type: blob.type || 'image/jpeg',
      });

      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };

      if (nav.share && nav.canShare && nav.canShare({ files: [file] })) {
        await nav.share({
          files: [file],
          title: `Tarjeta digital · ${doctorLabel}`,
          text: shareText,
        });
        setShareNote('Tarjeta lista para enviar por WhatsApp.');
        return;
      }

      // Respaldo automático en computadoras/navegadores sin envío directo de archivos
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      setShareNote('Imagen de la tarjeta descargada. Adjúntala en WhatsApp para enviarla.');
      window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setShareNote('No se pudo compartir la imagen directamente. Puedes abrirla o descargarla desde tu celular.');
    } finally {
      setSharing(false);
    }
  };

  if (!specialty.cardImageUrl) {
    return (
      <div className="veso-fade-in">
        <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#ffb5c0] bg-[#fff0f3] px-6 py-12 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-sm">
            <ImagePlus className="h-8 w-8 text-[#412a56]" />
          </div>
          <h3 className="mt-4 text-lg font-bold text-[#412a56]">
            Subir tarjeta de presentación digital
          </h3>
          <p className="mt-1.5 max-w-sm text-xs text-[#1d1822]/70">
            {doctors.length
              ? `Aún no se ha cargado la tarjeta digital de ${doctorLabel} (${specialty.name}).`
              : `Aún no se ha cargado la tarjeta digital para ${specialty.name}.`}
          </p>
          {canUpload && onUploadCardClick && (
            <button
              type="button"
              onClick={onUploadCardClick}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-xs font-bold text-white hover:bg-[#352147] cursor-pointer"
            >
              <ImagePlus className="h-4 w-4 text-[#ffb5c0]" />
              Subir tarjeta ahora
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="veso-fade-in space-y-3">
      <div className="overflow-hidden rounded-3xl border border-[#ffb5c0] bg-white shadow-lg">
        {imgFailed ? (
          <div className="flex flex-col items-center justify-center bg-[#fff0f3] px-6 py-10 text-center">
            <ImagePlus className="h-8 w-8 text-[#412a56]" />
            <p className="mt-2 text-sm font-bold text-[#412a56]">No se pudo mostrar la imagen</p>
            <p className="mt-1 text-xs text-[#1d1822]/70">
              Vuelve a subir la tarjeta de presentación en Configuración para actualizarla.
            </p>
          </div>
        ) : (
          <img
            src={specialty.cardImageUrl}
            alt={`Tarjeta digital de ${doctorLabel}`}
            className="w-full max-h-[65vh] object-contain bg-[#fff0f3]"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5dce9] p-4">
          <div className="min-w-0">
            {doctors.length > 0 ? (
              <ul className="space-y-1">
                {doctors.map((doc) => (
                  <li key={doc.id} className="flex items-center gap-3">
                    {doctorPhotoUrl ? (
                      <img
                        src={doctorPhotoUrl}
                        alt={doc.name}
                        className="h-12 w-12 shrink-0 rounded-full border-2 border-[#ffb5c0] bg-[#f7f2e8] object-cover object-top"
                        referrerPolicy="no-referrer"
                      />
                    ) : null}
                    <div className="min-w-0">
                    <p className="text-base font-bold leading-tight text-[#412a56]">{doc.name}</p>
                    <p className="text-xs text-[#1d1822]/70">
                      {doc.title ? `${doc.title} · ` : ''}
                      {specialty.name}
                    </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-base font-bold text-[#412a56]">{specialty.name}</p>
            )}
            {specialty.scheduleHint ? (
              <p className="mt-1 text-xs text-[#1d1822]/70">{specialty.scheduleHint}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={sharing}
              onClick={handleShareCardImage}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#412a56] px-4 py-2 text-xs font-bold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
            >
              <Share2 className="h-4 w-4 text-[#ffb5c0]" />
              {sharing ? 'Preparando imagen…' : 'Compartir imagen WhatsApp'}
            </button>
            {doctors
              .filter((doc) => doc.whatsapp)
              .map((doc) => (
                <a
                  key={doc.id}
                  href={`https://wa.me/${doc.whatsapp}?text=${encodeURIComponent(shareText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-4 py-2 text-xs font-bold text-[#412a56] hover:bg-[#e290a5]"
                >
                  <MessageCircle className="h-4 w-4" />
                  {doctors.length > 1 ? `WhatsApp ${doc.name}` : 'WhatsApp Dr.'}
                </a>
              ))}
            {onBookClick && (
              <button
                type="button"
                onClick={onBookClick}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#e5dce9] bg-white px-3.5 py-2 text-xs font-bold text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
              >
                <Calendar className="h-4 w-4 text-[#e290a5]" />
                Reservar
              </button>
            )}
          </div>
        </div>
      </div>
      {shareNote && (
        <div className="flex items-center gap-2 rounded-2xl bg-[#fff0f3] px-4 py-2.5 text-xs font-semibold text-[#412a56]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#412a56]" />
          <span>{shareNote}</span>
        </div>
      )}
    </div>
  );
};
