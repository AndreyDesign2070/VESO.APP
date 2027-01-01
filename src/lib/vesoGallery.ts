// Punto 30: Galeria VESO de fotos "antes y despues".
// Las imagenes se guardan como media publica (publicMedia) y la galeria solo guarda
// la referencia, para que el documento de configuracion no crezca de mas.
import { doc, getDoc } from 'firebase/firestore';
import { firestoreDb } from './firebase';
import { apiRequest, uploadMediaFile } from './api';
import type { GalleryItem } from './types';

const PUBLIC_MEDIA_PREFIX = 'veso-media://public/';

/** Convierte una referencia de media en una URL que el navegador pueda mostrar. */
export async function resolveGalleryMedia(ref: string | undefined | null): Promise<string> {
  const value = String(ref || '').trim();
  if (!value) return '';
  if (!value.startsWith(PUBLIC_MEDIA_PREFIX)) return value;
  const id = value.slice(PUBLIC_MEDIA_PREFIX.length);
  if (!id) return '';
  try {
    const snap = await getDoc(doc(firestoreDb, 'publicMedia', id));
    return snap.exists() ? String(snap.data().dataUrl || '') : '';
  } catch {
    return '';
  }
}

/** Sube una foto de la galeria y devuelve su referencia interna. */
export async function uploadGalleryPhoto(file: File): Promise<string> {
  const res = await uploadMediaFile(file, 'galeria', 'public', 'galeria');
  return `${PUBLIC_MEDIA_PREFIX}${res.id}`;
}

/** Guarda la lista completa de la galeria en la configuracion del sitio. */
export async function saveGallery(items: GalleryItem[]): Promise<void> {
  await apiRequest('/api/config', {
    method: 'PUT',
    body: JSON.stringify({ gallery: items.slice(0, 60) }),
  });
}

/** Crea el registro de una foto publicada (antes y despues). */
export function buildGalleryItem(input: {
  title: string;
  service: string;
  note?: string;
  beforeUrl: string;
  afterUrl: string;
  userId?: string;
  userName?: string;
}): GalleryItem {
  const rand = Math.random().toString(36).slice(2, 8);
  return {
    id: `gal_${Date.now().toString(36)}${rand}`,
    title: input.title.trim().slice(0, 120),
    service: input.service.trim().slice(0, 80),
    note: (input.note || '').trim().slice(0, 240),
    beforeUrl: input.beforeUrl,
    afterUrl: input.afterUrl,
    createdAt: new Date().toISOString(),
    createdByUserId: input.userId,
    createdByName: input.userName,
  };
}
