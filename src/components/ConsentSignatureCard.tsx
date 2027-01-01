import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PenLine, CheckCircle2, Trash2 } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { apiRequest, uploadMediaFile } from '../lib/api';
import { firestoreDb } from '../lib/firebase';
import { formatNoteDate } from '../lib/clinicalNotes';
import type { PublicUser, TreatmentProgressEntry } from '../lib/types';

interface ConsentSignatureCardProps {
  patient: PublicUser | null;
  logs: TreatmentProgressEntry[];
  canSign: boolean;
  canManage: boolean;
  onRefresh: () => void;
}

/**
 * Punto 23 (rol Doctores): consentimiento del paciente firmado antes del procedimiento.
 * La firma se dibuja en pantalla y se guarda como foto privada (treatmentMedia) dentro
 * del seguimiento del paciente, con su fecha. Queda en la ficha para consultarla.
 */
export const ConsentSignatureCard: React.FC<ConsentSignatureCardProps> = ({
  patient,
  logs,
  canSign,
  canManage,
  onRefresh,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [open, setOpen] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});

  const consents = useMemo(
    () =>
      logs
        .filter(
          (l) =>
            l.patientUserId === patient?.id &&
            l.kind === 'consentimiento' &&
            !(l as unknown as { deletedAt?: string }).deletedAt
        )
        .slice()
        .sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || ''))),
    [logs, patient?.id]
  );

  // Carga las firmas guardadas (media privada).
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const consent of consents.slice(0, 5)) {
        const mediaId = (consent as unknown as { photoMediaId?: string | null }).photoMediaId;
        if (!mediaId || urls[mediaId]) continue;
        try {
          const { loadTrackingPhoto } = await import('../lib/vesoPhotoHistory');
          const dataUrl = await loadTrackingPhoto(mediaId);
          if (alive) setUrls((prev) => ({ ...prev, [mediaId]: dataUrl }));
        } catch {
          // sin firma visible
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [consents, urls]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#1d1822';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, [open]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawing.current = true;
    const { x, y } = point(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
    setHasInk(true);
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = point(event);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const end = () => {
    drawing.current = false;
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const save = async () => {
    if (!patient || busy) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], `consentimiento-${patient.username}.png`, { type: 'image/png' });
      const uploaded = await uploadMediaFile(file, 'progress', 'private');
      const created = await apiRequest<{ entry: TreatmentProgressEntry }>('/api/treatment-logs', {
        method: 'POST',
        body: JSON.stringify({
          patientUserId: patient.id,
          patientName: patient.fullName,
          conditionName: 'Consentimiento',
          score: 5,
          title: 'Consentimiento firmado',
          notes: `Firmado por ${patient.fullName} antes del procedimiento.`,
          photoMediaId: uploaded.id,
        }),
      });
      const id = created?.entry?.id;
      if (id) await updateDoc(doc(firestoreDb, 'treatmentLogs', id), { kind: 'consentimiento' });
      setOpen(false);
      setHasInk(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el consentimiento.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (entryId: string) => {
    if (!canManage) return;
    try {
      await updateDoc(doc(firestoreDb, 'treatmentLogs', entryId), { deletedAt: new Date().toISOString() });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar.');
    }
  };

  if (!patient) return null;

  return (
    <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
            <PenLine className="h-4 w-4 text-[#e290a5]" />
            Consentimiento del paciente
          </h3>
          <p className="mt-1 text-xs text-[#1d1822]/65">
            Firma del paciente antes del procedimiento; queda guardada en su ficha con la fecha.
          </p>
        </div>
        {canSign && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-h-[40px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white cursor-pointer"
          >
            Firmar consentimiento
          </button>
        )}
      </div>

      {consents.length > 0 && (
        <div className="mt-3 space-y-2">
          {consents.slice(0, 3).map((consent) => {
            const mediaId = (consent as unknown as { photoMediaId?: string | null }).photoMediaId || '';
            return (
              <div key={consent.id} className="rounded-2xl border border-[#e5dce9] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#e290a5]" />
                    Firmado el {formatNoteDate(consent.recordedAt)}
                  </p>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => remove(consent.id)}
                      aria-label="Borrar consentimiento"
                      className="text-[#b3243b] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {mediaId && urls[mediaId] && (
                  <img
                    src={urls[mediaId]}
                    alt="Firma del paciente"
                    className="mt-2 h-24 w-full rounded-xl border border-[#eee6f1] bg-white object-contain"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-4">
            <p className="text-sm font-bold text-[#412a56]">Firma del paciente</p>
            <p className="text-[11px] text-[#1d1822]/65">
              Que {patient.fullName} firme con el dedo o el mouse. Se guarda en su ficha.
            </p>
            <canvas
              ref={canvasRef}
              width={640}
              height={240}
              onPointerDown={start}
              onPointerMove={move}
              onPointerUp={end}
              onPointerLeave={end}
              className="w-full touch-none rounded-xl border border-[#e5dce9] bg-white"
            />
            {error && <p className="text-[11px] font-semibold text-[#b3243b]">{error}</p>}
            <div className="flex justify-between gap-2">
              <button
                type="button"
                onClick={clear}
                className="min-h-[38px] rounded-xl border border-[#e5dce9] px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Borrar firma
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="min-h-[38px] rounded-xl border border-[#e5dce9] px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!hasInk || busy}
                  onClick={save}
                  className="min-h-[38px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Guardando…' : 'Guardar consentimiento'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
