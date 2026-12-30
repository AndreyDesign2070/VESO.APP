// Fotos de seguimiento de tratamiento: antes / después por tratamiento.
//
// Regla del cliente: cada tratamiento guarda como máximo DOS fotos.
// Al subir una nueva, la "después" anterior pasa a ser la "antes" y la "antes"
// vieja se borra. El historial se conserva porque cada tratamiento (condición)
// tiene su propio par.
//
// Las fotos viven en Cloud Storage (bucket de Firebase del proyecto), NUNCA en
// Firestore: un documento de Firestore con una foto en base64 cuesta cientos de
// unidades de escritura y cientos de KB. Firestore solo guarda las referencias.
//
// El bucket es privado: las imágenes se leen por esta misma ruta con el token de
// sesión del paciente o del personal, no con enlaces públicos.

import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { initializeApp, getApps, getApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

const PAIRS_COLLECTION = 'treatmentPhotoPairs';
const OBJECT_PREFIX = 'treatment-photos';
const MAX_PHOTO_BYTES = 220 * 1024; // margen sobre los 120 KB que produce la app
const OPERATIONAL_ROLES = ['superadmin', 'admin', 'gerente', 'empleado'];

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

function readConfig(): FirebaseAppletConfig {
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as FirebaseAppletConfig;
  if (!raw?.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase no está configurado correctamente en firebase-applet-config.json.');
  }
  return raw;
}

function getServices(): { db: Firestore; auth: Auth; bucketName: string } {
  const config = readConfig();
  if (!cachedApp) {
    cachedApp = getApps().length ? getApp() : initializeApp({ projectId: config.projectId });
  }
  if (!cachedDb) {
    cachedDb = config.firestoreDatabaseId
      ? getFirestore(cachedApp, config.firestoreDatabaseId)
      : getFirestore(cachedApp);
  }
  if (!cachedAuth) cachedAuth = getAuth(cachedApp);
  const bucketName = config.storageBucket || `${config.projectId}.firebasestorage.app`;
  return { db: cachedDb, auth: cachedAuth, bucketName };
}

function normalizeCondition(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** Id estable del par: paciente + condición normalizada. */
function pairId(patientUserId: string, conditionKey: string): string {
  const safe =
    conditionKey
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'general';
  return `${patientUserId}__${safe}`;
}

interface PhotoRef {
  mediaId: string;
  uploadedAt: string;
  sizeBytes: number;
}

interface PhotoPair {
  id: string;
  patientUserId: string;
  conditionKey: string;
  conditionName: string;
  before: PhotoRef | null;
  after: PhotoRef | null;
  updatedAt: string;
}

interface PublicPair {
  id: string;
  patientUserId: string;
  conditionKey: string;
  conditionName: string;
  before: PhotoRef | null;
  after: PhotoRef | null;
  updatedAt: string;
}

function pickPhoto(value: unknown): PhotoRef | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!v.mediaId) return null;
  return {
    mediaId: String(v.mediaId),
    uploadedAt: String(v.uploadedAt || ''),
    sizeBytes: Number(v.sizeBytes || 0),
  };
}

function publicPair(raw: Record<string, unknown>): PublicPair {
  const pick = pickPhoto;
  return {
    id: String(raw.id || ''),
    patientUserId: String(raw.patientUserId || ''),
    conditionKey: String(raw.conditionKey || ''),
    conditionName: String(raw.conditionName || ''),
    before: pick(raw.before),
    after: pick(raw.after),
    updatedAt: String(raw.updatedAt || ''),
  };
}

async function requireUser(
  req: Request,
  res: Response
): Promise<{ uid: string; role: string } | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Debes iniciar sesión para ver o subir fotos.' });
    return null;
  }
  try {
    const { db, auth } = getServices();
    const decoded = await auth.verifyIdToken(authHeader.slice('Bearer '.length).trim());
    const snap = await db.collection('users').doc(decoded.uid).get();
    const role = String((snap.exists && snap.get('role')) || 'paciente');
    return { uid: decoded.uid, role };
  } catch {
    res.status(401).json({ error: 'Tu sesión expiró. Vuelve a iniciar sesión.' });
    return null;
  }
}

