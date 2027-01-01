import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { z } from 'zod';
import {
  APP_ENV,
  APP_VERSION,
  UPLOADS_DIR,
  addAuditLog,
  createBackupSnapshot,
  expireGiftCardsIfNeeded,
  getDb,
  isAdminRole,
  isManagerOrAbove,
  isOperationalRole,
  isProtectedSuperAdmin,
  listBackups,
  persistDb,
  restoreBackup,
  toPublicUser,
} from './server/store.js';
import {
  checkRateLimit,
  escapeCsvCell,
  extractBearerToken,
  generateSessionToken,
  hashPassword,
  hashToken,
  isSafeUrl,
  newGiftCardCode,
  newId,
  normalizeGiftCardCode,
  paginate,
  resolveInsideDir,
  sendWithETag,
  verifyPassword,
} from './server/security.js';
import {
  broadcastAuthenticated,
  getActiveSseCount,
  registerSseClient,
  sendEventToUser,
  sendEventToUsers,
} from './server/realtime.js';
import {
  getUserPushDeviceCount,
  getVapidPublicKey,
  removePushSubscription,
  sendDirectWebPush,
  sendWebPushForNotification,
  sendWebPushToUser,
  upsertPushSubscription,
} from './server/push.js';
import {
  VESO_APPS_SCRIPT_CODE,
  initDriveStructure,
  sanitizeDriveFilename,
  syncFileToDrive,
  syncLinkToDrive,
  syncPatientToDrive,
  syncTrackingToDrive,
  validateDriveScriptUrl,
  type DriveUploadTarget,
} from './server/driveSync.js';
import { registerPasswordResetRoutes } from './server/passwordResetAdmin.js';
import { registerPatientSearchRoutes } from './server/patientSearch.js';
import { registerCollaboratorLogin } from './server/collaboratorLogin.js';
import { registerTreatmentPhotoRoutes } from './server/treatmentPhotos.js';
import { registerPlanReminderRoutes } from './server/planReminders.js';
import type {
  CollaboratorPartner,
  ComboPackage,
  EventItem,
  GiftCardRecord,
  GiftCardRequest,
  MediaRecord,
  NotificationItem,
  ServiceItem,
  SpecialtyItem,
  UserRecord,
  UserRole,
  VesoDatabase,
} from './server/types.js';

declare global {
  namespace Express {
    interface Request {
      authUser?: UserRecord;
      authTokenHash?: string;
    }
  }
}

function normalizeNationalId(raw: string | undefined | null): string {
  return String(raw || '').replace(/[\s-]/g, '').trim().toUpperCase();
}

function findUserByNationalId(db: VesoDatabase, rawCedula: string, excludeUserId?: string): UserRecord | undefined {
  const target = normalizeNationalId(rawCedula);
  if (!target) return undefined;
  return db.users.find((u) => {
    if (excludeUserId && u.id === excludeUserId) return false;
    if (u.deletedAt) return false;
    const stored = normalizeNationalId(u.nationalId || u.formResponses?.cedula);
    return Boolean(stored) && stored === target;
  });
}

function generateUniqueGiftCardCode(db: VesoDatabase, ownerName?: string): string {
  for (let i = 0; i < 40; i++) {
    const candidate = newGiftCardCode(ownerName);
    if (!db.giftCards.some((g) => normalizeGiftCardCode(g.code) === candidate)) {
      return candidate;
    }
  }
  return newGiftCardCode(ownerName);
}

function findGiftCardByCode(db: VesoDatabase, rawCode: string): GiftCardRecord | undefined {
  const clean = normalizeGiftCardCode(rawCode);
  if (!clean) return undefined;
  const compact = clean.replace(/-/g, '');
  return db.giftCards.find((g) => {
    if (g.deletedAt) return false;
    const gcClean = normalizeGiftCardCode(g.code);
    return gcClean === clean || gcClean.replace(/-/g, '') === compact;
  });
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const serverStartedAt = Date.now();

// Métricas de consumo y monitoreo (reglas 42 y 43)
const metrics = {
  totalRequests: 0,
  totalErrors: 0,
  slowRequests: 0,
  bytesIn: 0,
  bytesOut: 0,
  recentLatencyMs: [] as number[],
  byRoute: new Map<string, number>(),
};

app.set('trust proxy', true);
app.disable('x-powered-by');

// Compresión gzip/deflate (regla 20)
app.use(compression());

// Redirección HTTPS en producción detrás de proxy (regla 9)
app.use((req, res, next) => {
  if (APP_ENV === 'production' && req.headers['x-forwarded-proto'] === 'http' && req.method === 'GET') {
    const host = req.headers.host || '';
    if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
      return res.redirect(301, `https://${host}${req.originalUrl}`);
    }
  }
  next();
});

// Cabeceras de seguridad (regla 10; compatible con iframe de vista previa y Firebase Auth popup)
app.use(
  helmet({
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: APP_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://apis.google.com', 'https://*.firebaseapp.com', 'https://*.googleapis.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'https://*.firebaseapp.com',
          'https://securetoken.googleapis.com',
          'https://identitytoolkit.googleapis.com',
          'ws:',
          'wss:',
        ],
        frameSrc: ["'self'", 'https://*.firebaseapp.com', 'https://accounts.google.com'],
        frameAncestors: ["'self'", 'https://*.google.com', 'https://*.googleusercontent.com', 'https://*.run.app', 'https://aistudio.google.com', 'https://*.ai.studio'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        mediaSrc: ["'self'", 'blob:', 'data:', 'https:'],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
  })
);

// Medición de consumo y tiempos de respuesta
app.use((req, res, next) => {
  const start = Date.now();
  const inBytes = Number(req.headers['content-length'] || 0);
  metrics.totalRequests += 1;
  metrics.bytesIn += Number.isFinite(inBytes) ? inBytes : 0;

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  res.write = function (this: Response, ...args: unknown[]) {
    const chunk = args[0];
    if (Buffer.isBuffer(chunk)) metrics.bytesOut += chunk.length;
    else if (typeof chunk === 'string') metrics.bytesOut += Buffer.byteLength(chunk);
    return (origWrite as (...a: unknown[]) => boolean)(...args);
  } as typeof res.write;
  res.end = function (this: Response, ...args: unknown[]) {
    const chunk = args[0];
    if (Buffer.isBuffer(chunk)) metrics.bytesOut += chunk.length;
    else if (typeof chunk === 'string') metrics.bytesOut += Buffer.byteLength(chunk);
    return (origEnd as (...a: unknown[]) => Response)(...args);
  } as typeof res.end;

  res.once('finish', () => {
    const elapsed = Date.now() - start;
    if (elapsed > 500) metrics.slowRequests += 1;
    if (res.statusCode >= 500) metrics.totalErrors += 1;
    metrics.recentLatencyMs.push(elapsed);
    if (metrics.recentLatencyMs.length > 100) metrics.recentLatencyMs.shift();
    if (req.path.startsWith('/api/')) {
      const bucket = req.path.split('/').slice(0, 4).join('/');
      metrics.byRoute.set(bucket, (metrics.byRoute.get(bucket) || 0) + 1);
    }
  });

  next();
});

// JSON body parser con límite seguro
app.use(express.json({ limit: '7mb' }));

// Timeout de seguridad en peticiones API (regla 34), limpiado al finalizar para no disparar en sockets keep-alive ni chocar con Drive
app.use('/api', (req, res, next) => {
  if (req.path === '/notifications/stream') return next();
  const isLongDriveRoute =
    req.path === '/drive/connect' ||
    req.path === '/drive/sync-now' ||
    req.path === '/drive/multimedia';
  const timeoutMs = isLongDriveRoute ? 120_000 : 20_000;
  const timer = setTimeout(() => {
    if (!res.headersSent && !res.writableEnded) {
      res.status(504).json({ error: 'La solicitud tardó demasiado. Intenta nuevamente.' });
    }
  }, timeoutMs);
  const cleanup = () => clearTimeout(timer);
  res.once('finish', cleanup);
  res.once('close', cleanup);
  next();
});

function setSessionCookie(res: Response, rawToken: string): void {
  res.cookie('veso_session', rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie('veso_session', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

function isUsingCookieAuth(req: Request): boolean {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return false;
  return Boolean(req.headers.cookie && req.headers.cookie.includes('veso_session='));
}

function verifyCsrfIfCookie(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && isUsingCookieAuth(req)) {
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    let originOk = false;
    if (origin && host) {
      try {
        originOk = new URL(origin).host === host;
      } catch {
        originOk = false;
      }
    }
    if (requestedWith !== 'VESO-App' && !originOk) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de seguridad.' });
      return;
    }
  }
  next();
}

app.use('/api', verifyCsrfIfCookie);

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    res.status(401).json({ error: 'Debes iniciar sesión para continuar.' });
    return;
  }
  const tokenHash = hashToken(rawToken);
  const db = getDb();
  const session = db.sessions.find((s) => s.tokenHash === tokenHash && !s.revoked);
  if (!session || session.expiresAt < Date.now()) {
    res.status(401).json({ error: 'Tu sesión expiró. Vuelve a iniciar sesión.' });
    return;
  }
  let user = db.users.find((u) => u.id === session.userId && u.isActive && !u.deletedAt);
  if (!user && session.userId.startsWith('collab_access:')) {
    const partnerId = session.userId.slice('collab_access:'.length);
    const partner = db.collaborators.find((c) => c.id === partnerId && !c.deletedAt && c.isActive);
    if (partner) {
      user = {
        id: session.userId,
        username: `ALIADO_${partner.id}`,
        fullName: partner.name,
        email: '',
        phone: '',
        role: 'colaborador',
        passwordHash: '',
        isActive: true,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'system',
        avatarUrl: partner.logoUrl || null,
        driveFolderId: null,
        collaboratorId: partner.id,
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
      };
    }
  }
  if (!user) {
    res.status(401).json({ error: 'Usuario no disponible o inactivo.' });
    return;
  }
  req.authUser = user;
  req.authTokenHash = tokenHash;
  next();
}

function requireRole(...allowed: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Debes iniciar sesión.' });
      return;
    }
    if (!allowed.includes(req.authUser.role)) {
      res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
      return;
    }
    next();
  };
}

function applyRateLimit(req: Request, res: Response, name: string, max: number, windowMs: number): boolean {
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'unknown';
  const result = checkRateLimit(`${name}:${ip}`, max, windowMs);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({
      error: `Demasiados intentos. Espera ${result.retryAfterSec} segundos e intenta de nuevo.`,
    });
    return false;
  }
  return true;
}

// ---------- SALUD Y VERSION ----------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    version: APP_VERSION,
    env: APP_ENV,
    uptimeSec: Math.floor((Date.now() - serverStartedAt) / 1000),
  });
});

// ---------- BOOTSTRAP PÚBLICO (solo datos de marca/catálogo, sin PII) ----------
app.get('/api/public/bootstrap', (req, res) => {
  if (!applyRateLimit(req, res, 'pub_bootstrap', 60, 60_000)) return;
  const db = getDb();
  const payload = {
    version: APP_VERSION,
    env: APP_ENV,
    config: {
      appName: db.config.appName,
      tagline: db.config.tagline,
      heroTitle: db.config.heroTitle,
      heroSubtitle: db.config.heroSubtitle,
      heroBannerImageUrl: db.config.heroBannerImageUrl || '',
      appIconUrl: db.config.appIconUrl,
      splashImageUrl: db.config.splashImageUrl,
      scheduleDays: db.config.scheduleDays,
      scheduleHours: db.config.scheduleHours,
      scheduleNotes: db.config.scheduleNotes,
      aboutTitle: db.config.aboutTitle,
      aboutSummary: db.config.aboutSummary,
      mission: db.config.mission,
      vision: db.config.vision,
      values: db.config.values,
      contactPhone: db.config.contactPhone,
      contactWhatsapp: db.config.contactWhatsapp,
      contactWhatsapp2: db.config.contactWhatsapp2 || '',
      contactEmail: db.config.contactEmail,
      contactAddress: db.config.contactAddress,
      contactInstagram: db.config.contactInstagram,
      contactMapUrl: db.config.contactMapUrl,
      paymentIntro: db.config.paymentIntro,
      paymentAccounts: db.config.paymentAccounts,
      banks: db.config.banks || [],
      policyTitle: db.config.policyTitle,
      policyText: db.config.policyText,
      dataHandlingTitle: db.config.dataHandlingTitle,
      dataHandlingText: db.config.dataHandlingText,
      vipMonthlyPrice: db.config.vipMonthlyPrice,
      vipTiers: db.config.vipTiers || [],
      vipBenefitsSummary: db.config.vipBenefitsSummary,
      giftCardImageUrl: db.config.giftCardImageUrl || '',
    },
    specialties: db.specialties.filter((s) => s.isActive && !s.deletedAt),
    services: db.services.filter((s) => s.isActive && !s.deletedAt),
    combos: db.combos.filter((c) => c.isActive && !c.deletedAt),
    collaborators: db.collaborators
      .filter((c) => c.isActive && !c.deletedAt)
      .map(({ accessCode: _secret, ...pub }) => pub),
    events: db.events
      .filter((e) => e.isActive && !e.deletedAt)
      .map((e) => ({ ...e, registeredCount: e.registeredUserIds.length, registeredUserIds: [] })),
    registrationFields: db.registrationFields,
  };
  sendWithETag(req, res, payload, 30);
});

// ---------- AUTENTICACIÓN ----------
const loginSchema = z.object({
  username: z.string().trim().min(2).max(80),
  password: z.string().min(3).max(128),
});

app.post('/api/auth/login', (req, res) => {
  if (!applyRateLimit(req, res, 'login', 10, 60_000)) return;
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Ingresa tu usuario y contraseña correctamente.' });
    return;
  }
  const db = getDb();
  const ident = parsed.data.username.trim().toUpperCase();
  const user = db.users.find(
    (u) => !u.deletedAt && u.isActive && (u.username.toUpperCase() === ident || (Boolean(u.email) && u.email.toUpperCase() === ident))
  );
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    return;
  }
  const { rawToken, tokenHash, expiresAt } = generateSessionToken();
  db.sessions.push({
    tokenHash,
    userId: user.id,
    role: user.role,
    createdAt: Date.now(),
    expiresAt,
    revoked: false,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 140),
  });
  // Limpieza de sesiones vencidas
  db.sessions = db.sessions.filter((s) => !s.revoked && s.expiresAt > Date.now());
  addAuditLog(user, 'inicio_sesion', 'usuario', user.id, `Inicio de sesión (${user.role})`);
  persistDb(false);
  setSessionCookie(res, rawToken);
  res.json({ token: rawToken, user: toPublicUser(user), expiresAt });
});

// Login del colaborador con solo su clave (sin usuario ni cuenta). Se registra antes del
// manejador histórico de abajo, que trabajaba con la sesión interna del servidor: aquí la
// sesión que se entrega es de Firebase, que es la que entienden las reglas de Firestore.
registerCollaboratorLogin(app);

// Login rápido EXCLUSIVO para colaboradores aliados en pantalla /escaner (clave de beneficio del colaborador; sin gerente/admin/empleado)
const collaboratorLoginSchema = z.object({
  collaboratorId: z.string().optional(),
  password: z.string().min(2).max(128),
});

