// Búsqueda de pacientes para regalar Gift Cards.
// El listado de /api/users está cerrado a gerencia (reglas de Firestore), así que un
// paciente no podía encontrar a otro. Esta ruta corre en el servidor con el Admin SDK,
// exige sesión real y devuelve solo id, usuario y nombre.

import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, getApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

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

function getServices(): { db: Firestore; auth: Auth } {
  // La app vive en una base de Firestore con nombre propio (firestoreDatabaseId), no en
  // "(default)". Si se abre el Firestore sin ese id, el Admin SDK consulta una base que no
  // existe en el proyecto y Firestore responde 5 NOT_FOUND (la búsqueda de pacientes daba 500).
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
  return { db: cachedDb, auth: cachedAuth };
}

// Caché corta del listado de pacientes. La búsqueda es por coincidencia parcial
// (nombre o usuario) y Firestore no puede resolverla con un índice: hoy se trae
// el listado y se filtra en memoria. El flujo de regalar una Gift Card dispara
// unas tres búsquedas seguidas, así que con esta caché esas tres cuestan una
// sola lectura del listado en vez de tres.
const PATIENT_CACHE_TTL_MS = 120_000;
const PATIENT_INDEX_LIMIT = 400;

interface PatientIndexRow {
  id: string;
  username: string;
  fullName: string;
  normalizedName: string;
  normalizedUsername: string;
}

let patientIndexCache: { loadedAt: number; rows: PatientIndexRow[] } | null = null;

function normalize(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}


async function loadPatientIndex(db: Firestore): Promise<PatientIndexRow[]> {
  if (patientIndexCache && Date.now() - patientIndexCache.loadedAt < PATIENT_CACHE_TTL_MS) {
    return patientIndexCache.rows;
  }
  const snap = await db.collection('users').where('role', '==', 'paciente').limit(PATIENT_INDEX_LIMIT).get();
  const rows = snap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((u) => !u.deletedAt && u.isActive !== false)
    .map((u) => ({
      id: String(u.id || ''),
      username: String(u.username || ''),
      fullName: String(u.fullName || ''),
      normalizedName: normalize(String(u.fullName || '')),
      normalizedUsername: normalize(String(u.username || '')),
    }));
  patientIndexCache = { loadedAt: Date.now(), rows };
  return rows;
}

export function registerPatientSearchRoutes(
  app: Express,
  applyRateLimit: (req: Request, res: Response, key: string, max: number, windowMs: number) => boolean
): void {
  app.get('/api/patient-search', async (req: Request, res: Response) => {
    if (!applyRateLimit(req, res, 'patient-search', 60, 60_000)) return;
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Debes iniciar sesión para buscar pacientes.' });
      return;
    }
    const q = normalize(String(req.query.q || ''));
    if (q.length < 2) {
      res.json({ data: [] });
      return;
    }
    try {
      const { db, auth } = getServices();
      const decoded = await auth.verifyIdToken(authHeader.slice('Bearer '.length).trim());
      const data = (await loadPatientIndex(db))
        .filter((u) => u.id !== decoded.uid)
        .filter((u) => u.normalizedName.includes(q) || u.normalizedUsername.includes(q))
        .slice(0, 10)
        .map((u) => ({ id: u.id, username: u.username, fullName: u.fullName }));
      res.json({ data });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'No se pudo buscar pacientes.',
      });
    }
  });
}
