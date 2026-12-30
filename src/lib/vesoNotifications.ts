// Borrado de notificaciones (Avisos).
// La capa /api no tiene ruta de borrado, así que se elimina directo en Firestore.
// Las reglas permiten borrar a gerente/admin/superadmin.

import { deleteDoc, doc } from 'firebase/firestore';
import { firestoreDb } from './firebase';

export async function deleteNotification(id: string): Promise<void> {
  const clean = String(id || '').trim();
  if (!clean) throw new Error('Notificación inválida.');
  await deleteDoc(doc(firestoreDb, 'notifications', clean));
}

export async function deleteNotifications(ids: string[]): Promise<{ deleted: number; failed: number }> {
  const unique = Array.from(new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean)));
  let deleted = 0;
  let failed = 0;
  for (const id of unique) {
    try {
      await deleteNotification(id);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}