app.post('/api/auth/collaborator-login', (req, res) => {
  if (!applyRateLimit(req, res, 'collab_login', 10, 60_000)) return;
  const parsed = collaboratorLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Ingresa tu clave de colaborador asignada.' });
    return;
  }
  const enteredKey = parsed.data.password.trim();
  const db = getDb();

  // 1. Verificar primero contra la clave de beneficio de negocios aliados (sin usuario ni contraseña)
  const partnerMatch = db.collaborators.find((c) => {
    if (c.deletedAt || !c.isActive) return false;
    if (parsed.data.collaboratorId && c.id !== parsed.data.collaboratorId) return false;
    const storedCode = String(c.accessCode || '').trim();
    if (!storedCode) return false;
    return storedCode.toUpperCase() === enteredKey.toUpperCase();
  });

  if (partnerMatch) {
    const virtualUser: UserRecord = {
      id: `collab_access:${partnerMatch.id}`,
      username: `ALIADO_${partnerMatch.id}`,
      fullName: partnerMatch.name,
      email: '',
      phone: '',
      role: 'colaborador',
      passwordHash: '',
      isActive: true,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'system',
      avatarUrl: partnerMatch.logoUrl || null,
      driveFolderId: null,
      collaboratorId: partnerMatch.id,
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
    };
    const { rawToken, tokenHash, expiresAt } = generateSessionToken();
    db.sessions.push({
      tokenHash,
      userId: virtualUser.id,
      role: 'colaborador',
      createdAt: Date.now(),
      expiresAt,
      revoked: false,
      userAgent: `scanner-partner:${String(req.headers['user-agent'] || '').slice(0, 110)}`,
    });
    addAuditLog(virtualUser, 'inicio_sesion_escaner', 'colaborador', partnerMatch.id, `Acceso escáner QR aliado: ${partnerMatch.name}`);
    persistDb(false);
    setSessionCookie(res, rawToken);
    res.json({ token: rawToken, user: toPublicUser(virtualUser), expiresAt });
    return;
  }

  // 2. Respaldo únicamente para cuentas con rol colaborador (NUNCA gerente, empleado, admin ni superadmin)
  const candidateUsers = db.users.filter(
    (u) =>
      !u.deletedAt &&
      u.isActive &&
      u.role === 'colaborador' &&
      (!parsed.data.collaboratorId || u.collaboratorId === parsed.data.collaboratorId)
  );
  const matched = candidateUsers.find((u) => verifyPassword(enteredKey, u.passwordHash));
  if (!matched) {
    res.status(401).json({ error: 'Clave de colaborador no válida.' });
    return;
  }
  const { rawToken, tokenHash, expiresAt } = generateSessionToken();
  db.sessions.push({
    tokenHash,
    userId: matched.id,
    role: matched.role,
    createdAt: Date.now(),
    expiresAt,
    revoked: false,
    userAgent: `scanner:${String(req.headers['user-agent'] || '').slice(0, 120)}`,
  });
  addAuditLog(matched, 'inicio_sesion_escaner', 'usuario', matched.id, 'Acceso al escáner QR de colaboradores');
  persistDb(false);
  setSessionCookie(res, rawToken);
  res.json({ token: rawToken, user: toPublicUser(matched), expiresAt });
});

const registerPatientSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Solo letras, números y puntos.'),
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(120).optional().or(z.literal('')).default(''),
  phone: z.string().trim().min(6).max(30),
  nationalId: z.string().trim().max(30).optional().default(''),
  password: z.string().min(6).max(128),
  isMinor: z.boolean().default(false),
  guardianName: z.string().trim().max(100).optional(),
  guardianConsent: z.boolean().default(false),
  acceptedPolicies: z.literal(true),
  acceptedDataHandling: z.literal(true),
  diseases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  formResponses: z.record(z.string(), z.string().max(500)).optional(),
  avatarUrl: z.string().max(400).optional(),
});

app.post('/api/auth/register-patient', (req, res) => {
  if (!applyRateLimit(req, res, 'register', 8, 60_000)) return;
  const parsed = registerPatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Revisa los campos obligatorios y acepta las políticas.' });
    return;
  }
  const d = parsed.data;
  if (d.isMinor && (!d.guardianConsent || !d.guardianName)) {
    res.status(400).json({ error: 'Para menores de edad se requiere nombre y permiso explícito del representante.' });
    return;
  }
  const cedulaDigits = String(d.nationalId || d.formResponses?.cedula || '').replace(/\D/g, '');
  if (cedulaDigits.length !== 10) {
    res.status(400).json({ error: 'La cédula debe tener exactamente 10 dígitos.' });
    return;
  }
  const db = getDb();
  const uname = d.username.trim().toUpperCase();
  const normalizedEmail = (d.email || '').trim().toLowerCase();
  const exists = db.users.some(
    (u) => u.username.toUpperCase() === uname || (Boolean(normalizedEmail) && u.email.toLowerCase() === normalizedEmail)
  );
  if (exists) {
    res.status(409).json({ error: 'Ya existe un usuario registrado con ese nombre de usuario.' });
    return;
  }
  const formCedula = cedulaDigits;
  if (formCedula && findUserByNationalId(db, formCedula)) {
    res.status(409).json({ error: 'Ya existe una cuenta registrada con este número de cédula.' });
    return;
  }
  const now = new Date().toISOString();
  const newUser: UserRecord = {
    id: newId('usr'),
    username: uname,
    fullName: d.fullName,
    email: normalizedEmail,
    phone: d.phone,
    nationalId: formCedula,
    role: 'paciente',
    passwordHash: hashPassword(d.password),
    mustChangePassword: false,
    isActive: true,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    createdBy: 'autoregistros',
    avatarUrl: d.avatarUrl && isSafeUrl(d.avatarUrl) ? d.avatarUrl : null,
    driveFolderId: null,
    collaboratorId: null,
    points: 0,
    isVip: false,
    vipSince: null,
    vipExpiresAt: null,
    isMinor: d.isMinor,
    guardianName: d.isMinor ? d.guardianName || null : null,
    guardianConsent: d.isMinor ? d.guardianConsent : false,
    acceptedPolicies: true,
    acceptedDataHandling: true,
    diseases: d.diseases ?? [],
    formResponses: d.formResponses ?? {},
  };
  db.users.push(newUser);
  const { rawToken, tokenHash, expiresAt } = generateSessionToken();
  db.sessions.push({
    tokenHash,
    userId: newUser.id,
    role: newUser.role,
    createdAt: Date.now(),
    expiresAt,
    revoked: false,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 140),
  });
  addAuditLog(newUser, 'registro_paciente', 'usuario', newUser.id, 'Nuevo usuario paciente registrado con consentimiento');
  persistDb(false);
  void syncPatientToDrive(newUser);
  setSessionCookie(res, rawToken);
  res.status(201).json({ token: rawToken, user: toPublicUser(newUser), expiresAt });
});

app.post('/api/auth/logout', (req, res) => {
  const rawToken = extractBearerToken(req);
  if (rawToken) {
    const db = getDb();
    const tokenHash = hashToken(rawToken);
    const session = db.sessions.find((s) => s.tokenHash === tokenHash);
    if (session) {
      session.revoked = true;
      persistDb(false);
    }
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: toPublicUser(req.authUser!) });
});

function normalizeIdDoc(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

const updatePasswordSchema = z.object({
  username: z.string().trim().min(2).max(80),
  nationalId: z.string().trim().min(5).max(30),
  newPassword: z.string().min(6).max(128),
});

// Ruta cerrada: antes permitia cambiar la clave del almacen viejo solo con usuario + cedula,
// sin sesion. La app ya no la usa (el cliente la intercepta y trabaja contra Firebase).
app.post('/api/auth/update-password', requireAuth, (req, res) => {
  if (!applyRateLimit(req, res, 'update_pwd', 8, 60_000)) return;
  const parsed = updatePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Completa usuario, cédula y una nueva contraseña (mínimo 6 caracteres).' });
    return;
  }
  const db = getDb();
  const ident = parsed.data.username.trim().toUpperCase();
  const suppliedId = normalizeIdDoc(parsed.data.nationalId);
  if (suppliedId.length < 5) {
    res.status(400).json({ error: 'Ingresa un número de cédula válido.' });
    return;
  }
  const user = db.users.find((u) => !u.deletedAt && u.isActive && u.username.toUpperCase() === ident);
  if (!user) {
    res.status(401).json({ error: 'No pudimos verificar los datos ingresados.' });
    return;
  }
  const storedId = normalizeIdDoc(user.nationalId || user.formResponses?.cedula || '');
  if (!storedId || storedId !== suppliedId) {
    res.status(401).json({ error: 'Usuario o cédula incorrectos. Solicita ayuda a Gerencia si no tienes cédula registrada.' });
    return;
  }
  user.passwordHash = hashPassword(parsed.data.newPassword);
  user.mustChangePassword = false;
  user.updatedAt = new Date().toISOString();
  for (const s of db.sessions) {
    if (s.userId === user.id) s.revoked = true;
  }
  addAuditLog(user, 'actualizar_contrasena', 'usuario', user.id, 'Contraseña actualizada con verificación de cédula');
  persistDb(false);
  res.json({ ok: true, message: 'Contraseña actualizada correctamente. Ya puedes iniciar sesión.' });
});

app.patch('/api/auth/avatar', requireAuth, (req, res) => {
  const avatarUrl = typeof req.body?.avatarUrl === 'string' ? req.body.avatarUrl.trim() : '';
  if (avatarUrl && !isSafeUrl(avatarUrl)) {
    res.status(400).json({ error: 'URL de foto de perfil no válida.' });
    return;
  }
  const db = getDb();
  const me = db.users.find((u) => u.id === req.authUser!.id);
  if (!me) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  me.avatarUrl = avatarUrl || null;
  me.updatedAt = new Date().toISOString();
  persistDb(false);
  res.json({ user: toPublicUser(me) });
});

// ---------- SSE NOTIFICACIONES EN TIEMPO REAL (autenticado por usuario) ----------
app.get('/api/notifications/stream', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const clientId = newId('sse');
  const unregister = registerSseClient({
    id: clientId,
    userId: req.authUser!.id,
    role: req.authUser!.role,
    res,
  });

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      unregister();
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unregister();
  });
});

// ---------- ARCHIVOS / IMÁGENES SEPARADOS DEL JSON (reglas 17 y 25) ----------
const uploadSchema = z.object({
  dataUrl: z.string().min(20).max(6_500_000),
  filename: z.string().trim().min(1).max(120),
  label: z.string().trim().max(100).optional(),
  purpose: z.enum([
    'profile',
    'progress',
    'card',
    'giftcard',
    'logo',
    'qr',
    'splash',
    'icon',
    'event',
    'multimedia_foto',
    'multimedia_video',
    'multimedia_documento',
  ]),
  visibility: z.enum(['public', 'private']).default('public'),
});

const ALLOWED_MIME = new Map<string, string>([
  ['image/webp', 'webp'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/avif', 'avif'],
]);

app.post('/api/media', requireAuth, (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Archivo inválido o supera el tamaño máximo (4 MB).' });
    return;
  }
  const { dataUrl, filename, label, purpose, visibility } = parsed.data;
  // Solo gerente/admin/superadmin pueden subir imágenes institucionales
  if (
    ['card', 'giftcard', 'logo', 'qr', 'splash', 'icon', 'event', 'multimedia_foto', 'multimedia_video', 'multimedia_documento'].includes(purpose) &&
    !isManagerOrAbove(req.authUser!.role)
  ) {
    res.status(403).json({ error: 'No tienes permiso para subir este tipo de archivo.' });
    return;
  }
  const match = dataUrl.match(/^data:(image\/(?:webp|jpeg|png|avif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Formato no permitido. Usa WebP, AVIF, JPG o PNG.' });
    return;
  }
  const [, mimeType, b64] = match;
  const ext = ALLOWED_MIME.get(mimeType);
  if (!ext) {
    res.status(400).json({ error: 'Tipo de archivo no permitido.' });
    return;
  }
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length > 4 * 1024 * 1024) {
    res.status(413).json({ error: 'La imagen supera el límite de 4 MB.' });
    return;
  }
  const id = newId('med');
  const storedName = `${id}.${ext}`;
  const fullPath = resolveInsideDir(UPLOADS_DIR, storedName);
  if (!fullPath) {
    res.status(400).json({ error: 'Nombre de archivo inválido.' });
    return;
  }
  fs.writeFileSync(fullPath, buffer);
  const db = getDb();
  const record: MediaRecord = {
    id,
    filename: path.basename(filename).slice(0, 100),
    mimeType,
    sizeBytes: buffer.length,
    visibility: purpose === 'progress' ? 'private' : visibility,
    ownerUserId: req.authUser!.id,
    purpose,
    createdAt: new Date().toISOString(),
  };
  db.media.push(record);
  persistDb(false);

  // Sincronización automática en tiempo real hacia la carpeta exacta de Google Drive
  // Nota: las fotos de 'progress' (seguimiento clínico) quedan PRIVADAS dentro de la app, NO van a Drive.
  const driveTargetMap: Partial<Record<MediaRecord['purpose'], { target: DriveUploadTarget; driveName: string; replaceByName: boolean }>> = {
    profile: {
      target: 'pacientes',
      driveName: `${label || req.authUser!.fullName} - ${req.authUser!.username}.${ext}`,
      replaceByName: true,
    },
    giftcard: {
      target: 'giftcard',
      driveName: `Gift_Card_VESO.${ext}`,
      replaceByName: true,
    },
    card: {
      target: 'presentacion',
      driveName: `${label || path.basename(filename, path.extname(filename))}.${ext}`,
      replaceByName: true,
    },
    logo: {
      target: 'colaboradores',
      driveName: `${label || path.basename(filename, path.extname(filename))}.${ext}`,
      replaceByName: true,
    },
    multimedia_foto: {
      target: 'multimedia_fotos',
      driveName: `${label || path.basename(filename, path.extname(filename))}.${ext}`,
      replaceByName: false,
    },
  };
  const drivePlan = driveTargetMap[purpose];
  if (drivePlan && validateDriveScriptUrl(db.config.driveScriptUrl)) {
    void syncFileToDrive({
      target: drivePlan.target,
      filename: sanitizeDriveFilename(drivePlan.driveName, `.${ext}`),
      mimeType,
      base64Data: b64,
      replaceByName: drivePlan.replaceByName,
    }).then((synced) => {
      if (synced?.fileId) {
        record.driveFileId = synced.fileId;
        record.driveUrl = synced.url;
        persistDb(false);
      }
    });
  }

  res.status(201).json({
    id: record.id,
    url: `/api/media/${record.id}`,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
  });
});

app.get('/api/media/:id', (req, res) => {
  const db = getDb();
  const record = db.media.find((m) => m.id === req.params.id);
  if (!record) {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }
  if (record.visibility === 'private') {
    const rawToken = extractBearerToken(req);
    if (!rawToken) {
      res.status(401).json({ error: 'Se requiere sesión para ver esta imagen.' });
      return;
    }
    const session = db.sessions.find((s) => s.tokenHash === hashToken(rawToken) && !s.revoked && s.expiresAt > Date.now());
    const user = session ? db.users.find((u) => u.id === session.userId && u.isActive && !u.deletedAt) : null;
    const canReadProgress = user && (user.role === 'colaborador' || user.role === 'empleado') && record.purpose === 'progress';
    if (!user || (user.id !== record.ownerUserId && !isManagerOrAbove(user.role) && !canReadProgress)) {
      res.status(403).json({ error: 'No tienes acceso a esta imagen clínica.' });
      return;
    }
  }
  const ext = ALLOWED_MIME.get(record.mimeType) || 'webp';
  const fullPath = resolveInsideDir(UPLOADS_DIR, `${record.id}.${ext}`);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Archivo no disponible.' });
    return;
  }
  res.setHeader('Content-Type', record.mimeType);
  res.setHeader('Cache-Control', record.visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600');
  res.sendFile(fullPath);
});

// ---------- CONFIGURACIÓN GENERAL (engrane) ----------
app.get('/api/config', requireAuth, (req, res) => {
  const db = getDb();
  if (!isManagerOrAbove(req.authUser!.role)) {
    res.status(403).json({ error: 'Solo gerencia o administración accede a la configuración.' });
    return;
  }
  sendWithETag(req, res, {
    config: db.config,
    registrationFields: db.registrationFields,
    notificationPresets: db.notificationPresets,
  });
});

app.put('/api/config', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const strField = (k: keyof typeof db.config, max = 1200) => {
    if (typeof body[k] === 'string') {
      (db.config as unknown as Record<string, unknown>)[k] = body[k].trim().slice(0, max);
    }
  };
  const urlField = (k: keyof typeof db.config) => {
    if (typeof body[k] === 'string' && (body[k] === '' || isSafeUrl(body[k]))) {
      (db.config as unknown as Record<string, unknown>)[k] = body[k].trim();
    }
  };
  strField('appName', 60);
  strField('tagline', 80);
  strField('heroTitle', 100);
  strField('heroSubtitle', 300);
  urlField('heroBannerImageUrl');
  urlField('appIconUrl');
  urlField('splashImageUrl');
  strField('scheduleDays', 120);
  strField('scheduleHours', 120);
  strField('scheduleNotes', 250);
  strField('aboutTitle', 100);
  strField('aboutSummary', 1000);
  strField('mission', 1000);
  strField('vision', 1000);
  if (Array.isArray(body.values)) {
    db.config.values = body.values.filter((v: unknown) => typeof v === 'string' && v.trim()).slice(0, 12).map((v: string) => v.trim().slice(0, 60));
  }
  strField('contactPhone', 40);
  strField('contactWhatsapp', 30);
  strField('contactWhatsapp2', 30);
  strField('contactEmail', 120);
  strField('contactAddress', 250);
  strField('contactInstagram', 80);
  urlField('contactMapUrl');
  strField('paymentIntro', 600);
  if (Array.isArray(body.paymentAccounts)) {
    db.config.paymentAccounts = body.paymentAccounts.slice(0, 8).map((a: Record<string, unknown>) => ({
      id: typeof a.id === 'string' && a.id ? a.id : newId('acc'),
      bankName: String(a.bankName || '').slice(0, 80),
      accountType: String(a.accountType || '').slice(0, 60),
      accountNumber: String(a.accountNumber || '').slice(0, 60),
      holderName: String(a.holderName || '').slice(0, 100),
      holderId: String(a.holderId || '').slice(0, 40),
      qrImageUrl: typeof a.qrImageUrl === 'string' && (a.qrImageUrl === '' || isSafeUrl(a.qrImageUrl)) ? a.qrImageUrl : '',
    }));
  }
  if (Array.isArray(body.banks)) {
    const seen = new Set<string>();
    const cleanBanks: string[] = [];
    for (const raw of body.banks) {
      if (typeof raw !== 'string') continue;
      const name = raw.trim().slice(0, 80);
      if (!name) continue;
      const key = name.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleanBanks.push(name);
      if (cleanBanks.length >= 40) break;
    }
    db.config.banks = cleanBanks;
  }
  strField('policyTitle', 120);
  strField('policyText', 2000);
  strField('dataHandlingTitle', 120);
  strField('dataHandlingText', 2000);
  if (typeof body.vipMonthlyPrice === 'number' && Number.isFinite(body.vipMonthlyPrice) && body.vipMonthlyPrice >= 0 && body.vipMonthlyPrice <= 5000) {
    db.config.vipMonthlyPrice = Number(body.vipMonthlyPrice.toFixed(2));
  }
  if (Array.isArray(body.vipTiers)) {
    db.config.vipTiers = body.vipTiers.slice(0, 6).map((t: Record<string, unknown>, idx: number) => ({
      id: typeof t.id === 'string' && t.id ? t.id.slice(0, 40) : `tier_${idx + 1}`,
      name: String(t.name || `Plan ${idx + 1}`).trim().slice(0, 40),
      monthlyPrice: Math.max(0, Math.min(10000, Number(t.monthlyPrice) || 0)),
      description: String(t.description || '').trim().slice(0, 200),
    }));
  }
  if (Array.isArray(body.vipBenefitsSummary)) {
    db.config.vipBenefitsSummary = body.vipBenefitsSummary
      .filter((v: unknown) => typeof v === 'string' && v.trim())
      .slice(0, 12)
      .map((v: string) => v.trim().slice(0, 200));
  }
  urlField('giftCardImageUrl');
  strField('driveOwnerEmail', 120);
  if (typeof body.driveScriptUrl === 'string') {
    const trimmed = body.driveScriptUrl.trim();
    if (!trimmed) {
      db.config.driveScriptUrl = '';
    } else {
      const safe = validateDriveScriptUrl(trimmed);
      if (!safe) {
        res.status(400).json({ error: 'La URL de Google Apps Script debe comenzar con https://script.google.com/macros/s/...' });
        return;
      }
      db.config.driveScriptUrl = safe;
    }
  }
  for (const dk of [
    'driveRootFolderId',
    'driveUsersFolderId',
    'drivePatientsPhotosFolderId',
    'driveTrackingFolderId',
    'driveGiftCardFolderId',
    'drivePresentationFolderId',
    'driveCollaboratorsFolderId',
    'driveMultimediaFolderId',
    'drivePatientsSheetId',
    'driveTrackingSheetId',
  ] as const) {
    if (body[dk] === null || typeof body[dk] === 'string') {
      db.config[dk] = body[dk] ? String(body[dk]).slice(0, 120) : null;
    }
  }
  db.config.updatedAt = new Date().toISOString();
  addAuditLog(req.authUser!, 'editar_configuracion', 'config', 'site', 'Configuración general actualizada');
  persistDb(false);
  broadcastAuthenticated('config:updated', { updatedAt: db.config.updatedAt });
  res.json({ config: db.config });
});

