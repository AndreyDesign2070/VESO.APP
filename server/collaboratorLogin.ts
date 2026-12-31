// Login del colaborador aliado para la pantalla /escaner.
//
// Regla del negocio (Andrey, 31 dic 2026): el colaborador abre la pantalla, escribe la
// clave que VESO le da, y si es correcta se abre el escáner. No tiene usuario, ni cuenta
// de Firebase, ni registro. Si la clave es incorrecta, no se abre nada.
//
// Por qué vive en el servidor y no en el navegador:
// 1. La clave de cada aliado se guarda en la colección privada `collaboratorSecrets`, que
//    las reglas de Firestore cierran a todo el mundo menos a gerencia. El navegador no
//    puede leerla, así que no puede compararla.
// 2. Para que el escáner funcione hacen falta permisos de Firestore, y esos permisos
//    cuelgan de una sesión real de Firebase. El servidor la entrega sin crearle una
//    cuenta visible al colaborador.
//
// BORRADOR: escrito el 31 dic 2026, sin probar todavía. No publicar sin pasar la lista de
// comprobación (clave buena abre, clave mala no abre, límite de intentos, sesión de staff
// intacta, canje mueve puntos una sola vez).

import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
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

// ---- Límite de intentos -------------------------------------------------------
// 10 intentos por minuto por IP. Es memoria del proceso: en Cloud Run cada instancia
// lleva su cuenta, así que el límite real es 10 por minuto por instancia. Sirve para
// frenar el tanteo automático, que es el riesgo real de una clave compartida.
const ATTEMPT_WINDOW_MS = 60_000;
const ATTEMPT_MAX = 10;
const attempts = new Map<string, { count: number; resetAt: number }>();

function tooManyAttempts(ip: string): boolean {
  const now = Date.now();
  const row = attempts.get(ip);
  if (!row || row.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
    return false;
  }
  row.count += 1;
  return row.count > ATTEMPT_MAX;
}

function cleanExpiredAttempts(): void {
  const now = Date.now();
  for (const [ip, row] of attempts) {
    if (row.resetAt <= now) attempts.delete(ip);
  }
}

// ---- Comparación sin filtrar tiempos -----------------------------------------
function codeMatches(entered: string, stored: string): boolean {
  const a = crypto.createHash('sha256').update(entered.trim().toUpperCase()).digest();
  const b = crypto.createHash('sha256').update(String(stored || '').trim().toUpperCase()).digest();
  return crypto.timingSafeEqual(a, b);
}

interface SecretRow {
  collaboratorId: string;
  accessCode: string;
}

interface CollaboratorRow {
  id: string;
  name: string;
  category?: string;
  logoUrl?: string;
  isActive?: boolean;
  deletedAt?: string | null;
  defaultPoints?: number;
}

function collaboratorUid(collaboratorId: string): string {
  // Uid estable y reconocible. No es una cuenta que el colaborador use: es la identidad
  // interna con la que Firestore le permite escanear.
  return `collab_${collaboratorId}`;
}