export function registerTreatmentPhotoRoutes(
  app: Express,
  applyRateLimit: (req: Request, res: Response, key: string, max: number, windowMs: number) => boolean
): void {
  // ---- Listado de pares antes/después de un paciente ----
  app.get('/api/treatment-photos/pairs', async (req: Request, res: Response) => {
    if (!applyRateLimit(req, res, 'treatment-photos-pairs', 60, 60_000)) return;
    const me = await requireUser(req, res);
    if (!me) return;
    const requested = String(req.query.patientUserId || '').trim();
    const isStaff = OPERATIONAL_ROLES.includes(me.role);
    const patientUserId = requested || me.uid;
    if (!isStaff && patientUserId !== me.uid) {
      res.status(403).json({ error: 'Solo puedes ver tus propias fotos.' });
      return;
    }
    try {
      const { db } = getServices();
      const snap = await db
        .collection(PAIRS_COLLECTION)
        .where('patientUserId', '==', patientUserId)
        .limit(30)
        .get();
      const data = snap.docs
        .map((d) => publicPair(d.data() as Record<string, unknown>))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      res.json({ data });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'No se pudieron cargar las fotos.',
      });
    }
  });

  // ---- Subir (o rotar) la foto de una sesión ----
  app.post('/api/treatment-photos', async (req: Request, res: Response) => {
    if (!applyRateLimit(req, res, 'treatment-photos-upload', 20, 60_000)) return;
    const me = await requireUser(req, res);
    if (!me) return;
    const isStaff = OPERATIONAL_ROLES.includes(me.role);
    const body = (req.body || {}) as Record<string, unknown>;
    const requestedPatient = String(body.patientUserId || '').trim();
    const patientUserId = isStaff ? requestedPatient || me.uid : me.uid;
    if (isStaff && !requestedPatient) {
      res.status(400).json({ error: 'Selecciona el paciente de la foto.' });
      return;
    }
    const conditionName = String(body.conditionName || '').trim();
    const conditionKey = normalizeCondition(conditionName);
    if (conditionKey.length < 2) {
      res.status(400).json({ error: 'Escribe el tratamiento de la foto.' });
      return;
    }
    const dataUrl = String(body.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'La foto no llegó en un formato válido.' });
      return;
    }
    const mimeType = match[1] === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_PHOTO_BYTES) {
      res.status(400).json({ error: 'La foto debe pesar menos de 220 KB.' });
      return;
    }

    const mediaId = `tph_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const uploadedAt = new Date().toISOString();
    const objectPath = `${OBJECT_PREFIX}/${patientUserId}/${mediaId}.webp`;

    try {
      const { db, bucketName } = getServices();
      const bucket = getStorage(cachedApp!).bucket(bucketName);
      await bucket.file(objectPath).save(buffer, {
        resumable: false,
        contentType: mimeType,
        metadata: { cacheControl: 'private, max-age=86400' },
      });

      const docId = pairId(patientUserId, conditionKey);
      const ref = db.collection(PAIRS_COLLECTION).doc(docId);

      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const prev = (snap.exists ? snap.data() : {}) as Record<string, unknown>;
        const previous = publicPair({ ...prev, id: docId });
        // La "después" anterior pasa a ser la "antes"; la "antes" vieja se descarta.
        const nextPair: PhotoPair = {
          id: docId,
          patientUserId,
          conditionKey,
          conditionName,
          before: previous.after,
          after: { mediaId, uploadedAt, sizeBytes: buffer.byteLength },
          updatedAt: uploadedAt,
        };
        tx.set(ref, nextPair as unknown as Record<string, unknown>);
        return { pair: nextPair, oldBefore: previous.before };
      });

      if (result.oldBefore && result.oldBefore.mediaId) {
        const oldPath = `${OBJECT_PREFIX}/${patientUserId}/${result.oldBefore.mediaId}.webp`;
        await bucket.file(oldPath).delete({ ignoreNotFound: true }).catch(() => undefined);
      }

      res.json({ pair: publicPair(result.pair as unknown as Record<string, unknown>) });
    } catch (err) {
      console.error('[treatment-photos] no se pudo guardar la foto:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'No se pudo guardar la foto. Intenta de nuevo.' });
    }
  });

  // ---- Imagen (antes o después) del par ----
  app.get('/api/treatment-photos/:pairId/:slot', async (req: Request, res: Response) => {
    if (!applyRateLimit(req, res, 'treatment-photos-file', 120, 60_000)) return;
    const me = await requireUser(req, res);
    if (!me) return;
    const slot = req.params.slot === 'before' ? 'before' : 'after';
    try {
      const { db, bucketName } = getServices();
      const snap = await db.collection(PAIRS_COLLECTION).doc(req.params.pairId).get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Foto no encontrada.' });
        return;
      }
      const pair = publicPair(snap.data() as Record<string, unknown>);
      const owner = String(pair.patientUserId || '');
      if (owner !== me.uid && !OPERATIONAL_ROLES.includes(me.role)) {
        res.status(403).json({ error: 'No tienes acceso a esta foto.' });
        return;
      }
      const photo = (pair[slot] as PhotoRef | null) || null;
      if (!photo) {
        res.status(404).json({ error: 'Ese tratamiento todavía no tiene esa foto.' });
        return;
      }
      const bucket = getStorage(cachedApp!).bucket(bucketName);
      const [buffer] = await bucket.file(`${OBJECT_PREFIX}/${owner}/${photo.mediaId}.webp`).download();
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo abrir la foto.';
      const notFound = /No such object|404/i.test(message);
      res.status(notFound ? 404 : 500).json({ error: 'No se pudo abrir la foto.' });
    }
  });
}