app.put('/api/registration-fields', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const fields = req.body?.fields;
  if (!Array.isArray(fields) || fields.length > 25) {
    res.status(400).json({ error: 'Lista de campos inválida.' });
    return;
  }
  const db = getDb();
  db.registrationFields = fields.map((f: Record<string, unknown>) => ({
    id: typeof f.id === 'string' && f.id ? f.id : newId('fld'),
    key: String(f.key || newId('k')).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40),
    label: String(f.label || 'Campo').slice(0, 100),
    type: (['text', 'tel', 'email', 'date', 'textarea', 'select'].includes(String(f.type)) ? f.type : 'text') as 'text',
    required: Boolean(f.required),
    options: Array.isArray(f.options) ? f.options.map((o) => String(o).slice(0, 60)).slice(0, 20) : [],
  }));
  addAuditLog(req.authUser!, 'editar_formulario', 'formulario', 'registro', 'Formulario de pacientes actualizado');
  persistDb(false);
  res.json({ fields: db.registrationFields });
});

// ---------- USUARIOS Y ROLES (minimización de datos por rol, regla 5) ----------
app.get('/api/users', requireAuth, (req, res) => {
  const db = getDb();
  const me = req.authUser!;
  const includeDeleted = req.query.includeDeleted === 'true' && isAdminRole(me.role);
  const search = String(req.query.q || '').trim().toLowerCase();
  const roleFilter = String(req.query.role || '');

  // Paciente solo puede buscar otros usuarios por nombre/usuario mínimo para regalar Gift Card temporal
  if (me.role === 'paciente') {
    if (!search || search.length < 2) {
      res.json(paginate([], req.query.page, req.query.limit));
      return;
    }
    const matches = db.users
      .filter((u) => !u.deletedAt && u.isActive && u.id !== me.id && (u.fullName.toLowerCase().includes(search) || u.username.toLowerCase().includes(search)))
      .map((u) => ({ id: u.id, username: u.username, fullName: u.fullName, role: u.role }));
    sendWithETag(req, res, paginate(matches, req.query.page, req.query.limit));
    return;
  }

  if (me.role === 'colaborador') {
    if (roleFilter === 'paciente') {
      let patients = db.users.filter((u) => !u.deletedAt && u.isActive && u.role === 'paciente');
      if (search) {
        patients = patients.filter(
          (u) => u.fullName.toLowerCase().includes(search) || u.username.toLowerCase().includes(search)
        );
      }
      const minimal = patients.map((u) => ({
        id: u.id,
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        diseases: u.diseases,
      }));
      sendWithETag(req, res, paginate(minimal, req.query.page, req.query.limit));
      return;
    }
    res.status(403).json({ error: 'Acceso no autorizado a la lista de usuarios.' });
    return;
  }

  let list = db.users.filter((u) => (includeDeleted ? true : !u.deletedAt));
  if (roleFilter) list = list.filter((u) => u.role === roleFilter);
  if (search) {
    list = list.filter(
      (u) =>
        u.fullName.toLowerCase().includes(search) ||
        u.username.toLowerCase().includes(search) ||
        (u.email && u.email.toLowerCase().includes(search))
    );
  }
  // Gerente no necesita ver superadmin hashes ni detalles innecesarios; todos reciben PublicUser
  const safeList = list.map((u) => toPublicUser(u));
  sendWithETag(req, res, paginate(safeList, req.query.page, req.query.limit));
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(120).optional().or(z.literal('')).default(''),
  phone: z.string().trim().min(4).max(30).default(''),
  nationalId: z.string().trim().max(30).optional().default(''),
  password: z.string().min(6).max(128),
  role: z.enum(['superadmin', 'admin', 'gerente', 'empleado', 'colaborador', 'paciente']),
  collaboratorId: z.string().nullable().optional(),
  isVip: z.boolean().optional(),
  isMinor: z.boolean().optional(),
  guardianName: z.string().max(100).nullable().optional(),
  guardianConsent: z.boolean().optional(),
  diseases: z.array(z.string().max(80)).max(20).optional(),
});

app.post('/api/users', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos de usuario inválidos.' });
    return;
  }
  const d = parsed.data;
  const actor = req.authUser!;
  if (d.role === 'superadmin') {
    res.status(403).json({ error: 'No está permitido crear nuevas cuentas de SuperAdmin.' });
    return;
  }
  // Gerente solo puede crear pacientes, empleados y colaboradores
  if (actor.role === 'gerente' && !['paciente', 'empleado', 'colaborador'].includes(d.role)) {
    res.status(403).json({ error: 'Gerencia solo puede crear usuarios de paciente, empleado o colaborador.' });
    return;
  }
  const db = getDb();
  const uname = d.username.toUpperCase();
  const normalizedEmail = (d.email || '').trim().toLowerCase();
  if (db.users.some((u) => u.username.toUpperCase() === uname || (Boolean(normalizedEmail) && u.email.toLowerCase() === normalizedEmail))) {
    res.status(409).json({ error: 'Ya existe un usuario con ese nombre de usuario.' });
    return;
  }
  const cleanCedula = (d.nationalId || '').trim();
  if (cleanCedula && findUserByNationalId(db, cleanCedula)) {
    res.status(409).json({ error: 'Ya existe una cuenta registrada con este número de cédula.' });
    return;
  }
  const now = new Date().toISOString();
  const user: UserRecord = {
    id: newId('usr'),
    username: uname,
    fullName: d.fullName,
    email: normalizedEmail,
    phone: d.phone,
    nationalId: (d.nationalId || '').trim(),
    role: d.role,
    passwordHash: hashPassword(d.password),
    mustChangePassword: false,
    isActive: true,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.id,
    avatarUrl: null,
    driveFolderId: null,
    collaboratorId: d.collaboratorId || null,
    points: 0,
    isVip: Boolean(d.isVip),
    vipSince: d.isVip ? now : null,
    vipExpiresAt: null,
    isMinor: Boolean(d.isMinor),
    guardianName: d.isMinor ? d.guardianName || null : null,
    guardianConsent: Boolean(d.guardianConsent),
    acceptedPolicies: true,
    acceptedDataHandling: true,
    diseases: d.diseases ?? [],
    formResponses: d.nationalId ? { cedula: d.nationalId.trim() } : {},
  };
  db.users.push(user);
  addAuditLog(actor, 'crear_usuario', 'usuario', user.id, `Usuario ${user.username} creado con rol ${user.role}`);
  persistDb(false);
  if (user.role === 'paciente') {
    void syncPatientToDrive(user);
  }
  res.status(201).json({ user: toPublicUser(user) });
});

app.patch('/api/users/:id', requireAuth, (req, res) => {
  const db = getDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  const actor = req.authUser!;
  const isSelf = actor.id === target.id;
  if (!isSelf && !isManagerOrAbove(actor.role)) {
    res.status(403).json({ error: 'No tienes permiso para modificar este usuario.' });
    return;
  }
  const body = req.body || {};
  if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) target.fullName = body.fullName.trim().slice(0, 100);
  if (typeof body.phone === 'string') target.phone = body.phone.trim().slice(0, 30);
  if (typeof body.nationalId === 'string') {
    const nid = body.nationalId.trim().slice(0, 30);
    if (nid && findUserByNationalId(db, nid, target.id)) {
      res.status(409).json({ error: 'Ya existe una cuenta registrada con este número de cédula.' });
      return;
    }
    target.nationalId = nid;
    target.formResponses = { ...(target.formResponses || {}), cedula: nid };
  }
  if (typeof body.avatarUrl === 'string' && (body.avatarUrl === '' || isSafeUrl(body.avatarUrl))) target.avatarUrl = body.avatarUrl || null;
  if (typeof body.driveFolderId === 'string') target.driveFolderId = body.driveFolderId.slice(0, 120);
  if (Array.isArray(body.diseases)) target.diseases = body.diseases.filter((v: unknown) => typeof v === 'string').slice(0, 20);
  if (typeof body.newPassword === 'string' && body.newPassword.length >= 6) {
    if (isSelf || isAdminRole(actor.role)) {
      target.passwordHash = hashPassword(body.newPassword);
      target.mustChangePassword = false;
    }
  }
  if (isManagerOrAbove(actor.role)) {
    if (typeof body.isVip === 'boolean') {
      target.isVip = body.isVip;
      if (body.isVip && !target.vipSince) target.vipSince = new Date().toISOString();
    }
    if (typeof body.vipExpiresAt === 'string' || body.vipExpiresAt === null) {
      target.vipExpiresAt = body.vipExpiresAt;
    }
    if (typeof body.isActive === 'boolean' && (isAdminRole(actor.role) || target.role === 'paciente')) {
      if (isProtectedSuperAdmin(target) && body.isActive === false) {
        res.status(403).json({ error: 'No se puede eliminar ni desactivar una cuenta de SuperAdmin.' });
        return;
      }
      target.isActive = body.isActive;
    }
    if (typeof body.collaboratorId === 'string' || body.collaboratorId === null) {
      target.collaboratorId = body.collaboratorId;
    }
    if (isAdminRole(actor.role) && typeof body.role === 'string' && ['superadmin', 'admin', 'gerente', 'empleado', 'colaborador', 'paciente'].includes(body.role)) {
      if (isProtectedSuperAdmin(target) && body.role !== 'superadmin') {
        res.status(403).json({ error: 'No se puede quitar el rol de SuperAdmin a esta cuenta.' });
        return;
      }
      if (!isProtectedSuperAdmin(target) && body.role === 'superadmin') {
        res.status(403).json({ error: 'No está permitido asignar el rol de SuperAdmin a otras cuentas.' });
        return;
      }
      target.role = body.role as UserRole;
    }
  }
  target.updatedAt = new Date().toISOString();
  addAuditLog(actor, 'editar_usuario', 'usuario', target.id, `Datos actualizados de ${target.username}`);
  persistDb(false);
  res.json({ user: toPublicUser(target) });
});

app.delete('/api/users/:id', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  const db = getDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  if (isProtectedSuperAdmin(target)) {
    res.status(403).json({ error: 'No se puede eliminar cuenta de SuperAdmin.' });
    return;
  }
  if (target.id === req.authUser!.id) {
    res.status(400).json({ error: 'No puedes desactivar tu propia cuenta en sesión.' });
    return;
  }
  target.deletedAt = new Date().toISOString();
  target.isActive = false;
  // Revocar sesiones activas
  for (const s of db.sessions) {
    if (s.userId === target.id) s.revoked = true;
  }
  addAuditLog(req.authUser!, 'borrado_logico_usuario', 'usuario', target.id, `Usuario ${target.username} marcado como inactivo`);
  persistDb(false);
  res.json({ ok: true });
});

app.post('/api/users/:id/restore', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  const db = getDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  target.deletedAt = null;
  target.isActive = true;
  target.updatedAt = new Date().toISOString();
  addAuditLog(req.authUser!, 'restaurar_usuario', 'usuario', target.id, `Usuario ${target.username} restaurado`);
  persistDb(false);
  res.json({ user: toPublicUser(target) });
});

