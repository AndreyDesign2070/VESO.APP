import React, { useMemo, useState } from 'react';
import { AlertCircle, Lock, StickyNote, Trash2 } from 'lucide-react';
import {
  clinicalNotes,
  createClinicalNote,
  deleteClinicalNote,
  formatNoteDate,
} from '../lib/clinicalNotes';
import type { PublicUser, TreatmentProgressEntry } from '../lib/types';

interface ClinicalNotesCardProps {
  user: PublicUser;
  logs: TreatmentProgressEntry[];
  patientUserId: string;
  patientName: string;
  isPatient: boolean;
  canManage: boolean;
  onRefresh: () => void;
}

/**
 * Punto 23 (rol Doctores):
 * - Indicaciones al terminar la consulta: el paciente las ve en su app.
 * - Notas privadas de la consulta: solo las ve el personal; nunca se pintan al paciente.
 */
export const ClinicalNotesCard: React.FC<ClinicalNotesCardProps> = ({
  logs,
  patientUserId,
  patientName,
  isPatient,
  canManage,
  onRefresh,
}) => {
  const [indicationText, setIndicationText] = useState('');
  const [noteText, setNoteText] = useState('');
  const [busy, setBusy] = useState<'indicacion' | 'nota_privada' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const patientLogs = useMemo(
    () => logs.filter((log) => log.patientUserId === patientUserId),
    [logs, patientUserId]
  );
  const indications = useMemo(() => clinicalNotes(patientLogs, 'indicacion'), [patientLogs]);
  const privateNotes = useMemo(() => clinicalNotes(patientLogs, 'nota_privada'), [patientLogs]);

  const save = async (kind: 'indicacion' | 'nota_privada') => {
    const text = kind === 'indicacion' ? indicationText : noteText;
    if (!text.trim() || busy) return;
    setBusy(kind);
    setError(null);
    try {
      await createClinicalNote({ patientUserId, patientName, kind, text });
      if (kind === 'indicacion') setIndicationText('');
      else setNoteText('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (entryId: string) => {
    if (!canManage) return;
    setError(null);
    try {
      await deleteClinicalNote(entryId);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar la nota.');
    }
  };

  // El paciente solo ve las indicaciones.
  if (isPatient) {
    if (indications.length === 0) return null;
    return (
      <div className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
          <AlertCircle className="h-4 w-4 text-[#e290a5]" />
          Indicaciones de tu doctora
        </h3>
        <div className="mt-3 space-y-3">
          {indications.slice(0, 3).map((note) => (
            <div key={note.id} className="rounded-2xl bg-white/80 p-3">
              <p className="text-xs font-semibold text-[#412a56]/70">{formatNoteDate(note.recordedAt)}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-[#1d1822]">{note.notes}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
          <AlertCircle className="h-4 w-4 text-[#e290a5]" />
          Indicaciones para el paciente
        </h3>
        <p className="mt-1 text-xs text-[#1d1822]/65">
          Cuidados, qué evitar y cuándo volver. El paciente las ve en su app.
        </p>
        <textarea
          rows={3}
          value={indicationText}
          onChange={(e) => setIndicationText(e.target.value)}
          placeholder="Ej: Lavar con jabón neutro, evitar el sol directo 7 días, volver en 3 semanas."
          className="mt-3 w-full rounded-xl border border-[#e5dce9] px-3.5 py-2.5 text-sm"
        />
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            disabled={busy === 'indicacion'}
            onClick={() => save('indicacion')}
            className="min-h-[40px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
          >
            {busy === 'indicacion' ? 'Guardando…' : 'Guardar indicaciones'}
          </button>
        </div>
        {indications.length > 0 && (
          <div className="mt-3 space-y-2">
            {indications.slice(0, 5).map((note) => (
              <div key={note.id} className="rounded-2xl bg-[#f6f3f8] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#412a56]/70">{formatNoteDate(note.recordedAt)}</p>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => remove(note.id)}
                      aria-label="Borrar indicación"
                      className="text-[#b3243b] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-[#1d1822]/85">{note.notes}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
          <Lock className="h-4 w-4 text-[#e290a5]" />
          Notas privadas de la consulta
        </h3>
        <p className="mt-1 text-xs text-[#1d1822]/65">
          Solo las ve el personal. No aparecen en la app del paciente.
        </p>
        <textarea
          rows={3}
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          placeholder="Observaciones clínicas de la consulta"
          className="mt-3 w-full rounded-xl border border-[#e5dce9] px-3.5 py-2.5 text-sm"
        />
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            disabled={busy === 'nota_privada'}
            onClick={() => save('nota_privada')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#e5dce9] px-4 text-xs font-semibold text-[#412a56] disabled:opacity-60 cursor-pointer"
          >
            <StickyNote className="h-3.5 w-3.5" />
            {busy === 'nota_privada' ? 'Guardando…' : 'Guardar nota privada'}
          </button>
        </div>
        {privateNotes.length > 0 && (
          <div className="mt-3 space-y-2">
            {privateNotes.slice(0, 8).map((note) => (
              <div key={note.id} className="rounded-2xl border border-[#e5dce9] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#412a56]/70">{formatNoteDate(note.recordedAt)}</p>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => remove(note.id)}
                      aria-label="Borrar nota"
                      className="text-[#b3243b] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-[#1d1822]/85">{note.notes}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-2xl bg-[#fff0f3] px-4 py-3 text-xs font-semibold text-[#412a56]">{error}</p>
      )}
    </>
  );
};
