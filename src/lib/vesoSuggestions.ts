// Punto 36 del Word: buzon de sugerencias.
// Las sugerencias se guardan dentro de treatmentLogs con kind 'sugerencia' (las reglas
// no permiten colecciones nuevas) y el paciente crea el aviso para gerencia/admin/empleado.

import { doc, setDoc } from 'firebase/firestore';
import { firestoreDb } from './firebase';
import type { PublicUser } from './types';

export const SUGGESTION_CATEGORIES = [
  'La página',
  'La app',
  'Los servicios',
  'Local VESO',
  'Personal',
  'Doctores',
  'Planes VIP',
  'VESO Wallet',
  'Paquetes',
] as const;

export type SuggestionCategory = (typeof SUGGESTION_CATEGORIES)[number];

export interface SuggestionItem {
  id: string;
  category: string;
  text: string;
  authorUserId: string;
  authorName: string;
  createdAt: string;
}

const rand = () => Math.random().toString(36).slice(2, 8);

export const makeSuggestionId = () => `trt_sug_${Date.now().toString(36)}${rand()}`;

export function buildSuggestionDoc(input: { category: string; text: string }, author: PublicUser, now = new Date()) {
  const category = String(input.category || '').trim();
  const text = String(input.text || '').trim();
  if (!SUGGESTION_CATEGORIES.includes(category as SuggestionCategory)) {
    throw new Error('Elige el tema de tu sugerencia.');
  }
  if (text.length < 3) throw new Error('Escribe tu sugerencia.');
  return {
    id: makeSuggestionId(),
    kind: 'sugerencia',
    patientUserId: author.id,
    patientName: author.fullName || author.username || '',
    conditionName: category,
    score: 5,
    title: category,
    notes: text.slice(0, 2000),
    photoMediaId: null,
    photoUrl: null,
    recordedAt: now.toISOString(),
    recordedDate: now.toLocaleDateString('es-EC'),
    recordedTime: now.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
    recordedByUserId: author.id,
    recordedByName: author.fullName || author.username || '',
    deletedAt: null,
  };
}

export async function createSuggestion(input: { category: string; text: string }, author: PublicUser): Promise<void> {
  const suggestion = buildSuggestionDoc(input, author);
  await setDoc(doc(firestoreDb, 'treatmentLogs', suggestion.id), suggestion);
  // Aviso a gerencia, empleados y admin (las reglas permiten este aviso desde el paciente).
  const notification = {
    id: `ntf_${Date.now().toString(36)}${rand()}`,
    // Enlace con la sugerencia: al eliminarla se borra tambien este aviso.
    suggestionId: suggestion.id,
    title: `Nueva sugerencia: ${suggestion.conditionName}`,
    body: `${suggestion.patientName || 'Un paciente'} escribió: ${suggestion.notes}`.slice(0, 1000),
    category: 'general',
    createdByUserId: author.id,
    createdByName: author.fullName || author.username || 'Paciente',
    createdAt: suggestion.recordedAt,
    recipientUserIds: [] as string[],
    recipientRoles: ['superadmin', 'admin', 'gerente', 'empleado'],
    readByUserIds: [] as string[],
    deletedAt: null,
  };
  await setDoc(doc(firestoreDb, 'notifications', notification.id), notification);
}