app.post('/api/users/:id/reset-password', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const actor = req.authUser!;
  const target = db.users.find((u) => u.id === req.params.id && !u.deletedAt);
  if (!target) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  if (isProtectedSuperAdmin(target)) {
    res.status(403).json({ error: 'Esta cuenta de SuperAdmin no se puede eliminar ni restablecer.' });
    return;
  }
  if (actor.role === 'gerente' && isAdminRole(target.role)) {
    res.status(403).json({ error: 'Gerencia no puede restablecer contraseñas de administración.' });
    return;
  }
  const provisionalPassword = `VESO-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  target.passwordHash = hashPassword(provisionalPassword);
  target.mustChangePassword = true;
  target.updatedAt = new Date().toISOString();
  const currentToken = extractBearerToken(req);
  const currentTokenHash = currentToken ? hashToken(currentToken) : null;
  for (const s of db.sessions) {
    if (s.userId === target.id && (!currentTokenHash || s.tokenHash !== currentTokenHash)) s.revoked = true;
  }
  addAuditLog(actor, 'restablecer_contrasena', 'usuario', target.id, `Clave provisional generada para ${target.username}`);
  persistDb(false);
  res.json({ provisionalPassword, user: toPublicUser(target) });
});

// ---------- CATÁLOGOS EDITABLES (Especialidades, Servicios, Combos, Colaboradores, Eventos) ----------
function makeCatalogRoutes<T extends { id: string; isActive: boolean; deletedAt: string | null }>(
  pathBase: string,
  getter: (db: ReturnType<typeof getDb>) => T[],
  sanitize: (raw: Record<string, unknown>, existing?: T) => T,
  label: string
) {
  app.get(`/api/${pathBase}`, requireAuth, (req, res) => {
    const db = getDb();
    const includeDeleted = req.query.includeDeleted === 'true' && isManagerOrAbove(req.authUser!.role);
    const items = getter(db).filter((i) => (includeDeleted ? true : !i.deletedAt));
    sendWithETag(req, res, { items });
  });

  app.post(`/api/${pathBase}`, requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
    const db = getDb();
    const item = sanitize(req.body || {});
    getter(db).unshift(item);
    addAuditLog(req.authUser!, `crear_${label}`, label, item.id, `Elemento creado en ${label}`);
    persistDb(false);
    broadcastAuthenticated('catalog:updated', { catalog: pathBase });
    res.status(201).json({ item });
  });

  app.put(`/api/${pathBase}/:id`, requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
    const db = getDb();
    const list = getter(db);
    const idx = list.findIndex((i) => i.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    list[idx] = sanitize({ ...list[idx], ...(req.body || {}) }, list[idx]);
    addAuditLog(req.authUser!, `editar_${label}`, label, req.params.id, `Elemento actualizado en ${label}`);
    persistDb(false);
    broadcastAuthenticated('catalog:updated', { catalog: pathBase });
    res.json({ item: list[idx] });
  });

  app.delete(`/api/${pathBase}/:id`, requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
    const db = getDb();
    const item = getter(db).find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    item.deletedAt = new Date().toISOString();
    item.isActive = false;
    addAuditLog(req.authUser!, `borrado_logico_${label}`, label, item.id, `Elemento desactivado en ${label}`);
    persistDb(false);
    broadcastAuthenticated('catalog:updated', { catalog: pathBase });
    res.json({ ok: true });
  });

  app.post(`/api/${pathBase}/:id/restore`, requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
    const db = getDb();
    const item = getter(db).find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    item.deletedAt = null;
    item.isActive = true;
    addAuditLog(req.authUser!, `restaurar_${label}`, label, item.id, `Elemento restaurado en ${label}`);
    persistDb(false);
    res.json({ item });
  });
}

makeCatalogRoutes<SpecialtyItem>(
  'specialties',
  (db) => db.specialties,
  (raw, existing) => ({
    id: existing?.id || newId('spec'),
    name: String(raw.name || 'Especialidad').trim().slice(0, 80),
    description: String(raw.description || '').trim().slice(0, 400),
    doctorName: String(raw.doctorName || '').trim().slice(0, 80),
    doctorTitle: String(raw.doctorTitle || '').trim().slice(0, 80),
    doctorWhatsapp: String(raw.doctorWhatsapp || '').replace(/[^0-9]/g, '').slice(0, 20),
    cardImageUrl: typeof raw.cardImageUrl === 'string' && (raw.cardImageUrl === '' || isSafeUrl(raw.cardImageUrl)) ? raw.cardImageUrl : '',
    scheduleHint: String(raw.scheduleHint || '').trim().slice(0, 80),
    isActive: raw.isActive !== false,
    deletedAt: existing?.deletedAt ?? null,
  }),
  'especialidad'
);

makeCatalogRoutes<ServiceItem>(
  'services',
  (db) => db.services,
  (raw, existing) => ({
    id: existing?.id || newId('srv'),
    specialtyId: String(raw.specialtyId || '').slice(0, 60),
    name: String(raw.name || 'Servicio').trim().slice(0, 100),
    description: String(raw.description || '').trim().slice(0, 400),
    price: Math.max(0, Math.min(10000, Number(raw.price) || 0)),
    pointsAwarded: Math.max(0, Math.min(10000, Math.round(Number(raw.pointsAwarded) || 0))),
    durationMinutes: Math.max(0, Math.min(480, Math.round(Number(raw.durationMinutes) || 0))),
    availableDays: Array.isArray(raw.availableDays) ? raw.availableDays.map((d) => String(d).trim().slice(0, 20)).filter(Boolean).slice(0, 7) : [],
    availableHours: Array.isArray(raw.availableHours) ? raw.availableHours.map((h) => String(h).trim().slice(0, 10)).filter(Boolean).slice(0, 20) : [],
    doctors: Array.isArray(raw.doctors) ? raw.doctors.map((d) => String(d).trim().slice(0, 80)).filter(Boolean).slice(0, 10) : [],
    isActive: raw.isActive !== false,
    deletedAt: existing?.deletedAt ?? null,
  }),
  'servicio'
);

makeCatalogRoutes<ComboPackage>(
  'combos',
  (db) => db.combos,
  (raw, existing) => ({
    id: existing?.id || newId('cmb'),
    title: String(raw.title || 'Combo promocional').trim().slice(0, 100),
    description: String(raw.description || '').trim().slice(0, 400),
    serviceIds: Array.isArray(raw.serviceIds) ? raw.serviceIds.map((s) => String(s).slice(0, 60)).slice(0, 15) : [],
    originalPrice: Math.max(0, Math.min(20000, Number(raw.originalPrice) || 0)),
    promoPrice: Math.max(0, Math.min(20000, Number(raw.promoPrice) || 0)),
    pointsAwarded: Math.max(0, Math.min(10000, Math.round(Number(raw.pointsAwarded) || 0))),
    validFrom: String(raw.validFrom || '').slice(0, 20),
    validUntil: raw.isIndefinite ? '' : String(raw.validUntil || '').slice(0, 20),
    isIndefinite: Boolean(raw.isIndefinite),
    isActive: raw.isActive !== false,
    deletedAt: existing?.deletedAt ?? null,
  }),
  'combo'
);

makeCatalogRoutes<CollaboratorPartner>(
  'collaborators',
  (db) => db.collaborators,
  (raw, existing) => ({
    id: existing?.id || newId('col'),
    name: String(raw.name || 'Colaborador').trim().slice(0, 80),
    ownerName: String(raw.ownerName || '').trim().slice(0, 80),
    category: String(raw.category || 'Aliado').trim().slice(0, 60),
    logoUrl: typeof raw.logoUrl === 'string' && (raw.logoUrl === '' || isSafeUrl(raw.logoUrl)) ? raw.logoUrl : '',
    description: String(raw.description || '').trim().slice(0, 400),
    vipBenefits: Array.isArray(raw.vipBenefits) ? raw.vipBenefits.map((b) => String(b).trim().slice(0, 200)).filter(Boolean).slice(0, 10) : [],
    defaultPoints: Math.max(1, Math.min(5000, Math.round(Number(raw.defaultPoints) || 15))),
    accessCode: String(raw.accessCode || existing?.accessCode || newId('VESO')).trim().slice(0, 40),
    isActive: raw.isActive !== false,
    deletedAt: existing?.deletedAt ?? null,
  }),
  'colaborador'
);

makeCatalogRoutes<EventItem>(
  'events',
  (db) => db.events,
  (raw, existing) => ({
    id: existing?.id || newId('evt'),
    title: String(raw.title || 'Evento').trim().slice(0, 100),
    description: String(raw.description || '').trim().slice(0, 500),
    date: String(raw.date || '').slice(0, 20),
    time: String(raw.time || '').slice(0, 10),
    location: String(raw.location || '').trim().slice(0, 120),
    imageUrl: typeof raw.imageUrl === 'string' && (raw.imageUrl === '' || isSafeUrl(raw.imageUrl)) ? raw.imageUrl : '',
    capacity: Math.max(1, Math.min(5000, Math.round(Number(raw.capacity) || 30))),
    registeredUserIds: existing?.registeredUserIds ?? [],
    isActive: raw.isActive !== false,
    deletedAt: existing?.deletedAt ?? null,
  }),
  'evento'
);

app.post('/api/events/:id/rsvp', requireAuth, (req, res) => {
  const db = getDb();
  const evt = db.events.find((e) => e.id === req.params.id && !e.deletedAt && e.isActive);
  if (!evt) {
    res.status(404).json({ error: 'Evento no disponible.' });
    return;
  }
  const uid = req.authUser!.id;
  const idx = evt.registeredUserIds.indexOf(uid);
  let joined = false;
  if (idx === -1) {
    if (evt.registeredUserIds.length >= evt.capacity) {
      res.status(409).json({ error: 'Este evento ya alcanzó su cupo máximo.' });
      return;
    }
    evt.registeredUserIds.push(uid);
    joined = true;
  } else {
    evt.registeredUserIds.splice(idx, 1);
  }
  persistDb(false);
  res.json({ joined, registeredCount: evt.registeredUserIds.length });
});

app.post('/api/events/:id/info-request', requireAuth, (req, res) => {
  const me = req.authUser!;
  if (me.role !== 'paciente') {
    res.status(403).json({ error: 'Solo los pacientes solicitan información de eventos.' });
    return;
  }
  const db = getDb();
  const evt = db.events.find((e) => e.id === req.params.id && !e.deletedAt && e.isActive);
  if (!evt) {
    res.status(404).json({ error: 'Evento no encontrado.' });
    return;
  }
  const message = String(req.body?.message || '').trim().slice(0, 400);
  const now = new Date().toISOString();
  const ntf: NotificationItem = {
    id: newId('ntf'),
    title: `Consulta sobre evento: ${evt.title}`,
    body: `${me.fullName} (@${me.username}${me.phone ? ` · ${me.phone}` : ''}) solicita información sobre "${evt.title}"${message ? `: ${message}` : '.'}`,
    category: 'evento',
    recipientUserIds: [],
    recipientRoles: ['superadmin', 'admin', 'gerente'],
    createdByUserId: me.id,
    createdByName: me.fullName,
    createdAt: now,
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(me, 'solicitar_info_evento', 'evento', evt.id, `Consulta sobre ${evt.title}`);
  persistDb(false);
  sendEventToUsers([], ['superadmin', 'admin', 'gerente'], 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  res.status(201).json({ ok: true });
});

// ---------- GIFT CARDS DIGITALES, MEMBRESÍA VIP Y ESCANEO QR ----------
app.get('/api/gift-cards', requireAuth, (req, res) => {
  const db = getDb();
  if (expireGiftCardsIfNeeded(db)) persistDb(false);
  const me = req.authUser!;
  let list = db.giftCards.filter((gc) => !gc.deletedAt);
  if (me.role === 'paciente') {
    list = list.filter((gc) => gc.ownerUserId === me.id || gc.issuedByUserId === me.id);
  } else if (me.role === 'colaborador') {
    res.status(403).json({ error: 'Usa el escáner QR para consultar la tarjeta de un cliente.' });
    return;
  }
  sendWithETag(req, res, paginate(list, req.query.page, req.query.limit));
});

// Crear o asignar Gift Card (Admin/Gerente/Empleado -> cualquier usuario VIP o recargable; Paciente -> Gift Card temporal de 3 días máx $50 a otro usuario)
const createGiftCardSchema = z.object({
  ownerUserId: z.string().min(2),
  cardType: z.enum(['vip', 'regalo_temporal']).default('vip'),
  balanceUsd: z.number().min(0).max(10000).default(0),
  points: z.number().int().min(0).max(100000).default(0),
  note: z.string().max(200).default(''),
  imageUrl: z.string().max(400).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

app.post('/api/gift-cards', requireAuth, (req, res) => {
  const parsed = createGiftCardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos de Gift Card inválidos.' });
    return;
  }
  const db = getDb();
  const me = req.authUser!;
  const d = parsed.data;
  const recipient = db.users.find((u) => u.id === d.ownerUserId && !u.deletedAt && u.isActive);
  if (!recipient) {
    res.status(404).json({ error: 'Usuario destinatario no encontrado.' });
    return;
  }
  if (!isOperationalRole(me.role)) {
    // Paciente solo puede regalar una Gift Card temporal válida por 3 días (máx $50)
    if (d.cardType !== 'regalo_temporal') {
      res.status(403).json({ error: 'Solo puedes enviar una Gift Card temporal de regalo (3 días).' });
      return;
    }
    if (recipient.id === me.id) {
      res.status(400).json({ error: 'Selecciona a otro usuario para regalar la Gift Card.' });
      return;
    }
    if (d.balanceUsd <= 0) {
      res.status(400).json({ error: 'Ingresa un valor en dólares mayor a $0 para regalar.' });
      return;
    }
  }
  if (d.cardType === 'regalo_temporal' && d.balanceUsd > 50) {
    res.status(400).json({ error: 'El valor máximo para regalar una Gift Card temporal es $50 USD.' });
    return;
  }
  if (d.cardType === 'vip') {
    const existingVip = db.giftCards.find((g) => !g.deletedAt && g.ownerUserId === recipient.id && g.cardType === 'vip');
    if (existingVip) {
      res.status(409).json({ error: 'Este usuario ya tiene una Gift Card VIP. Usa la opción de recarga o edición.' });
      return;
    }
  }
  const effectivePoints = d.points;
  const now = new Date();
  let expiresAt: string | null = null;
  let validFromLabel = '';
  let validUntilLabel = '';
  if (d.cardType === 'regalo_temporal') {
    const baseDate = d.startDate
      ? new Date(`${d.startDate}T00:00:00-05:00`)
      : now;
    const validStart = Number.isNaN(baseDate.getTime()) ? now : baseDate;
    const expiryDate = new Date(validStart.getTime() + 3 * 24 * 60 * 60 * 1000);
    expiresAt = expiryDate.toISOString();
    validFromLabel = validStart.toLocaleDateString('es-EC');
    validUntilLabel = expiryDate.toLocaleDateString('es-EC');
  } else if (d.expiresInDays) {
    expiresAt = new Date(now.getTime() + d.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  }

  const rawNote = d.note.trim();
  const giftNote =
    d.cardType === 'regalo_temporal'
      ? [
          `De parte de: ${me.fullName}`,
          validFromLabel && validUntilLabel ? `Válida del ${validFromLabel} al ${validUntilLabel} (3 días)` : 'Válida por 3 días',
          rawNote || 'Regalo temporal (pago previo).',
        ].join(' · ')
      : rawNote || 'Membresía VIP VESO';

  const gc: GiftCardRecord = {
    id: newId('gc'),
    code: generateUniqueGiftCardCode(db, recipient.fullName || recipient.username),
    ownerUserId: recipient.id,
    ownerName: recipient.fullName,
    issuedByUserId: me.id,
    issuedByName: me.fullName,
    cardType: d.cardType,
    status: 'activa',
    balanceUsd: Number(d.balanceUsd.toFixed(2)),
    points: effectivePoints,
    imageUrl: d.imageUrl && isSafeUrl(d.imageUrl) ? d.imageUrl : db.config.giftCardImageUrl || '',
    note: giftNote,
    expiresAt,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    deletedAt: null,
    transactions: [
      {
        id: newId('gtx'),
        type: 'emision',
        amountUsd: Number(d.balanceUsd.toFixed(2)),
        pointsDelta: effectivePoints,
        note: d.cardType === 'regalo_temporal' ? `De parte de: ${me.fullName} · Gift Card temporal regalada (3 días)${rawNote ? ` · ${rawNote}` : ''}` : 'Emisión de Gift Card digital',
        byUserId: me.id,
        byUserName: me.fullName,
        at: now.toISOString(),
      },
    ],
  };
  db.giftCards.unshift(gc);
  if (d.cardType === 'vip' && isOperationalRole(me.role)) {
    recipient.isVip = true;
    recipient.vipSince = recipient.vipSince || now.toISOString();
  }
  if (effectivePoints > 0) recipient.points += effectivePoints;

  // Notificación interna instantánea al destinatario
  const ntf: NotificationItem = {
    id: newId('ntf'),
    title: d.cardType === 'regalo_temporal' ? `¡Recibiste una Gift Card de ${me.fullName}!` : 'Tu Gift Card VESO está lista',
    body:
      d.cardType === 'regalo_temporal'
        ? `De parte de: ${me.fullName}. Te envió la tarjeta ${gc.code}${gc.balanceUsd > 0 ? ` con $${gc.balanceUsd.toFixed(2)}` : ''}. Válida por 3 días${validFromLabel ? ` (${validFromLabel} al ${validUntilLabel})` : ''}${rawNote ? ` · "${rawNote}"` : ''}.`
        : `${me.fullName} te envió la tarjeta ${gc.code}${gc.balanceUsd > 0 ? ` con $${gc.balanceUsd.toFixed(2)}` : ''}${gc.points > 0 ? ` y ${gc.points} puntos` : ''}.`,
    category: 'vip',
    recipientUserIds: [recipient.id],
    recipientRoles: [],
    createdByUserId: me.id,
    createdByName: me.fullName,
    createdAt: now.toISOString(),
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(me, 'emitir_giftcard', 'gift_card', gc.id, `Gift Card ${gc.code} para ${recipient.fullName} ($${gc.balanceUsd}, ${gc.points} pts)`);
  persistDb(false);
  sendEventToUser(recipient.id, 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  sendEventToUser(recipient.id, 'giftcard:updated', { code: gc.code });
  res.status(201).json({ giftCard: gc });
});

// Recarga, consumo, ajuste de puntos o estado (activa/desactivada/anulada)
const mutateGiftCardSchema = z.object({
  action: z.enum(['recarga', 'consumo', 'puntos', 'estado']),
  amountUsd: z.number().min(0).max(10000).optional(),
  pointsDelta: z.number().int().min(-50000).max(50000).optional(),
  status: z.enum(['activa', 'desactivada', 'anulada']).optional(),
  note: z.string().max(200).optional(),
});

app.post('/api/gift-cards/:id/mutate', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado'), (req, res) => {
  const parsed = mutateGiftCardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Operación sobre Gift Card inválida.' });
    return;
  }
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const gc = db.giftCards.find((g) => g.id === req.params.id && !g.deletedAt);
  if (!gc) {
    res.status(404).json({ error: 'Gift Card no encontrada.' });
    return;
  }
  const owner = db.users.find((u) => u.id === gc.ownerUserId);
  const now = new Date().toISOString();
  const { action, amountUsd = 0, pointsDelta = 0, status, note = '' } = parsed.data;

  if (action === 'recarga') {
    if (amountUsd <= 0) return res.status(400).json({ error: 'Indica un monto mayor a $0.' });
    gc.balanceUsd = Number((gc.balanceUsd + amountUsd).toFixed(2));
    gc.transactions.unshift({
      id: newId('gtx'),
      type: 'recarga',
      amountUsd,
      pointsDelta: 0,
      note: note || 'Recarga de saldo',
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  } else if (action === 'consumo') {
    if (gc.status === 'vencida') return res.status(400).json({ error: 'Gift Card Vencida' });
    if (gc.status !== 'activa') return res.status(400).json({ error: 'La Gift Card no está activa.' });
    if (amountUsd <= 0 || amountUsd > gc.balanceUsd) return res.status(400).json({ error: 'Saldo insuficiente en la Gift Card.' });
    gc.balanceUsd = Number((gc.balanceUsd - amountUsd).toFixed(2));
    gc.transactions.unshift({
      id: newId('gtx'),
      type: 'consumo',
      amountUsd: -amountUsd,
      pointsDelta: 0,
      note: note || 'Consumo aplicado',
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  } else if (action === 'puntos') {
    gc.points = Math.max(0, gc.points + pointsDelta);
    if (owner) owner.points = Math.max(0, owner.points + pointsDelta);
    gc.transactions.unshift({
      id: newId('gtx'),
      type: pointsDelta >= 0 ? 'puntos_sumados' : 'puntos_canjeados',
      amountUsd: 0,
      pointsDelta,
      note: note || 'Ajuste de puntos',
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  } else if (action === 'estado' && status) {
    gc.status = status;
    gc.transactions.unshift({
      id: newId('gtx'),
      type: 'estado',
      amountUsd: 0,
      pointsDelta: 0,
      note: note || `Estado cambiado a ${status}`,
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  }
  gc.updatedAt = now;
  addAuditLog(req.authUser!, `giftcard_${action}`, 'gift_card', gc.id, `${gc.code}: ${action} (${amountUsd || pointsDelta || status || ''})`);
  persistDb(false);
  if (owner) sendEventToUser(owner.id, 'giftcard:updated', { code: gc.code, status: gc.status });
  res.json({ giftCard: gc });
});

// Escaneo QR de colaborador y gerente (consulta completa de paciente + Gift Card)
app.get('/api/qr/lookup/:code', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  if (!applyRateLimit(req, res, 'qr_lookup', 40, 60_000)) return;
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const gc = findGiftCardByCode(db, req.params.code);
  if (!gc) {
    res.status(404).json({ error: 'Código QR no encontrado en VESO Integral.' });
    return;
  }
  const owner = db.users.find((u) => u.id === gc.ownerUserId);
  res.json({
    giftCard: {
      id: gc.id,
      code: gc.code,
      ownerUserId: gc.ownerUserId,
      ownerName: gc.ownerName,
      isVip: Boolean(owner?.isVip),
      cardType: gc.cardType,
      status: gc.status,
      points: gc.points,
      balanceUsd: gc.balanceUsd,
      expiresAt: gc.expiresAt,
      note: gc.note,
      imageUrl: gc.imageUrl || db.config.giftCardImageUrl || '',
    },
    patient: owner
      ? {
          id: owner.id,
          username: owner.username,
          fullName: owner.fullName,
          phone: owner.phone,
          nationalId: owner.nationalId || owner.formResponses?.cedula || '',
          diseases: owner.diseases || [],
          isVip: owner.isVip,
          points: owner.points,
          avatarUrl: owner.avatarUrl,
          isActive: owner.isActive,
        }
      : null,
    expiredMessage: gc.status === 'vencida' ? 'Gift Card Vencida' : null,
  });
});

const qrManageSchema = z.object({
  code: z.string().trim().min(4).max(40),
  balanceDelta: z.number().min(-10000).max(10000).optional(),
  pointsDelta: z.number().int().min(-50000).max(50000).optional(),
  status: z.enum(['activa', 'desactivada', 'anulada']).optional(),
  note: z.string().max(200).optional(),
  patientUpdates: z
    .object({
      fullName: z.string().trim().min(2).max(100).optional(),
      phone: z.string().trim().max(30).optional(),
      nationalId: z.string().trim().max(30).optional(),
      diseases: z.array(z.string().trim().max(80)).max(20).optional(),
      isVip: z.boolean().optional(),
    })
    .optional(),
});

app.post('/api/qr/manage', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  const parsed = qrManageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Revisa los valores ingresados para actualizar la ficha.' });
    return;
  }
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const gc = findGiftCardByCode(db, parsed.data.code);
  if (!gc) {
    res.status(404).json({ error: 'Tarjeta no encontrada.' });
    return;
  }
  const owner = db.users.find((u) => u.id === gc.ownerUserId);
  const now = new Date().toISOString();
  const { balanceDelta = 0, pointsDelta = 0, status, note = '', patientUpdates } = parsed.data;

  if (patientUpdates && owner) {
    if (typeof patientUpdates.nationalId === 'string') {
      const nextNid = patientUpdates.nationalId.trim().slice(0, 30);
      if (nextNid && findUserByNationalId(db, nextNid, owner.id)) {
        res.status(409).json({ error: 'Ya existe una cuenta registrada con este número de cédula.' });
        return;
      }
      owner.nationalId = nextNid;
      owner.formResponses = { ...(owner.formResponses || {}), cedula: nextNid };
    }
    if (patientUpdates.fullName) {
      owner.fullName = patientUpdates.fullName;
      gc.ownerName = patientUpdates.fullName;
    }
    if (typeof patientUpdates.phone === 'string') owner.phone = patientUpdates.phone;
    if (Array.isArray(patientUpdates.diseases)) owner.diseases = patientUpdates.diseases;
    if (typeof patientUpdates.isVip === 'boolean') owner.isVip = patientUpdates.isVip;
    owner.updatedAt = now;
  }

  if (balanceDelta !== 0) {
    const nextBalance = Number((gc.balanceUsd + balanceDelta).toFixed(2));
    if (nextBalance < 0) {
      res.status(400).json({ error: 'El saldo de la Gift Card no puede quedar negativo.' });
      return;
    }
    gc.balanceUsd = nextBalance;
    gc.transactions.unshift({
      id: newId('gtx'),
      type: balanceDelta > 0 ? 'recarga' : 'consumo',
      amountUsd: balanceDelta,
      pointsDelta: 0,
      note: note.trim() || (balanceDelta > 0 ? 'Recarga desde QR' : 'Descuento desde QR'),
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  }

  if (pointsDelta !== 0) {
    gc.points = Math.max(0, gc.points + pointsDelta);
    if (owner) owner.points = Math.max(0, owner.points + pointsDelta);
    gc.transactions.unshift({
      id: newId('gtx'),
      type: pointsDelta > 0 ? 'puntos_sumados' : 'puntos_canjeados',
      amountUsd: 0,
      pointsDelta,
      note: note.trim() || (pointsDelta > 0 ? 'Puntos sumados desde QR' : 'Puntos descontados desde QR'),
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  }

  if (status) {
    gc.status = status;
    gc.transactions.unshift({
      id: newId('gtx'),
      type: 'estado',
      amountUsd: 0,
      pointsDelta: 0,
      note: note.trim() || `Estado actualizado a ${status} desde QR`,
      byUserId: req.authUser!.id,
      byUserName: req.authUser!.fullName,
      at: now,
    });
  }

  gc.updatedAt = now;
  addAuditLog(
    req.authUser!,
    'gestionar_qr_paciente',
    'gift_card',
    gc.id,
    `${gc.code}: saldo ${balanceDelta || 0}, pts ${pointsDelta || 0}, estado ${status || gc.status}`
  );
  persistDb(false);
  if (owner) sendEventToUser(owner.id, 'giftcard:updated', { code: gc.code, status: gc.status });
  res.json({
    ok: true,
    giftCard: {
      id: gc.id,
      code: gc.code,
      ownerUserId: gc.ownerUserId,
      ownerName: gc.ownerName,
      isVip: Boolean(owner?.isVip),
      cardType: gc.cardType,
      status: gc.status,
      points: gc.points,
      balanceUsd: gc.balanceUsd,
      expiresAt: gc.expiresAt,
      note: gc.note,
      imageUrl: gc.imageUrl || db.config.giftCardImageUrl || '',
    },
    patient: owner
      ? {
          id: owner.id,
          username: owner.username,
          fullName: owner.fullName,
          phone: owner.phone,
          nationalId: owner.nationalId || owner.formResponses?.cedula || '',
          diseases: owner.diseases || [],
          isVip: owner.isVip,
          points: owner.points,
          avatarUrl: owner.avatarUrl,
          isActive: owner.isActive,
        }
      : null,
  });
});

const qrAssignSchema = z.object({
  code: z.string().trim().min(4).max(40),
  points: z.number().int().min(1).max(2000),
  note: z.string().max(160).optional(),
});

app.post('/api/qr/assign-points', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  const parsed = qrAssignSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos para asignar puntos.' });
    return;
  }
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const gc = findGiftCardByCode(db, parsed.data.code);
  if (!gc) {
    res.status(404).json({ error: 'Tarjeta no encontrada.' });
    return;
  }
  if (gc.status === 'vencida') {
    res.status(400).json({ error: 'Gift Card Vencida' });
    return;
  }
  if (gc.status !== 'activa') {
    res.status(400).json({ error: `La tarjeta se encuentra ${gc.status}.` });
    return;
  }
  const owner = db.users.find((u) => u.id === gc.ownerUserId);
  const now = new Date().toISOString();
  gc.points += parsed.data.points;
  gc.updatedAt = now;
  gc.transactions.unshift({
    id: newId('gtx'),
    type: 'puntos_sumados',
    amountUsd: 0,
    pointsDelta: parsed.data.points,
    note: parsed.data.note || `Puntos asignados por ${req.authUser!.fullName}`,
    byUserId: req.authUser!.id,
    byUserName: req.authUser!.fullName,
    at: now,
  });
  if (owner) {
    owner.points += parsed.data.points;
    const ntf: NotificationItem = {
      id: newId('ntf'),
      title: '¡Sumaste puntos VIP VESO!',
      body: `${req.authUser!.fullName} asignó +${parsed.data.points} puntos a tu tarjeta ${gc.code}.`,
      category: 'puntos',
      recipientUserIds: [owner.id],
      recipientRoles: [],
      createdByUserId: req.authUser!.id,
      createdByName: req.authUser!.fullName,
      createdAt: now,
      readByUserIds: [],
      deletedAt: null,
    };
    db.notifications.unshift(ntf);
    sendEventToUser(owner.id, 'notification:new', ntf);
    void sendWebPushForNotification(ntf);
    sendEventToUser(owner.id, 'giftcard:updated', { code: gc.code, points: gc.points });
  }
  addAuditLog(req.authUser!, 'asignar_puntos_qr', 'gift_card', gc.id, `+${parsed.data.points} pts en ${gc.code}`);
  persistDb(false);
  res.json({ ok: true, code: gc.code, newPoints: gc.points, ownerName: gc.ownerName });
});

// Solicitudes formales de Gift Card VESO (independientes de colaboradores)
app.get('/api/gift-card-requests', requireAuth, (req, res) => {
  const db = getDb();
  const me = req.authUser!;
  if (me.role === 'colaborador') {
    res.status(403).json({ error: 'Acceso no autorizado.' });
    return;
  }
  const all = db.giftCardRequests || [];
  const items = isOperationalRole(me.role)
    ? all
    : all.filter((r) => r.requesterUserId === me.id);
  const hasPreviousVip =
    db.giftCards.some((g) => !g.deletedAt && g.ownerUserId === me.id && g.cardType === 'vip') ||
    all.some((r) => r.requesterUserId === me.id && r.status === 'aprobada');
  res.json({ items, isFirstTime: !hasPreviousVip });
});

const giftCardRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  nationalId: z.string().trim().min(5).max(20),
  amountUsd: z.number().min(1).max(10000),
  confirmPassword: z.string().min(1).max(128),
  requestType: z.enum(['nueva', 'recarga']).optional().default('nueva'),
  giftCardId: z.string().optional(),
  paymentBank: z.string().trim().max(80).optional().default(''),
  paymentReceipt: z.string().trim().max(80).optional().default(''),
  paymentNote: z.string().max(250).optional().default(''),
  note: z.string().max(250).optional(),
});

app.post('/api/gift-card-requests', requireAuth, (req, res) => {
  const me = req.authUser!;
  if (me.role !== 'paciente') {
    res.status(403).json({ error: 'Los roles de Empleado, Gerente, Admin y SuperAdmin no solicitan Gift Cards; las administran.' });
    return;
  }
  const parsed = giftCardRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Completa nombre, cédula, valor válido y confirma tu contraseña.' });
    return;
  }
  if (!verifyPassword(parsed.data.confirmPassword, me.passwordHash)) {
    res.status(401).json({ error: 'La contraseña de confirmación no coincide.' });
    return;
  }
  const db = getDb();
  if (!Array.isArray(db.giftCardRequests)) db.giftCardRequests = [];

  const existingVipCard = db.giftCards.find((g) => !g.deletedAt && g.ownerUserId === me.id && g.cardType === 'vip');
  if (existingVipCard && parsed.data.requestType === 'nueva') {
    res.status(409).json({ error: 'Ya cuentas con tu Gift Card VIP. Utiliza la opción Recargar Gift Card.' });
    return;
  }
  const effectiveType: 'nueva' | 'recarga' = existingVipCard ? 'recarga' : 'nueva';
  const isFirstTime = effectiveType === 'nueva' && !db.giftCardRequests.some((r) => r.requesterUserId === me.id && r.status === 'aprobada');
  const bonusPoints = isFirstTime ? 25 : 0;
  const now = new Date().toISOString();

  const pBank = String(parsed.data.paymentBank || '').trim().slice(0, 80);
  const pReceipt = String(parsed.data.paymentReceipt || '').trim().slice(0, 80);
  const composedPaymentNote =
    [pBank ? `Banco: ${pBank}` : '', pReceipt ? `Comprobante: ${pReceipt}` : ''].filter(Boolean).join(' · ') ||
    String(parsed.data.paymentNote || parsed.data.note || '').trim().slice(0, 250);

  const requestRecord: GiftCardRequest = {
    id: newId('gcr'),
    requesterUserId: me.id,
    requesterUsername: me.username,
    fullName: parsed.data.fullName,
    nationalId: parsed.data.nationalId,
    amountUsd: Number(parsed.data.amountUsd.toFixed(2)),
    isFirstTime,
    bonusPoints,
    requestType: effectiveType,
    giftCardId: existingVipCard?.id || undefined,
    paymentBank: pBank || undefined,
    paymentReceipt: pReceipt || undefined,
    paymentNote: composedPaymentNote,
    status: 'pendiente',
    createdAt: now,
    resolvedAt: null,
    resolvedByUserId: null,
    resolvedByName: null,
    note: String(parsed.data.note || '').trim().slice(0, 250),
  };

  db.giftCardRequests.unshift(requestRecord);
  const ntf: NotificationItem = {
    id: newId('ntf'),
    title: effectiveType === 'recarga' ? 'Solicitud de recarga Gift Card' : 'Solicitud de Gift Card VESO',
    body: `${requestRecord.fullName} (CI: ${requestRecord.nationalId}) solicita ${effectiveType === 'recarga' ? 'recargar' : 'una Gift Card VESO por'} $${requestRecord.amountUsd.toFixed(2)}${requestRecord.paymentNote ? ` · Ref: ${requestRecord.paymentNote}` : ''}${isFirstTime ? ' (+25 pts primera vez)' : ''}.`,
    category: 'vip',
    recipientUserIds: [],
    recipientRoles: ['empleado', 'gerente', 'admin', 'superadmin'],
    createdByUserId: me.id,
    createdByName: me.fullName,
    createdAt: now,
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(me, effectiveType === 'recarga' ? 'solicitar_recarga_giftcard' : 'solicitar_giftcard', 'gift_card_request', requestRecord.id, `${effectiveType} de $${requestRecord.amountUsd.toFixed(2)} (CI ${requestRecord.nationalId})`);
  persistDb(false);
  sendEventToUsers([], ['empleado', 'gerente', 'admin', 'superadmin'], 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  sendEventToUsers([], ['empleado', 'gerente', 'admin', 'superadmin'], 'giftcard:updated', { requestId: requestRecord.id });
  res.status(201).json({ request: requestRecord });
});

app.post('/api/gift-card-requests/:id/resolve', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado'), (req, res) => {
  const action = req.body?.action === 'rechazar' ? 'rechazar' : 'aprobar';
  const db = getDb();
  if (!Array.isArray(db.giftCardRequests)) db.giftCardRequests = [];
  const item = db.giftCardRequests.find((r) => r.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Solicitud no encontrada.' });
    return;
  }
  if (item.status !== 'pendiente') {
    res.status(409).json({ error: 'Esta solicitud ya fue procesada.' });
    return;
  }
  const actor = req.authUser!;
  const now = new Date().toISOString();
  item.resolvedAt = now;
  item.resolvedByUserId = actor.id;
  item.resolvedByName = actor.fullName;

  if (action === 'rechazar') {
    item.status = 'rechazada';
    const ntf: NotificationItem = {
      id: newId('ntf'),
      title: 'Solicitud de Gift Card no aprobada',
      body: `Tu solicitud de Gift Card VESO por $${item.amountUsd.toFixed(2)} fue revisada por ${actor.fullName} y no pudo aprobarse en este momento.`,
      category: 'vip',
      recipientUserIds: [item.requesterUserId],
      recipientRoles: [],
      createdByUserId: actor.id,
      createdByName: actor.fullName,
      createdAt: now,
      readByUserIds: [],
      deletedAt: null,
    };
    db.notifications.unshift(ntf);
    addAuditLog(actor, 'rechazar_giftcard_request', 'gift_card_request', item.id, `Rechazada solicitud de ${item.fullName}`);
    persistDb(false);
    sendEventToUser(item.requesterUserId, 'notification:new', ntf);
    void sendWebPushForNotification(ntf);
    sendEventToUser(item.requesterUserId, 'giftcard:updated', { requestId: item.id });
    res.json({ request: item });
    return;
  }

  // Aprobar: si es recarga o ya tiene Gift Card VIP, recargar la existente; si no, emitir nueva única con la imagen oficial
  item.status = 'aprobada';
  const recipient = db.users.find((u) => u.id === item.requesterUserId);
  const existingVip = db.giftCards.find(
    (g) => !g.deletedAt && g.ownerUserId === item.requesterUserId && g.cardType === 'vip'
  );
  let giftCard: GiftCardRecord;
  if (existingVip) {
    existingVip.balanceUsd = Number((existingVip.balanceUsd + item.amountUsd).toFixed(2));
    if (!existingVip.imageUrl && db.config.giftCardImageUrl) {
      existingVip.imageUrl = db.config.giftCardImageUrl;
    }
    existingVip.updatedAt = now;
    existingVip.transactions.unshift({
      id: newId('gtx'),
      type: 'recarga',
      amountUsd: item.amountUsd,
      pointsDelta: 0,
      note: `Recarga aprobada${item.paymentNote ? ` · ${item.paymentNote}` : ''}`,
      byUserId: actor.id,
      byUserName: actor.fullName,
      at: now,
    });
    giftCard = existingVip;
  } else {
    giftCard = {
      id: newId('gc'),
      code: generateUniqueGiftCardCode(db, item.fullName),
      ownerUserId: item.requesterUserId,
      ownerName: item.fullName,
      issuedByUserId: actor.id,
      issuedByName: actor.fullName,
      cardType: 'vip',
      status: 'activa',
      balanceUsd: item.amountUsd,
      points: item.bonusPoints,
      imageUrl: db.config.giftCardImageUrl || '',
      note: `Gift Card VESO (CI: ${item.nationalId})`,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      transactions: [
        {
          id: newId('gtx'),
          type: 'emision',
          amountUsd: item.amountUsd,
          pointsDelta: item.bonusPoints,
          note: item.bonusPoints > 0 ? 'Emisión aprobada +25 pts regalo primera vez' : 'Emisión aprobada',
          byUserId: actor.id,
          byUserName: actor.fullName,
          at: now,
        },
      ],
    };
    db.giftCards.unshift(giftCard);
  }
  if (recipient) {
    recipient.isVip = true;
    recipient.vipSince = recipient.vipSince || now;
    if (!existingVip && item.bonusPoints > 0) recipient.points += item.bonusPoints;
  }
  const ntf: NotificationItem = {
    id: newId('ntf'),
    title: existingVip ? '¡Tu recarga VIP fue aprobada!' : '¡Tu Gift Card VESO fue aprobada!',
    body: existingVip
      ? `Se acreditaron $${item.amountUsd.toFixed(2)} a tu tarjeta ${giftCard.code}. Nuevo saldo: $${giftCard.balanceUsd.toFixed(2)}.`
      : `Tu tarjeta ${giftCard.code} está activa con $${giftCard.balanceUsd.toFixed(2)}${item.bonusPoints > 0 ? ` y +${item.bonusPoints} puntos de regalo` : ''}.`,
    category: 'vip',
    recipientUserIds: [item.requesterUserId],
    recipientRoles: [],
    createdByUserId: actor.id,
    createdByName: actor.fullName,
    createdAt: now,
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(actor, existingVip ? 'aprobar_recarga_giftcard' : 'aprobar_giftcard_request', 'gift_card', giftCard.id, `${existingVip ? 'Recarga' : 'Emisión'} ${giftCard.code} para ${item.fullName} ($${item.amountUsd})`);
  persistDb(false);
  sendEventToUser(item.requesterUserId, 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  sendEventToUser(item.requesterUserId, 'giftcard:updated', { code: giftCard.code });
  res.json({ request: item, giftCard });
});

// Solicitud heredada de membresía VIP solo para pacientes
app.post('/api/vip/request', requireAuth, (req, res) => {
  const me = req.authUser!;
  if (me.role !== 'paciente') {
    res.status(403).json({ error: 'Los roles de Gerente, Admin y SuperAdmin no solicitan Gift Cards.' });
    return;
  }
  const db = getDb();
  const note = String(req.body?.note || 'Solicitud de membresía VIP y Gift Card digital.').slice(0, 250);
  const now = new Date().toISOString();
  const ntf: NotificationItem = {
    id: newId('ntf'),
    title: 'Nueva solicitud VIP / Gift Card',
    body: `${me.fullName} (@${me.username}) solicitó su Gift Card VIP: ${note}`,
    category: 'vip',
    recipientUserIds: [],
    recipientRoles: ['superadmin', 'admin', 'gerente'],
    createdByUserId: me.id,
    createdByName: me.fullName,
    createdAt: now,
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(me, 'solicitar_vip', 'usuario', me.id, 'Solicitud de membresía VIP enviada');
  persistDb(false);
  sendEventToUsers([], ['superadmin', 'admin', 'gerente'], 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  res.status(201).json({ ok: true });
});

// ---------- RESERVAS DE SERVICIOS (CARRITO + GIFT CARD + PUNTOS) ----------
app.get('/api/bookings', requireAuth, (req, res) => {
  const db = getDb();
  const me = req.authUser!;
  let list = db.bookings.filter((b) => !b.deletedAt);
  if (me.role === 'paciente') {
    list = list.filter((b) => b.patientUserId === me.id);
  } else if (me.role === 'colaborador') {
    res.status(403).json({ error: 'Acceso no autorizado a reservas clínicas.' });
    return;
  }
  sendWithETag(req, res, paginate(list, req.query.page, req.query.limit));
});

const createBookingSchema = z.object({
  patientUserId: z.string().optional(),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(['service', 'combo']),
        doctor: z.string().max(80).default('Por asignar'),
        day: z.string().max(30).default('Por confirmar'),
        hour: z.string().max(15).default('09:00'),
      })
    )
    .min(1)
    .max(15),
  giftCardCode: z.string().max(40).nullable().optional(),
  applyGiftCardUsd: z.number().min(0).max(10000).optional(),
  paymentNote: z.string().max(250).default(''),
});

app.post('/api/bookings', requireAuth, (req, res) => {
  const me = req.authUser!;
  if (me.role !== 'paciente') {
    res.status(403).json({ error: 'Solo los pacientes pueden crear reservas. Tu rol administra las reservas existentes.' });
    return;
  }
  const parsed = createBookingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Selecciona al menos un servicio para reservar.' });
    return;
  }
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const targetPatient = me;

  // Cálculo autoritativo en el servidor (nunca confiar en precios del navegador)
  const resolvedItems = [];
  let totalUsd = 0;
  let pointsEarned = 0;
  for (const rawItem of parsed.data.items) {
    if (rawItem.kind === 'service') {
      const srv = db.services.find((s) => s.id === rawItem.id && !s.deletedAt && s.isActive);
      if (!srv) return res.status(400).json({ error: 'Uno de los servicios seleccionados no está disponible.' });
      totalUsd += srv.price;
      pointsEarned += srv.pointsAwarded;
      resolvedItems.push({
        id: srv.id,
        kind: 'service' as const,
        name: srv.name,
        price: srv.price,
        points: srv.pointsAwarded,
        doctor: rawItem.doctor,
        day: rawItem.day,
        hour: rawItem.hour,
      });
    } else {
      const cmb = db.combos.find((c) => c.id === rawItem.id && !c.deletedAt && c.isActive);
      if (!cmb) return res.status(400).json({ error: 'Uno de los combos seleccionados no está disponible.' });
      totalUsd += cmb.promoPrice;
      pointsEarned += cmb.pointsAwarded;
      resolvedItems.push({
        id: cmb.id,
        kind: 'combo' as const,
        name: cmb.title,
        price: cmb.promoPrice,
        points: cmb.pointsAwarded,
        doctor: rawItem.doctor,
        day: rawItem.day,
        hour: rawItem.hour,
      });
    }
  }

  let giftCardDiscountUsd = 0;
  let usedGiftCard: GiftCardRecord | undefined;
  const now = new Date().toISOString();
  if (parsed.data.giftCardCode && (parsed.data.applyGiftCardUsd || 0) > 0) {
    const candidate = findGiftCardByCode(db, parsed.data.giftCardCode);
    usedGiftCard = candidate && candidate.ownerUserId === targetPatient.id ? candidate : undefined;
    if (!usedGiftCard) return res.status(404).json({ error: 'Gift Card no encontrada para este usuario.' });
    if (usedGiftCard.status === 'vencida') return res.status(400).json({ error: 'Gift Card Vencida' });
    if (usedGiftCard.status !== 'activa') return res.status(400).json({ error: 'La Gift Card no está activa.' });
    const reqDiscount = Math.min(parsed.data.applyGiftCardUsd || 0, usedGiftCard.balanceUsd, totalUsd);
    giftCardDiscountUsd = Number(reqDiscount.toFixed(2));
    usedGiftCard.balanceUsd = Number((usedGiftCard.balanceUsd - giftCardDiscountUsd).toFixed(2));
    usedGiftCard.updatedAt = now;
    usedGiftCard.transactions.unshift({
      id: newId('gtx'),
      type: 'consumo',
      amountUsd: -giftCardDiscountUsd,
      pointsDelta: 0,
      note: 'Aplicado a reserva de servicios',
      byUserId: me.id,
      byUserName: me.fullName,
      at: now,
    });
  }

  const booking = {
    id: newId('bok'),
    patientUserId: targetPatient.id,
    patientName: targetPatient.fullName,
    items: resolvedItems,
    totalUsd: Number(totalUsd.toFixed(2)),
    giftCardCode: usedGiftCard ? usedGiftCard.code : null,
    giftCardDiscountUsd,
    finalUsd: Number(Math.max(0, totalUsd - giftCardDiscountUsd).toFixed(2)),
    pointsEarned,
    status: 'pendiente' as const,
    paymentNote: parsed.data.paymentNote.trim(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  db.bookings.unshift(booking);
  addAuditLog(me, 'crear_reserva', 'reserva', booking.id, `Reserva por $${booking.totalUsd} (descuento Gift Card $${booking.giftCardDiscountUsd})`);
  persistDb(false);
  sendEventToUsers([], ['superadmin', 'admin', 'gerente'], 'notification:new', {
    id: newId('ntf'),
    title: 'Nueva reserva recibida',
    body: `${targetPatient.fullName} reservó ${resolvedItems.length} servicio(s) por $${booking.finalUsd.toFixed(2)}.`,
    category: 'cita',
    createdAt: now,
  });
  res.status(201).json({ booking });
});

app.patch('/api/bookings/:id/status', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado'), (req, res) => {
  const status = String(req.body?.status || '');
  if (!['pendiente', 'confirmada', 'completada', 'cancelada'].includes(status)) {
    res.status(400).json({ error: 'Estado de reserva inválido.' });
    return;
  }
  const db = getDb();
  const booking = db.bookings.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!booking) {
    res.status(404).json({ error: 'Reserva no encontrada.' });
    return;
  }
  const prevStatus = booking.status;
  booking.status = status as typeof booking.status;
  booking.updatedAt = new Date().toISOString();

  // Al completar reserva se acreditan los puntos automáticamente al paciente y su Gift Card VIP activa
  if (status === 'completada' && prevStatus !== 'completada') {
    const patient = db.users.find((u) => u.id === booking.patientUserId);
    if (patient) {
      patient.points += booking.pointsEarned;
      const vipCard = db.giftCards.find((g) => g.ownerUserId === patient.id && g.status === 'activa' && !g.deletedAt);
      if (vipCard) {
        vipCard.points += booking.pointsEarned;
        vipCard.transactions.unshift({
          id: newId('gtx'),
          type: 'puntos_sumados',
          amountUsd: 0,
          pointsDelta: booking.pointsEarned,
          note: `Puntos por reserva ${booking.id}`,
          byUserId: req.authUser!.id,
          byUserName: req.authUser!.fullName,
          at: booking.updatedAt,
        });
      }
      sendEventToUser(patient.id, 'notification:new', {
        id: newId('ntf'),
        title: '¡Ganaste puntos VESO!',
        body: `Tu atención fue completada y se acreditaron +${booking.pointsEarned} puntos a tu cuenta.`,
        category: 'puntos',
        createdAt: booking.updatedAt,
      });
    }
  }
  addAuditLog(req.authUser!, 'estado_reserva', 'reserva', booking.id, `Estado cambiado de ${prevStatus} a ${status}`);
  persistDb(false);
  res.json({ booking });
});

app.delete('/api/bookings/:id', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado'), (req, res) => {
  const db = getDb();
  const booking = db.bookings.find((b) => b.id === req.params.id && !b.deletedAt);
  if (!booking) {
    res.status(404).json({ error: 'Reserva no encontrada.' });
    return;
  }
  booking.deletedAt = new Date().toISOString();
  booking.updatedAt = booking.deletedAt;
  addAuditLog(req.authUser!, 'eliminar_reserva', 'reserva', booking.id, `Reserva eliminada de ${booking.patientName}`);
  persistDb(false);
  res.json({ ok: true });
});

// ---------- AGENDA DEL PERSONAL (vacaciones, días libres, cumpleaños) ----------
app.get('/api/staff-agenda', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  const db = getDb();
  let list = db.staffAgenda.filter((e) => !e.deletedAt);
  if (req.authUser!.role === 'colaborador' || req.authUser!.role === 'empleado') {
    list = list.filter((e) => e.staffUserId === req.authUser!.id);
  }
  sendWithETag(req, res, { items: list });
});

app.post('/api/staff-agenda', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const staff = db.users.find((u) => u.id === body.staffUserId && !u.deletedAt);
  const entry = {
    id: newId('agd'),
    staffUserId: staff?.id || req.authUser!.id,
    staffName: staff?.fullName || String(body.staffName || req.authUser!.fullName).slice(0, 80),
    type: (['vacaciones', 'dia_libre', 'cumpleanos', 'capacitacion', 'turno'].includes(body.type) ? body.type : 'turno') as 'turno',
    title: String(body.title || 'Evento de personal').trim().slice(0, 100),
    date: String(body.date || '').slice(0, 20),
    endDate: String(body.endDate || body.date || '').slice(0, 20),
    startTime: String(body.startTime || '').slice(0, 10),
    endTime: String(body.endTime || '').slice(0, 10),
    notes: String(body.notes || '').trim().slice(0, 300),
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.staffAgenda.unshift(entry);
  addAuditLog(req.authUser!, 'crear_agenda_personal', 'agenda', entry.id, `${entry.type}: ${entry.title}`);
  persistDb(false);
  res.status(201).json({ item: entry });
});

app.delete('/api/staff-agenda/:id', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const item = db.staffAgenda.find((e) => e.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Registro no encontrado.' });
  item.deletedAt = new Date().toISOString();
  persistDb(false);
  res.json({ ok: true });
});

// ---------- CHECKLIST DE METAS (pendiente -> coral #e290a5 -> confirmado morado #412a56) ----------
app.get('/api/goals', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  const db = getDb();
  let list = db.goals.filter((g) => !g.deletedAt);
  if (req.authUser!.role === 'colaborador' || req.authUser!.role === 'empleado') {
    list = list.filter((g) => g.assignedUserId === req.authUser!.id);
  }
  sendWithETag(req, res, { items: list });
});

app.post('/api/goals', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const assignee = db.users.find((u) => u.id === body.assignedUserId && !u.deletedAt);
  if (!assignee) return res.status(400).json({ error: 'Selecciona un integrante del equipo.' });
  const item = {
    id: newId('gol'),
    assignedUserId: assignee.id,
    assignedName: assignee.fullName,
    title: String(body.title || 'Meta diaria').trim().slice(0, 120),
    description: String(body.description || '').trim().slice(0, 300),
    dueDate: String(body.dueDate || '').slice(0, 20),
    dueTime: String(body.dueTime || '').slice(0, 10),
    dueTimeEnd: String(body.dueTimeEnd || '').slice(0, 10),
    status: 'pendiente' as const,
    checkedAt: null,
    confirmedByUserId: null,
    confirmedByName: null,
    confirmedAt: null,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.goals.unshift(item);
  persistDb(false);
  sendEventToUser(assignee.id, 'notification:new', {
    id: newId('ntf'),
    title: 'Nueva meta asignada',
    body: item.title,
    category: 'meta',
    createdAt: item.createdAt,
  });
  res.status(201).json({ item });
});

app.delete('/api/goals/:id', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const item = db.goals.find((g) => g.id === req.params.id && !g.deletedAt);
  if (!item) return res.status(404).json({ error: 'Meta no encontrada.' });
  item.deletedAt = new Date().toISOString();
  persistDb(false);
  res.json({ ok: true });
});

app.post('/api/goals/:id/check', requireAuth, requireRole('superadmin', 'admin', 'gerente', 'empleado', 'colaborador'), (req, res) => {
  const db = getDb();
  const item = db.goals.find((g) => g.id === req.params.id && !g.deletedAt);
  if (!item) return res.status(404).json({ error: 'Meta no encontrada.' });
  if ((req.authUser!.role === 'colaborador' || req.authUser!.role === 'empleado') && item.assignedUserId !== req.authUser!.id) {
    return res.status(403).json({ error: 'Solo puedes marcar tus propias tareas.' });
  }
  if (item.status === 'confirmado' && !isManagerOrAbove(req.authUser!.role)) {
    return res.status(400).json({ error: 'Esta meta ya fue confirmada por gerencia.' });
  }
  item.status = item.status === 'marcado' ? 'pendiente' : 'marcado';
  item.checkedAt = item.status === 'marcado' ? new Date().toISOString() : null;
  persistDb(false);
  sendEventToUsers([], ['superadmin', 'admin', 'gerente'], 'goal:updated', item);
  res.json({ item });
});

app.post('/api/goals/:id/confirm', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const item = db.goals.find((g) => g.id === req.params.id && !g.deletedAt);
  if (!item) return res.status(404).json({ error: 'Meta no encontrada.' });
  item.status = 'confirmado';
  item.confirmedByUserId = req.authUser!.id;
  item.confirmedByName = req.authUser!.fullName;
  item.confirmedAt = new Date().toISOString();
  addAuditLog(req.authUser!, 'confirmar_meta', 'meta', item.id, `Meta confirmada para ${item.assignedName}`);
  persistDb(false);
  sendEventToUser(item.assignedUserId, 'goal:updated', item);
  res.json({ item });
});

// ---------- NOTIFICACIONES INTERNAS ----------
app.get('/api/notifications', requireAuth, (req, res) => {
  const db = getDb();
  const me = req.authUser!;
  const items = db.notifications
    .filter((n) => {
      if (n.deletedAt) return false;
      if (isManagerOrAbove(me.role)) return true;
      if (n.recipientUserIds.includes(me.id)) return true;
      if (n.recipientRoles.includes(me.role)) return true;
      if (n.recipientUserIds.length === 0 && n.recipientRoles.length === 0) return true;
      return false;
    })
    .map((n) => ({ ...n, isRead: n.readByUserIds.includes(me.id) }));
  sendWithETag(req, res, { ...paginate(items, req.query.page, req.query.limit), presets: db.notificationPresets });
});

const sendNotifSchema = z.object({
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(600),
  category: z.enum(['cita', 'vip', 'puntos', 'meta', 'evento', 'general']).default('general'),
  recipientUserIds: z.array(z.string()).max(200).default([]),
  recipientRoles: z.array(z.enum(['superadmin', 'admin', 'gerente', 'empleado', 'colaborador', 'paciente'])).default([]),
});

app.post('/api/notifications', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const parsed = sendNotifSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Completa el título y mensaje de la notificación.' });
    return;
  }
  const db = getDb();
  const ntf: NotificationItem = {
    id: newId('ntf'),
    ...parsed.data,
    createdByUserId: req.authUser!.id,
    createdByName: req.authUser!.fullName,
    createdAt: new Date().toISOString(),
    readByUserIds: [],
    deletedAt: null,
  };
  db.notifications.unshift(ntf);
  addAuditLog(req.authUser!, 'enviar_notificacion', 'notificacion', ntf.id, ntf.title);
  persistDb(false);
  sendEventToUsers(ntf.recipientUserIds, ntf.recipientRoles, 'notification:new', ntf);
  void sendWebPushForNotification(ntf);
  res.status(201).json({ notification: ntf });
});

app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
  const db = getDb();
  const ntf = db.notifications.find((n) => n.id === req.params.id);
  if (!ntf) return res.status(404).json({ error: 'Notificación no encontrada.' });
  if (!ntf.readByUserIds.includes(req.authUser!.id)) {
    ntf.readByUserIds.push(req.authUser!.id);
    persistDb(false);
  }
  res.json({ ok: true });
});

// ---------- WEB PUSH (notificaciones con la app cerrada en Android y iPhone PWA) ----------
const pushSubSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(6).max(200),
  }),
  deviceLabel: z.string().max(120).optional(),
});

app.get('/api/push/public-key', (_req, res) => {
  const publicKey = getVapidPublicKey();
  res.json({ publicKey, enabled: Boolean(publicKey) });
});

app.post('/api/push/send-direct', async (req, res) => {
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken || idToken.split('.').length !== 3) {
    res.status(401).json({ error: 'Token de sesión requerido.' });
    return;
  }
  const subs = Array.isArray(req.body?.subscriptions) ? req.body.subscriptions : [];
  const result = await sendDirectWebPush({
    subscriptions: subs,
    title: String(req.body?.title || 'VESO Integral').slice(0, 180),
    body: String(req.body?.body || 'Tienes una nueva notificación.').slice(0, 1000),
    url: String(req.body?.url || '/?tab=notificaciones').slice(0, 200),
    tag: String(req.body?.tag || 'veso-notif').slice(0, 80),
  });
  res.json(result);
});

app.get('/api/push/status', requireAuth, (req, res) => {
  res.json({
    enabled: Boolean(getVapidPublicKey()),
    devicesCount: getUserPushDeviceCount(req.authUser!.id),
  });
});

app.post('/api/push/subscribe', requireAuth, (req, res) => {
  const parsed = pushSubSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos de suscripción push inválidos.' });
    return;
  }
  const me = req.authUser!;
  const rec = upsertPushSubscription(
    me.id,
    me.role,
    { endpoint: parsed.data.endpoint, keys: parsed.data.keys },
    parsed.data.deviceLabel || 'Dispositivo'
  );
  res.status(201).json({ ok: true, id: rec.id, devicesCount: getUserPushDeviceCount(me.id) });
});

app.post('/api/push/unsubscribe', requireAuth, (req, res) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  if (!endpoint) {
    res.status(400).json({ error: 'Endpoint requerido.' });
    return;
  }
  removePushSubscription(req.authUser!.id, endpoint);
  res.json({ ok: true, devicesCount: getUserPushDeviceCount(req.authUser!.id) });
});

app.post('/api/push/test', requireAuth, async (req, res) => {
  const me = req.authUser!;
  const result = await sendWebPushToUser(me.id, {
    title: 'VESO Integral · Prueba Push',
    body: `¡Listo, ${me.fullName.split(' ')[0]}! Las alertas funcionan también con la app cerrada.`,
    url: '/?tab=notificaciones',
    tag: `veso-test-${Date.now()}`,
  });
  res.json(result);
});

// ---------- SEGUIMIENTO DE TRATAMIENTO (escala 1-10 + galería privada dentro de la app) ----------
app.get('/api/treatment-logs', requireAuth, (req, res) => {
  const db = getDb();
  const me = req.authUser!;
  let list = db.treatmentLogs.filter((t) => !t.deletedAt);
  if (me.role === 'paciente') {
    list = list.filter((t) => t.patientUserId === me.id);
  } else if (req.query.patientId) {
    list = list.filter((t) => t.patientUserId === String(req.query.patientId));
  }
  sendWithETag(req, res, paginate(list, req.query.page, req.query.limit));
});

const treatmentLogSchema = z.object({
  patientUserId: z.string().optional(),
  conditionName: z.string().trim().min(2).max(100),
  score: z.number().int().min(1).max(10),
  title: z.string().trim().min(2).max(120),
  notes: z.string().max(600).default(''),
  photoMediaId: z.string().nullable().optional(),
});

app.post('/api/treatment-logs', requireAuth, (req, res) => {
  const parsed = treatmentLogSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Completa condición, título y calificación del 1 al 10.' });
    return;
  }
  const db = getDb();
  const me = req.authUser!;
  if (me.role !== 'paciente') {
    res.status(403).json({ error: 'Solo el paciente puede registrar un nuevo avance en su seguimiento.' });
    return;
  }
  const target = me;
  const now = new Date();
  const entry = {
    id: newId('trt'),
    patientUserId: target.id,
    patientName: target.fullName,
    conditionName: parsed.data.conditionName,
    score: parsed.data.score,
    title: parsed.data.title,
    notes: parsed.data.notes,
    photoMediaId: parsed.data.photoMediaId || null,
    photoUrl: parsed.data.photoMediaId ? `/api/media/${parsed.data.photoMediaId}` : null,
    recordedAt: now.toISOString(),
    recordedDate: now.toLocaleDateString('es-EC'),
    recordedTime: now.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
    recordedByUserId: me.id,
    recordedByName: me.fullName,
    deletedAt: null,
  };
  db.treatmentLogs.unshift(entry);
  addAuditLog(me, 'registro_tratamiento', 'tratamiento', entry.id, `${target.fullName} · ${entry.conditionName}: ${entry.score}/10`);
  persistDb(false);
  void syncTrackingToDrive(entry, target.username);
  res.status(201).json({ entry });
});

// ---------- CONEXIÓN GOOGLE DRIVE POR URL (GOOGLE APPS SCRIPT) Y MULTIMEDIA ----------
app.get('/api/drive/script-template', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (_req, res) => {
  res.json({ code: VESO_APPS_SCRIPT_CODE });
});

app.post('/api/drive/connect', requireAuth, requireRole('superadmin', 'admin', 'gerente'), async (req, res) => {
  const rawUrl = String(req.body?.scriptUrl || '').trim();
  const safeUrl = validateDriveScriptUrl(rawUrl);
  if (!safeUrl) {
    res.status(400).json({ error: 'Pega una URL válida de Google Apps Script (debe iniciar con https://script.google.com/macros/s/ y terminar en /exec).' });
    return;
  }
  try {
    const result = await initDriveStructure(safeUrl);
    addAuditLog(req.authUser!, 'vincular_drive', 'config', 'drive', 'Google Drive vinculado y estructura de carpetas creada');
    broadcastAuthenticated('config:updated', { updatedAt: getDb().config.updatedAt });
    if (res.headersSent || res.writableEnded) return;
    res.json({
      ok: true,
      folderIds: result.folderIds,
      urls: result.urls,
      driveLastSyncAt: getDb().config.driveLastSyncAt,
      config: getDb().config,
    });
  } catch (err) {
    if (res.headersSent || res.writableEnded) return;
    res.status(502).json({ error: err instanceof Error ? err.message : 'No se pudo vincular con Google Drive.' });
  }
});

app.post('/api/drive/sync-now', requireAuth, requireRole('superadmin', 'admin', 'gerente'), async (req, res) => {
  const db = getDb();
  if (!validateDriveScriptUrl(db.config.driveScriptUrl)) {
    res.status(400).json({ error: 'Primero vincula la URL de Google Apps Script en Configuración → Drive.' });
    return;
  }
  let patientsSynced = 0;
  let trackingSynced = 0;
  let filesSynced = 0;

  try {
    await initDriveStructure(db.config.driveScriptUrl);
    const patients = db.users.filter((u) => !u.deletedAt && u.role === 'paciente');
    for (const p of patients) {
      if (await syncPatientToDrive(p)) patientsSynced += 1;
    }
    for (const t of db.treatmentLogs.filter((x) => !x.deletedAt)) {
      const patient = db.users.find((u) => u.id === t.patientUserId);
      if (await syncTrackingToDrive(t, patient?.username)) trackingSynced += 1;
    }
    // Re-sincronizar archivos institucionales clave (giftcard única, tarjetas de presentación, logos y fotos de perfil)
    const uploadLocalMedia = async (mediaUrl: string | null | undefined, target: DriveUploadTarget, customName: string) => {
      if (!mediaUrl || !mediaUrl.startsWith('/api/media/')) return;
      const medId = mediaUrl.replace('/api/media/', '').trim();
      const rec = db.media.find((m) => m.id === medId);
      if (!rec) return;
      const ext = ALLOWED_MIME.get(rec.mimeType) || 'webp';
      const fullPath = resolveInsideDir(UPLOADS_DIR, `${rec.id}.${ext}`);
      if (!fullPath || !fs.existsSync(fullPath)) return;
      const b64 = fs.readFileSync(fullPath).toString('base64');
      const synced = await syncFileToDrive({
        target,
        filename: sanitizeDriveFilename(customName, `.${ext}`),
        mimeType: rec.mimeType,
        base64Data: b64,
        replaceByName: true,
      });
      if (synced?.fileId) {
        rec.driveFileId = synced.fileId;
        rec.driveUrl = synced.url;
        filesSynced += 1;
      }
    };

    await uploadLocalMedia(db.config.giftCardImageUrl, 'giftcard', 'Gift_Card_VESO');
    for (const s of db.specialties.filter((x) => !x.deletedAt && x.cardImageUrl)) {
      await uploadLocalMedia(s.cardImageUrl, 'presentacion', s.doctorName || s.name);
    }
    for (const c of db.collaborators.filter((x) => !x.deletedAt && x.logoUrl)) {
      await uploadLocalMedia(c.logoUrl, 'colaboradores', c.name);
    }
    for (const p of patients.filter((u) => u.avatarUrl && u.avatarUrl.startsWith('/api/media/'))) {
      await uploadLocalMedia(p.avatarUrl, 'pacientes', `${p.fullName} - ${p.username}`);
    }
    persistDb(false);
    addAuditLog(req.authUser!, 'sincronizar_drive', 'config', 'drive', `Sincronización manual: ${patientsSynced} pacientes, ${trackingSynced} seguimientos, ${filesSynced} archivos`);
    if (res.headersSent || res.writableEnded) return;
    res.json({
      ok: true,
      patientsSynced,
      trackingSynced,
      filesSynced,
      driveLastSyncAt: db.config.driveLastSyncAt,
      driveLastSyncError: db.config.driveLastSyncError,
    });
  } catch (err) {
    if (res.headersSent || res.writableEnded) return;
    res.status(502).json({ error: err instanceof Error ? err.message : 'Error durante la sincronización con Drive.' });
  }
});

const multimediaUploadSchema = z.object({
  category: z.enum(['foto', 'video', 'documento']),
  title: z.string().trim().min(1).max(120),
  filename: z.string().trim().min(1).max(120),
  mimeType: z.string().trim().min(3).max(120),
  base64Data: z.string().min(4).max(16_000_000),
});

app.post('/api/drive/multimedia', requireAuth, requireRole('superadmin', 'admin', 'gerente'), async (req, res) => {
  const parsed = multimediaUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Archivo inválido o demasiado grande (máximo ~10 MB para Drive).' });
    return;
  }
  const db = getDb();
  if (!validateDriveScriptUrl(db.config.driveScriptUrl)) {
    res.status(400).json({ error: 'Primero vincula Google Drive con tu URL de Apps Script.' });
    return;
  }
  const targetMap: Record<'foto' | 'video' | 'documento', { target: DriveUploadTarget; subfolder: string }> = {
    foto: { target: 'multimedia_fotos', subfolder: 'MULTIMEDIA/FOTOS' },
    video: { target: 'multimedia_videos', subfolder: 'MULTIMEDIA/VIDEOS' },
    documento: { target: 'multimedia_documentos', subfolder: 'MULTIMEDIA/DOCUMENTOS' },
  };
  const info = targetMap[parsed.data.category];
  const synced = await syncFileToDrive({
    target: info.target,
    filename: sanitizeDriveFilename(parsed.data.filename),
    mimeType: parsed.data.mimeType,
    base64Data: parsed.data.base64Data,
    replaceByName: false,
  });
  if (res.headersSent || res.writableEnded) return;
  if (!synced?.url) {
    res.status(502).json({ error: db.config.driveLastSyncError || 'No se pudo subir el archivo a Google Drive.' });
    return;
  }
  const item = {
    id: newId('drv'),
    category: parsed.data.category,
    title: parsed.data.title,
    url: synced.url,
    driveFileId: synced.fileId,
    driveUrl: synced.url,
    subfolder: info.subfolder,
    uploadedByName: req.authUser!.fullName,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.driveItems.unshift(item);
  addAuditLog(req.authUser!, 'subir_multimedia_drive', 'drive_item', item.id, `${info.subfolder}: ${item.title}`);
  persistDb(false);
  res.status(201).json({ item });
});

// Subida directa de logotipo de colaborador EXCLUSIVAMENTE a Google Drive (no se guarda localmente en la app)
const collaboratorLogoDriveSchema = z.object({
  collaboratorName: z.string().trim().min(1).max(100),
  filename: z.string().trim().min(1).max(120),
  mimeType: z.string().trim().min(3).max(120),
  base64Data: z.string().min(8).max(8_000_000),
});

app.post('/api/drive/collaborator-logo', requireAuth, requireRole('superadmin', 'admin', 'gerente'), async (req, res) => {
  const parsed = collaboratorLogoDriveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Imagen de logotipo inválida o demasiado grande.' });
    return;
  }
  if (!ALLOWED_MIME.has(parsed.data.mimeType.toLowerCase())) {
    res.status(400).json({ error: 'Formato no soportado. Usa PNG, JPG o WebP.' });
    return;
  }
  const db = getDb();
  if (!validateDriveScriptUrl(db.config.driveScriptUrl)) {
    res.status(400).json({
      error: 'Primero vincula Google Drive en Configuración → Drive. Los logotipos de colaboradores solo se guardan en Google Drive.',
    });
    return;
  }
  const ext = ALLOWED_MIME.get(parsed.data.mimeType.toLowerCase()) || 'webp';
  const targetFilename = sanitizeDriveFilename(`logo_${parsed.data.collaboratorName}`, `.${ext}`);
  const synced = await syncFileToDrive({
    target: 'colaboradores',
    filename: targetFilename,
    mimeType: parsed.data.mimeType,
    base64Data: parsed.data.base64Data,
    replaceByName: true,
  });
  if (res.headersSent || res.writableEnded) return;
  if (!synced?.url && !synced?.fileId) {
    res.status(502).json({
      error: db.config.driveLastSyncError || 'No se pudo subir el logotipo a Google Drive (carpeta COLABORADORES).',
    });
    return;
  }
  const displayUrl = synced.fileId
    ? `https://drive.google.com/thumbnail?id=${synced.fileId}&sz=w600`
    : synced.url || '';
  addAuditLog(
    req.authUser!,
    'subir_logo_colaborador_drive',
    'colaborador',
    synced.fileId || 'drive',
    `Logo guardado en Drive/COLABORADORES: ${parsed.data.collaboratorName}`
  );
  persistDb(false);
  res.status(201).json({
    url: displayUrl,
    driveUrl: synced.url || displayUrl,
    driveFileId: synced.fileId || null,
  });
});

