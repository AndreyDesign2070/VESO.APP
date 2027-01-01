// Punto 21: historial de fotos de seguimiento (hasta 5 por tratamiento).
//
// El servidor de fotos (Cloud Run) no se puede desplegar desde aquí, así que las
// fotos se guardan con la sesión del usuario en la colección privada treatmentMedia
// (POST /api/media con purpose 'progress') y el historial vive en los propios
// registros de seguimiento (treatmentLogs.photoMediaId).
//
// Se muestran las últimas MAX_TRACKING_PHOTOS de cada tratamiento. Las anteriores
// quedan "por archivar": solo Admin y Gerente pueden leer la configuración de Drive
// (reglas de Firestore), así que el archivado se hace desde su sesión, con un botón.
// Nada se borra antes de que el archivo exista en Drive.

import { deleteDoc, doc, getDoc, updateDoc } from 'firebase/firestore';
import { firestoreDb } from './firebase';
import { apiRequest, uploadMediaFile } from './api';
import { callAppsScript, validateDriveScriptUrl } from './vesoDriveClient';
import type { SiteConfig, TreatmentProgressEntry } from './types';

export const MAX_TRACKING_PHOTOS = 5;

export interface TrackingPhoto {
  mediaId: string;
  logId: string;
  conditionName: string;
  patientName: string;
  date: string;
  score: number;
}

/** Fotos de avance (no logros, no etiquetas, no feedback), de la más vieja a la más nueva. */
export function buildTrackingPhotos(logs: TreatmentProgressEntry[]): TrackingPhoto[] {
  return logs
    .filter((log) => {
      if (!log.photoMediaId) return false;
      return !log.kind || log.kind === 'avance';
    })
    .map((log) => ({
      mediaId: String(log.photoMediaId),
      logId: log.id,
      conditionName: String(log.conditionName || 'Sin tratamiento'),
      patientName: String(log.patientName || ''),
      date: String(log.recordedAt || ''),
      score: Number(log.score || 0),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Agrupa las fotos por tratamiento. Cada grupo viene de la más vieja a la más nueva. */
export function groupTrackingPhotos(logs: TreatmentProgressEntry[]): Map<string, TrackingPhoto[]> {
  const groups = new Map<string, TrackingPhoto[]>();
  for (const photo of buildTrackingPhotos(logs)) {
    const list = groups.get(photo.conditionName) || [];
    list.push(photo);
    groups.set(photo.conditionName, list);
  }
  return groups;
}

/** Sube la foto comprimida como media privada y devuelve su id. */
export async function uploadTrackingPhoto(
  file: File
): Promise<{ mediaId: string; width: number; height: number; bytes: number }> {
  const uploaded = await uploadMediaFile(file, 'progress', 'private');
  return {
    mediaId: uploaded.id,
    width: uploaded.width,
    height: uploaded.height,
    bytes: uploaded.sizeBytes || 0,
  };
}

const dataUrlCache = new Map<string, string>();

/** Lee la foto privada (treatmentMedia) con la sesión del usuario. */
export async function loadTrackingPhoto(mediaId: string): Promise<string> {
  const cached = dataUrlCache.get(mediaId);
  if (cached) return cached;
  const snap = await getDoc(doc(firestoreDb, 'treatmentMedia', mediaId));
  if (!snap.exists()) throw new Error('La foto ya no está disponible.');
  const dataUrl = String(snap.data()?.dataUrl || '');
  if (!dataUrl.startsWith('data:')) throw new Error('La foto ya no está disponible.');
  dataUrlCache.set(mediaId, dataUrl);
  return dataUrl;
}

function photoFileStamp(photo: TrackingPhoto): string {
  const date = new Date(photo.date);
  if (Number.isNaN(date.getTime())) return 'sin-fecha';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function cleanForFileName(value: string): string {
  return String(value || '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Archiva una foto antigua en Google Drive (carpeta de fotos) y, solo si el archivo
 * se creó, la borra de la app. El registro de avance se conserva sin foto.
 */
export async function archiveTrackingPhoto(photo: TrackingPhoto): Promise<void> {
  const dataUrl = await loadTrackingPhoto(photo.mediaId);
  const res = await apiRequest<{ config: SiteConfig }>('/api/config');
  const scriptUrl = validateDriveScriptUrl(String(res.config?.driveScriptUrl || ''));
  if (!scriptUrl) {
    throw new Error('Google Drive no está vinculado en Configuración, así que la foto no se puede archivar.');
  }
  const commaIndex = dataUrl.indexOf(',');
  const header = dataUrl.slice(5, commaIndex);
  const mimeType = header.split(';')[0] || 'image/webp';
  const base64Data = dataUrl.slice(commaIndex + 1);
  const patient = cleanForFileName(photo.patientName) || 'Paciente';
  const condition = cleanForFileName(photo.conditionName) || 'Tratamiento';
  const filename = `VESO ${patient} - ${condition} - ${photoFileStamp(photo)}.webp`;

  const result = await callAppsScript(scriptUrl, {
    action: 'upload_file',
    target: 'multimedia_fotos',
    filename,
    mimeType,
    base64Data,
  });
  if (!result?.ok) {
    throw new Error(result?.error || 'No se pudo archivar la foto en Google Drive.');
  }

  // Ya está en Drive: se puede quitar de la app.
  await deleteDoc(doc(firestoreDb, 'treatmentMedia', photo.mediaId));
  dataUrlCache.delete(photo.mediaId);
  await updateDoc(doc(firestoreDb, 'treatmentLogs', photo.logId), { photoMediaId: '' });
}
