import React, { useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import { clinicalNotes, formatNoteDate } from '../lib/clinicalNotes';
import { formatPhotoDate } from '../lib/vesoPhotos';
import type { PublicUser, TreatmentProgressEntry } from '../lib/types';

interface PatientClinicalSummaryProps {
  patient: PublicUser;
  logs: TreatmentProgressEntry[];
  onClose: () => void;
}

/**
 * Punto 23 (rol Doctores): resumen de la consulta para imprimir o guardar en la
 * historia clínica del paciente. Se abre desde la ficha y sale con lo que hay
 * registrado: datos del paciente, alergias, condiciones, avances, indicaciones y
 * notas privadas de la consulta.
 */
export const PatientClinicalSummary: React.FC<PatientClinicalSummaryProps> = ({
  patient,
  logs,
  onClose,
}) => {
  const patientLogs = useMemo(
    () => logs.filter((log) => log.patientUserId === patient.id),
    [logs, patient.id]
  );
  const advances = useMemo(
    () =>
      patientLogs
        .filter((l) => (!l.kind || l.kind === 'avance') && !(l as unknown as { deletedAt?: string }).deletedAt)
        .slice()
        .sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')))
        .slice(0, 8),
    [patientLogs]
  );
  const indications = useMemo(() => clinicalNotes(patientLogs, 'indicacion').slice(0, 3), [patientLogs]);
  const notes = useMemo(() => clinicalNotes(patientLogs, 'nota_privada').slice(0, 5), [patientLogs]);
  const allergies = String(patient.formResponses?.alergias || '').trim();
  const conditions = (patient.diseases || []).filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/40 p-4 print:bg-white print:p-0">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #veso-clinical-summary, #veso-clinical-summary * { visibility: visible !important; }
          #veso-clinical-summary { position: absolute; inset: 0; width: 100%; box-shadow: none !important; border: none !important; }
          #veso-clinical-summary-actions { display: none !important; }
        }
      `}</style>
      <div id="veso-clinical-summary" className="my-6 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#e290a5]">VESO Dermatología Integral</p>
            <h2 className="mt-1 text-xl font-bold text-[#412a56]">Resumen de la consulta</h2>
            <p className="text-xs text-[#1d1822]/65">Generado el {formatNoteDate(new Date().toISOString())}</p>
          </div>
          <div id="veso-clinical-summary-actions" className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" /> Imprimir o guardar PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar resumen"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#e5dce9] text-[#412a56] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-1 text-sm text-[#1d1822]">
          <p><span className="font-semibold">Paciente:</span> {patient.fullName}</p>
          <p><span className="font-semibold">Cédula:</span> {patient.nationalId || patient.formResponses?.cedula || '—'}</p>
          <p><span className="font-semibold">Teléfono:</span> {patient.phone || '—'}</p>
          {conditions.length > 0 && (
            <p><span className="font-semibold">Condiciones de la piel:</span> {conditions.join(', ')}</p>
          )}
        </div>

        {allergies && (
          <div className="mt-3 rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 py-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[#b3243b]">Alergias</p>
            <p className="text-sm text-[#1d1822]">{allergies}</p>
          </div>
        )}

        <div className="mt-4">
          <h3 className="text-sm font-bold text-[#412a56]">Últimos avances</h3>
          {advances.length === 0 ? (
            <p className="text-xs text-[#1d1822]/60">Sin avances registrados.</p>
          ) : (
            <table className="mt-2 w-full text-left text-xs">
              <thead>
                <tr className="text-[#412a56]/70">
                  <th className="py-1 pr-2">Fecha</th>
                  <th className="py-1 pr-2">Tratamiento</th>
                  <th className="py-1 pr-2">Mejora</th>
                  <th className="py-1">Nota</th>
                </tr>
              </thead>
              <tbody>
                {advances.map((log) => (
                  <tr key={log.id} className="border-t border-[#eee6f1]">
                    <td className="py-1 pr-2 tabular-nums">{formatPhotoDate(log.recordedAt)}</td>
                    <td className="py-1 pr-2">
                      {(log as unknown as { specialty?: string }).specialty
                        ? `${(log as unknown as { specialty?: string }).specialty} · `
                        : ''}
                      {log.conditionName}
                    </td>
                    <td className="py-1 pr-2 tabular-nums">{log.score}/10</td>
                    <td className="py-1">{log.notes || log.title}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {indications.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-bold text-[#412a56]">Indicaciones entregadas</h3>
            <ul className="mt-1 space-y-1 text-xs text-[#1d1822]">
              {indications.map((note) => (
                <li key={note.id}>
                  <span className="font-semibold">{formatNoteDate(note.recordedAt)}:</span> {note.notes}
                </li>
              ))}
            </ul>
          </div>
        )}

        {notes.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-bold text-[#412a56]">Notas de la consulta</h3>
            <ul className="mt-1 space-y-1 text-xs text-[#1d1822]">
              {notes.map((note) => (
                <li key={note.id}>
                  <span className="font-semibold">{formatNoteDate(note.recordedAt)}:</span> {note.notes}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-5 border-t border-[#eee6f1] pt-2 text-[10px] text-[#1d1822]/55">
          Documento interno de la clínica. Contiene información clínica confidencial.
        </p>
      </div>
    </div>
  );
};