app.get('/api/drive-items', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  sendWithETag(req, res, { items: db.driveItems.filter((i) => !i.deletedAt) });
});

app.post('/api/drive-items', requireAuth, requireRole('superadmin', 'admin', 'gerente'), async (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const url = String(body.url || '').trim();
  if (!isSafeUrl(url, false)) {
    res.status(400).json({ error: 'Ingresa un enlace válido (https://).' });
    return;
  }
  const title = String(body.title || 'Enlace Drive').trim().slice(0, 120);
  const category = (['imagen', 'foto', 'video', 'enlace', 'documento', 'lista', 'tarjeta', 'giftcard'].includes(body.category)
    ? body.category
    : 'enlace') as 'enlace' | 'foto' | 'video' | 'documento' | 'imagen' | 'lista' | 'tarjeta' | 'giftcard';

  const synced = await syncLinkToDrive({
    title,
    url,
    uploadedByName: req.authUser!.fullName,
  });

  const item = {
    id: newId('drv'),
    category,
    title,
    url,
    driveFileId: typeof body.driveFileId === 'string' ? body.driveFileId.slice(0, 120) : null,
    driveUrl: synced?.folderUrl || null,
    subfolder: 'MULTIMEDIA/ENLACES',
    uploadedByName: req.authUser!.fullName,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.driveItems.unshift(item);
  persistDb(false);
  if (res.headersSent || res.writableEnded) return;
  res.status(201).json({ item, syncedToDrive: Boolean(synced) });
});

app.delete('/api/drive-items/:id', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const item = db.driveItems.find((i) => i.id === req.params.id && !i.deletedAt);
  if (!item) {
    res.status(404).json({ error: 'Elemento no encontrado.' });
    return;
  }
  item.deletedAt = new Date().toISOString();
  persistDb(false);
  res.json({ ok: true });
});

