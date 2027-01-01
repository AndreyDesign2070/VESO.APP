import { handleVesoApiRequest, exportCsvFromFirestore } from './vesoFirebaseBackend';
import { firebaseAuth } from './firebase';

// Cliente de datos conectado directamente a Firebase Firestore, Auth y backend seguro

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface FetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  useETag?: boolean;
}

export async function apiRequest<T>(url: string, options: FetchOptions = {}): Promise<T> {
  if (url.startsWith('/api/password-reset/') || url === '/api/drive/proxy' || url.startsWith('/api/patient-search')) {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && options.body) {
      headers.set('Content-Type', 'application/json');
    }
    headers.set('X-Requested-With', 'VESO-App');
    const fbUser = firebaseAuth.currentUser;
    if (fbUser) {
      const idToken = await fbUser.getIdToken().catch(() => '');
      if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    if (!res.ok) {
      throw new ApiError(
        typeof parsed.error === 'string'
          ? parsed.error
          : 'No se pudo completar la solicitud de contraseña.',
        res.status
      );
    }
    return parsed as T;
  }

  try {
    return await handleVesoApiRequest<T>(url, options);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const message = err instanceof Error ? err.message : 'No se pudo completar la operación.';
    throw new ApiError(message, 400);
  }
}

export function clearETagCache(_prefix?: string): void {
  // En modo Firebase Firestore la sincronización es directa y en tiempo real
}

// Compresión de imágenes a WebP optimizada para celular y límites seguros
export async function compressImageToWebP(
  file: File,
  maxDimension = 1080,
  quality = 0.8
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona una imagen válida (JPG, PNG o WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('La imagen supera el máximo de 15 MB antes de comprimir.');
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la imagen.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const webp = canvas.toDataURL('image/webp', quality);
  const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, width, height };
}

export async function compressImageToBudget(
  file: File,
  maxDimension = 1080,
  initialQuality = 0.82,
  maxDataUrlChars = 380000
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona una imagen válida (JPG, PNG o WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('La imagen supera el máximo de 15 MB antes de comprimir.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const dimSteps = [maxDimension, Math.round(maxDimension * 0.82), Math.round(maxDimension * 0.66), 540, 420, 320];
    const qualitySteps = [initialQuality, 0.72, 0.62, 0.52, 0.42];
    let bestResult: { dataUrl: string; width: number; height: number } | null = null;

    for (const targetDim of dimSteps) {
      const clampedDim = Math.max(240, Math.min(maxDimension, targetDim));
      const scale = Math.min(1, clampedDim / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo procesar la imagen.');
      ctx.drawImage(bitmap, 0, 0, width, height);

      for (const q of qualitySteps) {
        const webp = canvas.toDataURL('image/webp', q);
        const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', q);
        bestResult = { dataUrl, width, height };
        if (dataUrl.length <= maxDataUrlChars) {
          return bestResult;
        }
      }
    }
    return bestResult!;
  } finally {
    bitmap.close();
  }
}

export async function uploadMediaFile(
  file: File,
  purpose:
    | 'profile'
    | 'progress'
    | 'card'
    | 'giftcard'
    | 'logo'
    | 'qr'
    | 'splash'
    | 'icon'
    | 'event'
    | 'multimedia_foto'
    | 'multimedia_video'
    | 'multimedia_documento'
    | 'galeria',
  visibility: 'public' | 'private' = 'public',
  label?: string
): Promise<{ id: string; url: string; width: number; height: number; sizeBytes?: number }> {
  const maxDim =
    purpose === 'icon' || purpose === 'logo'
      ? 512
      : purpose === 'profile'
        ? 640
        : purpose === 'progress'
          ? 840
          : 960;
  // Keep inline WebP comfortably below the 450 KB backend threshold so Drive thumbnails never break rendering.
  const budget = purpose === 'icon' || purpose === 'logo' ? 180000 : 380000;
  const { dataUrl, width, height } = await compressImageToBudget(file, maxDim, 0.8, budget);
  const res = await apiRequest<{ id: string; url: string; sizeBytes?: number }>('/api/media', {
    method: 'POST',
    body: JSON.stringify({
      dataUrl,
      filename: file.name,
      purpose,
      visibility,
      ...(label ? { label } : {}),
    }),
  });
  return { ...res, width, height };
}

export async function downloadAuthenticatedCsv(
  type: 'pacientes' | 'reservas' | 'giftcards' | 'tratamientos' | 'auditoria'
): Promise<void> {
  await exportCsvFromFirestore(type);
}
