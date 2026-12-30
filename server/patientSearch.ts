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

function normalize(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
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
      const snap = await db.collection('users').where('role', '==', 'paciente').limit(400).get();
      const data = snap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter((u) => !u.deletedAt && u.isActive !== false && String(u.id || '') !== decoded.uid)
        .filter(
          (u) => normalize(String(u.fullName || '')).includes(q) || normalize(String(u.username || '')).includes(q)
        )
        .slice(0, 10)
        .map((u) => ({
          id: String(u.id || ''),
          username: String(u.username || ''),
          fullName: String(u.fullName || ''),
        }));
      res.json({ data });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'No se pudo buscar pacientes.',
      });
    }
  });
}