// ---------- ESTADÍSTICAS, AUDITORÍA, RESPALDOS Y MONITOREO ----------
app.get('/api/stats', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  expireGiftCardsIfNeeded(db);
  const activeUsers = db.users.filter((u) => !u.deletedAt && u.isActive);
  const patients = activeUsers.filter((u) => u.role === 'paciente');
  const vipUsers = patients.filter((u) => u.isVip);
  const activeBookings = db.bookings.filter((b) => !b.deletedAt);
  const completedBookings = activeBookings.filter((b) => b.status === 'completada');
  const totalRevenue = activeBookings.filter((b) => b.status !== 'cancelada').reduce((sum, b) => sum + b.finalUsd, 0);
  const totalPointsIssued = db.users.filter((u) => !u.deletedAt).reduce((sum, u) => sum + u.points, 0);
  const activeGiftCards = db.giftCards.filter((g) => !g.deletedAt && g.status === 'activa');
  const giftCardBalanceTotal = activeGiftCards.reduce((sum, g) => sum + g.balanceUsd, 0);

  const serviceCounts = new Map<string, number>();
  for (const b of activeBookings) {
    for (const item of b.items) {
      serviceCounts.set(item.name, (serviceCounts.get(item.name) || 0) + 1);
    }
  }
  const topServices = Array.from(serviceCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const goalsActive = db.goals.filter((g) => !g.deletedAt);
  const avgTreatment =
    db.treatmentLogs.length > 0
      ? Number((db.treatmentLogs.reduce((s, t) => s + t.score, 0) / db.treatmentLogs.length).toFixed(1))
      : 0;

  const avgLatency =
    metrics.recentLatencyMs.length > 0
      ? Math.round(metrics.recentLatencyMs.reduce((a, b) => a + b, 0) / metrics.recentLatencyMs.length)
      : 0;

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  const isLivePublished =
    process.env.VESO_METRICS_ENABLED === 'true' ||
    process.env.NETLIFY === 'true' ||
    (APP_ENV === 'production' &&
      Boolean(host) &&
      !host.includes('localhost') &&
      !host.includes('127.0.0.1') &&
      !host.includes('ais-dev-') &&
      !host.includes('.run.app'));

  sendWithETag(req, res, {
    kpis: {
      totalPatients: patients.length,
      vipCount: vipUsers.length,
      totalBookings: activeBookings.length,
      completedBookings: completedBookings.length,
      totalRevenueUsd: Number(totalRevenue.toFixed(2)),
      totalPointsIssued,
      activeGiftCards: activeGiftCards.length,
      giftCardBalanceTotal: Number(giftCardBalanceTotal.toFixed(2)),
      goalsPending: goalsActive.filter((g) => g.status === 'pendiente').length,
      goalsCoral: goalsActive.filter((g) => g.status === 'marcado').length,
      goalsConfirmed: goalsActive.filter((g) => g.status === 'confirmado').length,
      avgTreatmentScore: avgTreatment,
      treatmentEntries: db.treatmentLogs.filter((t) => !t.deletedAt).length,
    },
    bookingsByStatus: {
      pendiente: activeBookings.filter((b) => b.status === 'pendiente').length,
      confirmada: activeBookings.filter((b) => b.status === 'confirmada').length,
      completada: completedBookings.length,
      cancelada: activeBookings.filter((b) => b.status === 'cancelada').length,
    },
    topServices,
    system: isAdminRole(req.authUser!.role)
      ? {
          version: APP_VERSION,
          env: isLivePublished ? 'production' : 'development',
          uptimeSec: isLivePublished ? Math.floor((Date.now() - serverStartedAt) / 1000) : 0,
          totalRequests: isLivePublished ? metrics.totalRequests : 0,
          totalErrors: isLivePublished ? metrics.totalErrors : 0,
          slowRequests: isLivePublished ? metrics.slowRequests : 0,
          avgLatencyMs: isLivePublished ? avgLatency : 0,
          bandwidthInKb: isLivePublished ? Number((metrics.bytesIn / 1024).toFixed(1)) : 0,
          bandwidthOutKb: isLivePublished ? Number((metrics.bytesOut / 1024).toFixed(1)) : 0,
          activeRealtimeClients: isLivePublished ? getActiveSseCount() : 0,
          backupsCount: isLivePublished ? listBackups().length : 0,
        }
      : null,
  });
});

