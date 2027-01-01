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
import { firebaseAuth, firestoreDb } from './firebase';
import { apiRequest, uploadMediaFile } from './api';
import { callAppsScript, validateDriveScriptUrl } from './vesoDriveClient';
import type { SiteConfig, TreatmentPhotoPair, TreatmentPhotoSlot, TreatmentProgressEntry } from './types';

export const MAX_TRACKING_PHOTOS = 5;

export interface TrackingPhoto {
  /** Clave única para React y para las etiquetas. */
  key: string;
  mediaId: string;
  /** Registro de seguimiento al que pertenece (null si viene del sistema anterior). */
  logId: string | null;
  conditionName: string;
  /** Especialidad del avance (punto 25). */
  specialty?: string;
  patientName: string;
  date: string;
  score: number;
  /** 'app' = foto guardada por la app; 'servidor' = foto del sistema anterior (Cloud Run). */
  source: 'app' | 'servidor';
  legacy?: { pairId: string; slot: TreatmentPhotoSlot };
}

/** Fotos de avance (no logros, no etiquetas, no feedback), de la más vieja a la más nueva. */
export function buildTrackingPhotos(logs: TreatmentProgressEntry[]): TrackingPhoto[] {
  return logs
    .filter((log) => {
      if (!log.photoMediaId) return false;
      return !log.kind || log.kind === 'avance';
    })
    .map((log) => ({
      key: `log:${log.id}`,
      mediaId: String(log.photoMediaId),
      logId: log.id,
      conditionName: String(log.conditionName || 'Sin tratamiento'),
      specialty: String(log.specialty || ''),
      patientName: String(log.patientName || ''),
      date: String(log.recordedAt || ''),
      score: Number(log.score || 0),
      source: 'app' as const,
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

async function sessionToken(force = false): Promise<string> {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error('Debes iniciar sesión.');
  return user.getIdToken(force);
}

/**
 * Fotos del sistema anterior (Cloud Run, colección treatmentPhotoPairs).
 * Se piden con el token de la sesión; si el primero falla por token vencido se
 * reintenta con uno renovado. Si el servidor viejo no responde, devuelve vacío:
 * la pantalla sigue funcionando con las fotos nuevas.
 */
export async function fetchLegacyPairs(patientUserId: string): Promise<TreatmentPhotoPair[]> {
  if (!patientUserId) return [];
  const url = `/api/treatment-photos/pairs?patientUserId=${encodeURIComponent(patientUserId)}`;
  try {
    let res = await fetch(url, { headers: { Authorization: `Bearer ${await sessionToken(false)}` } });
    if (res.status === 401) {
      res = await fetch(url, { headers: { Authorization: `Bearer ${await sessionToken(true)}` } });
    }
    if (!res.ok) return [];
    const payload = (await res.json().catch(() => ({}))) as { data?: TreatmentPhotoPair[] };
    return Array.isArray(payload?.data) ? payload.data : [];
  } catch {
    return [];
  }
}

/** Junta las fotos de los registros con las del sistema anterior, sin repetir mediaId. */
export function mergeTrackingPhotos(
  logs: TreatmentProgressEntry[],
  legacyPairs: TreatmentPhotoPair[]
): TrackingPhoto[] {
  // Dónde vive cada foto del sistema anterior: mediaId -> par + ranura.
  const legacyByMediaId = new Map<string, { pairId: string; slot: TreatmentPhotoSlot }>();
  for (const pair of legacyPairs) {
    const slots: TreatmentPhotoSlot[] = ['before', 'after'];
    for (const slot of slots) {
      const ref = slot === 'before' ? pair.before : pair.after;
      if (ref?.mediaId) legacyByMediaId.set(ref.mediaId, { pairId: pair.id, slot });
    }
  }

  // Un registro puede apuntar a una foto del sistema anterior: en ese caso se le
  // pega la ubicación vieja para poder mostrarla.
  const photos = buildTrackingPhotos(logs).map((photo) => {
    const legacy = legacyByMediaId.get(photo.mediaId);
    return legacy ? { ...photo, source: 'servidor' as const, legacy } : photo;
  });

  const known = new Set(photos.map((p) => p.mediaId));
  for (const [mediaId, legacy] of legacyByMediaId) {
    if (known.has(mediaId)) continue;
    known.add(mediaId);
    const pair = legacyPairs.find((p) => p.id === legacy.pairId);
    const ref = legacy.slot === 'before' ? pair?.before : pair?.after;
    photos.push({
      key: `legacy:${legacy.pairId}:${legacy.slot}`,
      mediaId,
      logId: null,
      conditionName: String(pair?.conditionName || 'Sin tratamiento'),
      patientName: '',
      date: String(ref?.uploadedAt || pair?.updatedAt || ''),
      score: 0,
      source: 'servidor',
      legacy,
    });
  }
  return photos.sort((a, b) => a.date.localeCompare(b.date));
}

/** Igual que mergeTrackingPhotos pero ya agrupado por tratamiento. */
export function groupPhotos(photos: TrackingPhoto[]): Map<string, TrackingPhoto[]> {
  const groups = new Map<string, TrackingPhoto[]>();
  for (const photo of photos) {
    // Punto 25: las fotos se agrupan por especialidad y condición.
    const key = photo.specialty
      ? `${photo.specialty} · ${photo.conditionName}`
      : photo.conditionName;
    const list = groups.get(key) || [];
    list.push(photo);
    groups.set(key, list);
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

const legacyBlobCache = new Map<string, string>();

async function loadLegacyPhoto(
  pairId: string,
  slot: TreatmentPhotoSlot,
  mediaId: string
): Promise<string> {
  const cacheKey = `${pairId}:${slot}:${mediaId}`;
  const cached = legacyBlobCache.get(cacheKey);
  if (cached) return cached;
  const url = `/api/treatment-photos/${encodeURIComponent(pairId)}/${slot}?v=${encodeURIComponent(mediaId)}`;
  let res = await fetch(url, { headers: { Authorization: `Bearer ${await sessionToken(false)}` } });
  if (res.status === 401) {
    res = await fetch(url, { headers: { Authorization: `Bearer ${await sessionToken(true)}` } });
  }
  if (!res.ok) throw new Error('La foto ya no está disponible.');
  const objectUrl = URL.createObjectURL(await res.blob());
  legacyBlobCache.set(cacheKey, objectUrl);
  return objectUrl;
}

/** Devuelve la imagen de una foto, venga de la app o del sistema anterior. */
export async function loadPhotoUrl(photo: TrackingPhoto): Promise<string> {
  try {
    return await loadTrackingPhoto(photo.mediaId);
  } catch (err) {
    if (photo.legacy) {
      return loadLegacyPhoto(photo.legacy.pairId, photo.legacy.slot, photo.mediaId);
    }
    throw err;
  }
}

/**
 * Punto 25: guarda la especialidad en el registro recién creado.
 * Se hace con una actualización aparte porque el alta del registro la descarta.
 */
export async function attachSpecialtyToLog(logId: string, specialty: string): Promise<void> {
  if (!logId || !specialty) return;
  try {
    await updateDoc(doc(firestoreDb, 'treatmentLogs', logId), { specialty });
  } catch {
    // Si la base no lo permite, el avance queda sin especialidad y no se rompe nada.
  }
}

/**
 * Borra una foto de la app (punto 24: solo Admin y Gerente, con confirmación).
 * El registro de avance se conserva sin foto.
 */
export async function deleteTrackingPhoto(photo: TrackingPhoto): Promise<void> {
  if (photo.source !== 'app' || !photo.logId) {
    throw new Error('Esta foto pertenece al sistema anterior y no se puede eliminar desde aquí.');
  }
  await deleteDoc(doc(firestoreDb, 'treatmentMedia', photo.mediaId));
  dataUrlCache.delete(photo.mediaId);
  await updateDoc(doc(firestoreDb, 'treatmentLogs', String(photo.logId)), { photoMediaId: '' });
}

/**
 * Archiva una foto antigua en Google Drive (carpeta de fotos) y, solo si el archivo
 * se creó, la borra de la app. El registro de avance se conserva sin foto.
 */
export async function archiveTrackingPhoto(photo: TrackingPhoto): Promise<void> {
  if (photo.source !== 'app' || !photo.logId) {
    throw new Error('Esta foto pertenece al sistema anterior y no se puede archivar desde aquí.');
  }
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
  await updateDoc(doc(firestoreDb, 'treatmentLogs', String(photo.logId)), { photoMediaId: '' });
}
