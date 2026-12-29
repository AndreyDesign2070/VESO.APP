import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { initializeApp, getApps, getApp, applicationDefault, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

type UserRole = 'superadmin' | 'admin' | 'gerente' | 'empleado' | 'colaborador' | 'paciente';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

interface FirestoreUserDoc {
  id: string;
  username: string;
  fullName: string;
  email?: string;
  phone?: string;
  role: UserRole;
  isActive?: boolean;
  deletedAt?: string | null;
  nationalId?: string;
  formResponses?: Record<string, string>;
}

let cachedConfig: FirebaseAppletConfig | null = null;
let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

function readFirebaseConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  if (!raw?.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase no está configurado correctamente en firebase-applet-config.json.');
  }
  cachedConfig = raw;
  return raw;
}

function getAdminServices(): { app: App; db: Firestore; auth: Auth; config: FirebaseAppletConfig } {
  const config = readFirebaseConfig();
  if (!cachedApp) {
    cachedApp = getApps().length ? getApp() : initializeApp({ projectId: config.projectId });
  }
  if (!cachedDb) {
    cachedDb =
      config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
        ? getFirestore(cachedApp, config.firestoreDatabaseId)
        : getFirestore(cachedApp);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  return { app: cachedApp, db: cachedDb, auth: cachedAuth, config };
}

function normalizeIdDoc(raw: string | undefined | null): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskNationalId(raw: string): string {
  const clean = normalizeIdDoc(raw);
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

function usernameToSyntheticEmail(username: string): string {
  const clean = username
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]/g, '');
  return `${clean || 'usuario'}@usuarios.vesointegral.app`;
}

// Alfabeto sin ambiguedad: sin vocales, sin 0/O y sin 1/I/L (31 simbolos).
// Se dicta y se escribe a mano sin confusiones.
const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateTemporaryPassword(): string {
  // Cryptographically random VESO-XXXX-XXXX (8 chars, 31^8 = ~8.5e11 combinations),
  // single-use + 24 h expiry.
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += TEMP_PASSWORD_ALPHABET[crypto.randomInt(0, TEMP_PASSWORD_ALPHABET.length)];
  }
  return `VESO-${code.slice(0, 4)}-${code.slice(4)}`;
}

function isProtectedSuperAdmin(user: Partial<FirestoreUserDoc>, docId?: string): boolean {
  return (
    user.role === 'superadmin' ||
    docId === 'usr_superadmin_andrey' ||
    user.id === 'usr_superadmin_andrey' ||
    String(user.username || '').trim().toUpperCase() === 'ANDREY'
  );
}

function makeDocId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

interface IdentityToolkitError extends Error {
  code?: string;
  httpStatus?: number;
}