app.get('/api/audit-logs', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  const db = getDb();
  sendWithETag(req, res, paginate(db.auditLogs, req.query.page, req.query.limit));
});

app.get('/api/backups', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  const isLivePublished =
    process.env.VESO_METRICS_ENABLED === 'true' ||
    process.env.NETLIFY === 'true' ||
    (APP_ENV === 'production' &&
      Boolean(host) &&
      !host.includes('localhost') &&
      !host.includes('127.0.0.1') &&
      !host.includes('ais-dev-') &&
      !host.includes('.run.app'));
  res.json({ backups: isLivePublished ? listBackups() : [] });
});

app.post('/api/backups', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  const snap = createBackupSnapshot();
  addAuditLog(req.authUser!, 'crear_respaldo', 'sistema', snap.fileName, 'Respaldo manual generado');
  persistDb(false);
  res.status(201).json({ backup: snap });
});

app.post('/api/backups/restore', requireAuth, requireRole('superadmin', 'admin'), (req, res) => {
  try {
    const fileName = String(req.body?.fileName || '');
    const result = restoreBackup(fileName);
    addAuditLog(req.authUser!, 'restaurar_respaldo', 'sistema', fileName, `Restauración ejecutada (${result.recordCount} registros)`);
    persistDb(false);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo restaurar el respaldo.' });
  }
});