export function registerCollaboratorLogin(app: Express): void {
  app.post('/api/auth/collaborator-login', async (req: Request, res: Response) => {
    const ip = String(
      req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'desconocida'
    )
      .split(',')[0]
      .trim();

    if (tooManyAttempts(ip)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto y vuelve a probar.' });
      return;
    }
    if (attempts.size > 500) cleanExpiredAttempts();

    const entered = String((req.body?.password ?? '') as string).trim();
    const wantedId = String((req.body?.collaboratorId ?? '') as string).trim();
    if (!entered) {
      res.status(400).json({ error: 'Ingresa tu clave de colaborador asignada.' });
      return;
    }

    try {
      const { db, auth } = getServices();

      // 1. Buscar la clave. Si el enlace trae el aliado, se lee solo ese documento;
      //    si no, se comparan las claves cargadas (tope 200 para no barrer la colección).
      let matched: SecretRow | null = null;
      if (wantedId) {
        const snap = await db.collection('collaboratorSecrets').doc(wantedId).get();
        if (snap.exists) {
          const row = snap.data() as SecretRow;
          if (row?.accessCode && codeMatches(entered, row.accessCode)) matched = row;
        }
      } else {
        const snap = await db.collection('collaboratorSecrets').limit(200).get();
        for (const doc of snap.docs) {
          const row = doc.data() as SecretRow;
          if (row?.accessCode && codeMatches(entered, row.accessCode)) {
            matched = { ...row, collaboratorId: row.collaboratorId || doc.id };
            break;
          }
        }
      }

      if (!matched) {
        res.status(401).json({ error: 'Clave de colaborador no válida.' });
        return;
      }

      // 2. El aliado tiene que existir y estar activo. Si lo dieron de baja, la clave no sirve.
      const partnerSnap = await db.collection('collaborators').doc(matched.collaboratorId).get();
      if (!partnerSnap.exists) {
        res.status(401).json({ error: 'Clave de colaborador no válida.' });
        return;
      }
      const partner = partnerSnap.data() as CollaboratorRow;
      if (partner?.deletedAt || partner?.isActive === false) {
        res.status(401).json({ error: 'Clave de colaborador no válida.' });
        return;
      }

      // 3. Identidad interna del colaborador. Se crea la primera vez y no se toca después.
      const uid = collaboratorUid(matched.collaboratorId);
      const syntheticEmail = `${uid.toLowerCase()}@usuarios.vesointegral.app`;
      let needsEmail = false;
      try {
        const existingUser = await auth.getUser(uid);
        needsEmail = !existingUser.email;
      } catch {
        await auth.createUser({
          uid,
          email: syntheticEmail,
          emailVerified: false,
          displayName: partner.name || 'Colaborador',
        });
      }
      if (needsEmail) {
        await auth.updateUser(uid, { email: syntheticEmail, emailVerified: false }).catch(() => undefined);
      }
      await auth.setCustomUserClaims(uid, {
        role: 'colaborador',
        collaboratorId: matched.collaboratorId,
      });

      // 4. Su ficha en la colección de usuarios. Es la que leen las reglas para saber que
      //    puede escanear. Nunca se pisa una ficha que ya exista con otro rol: si el uid
      //    chocara con una persona real, no se toca y se corta.
      const profileRef = db.collection('users').doc(uid);
      const profileSnap = await profileRef.get();
      const now = new Date().toISOString();
      if (!profileSnap.exists) {
        await profileRef.set({
          id: uid,
          username: `ALIADO_${matched.collaboratorId}`,
          fullName: partner.name || 'Colaborador',
          email: '',
          phone: '',
          role: 'colaborador',
          collaboratorId: matched.collaboratorId,
          isActive: true,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
          avatarUrl: partner.logoUrl || null,
          driveFolderId: null,
          points: 0,
          isVip: false,
          vipSince: null,
          vipExpiresAt: null,
          isMinor: false,
          guardianName: null,
          guardianConsent: false,
          acceptedPolicies: true,
          acceptedDataHandling: true,
          diseases: [],
          formResponses: {},
        });
      } else {
        const existing = profileSnap.data() as { role?: string; collaboratorId?: string };
        if (existing?.role !== 'colaborador' || existing?.collaboratorId !== matched.collaboratorId) {
          res.status(409).json({ error: 'Esa identidad ya está en uso. Avisa a VESO.' });
          return;
        }
        await profileRef.set({ isActive: true, updatedAt: now }, { merge: true });
      }

      // 5. Token de sesión. El navegador lo canjea y queda con permisos de colaborador:
      //    leer tarjetas por código y mover puntos, nada más.
      // Camino principal: token propio. Si el entorno no deja firmarlo (permiso de firma
      // en la nube), se usa el plan B: se le pone a esa identidad una contraseña aleatoria
      // nueva en cada entrada y el navegador entra con ella. El colaborador nunca la ve y
      // la anterior deja de servir, así que una filtrada no aguanta.
      let token: string | null = null;
      let fallback: { email: string; password: string } | null = null;
      try {
        token = await auth.createCustomToken(uid, {
          role: 'colaborador',
          collaboratorId: matched.collaboratorId,
        });
      } catch (signErr) {
        const rotatingPassword = crypto.randomBytes(24).toString('base64url');
        await auth.updateUser(uid, { password: rotatingPassword });
        fallback = { email: syntheticEmail, password: rotatingPassword };
        console.warn(
          '[collaborator-login] sin firma de token, se usa contraseña rotativa:',
          signErr instanceof Error ? signErr.message : String(signErr)
        );
      }

      res.json({
        token,
        ...(fallback ? { email: fallback.email, password: fallback.password } : {}),
        user: {
          id: uid,
          username: `ALIADO_${matched.collaboratorId}`,
          fullName: partner.name || 'Colaborador',
          role: 'colaborador',
          collaboratorId: matched.collaboratorId,
          avatarUrl: partner.logoUrl || null,
          isActive: true,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo validar la clave.';
      // Nunca se registra la clave que se escribió.
      console.error('[collaborator-login]', message);
      res.status(500).json({ error: 'No se pudo validar la clave. Intenta de nuevo.' });
    }
  });
}