async function callIdentityToolkit<T>(
  projectId: string,
  endpoint: string,
  payload: Record<string, unknown>
): Promise<T> {
  const cred = applicationDefault();
  const tok = await cred.getAccessToken();
  if (!tok?.access_token) {
    throw Object.assign(new Error('No se pudo obtener el token administrativo del entorno.'), {
      code: 'auth/credential-missing',
    });
  }
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/${endpoint}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tok.access_token}`,
      // Explicitly target the app's own Firebase project instead of the sandbox host project.
      'x-goog-user-project': projectId,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const errObj = (json.error && typeof json.error === 'object' ? json.error : {}) as {
      message?: string;
      status?: string;
    };
    const rawMsg = String(errObj.message || text || `HTTP ${res.status}`);
    const err = new Error(rawMsg) as IdentityToolkitError;
    err.httpStatus = res.status;
    err.code = errObj.status || (res.status === 403 ? 'PERMISSION_DENIED' : rawMsg.split(':')[0]?.trim());
    throw err;
  }
  return json as T;
}

function mapAdminError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err || '');
  const code = String((err as { code?: string | number })?.code || '');
  const tag = code ? ` (${code})` : '';
  if (/serviceUsageConsumer|serviceusage\.services\.use/i.test(msg)) {
    return {
      status: 503,
      message:
        'Falta un permiso adicional en IAM para usar Firebase Auth desde el servidor: agrega el rol "Consumidor de Service Usage" (roles/serviceusage.serviceUsageConsumer) a la cuenta de servicio del entorno y espera 1-2 minutos.',
    };
  }
  if (/Identity Toolkit API has not been used|identitytoolkit\.googleapis\.com/i.test(msg)) {
    return {
      status: 503,
      message:
        'La API Identity Toolkit no está habilitada para el proyecto de Firebase configurado. Verifica que esté activa en Google Cloud Console y vuelve a intentarlo.',
    };
  }
  if (
    code === '7' ||
    code === 'PERMISSION_DENIED' ||
    code === 'auth/insufficient-permission' ||
    /PERMISSION_DENIED|insufficient permission|Missing or insufficient|iam|roles\//i.test(msg)
  ) {
    return {
      status: 503,
      message:
        `El servidor todavía no tiene permisos suficientes en IAM del proyecto Firebase${tag}. Verifica que la cuenta de servicio tenga roles/datastore.user, roles/firebaseauth.admin y roles/serviceusage.serviceUsageConsumer y espera 1-2 minutos.`,
    };
  }
  if (/credential|application default|ENOTFOUND|ECONNREFUSED|Could not load the default/i.test(msg)) {
    return {
      status: 503,
      message:
        `Las credenciales administrativas del servidor no están disponibles en este entorno de ejecución${tag}.`,
    };
  }
  if (code === 'auth/id-token-expired' || code === 'auth/argument-error' || /id token/i.test(msg)) {
    return {
      status: 401,
      message: 'Tu sesión expiró o no es válida. Vuelve a iniciar sesión e inténtalo otra vez.',
    };
  }
  if (code === 'auth/operation-not-allowed' || /OPERATION_NOT_ALLOWED/i.test(msg)) {
    return {
      status: 400,
      message: 'El inicio de sesión con Correo y Contraseña no está habilitado en Firebase Authentication.',
    };
  }
  if (code === 'auth/email-already-exists' || /EMAIL_EXISTS/i.test(msg)) {
    return {
      status: 409,
      message: 'Ya existe otra cuenta de autenticación vinculada a ese correo/usuario.',
    };
  }
  if (code === 'auth/invalid-password' || code === 'auth/weak-password' || /WEAK_PASSWORD/i.test(msg)) {
    return {
      status: 400,
      message: 'La clave temporal no cumple la política de contraseñas configurada en Firebase Authentication.',
    };
  }
  if (code === '9' || /FAILED_PRECONDITION|requires an index/i.test(msg)) {
    return {
      status: 500,
      message: `Error de consulta en Firestore${tag}. Recarga la página e inténtalo nuevamente.`,
    };
  }
  return {
    status: 500,
    message: `Ocurrió un inconveniente al procesar la solicitud de contraseña${tag}.`,
  };
}

async function verifyStaffCaller(
  req: Request,
  allowedRoles: UserRole[]
): Promise<{ uid: string; profile: FirestoreUserDoc }> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Debes iniciar sesión para continuar.'), { statusCode: 401 });
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw Object.assign(new Error('Token de sesión ausente.'), { statusCode: 401 });
  }
  const { auth, db } = getAdminServices();
  const decoded = await auth.verifyIdToken(idToken);
  const userSnap = await db.collection('users').doc(decoded.uid).get();
  if (!userSnap.exists) {
    throw Object.assign(new Error('Perfil de usuario no encontrado.'), { statusCode: 403 });
  }
  const profile = userSnap.data() as FirestoreUserDoc;
  if (profile.isActive === false || profile.deletedAt) {
    throw Object.assign(new Error('Tu cuenta está inactiva.'), { statusCode: 403 });
  }
  if (!allowedRoles.includes(profile.role)) {
    throw Object.assign(new Error('No tienes permisos para realizar esta acción.'), { statusCode: 403 });
  }
  return { uid: decoded.uid, profile };
}

async function findUserByUsernameCaseInsensitive(
  db: Firestore,
  rawUsername: string
): Promise<{ docId: string; data: FirestoreUserDoc } | null> {
  const trimmed = rawUsername.trim();
  const upper = trimmed.toUpperCase();
  const lower = trimmed.toLowerCase();

  // Fast exact lookups first (bounded).
  for (const candidate of Array.from(new Set([trimmed, upper, lower]))) {
    if (!candidate) continue;
    const snap = await db.collection('users').where('username', '==', candidate).limit(3).get();
    for (const docSnap of snap.docs) {
      const data = docSnap.data() as FirestoreUserDoc;
      if (!data.deletedAt && data.isActive !== false) {
        return { docId: docSnap.id, data: { ...data, id: data.id || docSnap.id } };
      }
    }
  }

  // Also check exact email if user typed their email.
  if (trimmed.includes('@')) {
    const emailSnap = await db.collection('users').where('email', '==', lower).limit(3).get();
    for (const docSnap of emailSnap.docs) {
      const data = docSnap.data() as FirestoreUserDoc;
      if (!data.deletedAt && data.isActive !== false) {
        return { docId: docSnap.id, data: { ...data, id: data.id || docSnap.id } };
      }
    }
  }

  // Bounded case-insensitive scan fallback for mixed-case legacy usernames.
  const scanSnap = await db.collection('users').limit(400).get();
  for (const docSnap of scanSnap.docs) {
    const data = docSnap.data() as FirestoreUserDoc;
    if (data.deletedAt || data.isActive === false) continue;
    if (String(data.username || '').trim().toUpperCase() === upper) {
      return { docId: docSnap.id, data: { ...data, id: data.id || docSnap.id } };
    }
  }
  return null;
}

const requestSchema = z.object({
  username: z.string().trim().min(2).max(80),
  nationalId: z.string().trim().min(5).max(30),
  note: z.string().trim().max(240).optional(),
});

const approveSchema = z.object({
  requestId: z.string().trim().min(4).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  userId: z.string().trim().min(2).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  nationalId: z.string().trim().min(5).max(30),
  consentConfirmed: z.literal(true),
});

const rejectSchema = z.object({
  requestId: z.string().trim().min(4).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  reason: z.string().trim().max(240).optional(),
});

const NEUTRAL_REQUEST_MESSAGE =
  'Si los datos coinciden con una cuenta activa, registramos tu solicitud para el equipo de VESO. Escribe por WhatsApp o acércate a recepción para confirmar tu identidad y recibir tu clave temporal.';

export function registerPasswordResetRoutes(
  app: Express,
  applyRateLimit: (req: Request, res: Response, name: string, max: number, windowMs: number) => boolean
): void {
  // Status check (no secrets or metadata exposed)
  app.get('/api/password-reset/status', (_req, res) => {
    try {
      const cfg = readFirebaseConfig();
      res.json({
        enabled: true,
        projectId: cfg.projectId,
        format: 'VESO-XXXX-XXXX',
        expiryHours: 24,
      });
    } catch {
      res.status(503).json({ enabled: false });
    }
  });

  // 1. Public patient request (no sign-in required; neutral response prevents enumeration)
  app.post('/api/password-reset/request', async (req, res) => {
    if (!applyRateLimit(req, res, 'pwd_reset_req', 6, 60_000)) return;
    if (!applyRateLimit(req, res, 'pwd_reset_req_hr', 15, 60 * 60_000)) return;

    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ingresa tu usuario y tu número de cédula (mínimo 5 caracteres).' });
      return;
    }

    const suppliedId = normalizeIdDoc(parsed.data.nationalId);
    if (suppliedId.length < 5) {
      res.status(400).json({ error: 'Ingresa un número de cédula válido.' });
      return;
    }

    try {
      const { db } = getAdminServices();
      const found = await findUserByUsernameCaseInsensitive(db, parsed.data.username);

      if (found && !isProtectedSuperAdmin(found.data, found.docId)) {
        const storedId = normalizeIdDoc(found.data.nationalId || found.data.formResponses?.cedula || '');
        if (storedId && safeEqualString(storedId, suppliedId)) {
          const nowMs = Date.now();
          const now = new Date(nowMs).toISOString();
          const expiresAt = new Date(nowMs + 48 * 60 * 60 * 1000).toISOString();

          // Deduplicate repeated clicks within 10 minutes (single-field query avoids composite index requirement)
          const existingForUser = await db
            .collection('passwordResetRequests')
            .where('userId', '==', found.docId)
            .limit(20)
            .get();

          const recent = existingForUser.docs.find((d) => {
            const data = d.data();
            if (data.status !== 'pending') return false;
            const at = Date.parse(String(data.requestedAt || ''));
            return Number.isFinite(at) && nowMs - at < 10 * 60 * 1000;
          });

          if (!recent) {
            const reqId = makeDocId('pwr');
            await db.collection('passwordResetRequests').doc(reqId).set({
              id: reqId,
              userId: found.docId,
              username: found.data.username,
              fullName: found.data.fullName,
              phone: found.data.phone || '',
              role: found.data.role,
              maskedNationalId: maskNationalId(storedId),
              note: (parsed.data.note || '').slice(0, 240),
              status: 'pending',
              requestedAt: now,
              requestExpiresAt: expiresAt,
              consentConfirmed: false,
            });
          }
        }
      }

      // Always return neutral response so attackers cannot probe valid usernames or cédulas
      res.status(200).json({ ok: true, message: NEUTRAL_REQUEST_MESSAGE });
    } catch (err) {
      console.error('[VESO pwd-reset request]', err instanceof Error ? err.message : err);
      const mapped = mapAdminError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2. Staff list requests (Empleado can view to verify & escalate; Gerente/Admin/SuperAdmin can approve)
  app.get('/api/password-reset/requests', async (req, res) => {
    try {
      const { profile } = await verifyStaffCaller(req, ['superadmin', 'admin', 'gerente', 'empleado']);
      const { db } = getAdminServices();
      const snap = await db.collection('passwordResetRequests').limit(60).get();
      const items = snap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
      const canApprove = ['superadmin', 'admin', 'gerente'].includes(profile.role);
      res.json({ items, canApprove });
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode) {
        res.status(statusCode).json({ error: (err as Error).message });
        return;
      }
      console.error('[VESO pwd-reset list]', err instanceof Error ? err.message : err);
      const mapped = mapAdminError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3. Staff approve request (or direct reset from Editar paciente) -> generates VESO-XXXX-XXXX
  app.post('/api/password-reset/approve', async (req, res) => {
    if (!applyRateLimit(req, res, 'pwd_reset_approve', 15, 60_000)) return;
    const parsed = approveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Confirma el consentimiento del paciente y escribe la cédula verificada (mínimo 5 caracteres).',
      });
      return;
    }
    const { requestId, userId, nationalId } = parsed.data;
    if (!requestId && !userId) {
      res.status(400).json({ error: 'Indica la solicitud o el usuario a restablecer.' });
      return;
    }

    try {
      const { uid: actorUid, profile: actor } = await verifyStaffCaller(req, ['superadmin', 'admin', 'gerente']);
      const { db, config } = getAdminServices();

      let targetDocId = userId || '';
      let reqDocRef: FirebaseFirestore.DocumentReference | null = null;

      if (requestId) {
        reqDocRef = db.collection('passwordResetRequests').doc(requestId);
        const reqSnap = await reqDocRef.get();
        if (!reqSnap.exists) {
          res.status(404).json({ error: 'Solicitud no encontrada.' });
          return;
        }
        const reqData = reqSnap.data() as {
          userId?: string;
          status?: string;
          requestExpiresAt?: string;
        };
        if (reqData.status !== 'pending') {
          res.status(409).json({ error: 'Esta solicitud ya fue procesada anteriormente.' });
          return;
        }
        // La solicitud caduca a las 48 h (requestExpiresAt). Antes no se validaba.
        const reqExpiresMs = Date.parse(String(reqData.requestExpiresAt || ''));
        if (Number.isFinite(reqExpiresMs) && Date.now() > reqExpiresMs) {
          await reqDocRef
            .update({ status: 'expired', reviewedAt: new Date().toISOString() })
            .catch(() => undefined);
          res.status(409).json({
            error: 'Esta solicitud venció (48 horas). Pide al paciente que envíe una nueva.',
          });
          return;
        }
        targetDocId = String(reqData.userId || '');
      }

      if (!targetDocId) {
        res.status(400).json({ error: 'No se encontró la cuenta vinculada a la solicitud.' });
        return;
      }

      const targetRef = db.collection('users').doc(targetDocId);
      const targetSnap = await targetRef.get();
      if (!targetSnap.exists) {
        res.status(404).json({ error: 'Usuario no encontrado en la base de datos.' });
        return;
      }
      const target = targetSnap.data() as FirestoreUserDoc;

      if (target.deletedAt || target.isActive === false) {
        res.status(400).json({ error: 'La cuenta se encuentra inactiva o eliminada.' });
        return;
      }
      if (isProtectedSuperAdmin(target, targetDocId)) {
        res.status(403).json({ error: 'La cuenta de SuperAdmin está protegida y no puede restablecerse por este medio.' });
        return;
      }
      if (actor.role === 'gerente' && !['paciente', 'empleado', 'colaborador'].includes(target.role)) {
        res.status(403).json({ error: 'Gerencia solo puede restablecer contraseñas de pacientes, empleados o colaboradores.' });
        return;
      }

      // Mandatory cédula verification with timing-safe comparison
      const storedId = normalizeIdDoc(target.nationalId || target.formResponses?.cedula || '');
      const suppliedId = normalizeIdDoc(nationalId);
      if (!storedId) {
        res.status(400).json({
          error: 'Este usuario no tiene cédula registrada. Agrégala primero en Editar usuario antes de emitir una clave temporal.',
        });
        return;
      }
      if (!safeEqualString(storedId, suppliedId)) {
        res.status(403).json({ error: 'La cédula ingresada no coincide con la ficha del paciente.' });
        return;
      }

      // Generate cryptographically random VESO-XXXX-XXXX password (never saved in plaintext!)
      const temporaryPassword = generateTemporaryPassword();
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
      const targetEmail =
        target.email && target.email.includes('@')
          ? target.email.trim().toLowerCase()
          : usernameToSyntheticEmail(target.username);

      // Update (or create if legacy usr_* profile) the Firebase Auth account via Identity Toolkit
      // with x-goog-user-project explicitly pinned to config.projectId.
      type LookupResp = { users?: Array<{ localId?: string }> };
      let authUid = '';
      let justCreated = false;

      const byUid = await callIdentityToolkit<LookupResp>(config.projectId, 'accounts:lookup', {
        localId: [targetDocId],
      });
      if (byUid.users?.[0]?.localId) {
        authUid = byUid.users[0].localId;
      } else {
        const byEmail = await callIdentityToolkit<LookupResp>(config.projectId, 'accounts:lookup', {
          email: [targetEmail],
        });
        if (byEmail.users?.[0]?.localId) {
          authUid = byEmail.users[0].localId;
        } else {
          const createPayload: Record<string, unknown> = {
            email: targetEmail,
            password: temporaryPassword,
            displayName: target.fullName || target.username,
          };
          if (!targetDocId.startsWith('usr_')) {
            createPayload.localId = targetDocId;
          }
          const created = await callIdentityToolkit<{ localId?: string }>(
            config.projectId,
            'accounts',
            createPayload
          );
          if (!created.localId) {
            throw new Error('Firebase Auth no devolvió el identificador de la cuenta creada.');
          }
          authUid = created.localId;
          justCreated = true;
        }
      }

      if (!justCreated) {
        await callIdentityToolkit(config.projectId, 'accounts:update', {
          localId: authUid,
          password: temporaryPassword,
          // Revokes previously issued ID/refresh tokens immediately (same effect as revokeRefreshTokens).
          validSince: String(Math.floor(nowMs / 1000)),
        });
      }

      // If a legacy usr_* doc had a brand new Auth UID, migrate profile smoothly
      if (authUid !== targetDocId) {
        await db.collection('users').doc(authUid).set({
          ...target,
          id: authUid,
          email: targetEmail,
          mustChangePassword: true,
          tempPasswordIssuedAt: now,
          tempPasswordExpiresAt: expiresAt,
          updatedAt: now,
        });
        await targetRef.update({ deletedAt: now, isActive: false, updatedAt: now }).catch(() => undefined);
      } else {
        await targetRef.update({
          mustChangePassword: true,
          tempPasswordIssuedAt: now,
          tempPasswordExpiresAt: expiresAt,
          updatedAt: now,
        });
      }

      if (reqDocRef) {
        await reqDocRef.update({
          status: 'approved',
          consentConfirmed: true,
          approvedByUid: actorUid,
          approvedByName: actor.fullName,
          approvedByRole: actor.role,
          approvedAt: now,
          tempPasswordExpiresAt: expiresAt,
        });
      }

      // Close any other lingering pending requests for the same user (single-field query avoids composite index)
      try {
        const otherForUser = await db
          .collection('passwordResetRequests')
          .where('userId', '==', targetDocId)
          .limit(20)
          .get();
        for (const d of otherForUser.docs) {
          if (requestId && d.id === requestId) continue;
          if (d.data().status !== 'pending') continue;
          await d.ref.update({
            status: 'approved',
            consentConfirmed: true,
            approvedByUid: actorUid,
            approvedByName: actor.fullName,
            approvedByRole: actor.role,
            approvedAt: now,
            tempPasswordExpiresAt: expiresAt,
          });
        }
      } catch (closeErr) {
        console.warn('[VESO pwd-reset close pending]', closeErr instanceof Error ? closeErr.message : closeErr);
      }

      // Append audit log (never includes the temporary password)
      try {
        const auditId = makeDocId('aud');
        await db.collection('auditLogs').doc(auditId).set({
          id: auditId,
          at: now,
          actorUserId: actorUid,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'restablecer_clave_temporal',
          entity: 'user',
          entityId: authUid,
          summary: `Clave temporal (24 h, un solo uso) emitida para @${target.username} con verificación de cédula y consentimiento`,
        });
      } catch (auditErr) {
        console.warn('[VESO pwd-reset audit]', auditErr instanceof Error ? auditErr.message : auditErr);
      }

      // Notify user in-app without leaking the password
      try {
        const notifId = makeDocId('ntf');
        await db.collection('notifications').doc(notifId).set({
          id: notifId,
          userId: authUid,
          title: 'Clave temporal emitida',
          body: 'Un administrador aprobó tu solicitud de acceso temporal. Cámbiala apenas inicies sesión (válida por 24 horas).',
          category: 'sistema',
          read: false,
          createdAt: now,
        });
      } catch (notifErr) {
        console.warn('[VESO pwd-reset notif]', notifErr instanceof Error ? notifErr.message : notifErr);
      }

      res.json({
        ok: true,
        temporaryPassword,
        expiresAt,
        username: target.username,
        fullName: target.fullName,
        phone: target.phone || '',
      });
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode) {
        res.status(statusCode).json({ error: (err as Error).message });
        return;
      }
      console.error('[VESO pwd-reset approve]', err instanceof Error ? err.message : err);
      const mapped = mapAdminError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3b. Cierre del cambio obligatorio de contraseña.
  // El cliente ya cambió la clave en Firebase Auth; el servidor limpia el flag con el Admin SDK
  // (el cliente no puede garantizarlo: si esa escritura falla, el paciente ve el modal obligatorio
  // en cada inicio de sesión). Antes de cerrar el paso se verifica que la clave nueva funcione.
  const completeChangeSchema = z.object({
    newPassword: z.string().min(6).max(128),
  });

  app.post('/api/password-reset/complete-change', async (req, res) => {
    if (!applyRateLimit(req, res, 'pwd-complete-change', 15, 60_000)) return;
    const parsed = completeChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
      return;
    }
    try {
      const { db, auth, config } = getAdminServices();
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Debes iniciar sesión para continuar.' });
        return;
      }
      const idToken = authHeader.slice('Bearer '.length).trim();
      const decoded = await auth.verifyIdToken(idToken);
      const email = decoded.email;
      if (!email) {
        res.status(400).json({
          error: 'Tu cuenta no tiene correo interno configurado. Pide a recepción que complete el cambio.',
        });
        return;
      }
      if (config.apiKey) {
        const verifyRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(config.apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: parsed.data.newPassword, returnSecureToken: false }),
          }
        );
        if (!verifyRes.ok) {
          res.status(400).json({ error: 'No pudimos verificar tu nueva contraseña. Vuelve a intentar el cambio.' });
          return;
        }
      }
      const userRef = db.collection('users').doc(decoded.uid);
      const userSnap = await userRef.get();
      if (!userSnap.exists) {
        res.status(404).json({ error: 'No encontramos tu ficha de usuario. Escribe por WhatsApp a recepción.' });
        return;
      }
      await userRef.update({
        mustChangePassword: false,
        tempPasswordIssuedAt: null,
        tempPasswordExpiresAt: null,
        updatedAt: new Date().toISOString(),
      });
      res.json({ ok: true });
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode) {
        res.status(statusCode).json({ error: (err as Error).message });
        return;
      }
      console.error('[VESO pwd-reset complete-change]', err instanceof Error ? err.message : err);
      const mapped = mapAdminError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 4. Staff reject request
  app.post('/api/password-reset/reject', async (req, res) => {
    const parsed = rejectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Solicitud inválida.' });
      return;
    }

    try {
      const { uid: actorUid, profile: actor } = await verifyStaffCaller(req, ['superadmin', 'admin', 'gerente']);
      const { db } = getAdminServices();
      const ref = db.collection('passwordResetRequests').doc(parsed.data.requestId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Solicitud no encontrada.' });
        return;
      }
      const data = snap.data() as { status?: string; username?: string; userId?: string };
      if (data.status !== 'pending') {
        res.status(409).json({ error: 'Esta solicitud ya fue atendida.' });
        return;
      }
      const now = new Date().toISOString();
      await ref.update({
        status: 'rejected',
        reviewedByUid: actorUid,
        reviewedByName: actor.fullName,
        reviewedByRole: actor.role,
        reviewedAt: now,
        rejectReason: (parsed.data.reason || '').slice(0, 240),
      });
      const auditId = makeDocId('aud');
      await db.collection('auditLogs').doc(auditId).set({
        id: auditId,
        at: now,
        actorUserId: actorUid,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'solicitud_clave_rechazada',
        entity: 'passwordResetRequest',
        entityId: parsed.data.requestId,
        summary: `Solicitud de cambio de clave rechazada para @${data.username || 'usuario'}`,
      });
      res.json({ ok: true });
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode) {
        res.status(statusCode).json({ error: (err as Error).message });
        return;
      }
      console.error('[VESO pwd-reset reject]', err instanceof Error ? err.message : err);
      const mapped = mapAdminError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Server-side Google Apps Script proxy to prevent CORS / iframe "Failed to fetch" errors on preview and Cloud Run
  const ALLOWED_DRIVE_HOSTS = new Set(['script.google.com', 'script.googleusercontent.com']);
  const driveProxySchema = z.object({
    scriptUrl: z.string().url().max(500),
    payload: z.record(z.string(), z.unknown()),
  });

  app.post('/api/drive/proxy', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        res.status(401).json({ ok: false, error: 'Inicia sesión para conectar con Google Drive.' });
        return;
      }
      const { db, auth } = getAdminServices();
      const decoded = await auth.verifyIdToken(authHeader.slice(7).trim());
      const userSnap = await db.collection('users').doc(decoded.uid).get();
      if (!userSnap.exists) {
        res.status(403).json({ ok: false, error: 'Permiso denegado.' });
        return;
      }
      const role = String(userSnap.data()?.role || '');
      if (!['superadmin', 'admin', 'gerente', 'empleado', 'colaborador', 'paciente'].includes(role)) {
        res.status(403).json({ ok: false, error: 'Permiso denegado.' });
        return;
      }

      const parsed = driveProxySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Datos inválidos para Google Drive.' });
        return;
      }

      const action = String(parsed.data.payload?.action || '');
      const isManager = ['superadmin', 'admin', 'gerente'].includes(role);
      if (['init', 'save_link', 'list_files'].includes(action) && !isManager) {
        res.status(403).json({ ok: false, error: 'Solo gerencia o administración pueden ejecutar esta acción de Drive.' });
        return;
      }

      let safeUrl: URL;
      try {
        safeUrl = new URL(parsed.data.scriptUrl.trim());
      } catch {
        res.status(400).json({ ok: false, error: 'La URL de Google Apps Script no es válida.' });
        return;
      }
      if (
        safeUrl.protocol !== 'https:' ||
        !ALLOWED_DRIVE_HOSTS.has(safeUrl.hostname.toLowerCase()) ||
        !safeUrl.pathname.startsWith('/macros/s/')
      ) {
        res.status(400).json({
          ok: false,
          error: 'La URL de Google Apps Script debe comenzar con https://script.google.com/macros/s/... y terminar en /exec.',
        });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const upstream = await fetch(safeUrl.toString(), {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(parsed.data.payload),
          signal: controller.signal,
        });
        const text = await upstream.text();
        let json: Record<string, unknown> | null = null;
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          json = null;
        }
        if (!upstream.ok) {
          res.status(502).json({
            ok: false,
            error:
              typeof json?.error === 'string'
                ? json.error
                : `Google Apps Script respondió con estado ${upstream.status}.`,
          });
          return;
        }
        if (!json) {
          res.status(502).json({
            ok: false,
            error:
              'Google Apps Script no devolvió una respuesta JSON válida. Verifica que esté implementado como "Aplicación web" con acceso "Cualquier usuario".',
          });
          return;
        }
        res.json(json);
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        res.status(504).json({ ok: false, error: 'Tiempo de espera agotado al comunicarse con Google Drive.' });
        return;
      }
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo conectar con Google Drive.',
      });
    }
  });
}