// Exportación segura a CSV/Excel (regla 39)
app.get('/api/export/:type', requireAuth, requireRole('superadmin', 'admin', 'gerente'), (req, res) => {
  const db = getDb();
  const type = req.params.type;
  let rows: string[][] = [];
  if (type === 'pacientes') {
    rows.push(['Usuario', 'Nombre', 'Correo', 'Teléfono', 'VIP', 'Puntos', 'Enfermedades', 'Fecha Registro']);
    for (const u of db.users.filter((u) => !u.deletedAt && u.role === 'paciente')) {
      rows.push([u.username, u.fullName, u.email, u.phone, u.isVip ? 'Sí' : 'No', String(u.points), u.diseases.join(' | '), u.createdAt]);
    }
  } else if (type === 'reservas') {
    rows.push(['ID', 'Paciente', 'Servicios', 'Total USD', 'Descuento Gift Card', 'Final USD', 'Puntos', 'Estado', 'Fecha']);
    for (const b of db.bookings.filter((b) => !b.deletedAt)) {
      rows.push([
        b.id,
        b.patientName,
        b.items.map((i) => i.name).join(' + '),
        b.totalUsd.toFixed(2),
        b.giftCardDiscountUsd.toFixed(2),
        b.finalUsd.toFixed(2),
        String(b.pointsEarned),
        b.status,
        b.createdAt,
      ]);
    }
  } else if (type === 'giftcards') {
    rows.push(['Código', 'Titular', 'Tipo', 'Estado', 'Saldo USD', 'Puntos', 'Vence', 'Creada']);
    for (const g of db.giftCards.filter((g) => !g.deletedAt)) {
      rows.push([g.code, g.ownerName, g.cardType, g.status, g.balanceUsd.toFixed(2), String(g.points), g.expiresAt || 'Sin vencimiento', g.createdAt]);
    }
  } else if (type === 'tratamientos') {
    rows.push(['Paciente', 'Enfermedad/Condición', 'Mejora (1-10)', 'Título', 'Notas', 'Fecha', 'Hora']);
    for (const t of db.treatmentLogs.filter((t) => !t.deletedAt)) {
      rows.push([t.patientName, t.conditionName, String(t.score), t.title, t.notes, t.recordedDate, t.recordedTime]);
    }
  } else if (type === 'auditoria' && isAdminRole(req.authUser!.role)) {
    rows.push(['Fecha', 'Usuario', 'Rol', 'Acción', 'Resumen']);
    for (const a of db.auditLogs) {
      rows.push([a.at, a.actorName, a.actorRole, a.action, a.summary]);
    }
  } else {
    res.status(400).json({ error: 'Tipo de exportación no disponible.' });
    return;
  }
  const csv = '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="veso-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

// ---------- RESTABLECIMIENTO SEGURO DE CONTRASEÑA (Firebase Admin SDK) ----------
registerPasswordResetRoutes(app, applyRateLimit);

// ---------- BÚSQUEDA DE PACIENTES PARA REGALAR GIFT CARDS (Firebase Admin SDK) ----------
registerPatientSearchRoutes(app, applyRateLimit);

// ---------- FOTOS DE TRATAMIENTO (antes / después) EN CLOUD STORAGE ----------
registerTreatmentPhotoRoutes(app, applyRateLimit);

// ---------- AVISOS DE PAGO DE PLANES POR PUSH (los dispara una función programada de Netlify) ----------
registerPlanReminderRoutes(app);

// Manejo de errores limpio sin filtrar rutas ni trazas internas (regla 14)
app.use('/api', (_req, res) => {
  if (!res.headersSent && !res.writableEnded) {
    res.status(404).json({ error: 'Recurso no encontrado.' });
  }
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[VESO_ERROR]', err.message);
  if (!res.headersSent) {
    res.status(500).json({ error: 'Ocurrió un inconveniente al procesar tu solicitud.' });
  }
});

// Inicializar DB al arrancar
getDb();

function injectScannerManifest(html: string): string {
  return html
    .replace('href="/manifest.webmanifest"', 'href="/scanner-manifest.webmanifest"')
    .replace(
      /<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/?>/i,
      '<meta name="apple-mobile-web-app-title" content="VESO QR" />'
    )
    .replace(
      /<meta name="theme-color" content="[^"]*"\s*\/?>/i,
      '<meta name="theme-color" content="#1d1822" />'
    )
    .replace(/<title>[^<]*<\/title>/i, '<title>VESO Colaborador · Escáner QR</title>');
}

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      // En Cloud Run este contenedor es solo la API: el frontend lo sirve Netlify.
      if (!fs.existsSync(indexFile)) {
        res.status(404).json({ error: 'Recurso no encontrado.' });
        return;
      }
      if (req.path === '/escaner' || req.path.startsWith('/escaner/')) {
        try {
          const html = injectScannerManifest(fs.readFileSync(indexFile, 'utf8'));
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(html);
          return;
        } catch {
          // fallback abajo
        }
      }
      res.sendFile(indexFile);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(async (req, res, next) => {
      if (req.method === 'GET' && (req.path === '/escaner' || req.path.startsWith('/escaner/'))) {
        try {
          const template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, injectScannerManifest(template));
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(transformed);
          return;
        } catch (err) {
          next(err);
          return;
        }
      }
      next();
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VESO Integral (${APP_ENV} v${APP_VERSION}) listo en puerto ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Error al iniciar VESO Integral:', err);
  process.exit(1);
});
