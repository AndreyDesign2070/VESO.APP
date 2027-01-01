// Punto 23 (rol Doctores): notas privadas de la consulta e indicaciones para el paciente.
//
// Las dos se guardan como registros del seguimiento (treatmentLogs) para no crear
// colecciones nuevas:
//   kind 'nota_privada' -> solo la ve el personal (nunca se pinta en la app del paciente)
//   kind 'indicacion'   -> el paciente la ve en su Seguimiento como "Indicaciones de tu doctora"
// El alta del registro la hace el backend (que no acepta tipos nuevos), así que se crea
// el registro y después se le pone el tipo con una actualización.

import { doc, updateDoc } from 'firebase/firestore';
import { apiRequest } from './api';
import { firestoreDb } from './firebase';
import type { TreatmentProgressEntry } from './types';

export type ClinicalNoteKind = 'nota_privada' | 'indicacion' | 'seguimiento_activo' | 'seguimiento_fin';

export const CLINICAL_NOTE_KINDS: ClinicalNoteKind[] = ['nota_privada', 'indicacion'];

/** Punto 23: el paciente queda "en seguimiento" hasta que se marque lo contrario. */
export function isInFollowUp(logs: TreatmentProgressEntry[], patientUserId: string): boolean {
  const marks = logs
    .filter(
      (l) =>
        l.patientUserId === patientUserId &&
        (l.kind === 'seguimiento_activo' || l.kind === 'seguimiento_fin') &&
        !(l as unknown as { deletedAt?: string }).deletedAt
    )
    .slice()
    .sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')));
  const last = marks[marks.length - 1];
  return last ? last.kind === 'seguimiento_activo' : false;
}

export function isClinicalNote(entry: TreatmentProgressEntry): boolean {
  return entry.kind === 'nota_privada' || entry.kind === 'indicacion';
}

export function clinicalNotes(logs: TreatmentProgressEntry[], kind: ClinicalNoteKind): TreatmentProgressEntry[] {
  return logs
    .filter((l) => l.kind === kind && !(l as unknown as { deletedAt?: string }).deletedAt)
    .slice()
    .sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')));
}

export async function createClinicalNote(input: {
  patientUserId: string;
  patientName: string;
  kind: ClinicalNoteKind;
  text: string;
}): Promise<void> {
  const text = String(input.text || '').trim();
  if (!text) throw new Error('Escribe el texto antes de guardar.');
  const meta =
    input.kind === 'indicacion'
      ? { conditionName: 'Indicaciones', title: 'Indicaciones para el paciente' }
      : input.kind === 'nota_privada'
        ? { conditionName: 'Consulta', title: 'Nota privada de la consulta' }
        : { conditionName: 'Seguimiento', title: 'Seguimiento del paciente' };
  const created = await apiRequest<{ entry: TreatmentProgressEntry }>('/api/treatment-logs', {
    method: 'POST',
    body: JSON.stringify({
      patientUserId: input.patientUserId,
      patientName: input.patientName,
      conditionName: meta.conditionName,
      score: 5,
      title: meta.title,
      notes: text.slice(0, 2000),
    }),
  });
  const id = created?.entry?.id;
  if (!id) throw new Error('No se pudo guardar.');
  await updateDoc(doc(firestoreDb, 'treatmentLogs', id), { kind: input.kind });
}

export async function deleteClinicalNote(entryId: string): Promise<void> {
  await updateDoc(doc(firestoreDb, 'treatmentLogs', entryId), { deletedAt: new Date().toISOString() });
}

export function formatNoteDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-EC', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Marca o quita el seguimiento del paciente (punto 23). */
export async function setFollowUp(input: {
  patientUserId: string;
  patientName: string;
  on: boolean;
}): Promise<void> {
  await createClinicalNote({
    patientUserId: input.patientUserId,
    patientName: input.patientName,
    kind: input.on ? 'seguimiento_activo' : 'seguimiento_fin',
    text: input.on ? 'Paciente en seguimiento' : 'Paciente fuera de seguimiento',
  });
}
