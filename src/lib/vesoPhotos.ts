// Fotos de seguimiento (antes / después por tratamiento).
//
// La foto se comprime en el teléfono a WebP de 1280 px y entre 80 y 120 KB antes
// de subirla, y se guarda en Cloud Storage a través del backend. Firestore solo
// guarda la referencia (id y fecha), nunca la imagen.

import { firebaseAuth } from './firebase';
import type { TreatmentPhotoPair, TreatmentPhotoSlot } from './types';

const MAX_DIMENSION = 1280;
const MAX_BYTES = 120 * 1024;

export async function compressTreatmentPhoto(
  file: File
): Promise<{ dataUrl: string; width: number; height: number; bytes: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona una imagen válida (JPG, PNG o WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('La imagen supera el máximo de 15 MB antes de comprimir.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen.');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const toWebp = (quality: number) => {
      const webp = canvas.toDataURL('image/webp', quality);
      return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
    };
    const bytesOf = (dataUrl: string) =>
      Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

    let best = toWebp(0.9);
    for (const quality of [0.9, 0.84, 0.78, 0.72, 0.66, 0.6, 0.54, 0.48, 0.42, 0.36]) {
      const candidate = toWebp(quality);
      best = candidate;
      if (bytesOf(candidate) <= MAX_BYTES) break;
    }
    return { dataUrl: best, width, height, bytes: bytesOf(best) };
  } finally {
    bitmap.close();
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error('Debes iniciar sesión.');
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchTreatmentPhotoPairs(patientUserId?: string): Promise<TreatmentPhotoPair[]> {
  const headers = await authHeaders();
  const qs = patientUserId ? `?patientUserId=${encodeURIComponent(patientUserId)}` : '';
  const res = await fetch(`/api/treatment-photos/pairs${qs}`, { headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(
      typeof body?.error === 'string' ? body.error : 'No se pudieron cargar las fotos del tratamiento.'
    );
  }
  const data = (await res.json()) as { data?: TreatmentPhotoPair[] };
  return data.data || [];
}

export async function uploadTreatmentPhoto(
  file: File,
  conditionName: string,
  patientUserId?: string
): Promise<{ pair: TreatmentPhotoPair; width: number; height: number; bytes: number }> {
  const compressed = await compressTreatmentPhoto(file);
  const headers = await authHeaders();
  const res = await fetch('/api/treatment-photos', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conditionName,
      dataUrl: compressed.dataUrl,
      ...(patientUserId ? { patientUserId } : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(typeof body?.error === 'string' ? body.error : 'No se pudo subir la foto.');
  }
  const data = (await res.json()) as { pair: TreatmentPhotoPair };
  return { pair: data.pair, width: compressed.width, height: compressed.height, bytes: compressed.bytes };
}

const blobUrlCache = new Map<string, string>();

export async function fetchTreatmentPhotoBlobUrl(
  pairId: string,
  slot: TreatmentPhotoSlot,
  mediaId: string
): Promise<string> {
  const cacheKey = `${pairId}:${mediaId}`;
  const cached = blobUrlCache.get(cacheKey);
  if (cached) return cached;
  const headers = await authHeaders();
  const res = await fetch(
    `/api/treatment-photos/${encodeURIComponent(pairId)}/${slot}?v=${encodeURIComponent(mediaId)}`,
    { headers }
  );
  if (!res.ok) throw new Error('No se pudo abrir la foto.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(cacheKey, url);
  return url;
}

export function formatPhotoDate(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-EC', { day: '2-digit', month: 'short', year: 'numeric' });
}
