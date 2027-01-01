import {
  collection,
  doc,
  getDoc as fbGetDoc,
  getDocFromServer,
  getDocs as fbGetDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  writeBatch,
  orderBy,
  getCountFromServer,
  getAggregateFromServer,
  sum,
  average,
  type Unsubscribe,
} from 'firebase/firestore';
import { diagAddReads } from './diag';
import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  createUserWithEmailAndPassword,
  signOut,
  updatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  firebaseAuth,
  firestoreDb,
  BOOTSTRAPPED_SUPERADMIN_EMAIL,
  SYNTHETIC_EMAIL_DOMAIN,
  OperationType,
  handleFirestoreError,
  createAuthAccountWithRollback,
} from './firebase';
import {
  VESO_APP_VERSION,
  buildDefaultSiteConfig,
  DEFAULT_SPECIALTIES,
  DEFAULT_SERVICES,
  DEFAULT_REGISTRATION_FIELDS,
  DEFAULT_NOTIFICATION_PRESETS,
} from './vesoDefaults';
import {
  addOneMonthISO,
  effectivePlanStatus,
  normalizePlanDate,
  planTodayISO,
  type PlanRecord,
} from './vesoPlans';
import {
  VESO_APPS_SCRIPT_CODE,
  callAppsScript,
  driveFileToImageUrl,
  sanitizeDriveFilename,
  validateDriveScriptUrl,
  type DriveUploadTarget,
} from './vesoDriveClient';
import type {
  BookingRecord,
  CollaboratorPartner,
  ComboPackage,
  DriveLinkItem,
  EventItem,
  GiftCardRecord,
  GiftCardRequest,
  GiftCardTransaction,
  GoalChecklistItem,
  NotificationItem,
  OccupiedSlot,
  PublicBootstrap,
  PublicUser,
  RegistrationFormField,
  ServiceItem,
  SiteConfig,
  SpecialtyItem,
  StaffAgendaEntry,
  StatsResponse,
  TreatmentProgressEntry,
  UserRole,
} from './types';

/** Etiqueta de la colección consultada, para el desglose del modo diagnóstico. */
function diagQueryLabel(ref: unknown): string {
  try {
    const anyRef = ref as { path?: string; _query?: { path?: { segments?: string[] } } };
    if (anyRef && typeof anyRef.path === 'string' && anyRef.path) return anyRef.path;
    const segs = anyRef?._query?.path?.segments;
    if (Array.isArray(segs) && segs.length) return String(segs[0]);
  } catch {
    // ignore
  }
  return 'otros';
}

/**
 * Envoltorios de lectura: no cambian el comportamiento, solo suman documentos
 * leídos al contador de diagnóstico (?diag=1). Firestore cobra una lectura por
 * cada documento devuelto.
 */
const getDocs: typeof fbGetDocs = ((ref: unknown, ...rest: unknown[]) =>
  (fbGetDocs as unknown as (...args: unknown[]) => Promise<{ size?: number }>)(ref, ...rest).then((snap) => {
    diagAddReads(snap?.size || 0, diagQueryLabel(ref));
    return snap;
  })) as unknown as typeof fbGetDocs;

const getDoc: typeof fbGetDoc = ((ref: unknown, ...rest: unknown[]) =>
  (fbGetDoc as unknown as (...args: unknown[]) => Promise<{ exists: () => boolean }>)(ref, ...rest).then((snap) => {
    if (snap && typeof snap.exists === 'function' && snap.exists()) diagAddReads(1, diagQueryLabel(ref));
    return snap;
  })) as unknown as typeof fbGetDoc;

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function usernameToSyntheticEmail(username: string): string {
  const clean = username
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  return `${clean || 'usuario'}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

function isOperationalRole(role?: UserRole): boolean {
  return Boolean(role && ['superadmin', 'admin', 'gerente', 'empleado'].includes(role));
}

function isManagerRole(role?: UserRole): boolean {
  return Boolean(role && ['superadmin', 'admin', 'gerente'].includes(role));
}

function isAdminRole(role?: UserRole): boolean {
  return Boolean(role && ['superadmin', 'admin'].includes(role));
}

function generateGiftCardCode(ownerName: string): string {
  const digits = String(Math.floor(10000 + Math.random() * 90000));
  const initialMatch = (ownerName || 'V')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[A-Za-z]/);
  const initial = (initialMatch ? initialMatch[0] : 'V').toUpperCase();
  return `VESO-${digits.slice(0, 3)}-${digits.slice(3, 5)}${initial}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function deepStripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => deepStripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = deepStripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function isLivePublishedHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('ais-dev-') ||
    host.endsWith('.run.app')
  ) {
    return false;
  }
  return true;
}

let cachedUserProfile: PublicUser | null = null;
let seedAttemptedForUid: string | null = null;
let activeRegistrationPromise: Promise<PublicUser> | null = null;
const inFlightProfileLoads = new Map<string, Promise<PublicUser>>();

export async function waitForActiveRegistration(): Promise<PublicUser | null> {
  if (!activeRegistrationPromise) return null;
  try {
    return await activeRegistrationPromise;
  } catch {
    return null;
  }
}

export function isRegistrationInFlight(): boolean {
  return activeRegistrationPromise !== null;
}

const SITE_ONLY_KEYS = new Set([
  'appName', 'tagline', 'heroTitle', 'heroSubtitle', 'heroBannerImageUrl',
  'appIconUrl', 'collaboratorAppIconUrl', 'splashImageUrl', 'scheduleDays', 'scheduleHours', 'scheduleNotes',
  'aboutTitle', 'aboutSummary', 'mission', 'vision', 'values', 'contactPhone',
  'contactWhatsapp', 'contactWhatsapp2', 'contactEmail', 'contactAddress',
  'contactInstagram', 'contactFacebook', 'contactTikTok', 'contactMapUrl', 'paymentIntro', 'paymentAccounts', 'banks',
  'policyTitle', 'policyText', 'dataHandlingTitle', 'dataHandlingText',
  'vipMonthlyPrice', 'vipTiers', 'vipBenefitsSummary', 'giftCardImageUrl', 'updatedAt',
  'skinConditions', 'gallery', 'walletCardImageUrl', 'specialtyCardImageUrl', 'planEssentialImageUrl', 'planGoldImageUrl', 'planBlackImageUrl',
]);

function pickSiteConfigOnly(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SITE_ONLY_KEYS.has(k) && v !== undefined) out[k] = v;
  }
  return out;
}

async function ensureDefaultSeedIfAdmin(profile: PublicUser): Promise<void> {
  if (!isAdminRole(profile.role) || seedAttemptedForUid === profile.id) return;
  seedAttemptedForUid = profile.id;
  try {
    const cfgSnap = await getDoc(doc(firestoreDb, 'config', 'site'));
    if (!cfgSnap.exists()) {
      const now = nowIso();
      try {
        await setDoc(
          doc(firestoreDb, 'config', 'site'),
          deepStripUndefined(pickSiteConfigOnly(buildDefaultSiteConfig(now) as unknown as Record<string, unknown>))
        );
      } catch (cfgErr) {
        console.warn('No se pudo crear config/site inicial:', cfgErr);
      }
      const batch = writeBatch(firestoreDb);
      for (const spec of DEFAULT_SPECIALTIES) {
        batch.set(doc(firestoreDb, 'specialties', spec.id), spec);
      }
      for (const srv of DEFAULT_SERVICES) {
        batch.set(doc(firestoreDb, 'services', srv.id), srv);
      }
      for (const fld of DEFAULT_REGISTRATION_FIELDS) {
        batch.set(doc(firestoreDb, 'registrationFields', fld.id), fld);
      }
      for (const pre of DEFAULT_NOTIFICATION_PRESETS) {
        batch.set(doc(firestoreDb, 'notificationPresets', pre.id), pre);
      }
      const auditId = makeId('aud');
      batch.set(doc(firestoreDb, 'auditLogs', auditId), {
        id: auditId,
        actorUserId: profile.id,
        actorName: profile.fullName,
        actorRole: profile.role,
        action: 'inicializacion',
        targetType: 'sistema',
        targetId: 'veso-firebase',
        summary: 'Catálogo inicial de VESO Integral creado en Firestore.',
        at: now,
      });
      await batch.commit();
    }
  } catch (err) {
    console.warn('No se pudo inicializar catálogo base:', err);
  }
}

async function logAudit(
  actor: PublicUser | null,
  action: string,
  targetType: string,
  targetId: string,
  summary: string
): Promise<void> {
  if (!actor) return;
  const id = makeId('aud');
  try {
    await setDoc(doc(firestoreDb, 'auditLogs', id), {
      id,
      actorUserId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: action.slice(0, 80),
      targetType: targetType.slice(0, 80),
      targetId: targetId.slice(0, 128),
      summary: summary.slice(0, 600),
      at: nowIso(),
    });
  } catch {
    // Non-blocking audit log
  }
}

async function fetchDriveConfig(): Promise<Record<string, unknown> | null> {
  try {
    const snap = await getDoc(doc(firestoreDb, 'config', 'drive'));
    return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function saveDriveSyncState(ok: boolean, errorText?: string): Promise<void> {
  try {
    const existing = (await fetchDriveConfig()) || {};
    await setDoc(doc(firestoreDb, 'config', 'drive'), {
      ...existing,
      driveLastSyncAt: nowIso(),
      driveLastSyncError: ok ? null : String(errorText || 'Error de sincronización').slice(0, 480),
      updatedAt: nowIso(),
    });
  } catch {
    // Non-blocking
  }
}

async function syncPatientRowToDrive(user: PublicUser): Promise<boolean> {
  const driveCfg = await fetchDriveConfig();
  const scriptUrl = String(driveCfg?.driveScriptUrl || '');
  if (!validateDriveScriptUrl(scriptUrl)) return false;
  const created = new Date(user.createdAt || Date.now());
  const skinType = user.formResponses?.tipoPiel || '';
  const extraEntries = Object.entries(user.formResponses || {})
    .filter(([k]) => k !== 'tipoPiel' && k !== 'enfermedades')
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');
  const row = [
    created.toLocaleDateString('es-EC'),
    created.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
    user.id,
    user.username,
    user.fullName,
    user.phone || '-',
    user.role,
    user.isVip ? 'Sí' : 'No',
    user.points ?? 0,
    user.isMinor ? 'Sí' : 'No',
    user.guardianName || '-',
    user.diseases?.join(', ') || user.formResponses?.enfermedades || 'Ninguna',
    skinType || '-',
    user.acceptedPolicies ? 'Aceptadas' : 'No',
    user.acceptedDataHandling ? 'Autorizado' : 'No',
    extraEntries || '-',
  ];
  try {
    await callAppsScript(scriptUrl, { action: 'append_patient', userId: user.id, row });
    await saveDriveSyncState(true);
    return true;
  } catch (err) {
    await saveDriveSyncState(false, err instanceof Error ? err.message : 'Error Drive');
    return false;
  }
}

async function syncTrackingRowToDrive(
  entry: TreatmentProgressEntry,
  patientUsername?: string
): Promise<boolean> {
  const driveCfg = await fetchDriveConfig();
  const scriptUrl = String(driveCfg?.driveScriptUrl || '');
  if (!validateDriveScriptUrl(scriptUrl)) return false;
  const row = [
    entry.recordedDate,
    entry.recordedTime,
    entry.patientName,
    patientUsername || '-',
    entry.conditionName,
    entry.score,
    entry.title,
    entry.notes || '-',
    entry.recordedByName,
  ];
  try {
    await callAppsScript(scriptUrl, { action: 'append_tracking', row });
    await saveDriveSyncState(true);
    return true;
  } catch (err) {
    await saveDriveSyncState(false, err instanceof Error ? err.message : 'Error Drive');
    return false;
  }
}

export async function dispatchWebPushViaFunction(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  recipientUserIds?: string[];
  recipientRoles?: UserRole[];
  testOnlySelf?: boolean;
}): Promise<{ sent: number; removed: number }> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser) return { sent: 0, removed: 0 };
  const idToken = await currentUser.getIdToken();

  // Read target subscriptions from Firestore (only possible for operational staff or self test)
  let targets: Array<{
    id: string;
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }> = [];

  try {
    const colRef = collection(firestoreDb, 'pushSubscriptions');
    const q = payload.testOnlySelf
      ? query(colRef, where('userId', '==', currentUser.uid), limit(20))
      : query(colRef, limit(200));
    const snap = await getDocs(q);
    const userSet = new Set(payload.recipientUserIds || []);
    const roleSet = new Set(payload.recipientRoles || []);
    targets = snap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .filter((item) => {
        if (payload.testOnlySelf) return item.userId === currentUser.uid;
        if (userSet.size === 0 && roleSet.size === 0) return true;
        return userSet.has(String(item.userId)) || roleSet.has(String(item.role) as UserRole);
      })
      .map((item) => ({
        id: String(item.id),
        endpoint: String(item.endpoint),
        keys: { p256dh: String(item.p256dh), auth: String(item.auth) },
      }));
  } catch {
    return { sent: 0, removed: 0 };
  }

  if (targets.length === 0) return { sent: 0, removed: 0 };

  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/?tab=notificaciones',
    tag: payload.tag || 'veso-notif',
    subscriptions: targets.map((t) => ({ endpoint: t.endpoint, keys: t.keys })),
  });

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };

  for (const endpointUrl of ['/.netlify/functions/push-send', '/api/push/send-direct']) {
    try {
      const res = await fetch(endpointUrl, { method: 'POST', headers, body });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        sent?: number;
        removed?: number;
        staleEndpoints?: string[];
      };
      if (Array.isArray(data.staleEndpoints) && data.staleEndpoints.length > 0) {
        const staleSet = new Set(data.staleEndpoints);
        await Promise.allSettled(
          targets
            .filter((t) => staleSet.has(t.endpoint))
            .map((t) => deleteDoc(doc(firestoreDb, 'pushSubscriptions', t.id)))
        );
      }
      return { sent: Number(data.sent || 0), removed: Number(data.removed || 0) };
    } catch {
      // Try next endpoint
    }
  }
  return { sent: 0, removed: 0 };
}

export async function loadOrCreateUserProfile(
  fbUser: FirebaseUser,
  extra?: Partial<PublicUser>
): Promise<PublicUser> {
  // Reuse cached profile when matching current UID and no new registration metadata is provided
  if (cachedUserProfile && cachedUserProfile.id === fbUser.uid && !extra?.fullName && !extra?.phone) {
    return cachedUserProfile;
  }

  // Deduplicate concurrent profile loads/creates for the same UID to prevent setDoc create/update races
  const existingInFlight = inFlightProfileLoads.get(fbUser.uid);
  if (existingInFlight && !extra?.fullName && !extra?.phone) {
    return existingInFlight;
  }

  const task = (async (): Promise<PublicUser> => {
    const userRef = doc(firestoreDb, 'users', fbUser.uid);
    let snap;
    try {
      snap = await getDoc(userRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
    }

    if (snap.exists()) {
      const data = snap.data() as PublicUser;
      cachedUserProfile = data;
      await ensureDefaultSeedIfAdmin(data);
      return data;
    }

    const isBootstrappedOwner =
      Boolean(fbUser.emailVerified) &&
      (fbUser.email || '').toLowerCase() === BOOTSTRAPPED_SUPERADMIN_EMAIL.toLowerCase();

    const now = nowIso();
    const baseUsername =
      extra?.username ||
      (fbUser.email
        ? fbUser.email.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32)
        : fbUser.uid.slice(0, 12));

    const newProfile: PublicUser = stripUndefined({
      id: fbUser.uid,
      username: isBootstrappedOwner ? 'ANDREY' : baseUsername,
      fullName: extra?.fullName || fbUser.displayName || (isBootstrappedOwner ? 'Andrey Alarcón' : baseUsername),
      email: extra?.email ?? fbUser.email ?? '',
      phone: extra?.phone || '',
      role: (isBootstrappedOwner ? 'superadmin' : 'paciente') as UserRole,
      isActive: true,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      avatarUrl: extra?.avatarUrl || fbUser.photoURL || '/pwa-192x192.png',
      driveFolderId: null,
      collaboratorId: null,
      points: 0,
      isVip: isBootstrappedOwner,
      vipSince: isBootstrappedOwner ? now : null,
      vipExpiresAt: null,
      isMinor: Boolean(extra?.isMinor),
      guardianName: extra?.guardianName || null,
      guardianConsent: Boolean(extra?.guardianConsent),
      acceptedPolicies: extra?.acceptedPolicies ?? true,
      acceptedDataHandling: extra?.acceptedDataHandling ?? true,
      diseases: Array.isArray(extra?.diseases) ? extra!.diseases : [],
      formResponses: extra?.formResponses || {},
      nationalId: extra?.nationalId || '',
      mustChangePassword: false,
    });

    try {
      await setDoc(userRef, newProfile);
    } catch (err) {
      // If another listener created the document milliseconds ago, read and return it instead of failing
      try {
        const retrySnap = await getDoc(userRef);
        if (retrySnap.exists()) {
          const retryData = retrySnap.data() as PublicUser;
          cachedUserProfile = retryData;
          await ensureDefaultSeedIfAdmin(retryData);
          return retryData;
        }
      } catch {
        // Fall through to structured error
      }
      handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}`);
    }

    cachedUserProfile = newProfile;
    await ensureDefaultSeedIfAdmin(newProfile);
    return newProfile;
  })();

  inFlightProfileLoads.set(fbUser.uid, task);
  try {
    return await task;
  } finally {
    if (inFlightProfileLoads.get(fbUser.uid) === task) {
      inFlightProfileLoads.delete(fbUser.uid);
    }
  }
}

export function getCachedCurrentUser(): PublicUser | null {
  return cachedUserProfile;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return 'El inicio de sesión con usuario y contraseña aún no está activado en Firebase Console. Activa "Correo electrónico/contraseña" en Authentication → Sign-in method.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Usuario o contraseña incorrectos.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Ese nombre de usuario ya está registrado.';
  }
  if (code === 'auth/weak-password') {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos. Espera un momento e intenta nuevamente.';
  }
  return err instanceof Error ? err.message : 'No pudimos completar la autenticación.';
}

async function getCurrentProfile(): Promise<PublicUser | null> {
  if (cachedUserProfile && firebaseAuth.currentUser && cachedUserProfile.id === firebaseAuth.currentUser.uid) {
    return cachedUserProfile;
  }
  if (firebaseAuth.currentUser) {
    return loadOrCreateUserProfile(firebaseAuth.currentUser);
  }
  return null;
}

async function createNotificationDoc(
  actor: PublicUser,
  params: {
    title: string;
    body: string;
    category: NotificationItem['category'];
    recipientUserIds?: string[];
    recipientRoles?: UserRole[];
  }
): Promise<NotificationItem> {
  const id = makeId('ntf');
  const item = {
    id,
    title: params.title.slice(0, 180),
    body: params.body.slice(0, 1000),
    category: params.category,
    recipientUserIds: params.recipientUserIds || [],
    recipientRoles: params.recipientRoles || [],
    createdByUserId: actor.id,
    createdByName: actor.fullName,
    createdAt: nowIso(),
    readByUserIds: [],
    deletedAt: null,
  };
  await setDoc(doc(firestoreDb, 'notifications', id), item);
  if (isOperationalRole(actor.role)) {
    void dispatchWebPushViaFunction({
      title: item.title,
      body: item.body,
      tag: id,
      recipientUserIds: item.recipientUserIds,
      recipientRoles: item.recipientRoles,
    });
  }
  return item;
}

function decorateNotification(raw: Record<string, unknown>, currentUid?: string): NotificationItem {
  const readBy = Array.isArray(raw.readByUserIds) ? (raw.readByUserIds as string[]) : [];
  return {
    id: String(raw.id || ''),
    title: String(raw.title || ''),
    body: String(raw.body || ''),
    category: (raw.category as NotificationItem['category']) || 'general',
    createdByName: String(raw.createdByName || 'VESO Integral'),
    createdAt: String(raw.createdAt || ''),
    isRead: currentUid ? readBy.includes(currentUid) : false,
    recipientRoles: Array.isArray(raw.recipientRoles) ? (raw.recipientRoles as UserRole[]) : [],
    recipientUserIds: Array.isArray(raw.recipientUserIds) ? (raw.recipientUserIds as string[]) : [],
  };
}

async function resolvePublicMediaUrl(url: string | null | undefined): Promise<string> {
  if (!url) return '';
  if (url.startsWith('veso-media://public/')) {
    const id = url.replace('veso-media://public/', '');
    try {
      const snap = await getDoc(doc(firestoreDb, 'publicMedia', id));
      return snap.exists() ? String(snap.data().dataUrl || '') : '';
    } catch {
      return '';
    }
  }
  if (url.startsWith('veso-media://private/')) {
    const id = url.replace('veso-media://private/', '');
    try {
      const snap = await getDoc(doc(firestoreDb, 'treatmentMedia', id));
      return snap.exists() ? String(snap.data().dataUrl || '') : '';
    } catch {
      return '';
    }
  }
  return url;
}

/**
 * Puntos que lleva una Gift Card regalada: el minimo de pointsAwarded MAYOR QUE CERO
 * entre los servicios activos (coleccion `services`), calculado al momento de confirmar
 * el pago. Los servicios activos con 0 puntos se ignoran, para que un servicio gratuito
 * no deje el regalo sin puntos. Si ninguno tiene puntos (o no hay servicios), devuelve 0
 * y no falla.
 */
async function computeGiftCardMinPoints(): Promise<number> {
  try {
    const snap = await getDocs(query(collection(firestoreDb, 'services'), limit(500)));
    const docsList = snap.docs as Array<{ data: () => ServiceItem }>;
    const values = docsList
      .map((d) => d.data())
      .filter((s) => Boolean(s) && s.isActive === true && !s.deletedAt)
      .map((s) => Math.round(Number(s.pointsAwarded || 0)))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!values.length) return 0;
    return Math.min(...values);
  } catch {
    return 0;
  }
}

function mapMediaPurposeToDriveTarget(purpose: string): DriveUploadTarget | null {
  switch (purpose) {
    case 'profile':
      return 'pacientes';
    case 'giftcard':
      return 'giftcard';
    case 'card':
      return 'presentacion';
    case 'logo':
      return 'colaboradores';
    case 'multimedia_foto':
      return 'multimedia_fotos';
    case 'multimedia_video':
      return 'multimedia_videos';
    case 'multimedia_documento':
      return 'multimedia_documentos';
    default:
      return null;
  }
}

export async function handleVesoApiRequest<T>(
  rawUrl: string,
  options: RequestInit = {}
): Promise<T> {
  const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://veso.local');
  const pathname = parsed.pathname;
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : {};

  // ---------- 1. PUBLIC BOOTSTRAP ----------
  if (pathname === '/api/public/bootstrap' && method === 'GET') {
    const defaults = buildDefaultSiteConfig();
    try {
      const [cfgSnap, specSnap, srvSnap, cmbSnap, colSnap, evtSnap, fldSnap] = await Promise.all([
        getDoc(doc(firestoreDb, 'config', 'site')),
        getDocs(query(collection(firestoreDb, 'specialties'), limit(50))),
        getDocs(query(collection(firestoreDb, 'services'), limit(200))),
        getDocs(query(collection(firestoreDb, 'combos'), limit(100))),
        getDocs(query(collection(firestoreDb, 'collaborators'), limit(100))),
        getDocs(query(collection(firestoreDb, 'events'), limit(100))),
        getDocs(query(collection(firestoreDb, 'registrationFields'), limit(50))),
      ]);

      const driveCfg = await fetchDriveConfig();
      const siteData = cfgSnap.exists() ? (cfgSnap.data() as SiteConfig) : defaults;
      const mergedConfig: SiteConfig = {
        ...defaults,
        ...siteData,
        ...(driveCfg || {}),
      };

      const specialties = specSnap.empty
        ? DEFAULT_SPECIALTIES
        : specSnap.docs.map((d) => d.data() as SpecialtyItem).filter((s) => !s.deletedAt && s.isActive);
      const services = srvSnap.empty
        ? DEFAULT_SERVICES
        : srvSnap.docs.map((d) => d.data() as ServiceItem).filter((s) => !s.deletedAt && s.isActive);
      const combos = cmbSnap.docs.map((d) => d.data() as ComboPackage).filter((c) => !c.deletedAt && c.isActive);
      const collaborators = colSnap.docs
        .map((d) => d.data() as CollaboratorPartner)
        .filter((c) => !c.deletedAt && c.isActive);
      const events = evtSnap.docs.map((d) => d.data() as EventItem).filter((e) => !e.deletedAt && e.isActive);
      const registrationFields = fldSnap.empty
        ? DEFAULT_REGISTRATION_FIELDS
        : fldSnap.docs.map((d) => d.data() as RegistrationFormField);

      return {
        version: VESO_APP_VERSION,
        env: isLivePublishedHost() ? 'production' : 'development',
        config: mergedConfig,
        specialties,
        services,
        combos,
        collaborators,
        events,
        registrationFields,
      } as PublicBootstrap as T;
    } catch {
      return {
        version: VESO_APP_VERSION,
        env: isLivePublishedHost() ? 'production' : 'development',
        config: defaults,
        specialties: DEFAULT_SPECIALTIES,
        services: DEFAULT_SERVICES,
        combos: [],
        collaborators: [],
        events: [],
        registrationFields: DEFAULT_REGISTRATION_FIELDS,
      } as PublicBootstrap as T;
    }
  }

  // ---------- 2. AUTH ----------
  if (pathname === '/api/auth/me' && method === 'GET') {
    if (!firebaseAuth.currentUser) {
      throw new Error('No hay sesión activa.');
    }
    const profile = await loadOrCreateUserProfile(firebaseAuth.currentUser);
    return { user: profile } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) throw new Error('Ingresa tu usuario y contraseña.');
    const email = username.includes('@') ? username.toLowerCase() : usernameToSyntheticEmail(username);
    try {
      const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
      const profile = await loadOrCreateUserProfile(cred.user, { username });
      if ((profile as PublicUser & { purged?: boolean }).purged || profile.deletedAt) {
        await signOut(firebaseAuth).catch(() => undefined);
        cachedUserProfile = null;
        throw new Error('Esta cuenta fue eliminada. Escríbenos por WhatsApp si necesitas ayuda.');
      }
      if (profile.mustChangePassword && profile.tempPasswordExpiresAt) {
        const expMs = Date.parse(profile.tempPasswordExpiresAt);
        if (Number.isFinite(expMs) && Date.now() > expMs) {
          await signOut(firebaseAuth).catch(() => undefined);
          cachedUserProfile = null;
          throw new Error(
            'Tu clave temporal venció (más de 24 horas). Envía una nueva solicitud desde "¿Olvidaste tu contraseña?".'
          );
        }
      }
      const token = await cred.user.getIdToken();
      return { token, user: profile } as T;
    } catch (err) {
      if (err instanceof Error && /clave temporal venció/i.test(err.message)) {
        throw err;
      }
      throw new Error(mapFirebaseAuthError(err));
    }
  }

  if (pathname === '/api/auth/register-patient' && method === 'POST') {
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (username.length < 3 || password.length < 6) {
      throw new Error('Usuario mínimo 3 caracteres y contraseña mínimo 6.');
    }
    const nationalId = String(body.nationalId || '').replace(/\D/g, '');
    if (nationalId.length !== 10) {
      throw new Error('La cédula debe tener exactamente 10 dígitos.');
    }
    const synthEmail = usernameToSyntheticEmail(username);
    let resolveReg!: (u: PublicUser) => void;
    let rejectReg!: (e: unknown) => void;
    activeRegistrationPromise = new Promise<PublicUser>((resolve, reject) => {
      resolveReg = resolve;
      rejectReg = reject;
    });
    try {
      const cred = await createUserWithEmailAndPassword(firebaseAuth, synthEmail, password);
      const profile = await loadOrCreateUserProfile(cred.user, {
        username,
        fullName: String(body.fullName || username).trim(),
        email: String(body.email || synthEmail).trim(),
        phone: String(body.phone || '').trim(),
        nationalId,
        isMinor: Boolean(body.isMinor),
        guardianName: body.guardianName ? String(body.guardianName).trim() : null,
        guardianConsent: Boolean(body.guardianConsent),
        acceptedPolicies: true,
        acceptedDataHandling: true,
        diseases: Array.isArray(body.diseases) ? body.diseases : [],
        formResponses: body.formResponses || {},
      });
      resolveReg(profile);
      void syncPatientRowToDrive(profile);
      await logAudit(profile, 'registro_paciente', 'user', profile.id, `Paciente registrado: ${profile.fullName}`);
      const token = await cred.user.getIdToken();
      return { token, user: profile } as T;
    } catch (err) {
      rejectReg(err);
      throw new Error(mapFirebaseAuthError(err));
    } finally {
      activeRegistrationPromise = null;
    }
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    cachedUserProfile = null;
    seedAttemptedForUid = null;
    await signOut(firebaseAuth).catch(() => undefined);
    return { ok: true } as T;
  }

  if (pathname === '/api/auth/update-password' && method === 'POST') {
    const fbUser = firebaseAuth.currentUser;
    if (!fbUser) {
      throw new Error(
        'Por seguridad de Firebase Authentication, no es posible cambiar la contraseña sin haber iniciado sesión (solo con usuario y cédula). Si olvidaste tu clave, solicita a un administrador restablecerla en Firebase Console → Authentication.'
      );
    }
    const newPassword = String(body.newPassword || '').trim();
    if (newPassword.length < 6) {
      throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
    }
    try {
      await updatePassword(fbUser, newPassword);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        throw new Error('Por seguridad, cierra sesión, vuelve a entrar con tu contraseña temporal y cámbiala de inmediato.');
      }
      throw new Error(mapFirebaseAuthError(err));
    }
    // Firebase Auth rotates the ID token on password change; refresh before calling the API.
    const idToken = await fbUser.getIdToken(true);
    // El flag mustChangePassword lo limpia el servidor con el Admin SDK, no el cliente.
    // Si esta llamada falla NO se silencia: un éxito falso deja al usuario con el modal
    // obligatorio en cada inicio de sesión.
    const completeRes = await fetch('/api/password-reset/complete-change', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ newPassword }),
    }).catch(() => null);
    if (!completeRes) {
      throw new Error(
        'Tu contraseña se cambió, pero no pudimos confirmar el paso con el servidor de VESO (sin conexión). Vuelve a intentarlo o escribe por WhatsApp a recepción.'
      );
    }
    const completeBody = (await completeRes.json().catch(() => ({}))) as { error?: string };
    if (!completeRes.ok) {
      throw new Error(
        completeBody?.error ||
          'Tu contraseña se cambió, pero el servidor no pudo cerrar el cambio obligatorio. Vuelve a intentarlo o escribe por WhatsApp a recepción.'
      );
    }
    const refreshed = await getDoc(doc(firestoreDb, 'users', fbUser.uid));
    const user = refreshed.exists() ? (refreshed.data() as PublicUser) : await loadOrCreateUserProfile(fbUser);
    if (user.mustChangePassword) {
      throw new Error(
        'Tu contraseña se cambió, pero el cambio obligatorio no quedó registrado. Vuelve a intentarlo o escribe por WhatsApp a recepción.'
      );
    }
    cachedUserProfile = user;
    await logAudit(user, 'cambio_password', 'user', user.id, `Contraseña actualizada por ${user.username}`).catch(() => undefined);
    return { ok: true, user } as T;
  }

  if (pathname === '/api/auth/collaborator-login' && method === 'POST') {
    // El colaborador entra solo con la clave que VESO le da: sin usuario, sin cuenta y sin
    // registro. La clave se compara en el servidor porque el navegador no puede leer la
    // colección privada donde está guardada; el servidor devuelve una sesión de Firebase.
    // BORRADOR 31 dic 2026: sin probar. Requiere VITE_VESO_API_BASE apuntando al backend.
    const response = await fetch('/api/auth/collaborator-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collaboratorId: (body as { collaboratorId?: string }).collaboratorId || '',
        password: (body as { password?: string }).password || '',
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      token?: string | null;
      email?: string;
      password?: string;
      user?: PublicUser;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(payload.error || 'Clave de colaborador no válida.');
    }
    if (payload.token) {
      await signInWithCustomToken(firebaseAuth, payload.token);
    } else if (payload.email && payload.password) {
      // Plan B del servidor: la clave se validó allá y devuelve una entrada de un solo uso.
      await signInWithEmailAndPassword(firebaseAuth, payload.email, payload.password);
    } else {
      throw new Error('No se pudo abrir la sesión del colaborador.');
    }
    const user = payload.user || null;
    if (user) cachedUserProfile = user;
    return { token: payload.token || '', user } as T;
  }

  if (pathname === '/api/auth/avatar' && method === 'PATCH') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Debes iniciar sesión.');
    const avatarUrl = String(body.avatarUrl || '');
    await updateDoc(doc(firestoreDb, 'users', me.id), { avatarUrl, updatedAt: nowIso() });
    const updated = { ...me, avatarUrl, updatedAt: nowIso() };
    cachedUserProfile = updated;
    return { user: updated } as T;
  }

  // ---------- 3. MEDIA UPLOAD ----------
  if (pathname === '/api/media' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Debes iniciar sesión para subir imágenes.');
    const dataUrl = String(body.dataUrl || '');
    const purpose = String(body.purpose || 'multimedia_foto');
    const filename = sanitizeDriveFilename(String(body.filename || 'imagen.webp'), '.webp');
    const visibility = String(body.visibility || 'public');
    if (!dataUrl.startsWith('data:')) throw new Error('Formato de imagen inválido.');

    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) throw new Error('No se pudo leer la imagen.');
    const mimeType = match[1];
    const base64Data = match[2];

    // Treatment progress photos stay PRIVATE inside Firestore (NEVER sent to Google Drive)
    if (purpose === 'progress' || visibility === 'private') {
      if (dataUrl.length > 470000) {
        throw new Error('La foto comprimida es muy grande. Intenta con una foto más liviana.');
      }
      const id = makeId('tmed');
      await setDoc(doc(firestoreDb, 'treatmentMedia', id), {
        id,
        ownerUserId: me.id,
        mimeType,
        dataUrl,
        sizeBytes: Math.round((base64Data.length * 3) / 4),
        createdAt: nowIso(),
      });
      return { id, url: dataUrl, sizeBytes: Math.round((base64Data.length * 3) / 4) } as T;
    }

    // Try Google Drive Apps Script for public assets & collaborator logos
    const driveTarget = mapMediaPurposeToDriveTarget(purpose);
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    // Punto 42: los disenos de tarjetas y planes viven SOLO en Google Drive. La app guarda
    // el enlace, nunca una copia en base64 dentro de la base. Si el enlace falla, la tarjeta
    // se dibuja con su diseno por defecto (VesoDesignImage no pinta nada roto).
    const soloEnlace = purpose === 'giftcard' || purpose === 'card';
    const inlineRenderable =
      !soloEnlace &&
      (purpose === 'logo' || purpose === 'splash' || purpose === 'icon') &&
      dataUrl.length <= 450000;
    if (driveTarget && validateDriveScriptUrl(scriptUrl)) {
      const uploadRes = await callAppsScript(scriptUrl, {
        action: 'upload_file',
        target: driveTarget,
        filename: body.label ? sanitizeDriveFilename(`${body.label}.webp`, '.webp') : filename,
        mimeType,
        base64Data,
        replaceByName: purpose === 'logo' || purpose === 'profile',
      });
      const driveImgUrl = driveFileToImageUrl(uploadRes.fileId, uploadRes.url);
      return {
        id: uploadRes.fileId || makeId('drv'),
        url: inlineRenderable ? dataUrl : driveImgUrl,
        driveFileId: uploadRes.fileId || null,
        driveUrl: uploadRes.url || driveImgUrl,
        sizeBytes: Math.round((base64Data.length * 3) / 4),
      } as T;
    }

    if (soloEnlace) {
      throw new Error('Conecta Google Drive (Configuracion > Google Drive) para subir este diseno: la app guarda solo el enlace, no una copia dentro de la base.');
    }

    if (purpose === 'logo' && dataUrl.length > 450000) {
      throw new Error('Vincula primero Google Drive (Apps Script) o usa una imagen más liviana para el logo del colaborador.');
    }

    if (dataUrl.length > 470000) {
      throw new Error('La imagen supera el tamaño permitido. Conecta Google Drive para archivos más grandes.');
    }
    const id = makeId('pmed');
    await setDoc(doc(firestoreDb, 'publicMedia', id), {
      id,
      ownerUserId: me.id,
      purpose,
      mimeType,
      dataUrl,
      sizeBytes: Math.round((base64Data.length * 3) / 4),
      createdAt: nowIso(),
    });
    return { id, url: dataUrl, sizeBytes: Math.round((base64Data.length * 3) / 4) } as T;
  }

  // ---------- 4. CONFIG & DRIVE ----------
  if (pathname === '/api/config' && method === 'GET') {
    const defaults = buildDefaultSiteConfig();
    const siteSnap = await getDoc(doc(firestoreDb, 'config', 'site')).catch(() => null);
    const driveCfg = await fetchDriveConfig();
    const siteData = siteSnap && siteSnap.exists() ? (siteSnap.data() as SiteConfig) : defaults;
    return {
      config: {
        ...defaults,
        ...siteData,
        ...(driveCfg || {}),
      },
    } as T;
  }

  if (pathname === '/api/config' && method === 'PUT') {
    const fbUser = firebaseAuth.currentUser;
    if (!fbUser) {
      throw new Error('Tu sesión expiró. Vuelve a iniciar sesión para guardar.');
    }
    await fbUser.getIdToken(true).catch(() => undefined);
    cachedUserProfile = null;
    const me = await loadOrCreateUserProfile(fbUser);
    if (!me || !isManagerRole(me.role)) {
      throw new Error(
        `Tu sesión actual no tiene rol de administración (rol detectado: ${me?.role || 'ninguno'}).`
      );
    }
    const driveKeys = new Set([
      'driveOwnerEmail', 'driveScriptUrl',
    ]);
    const siteSnap = await getDocFromServer(doc(firestoreDb, 'config', 'site')).catch(() =>
      getDoc(doc(firestoreDb, 'config', 'site'))
    );
    const baseSiteRaw = siteSnap.exists()
      ? (siteSnap.data() as Record<string, unknown>)
      : (buildDefaultSiteConfig() as unknown as Record<string, unknown>);
    const nextSite: Record<string, unknown> = pickSiteConfigOnly(baseSiteRaw);
    const driveSnap = await fetchDriveConfig();
    const nextDrive: Record<string, unknown> = { ...(driveSnap || {}) };
    let driveChanged = false;

    for (const [k, v] of Object.entries(body)) {
      if (SITE_ONLY_KEYS.has(k) && k !== 'updatedAt' && v !== undefined) nextSite[k] = v;
      if (driveKeys.has(k) && v !== undefined) {
        nextDrive[k] = v;
        driveChanged = true;
      }
    }

    // Normalizar tipos antes de enviar a Firestore para evitar rechazos de reglas
    const now = nowIso();
    nextSite.updatedAt = now;
    nextSite.appName = String(nextSite.appName || 'VESO Integral').trim().slice(0, 200) || 'VESO Integral';
    const parsedVipPrice = Number(nextSite.vipMonthlyPrice ?? 0);
    nextSite.vipMonthlyPrice = Number.isFinite(parsedVipPrice) ? parsedVipPrice : 0;

    for (const strKey of [
      'tagline', 'heroTitle', 'heroSubtitle', 'heroBannerImageUrl',
      'appIconUrl', 'collaboratorAppIconUrl', 'splashImageUrl', 'scheduleDays', 'scheduleHours', 'scheduleNotes',
      'aboutTitle', 'aboutSummary', 'mission', 'vision', 'contactPhone',
      'contactWhatsapp', 'contactWhatsapp2', 'contactEmail', 'contactAddress',
      'contactInstagram', 'contactFacebook', 'contactTikTok', 'contactMapUrl', 'paymentIntro',
      'policyTitle', 'policyText', 'dataHandlingTitle', 'dataHandlingText',
      'giftCardImageUrl', 'walletCardImageUrl', 'specialtyCardImageUrl', 'planEssentialImageUrl', 'planGoldImageUrl', 'planBlackImageUrl', 'mascotImageUrl', 'doctorPhotoUrl',
    ]) {
      if (nextSite[strKey] === null || nextSite[strKey] === undefined) {
        nextSite[strKey] = '';
      } else {
        nextSite[strKey] = String(nextSite[strKey]);
      }
    }
    for (const arrKey of ['values', 'banks', 'vipBenefitsSummary']) {
      if (!Array.isArray(nextSite[arrKey])) {
        nextSite[arrKey] = [];
      } else {
        nextSite[arrKey] = (nextSite[arrKey] as unknown[]).map((x) => String(x ?? '').trim()).filter(Boolean);
      }
    }
    if (!Array.isArray(nextSite.paymentAccounts)) nextSite.paymentAccounts = [];
    if (!Array.isArray(nextSite.vipTiers)) nextSite.vipTiers = [];

    // Validar TODOS los límites de campos antes de escribir en Firestore
    const maxLenChecks: Array<[string, number, string]> = [
      ['appName', 200, 'Nombre de la app'],
      ['tagline', 400, 'Lema'],
      ['heroTitle', 400, 'Título principal'],
      ['heroSubtitle', 800, 'Subtítulo principal'],
      ['heroBannerImageUrl', 900000, 'Banner principal'],
      ['appIconUrl', 900000, 'Icono app (Usuarios)'],
      ['collaboratorAppIconUrl', 900000, 'Icono app (Colaboradores)'],
      ['splashImageUrl', 900000, 'Pantalla inicial'],
      ['giftCardImageUrl', 900000, 'Imagen Gift Card'],
      ['mascotImageUrl', 900000, 'Foto de la doctora (bienvenida)'],
      ['doctorPhotoUrl', 900000, 'Foto de la doctora (ficha)'],
      ['scheduleDays', 400, 'Días de atención'],
      ['scheduleHours', 400, 'Horario'],
      ['scheduleNotes', 3000, 'Notas de horario'],
      ['aboutTitle', 300, 'Título Quiénes somos'],
      ['aboutSummary', 12000, 'Resumen Quiénes somos'],
      ['mission', 5000, 'Misión'],
      ['vision', 5000, 'Visión'],
      ['contactPhone', 100, 'Teléfono'],
      ['contactWhatsapp', 100, 'WhatsApp'],
      ['contactWhatsapp2', 100, 'WhatsApp 2'],
      ['contactEmail', 200, 'Correo'],
      ['contactAddress', 1000, 'Dirección'],
      ['contactInstagram', 500, 'Instagram'],
      ['walletCardImageUrl', 480000, 'Diseno VESO Wallet'],
      ['specialtyCardImageUrl', 480000, 'Diseno tarjeta de especialidad'],
      ['planEssentialImageUrl', 480000, 'Diseno plan Essential'],
      ['planGoldImageUrl', 480000, 'Diseno plan Gold'],
      ['planBlackImageUrl', 480000, 'Diseno plan Black'],
      ['contactFacebook', 500, 'Facebook'],
      ['contactTikTok', 500, 'TikTok'],
      ['contactMapUrl', 4000, 'URL del mapa'],
      ['paymentIntro', 4000, 'Introducción pagos'],
      ['policyTitle', 400, 'Título políticas'],
      ['policyText', 15000, 'Políticas'],
      ['dataHandlingTitle', 400, 'Título manejo de datos'],
      ['dataHandlingText', 15000, 'Manejo de datos'],
    ];
    for (const [key, max, label] of maxLenChecks) {
      const val = nextSite[key];
      if (typeof val === 'string' && val.length > max) {
        throw new Error(
          `El campo "${label}" supera el máximo permitido (${val.length}/${max}).`
        );
      }
    }
    const maxListChecks: Array<[string, number, string]> = [
      ['values', 50, 'Valores'],
      ['paymentAccounts', 40, 'Cuentas bancarias'],
      ['banks', 80, 'Bancos'],
      ['vipTiers', 20, 'Niveles VIP'],
      ['vipBenefitsSummary', 50, 'Beneficios VIP'],
    ];
    for (const [key, max, label] of maxListChecks) {
      const val = nextSite[key];
      if (Array.isArray(val) && val.length > max) {
        throw new Error(`La lista "${label}" supera el máximo de ${max} elementos.`);
      }
    }

    const cleanSite = deepStripUndefined(nextSite);
    const payloadSize = JSON.stringify(cleanSite).length;
    if (payloadSize > 920000) {
      throw new Error(
        'La configuración supera el límite de 1 MB de Firestore por el peso de las imágenes. Conecta Google Drive o sube imágenes más livianas.'
      );
    }

    try {
      await setDoc(doc(firestoreDb, 'config', 'site'), cleanSite);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (code === 'permission-denied') {
        let srvRole = 'unknown';
        let srvExists = false;
        let driveProbe = 'unknown';
        try {
          const uSnap = await getDocFromServer(doc(firestoreDb, 'users', fbUser.uid));
          srvExists = uSnap.exists();
          srvRole = srvExists ? String(uSnap.data()?.role ?? 'missing') : 'NO_DOC';
        } catch (uErr) {
          srvRole = `ERR:${(uErr as { code?: string })?.code || 'unknown'}`;
        }
        try {
          const dSnap = await getDocFromServer(doc(firestoreDb, 'config', 'drive'));
          driveProbe = dSnap.exists() ? 'OK(exists)' : 'OK(empty)';
        } catch (dErr) {
          driveProbe = `DENIED:${(dErr as { code?: string })?.code || 'unknown'}`;
        }
        const fieldSummary = Object.entries(cleanSite)
          .map(([k, v]) => {
            if (typeof v === 'string') return `${k}:s(${v.length})`;
            if (Array.isArray(v)) return `${k}:a(${v.length})`;
            if (v === null) return `${k}:null`;
            return `${k}:${typeof v}`;
          })
          .join(',');
        console.error('config/site permission-denied diagnostic:', {
          uid: fbUser.uid,
          email: fbUser.email,
          verified: fbUser.emailVerified,
          cachedRole: me.role,
          srvExists,
          srvRole,
          driveProbe,
          siteExists: siteSnap.exists(),
          payloadBytes: payloadSize,
          fieldSummary,
          rawMsg,
        });
        throw new Error(
          `Firestore rechazó config/site (rol=${srvRole}, doc=${srvExists ? 'sí' : 'no'}, drive=${driveProbe}, existe=${siteSnap.exists() ? 'sí' : 'no'}, uid=${fbUser.uid.slice(0, 8)}, ${Math.round(payloadSize / 1024)} KB, verified=${String(fbUser.emailVerified)}).`
        );
      }
      throw new Error(rawMsg || 'No se pudo guardar la configuración.');
    }
    if (driveChanged) {
      nextDrive.updatedAt = now;
      await setDoc(doc(firestoreDb, 'config', 'drive'), stripUndefined(nextDrive));
    }
    await logAudit(me, 'config_actualizada', 'config', 'site', 'Configuración general actualizada.');
    return { config: { ...cleanSite, ...nextDrive } } as T;
  }

  if (pathname === '/api/drive/script-template' && method === 'GET') {
    return { code: VESO_APPS_SCRIPT_CODE } as T;
  }

  const syncDriveFilesFromScript = async (scriptUrl: string): Promise<{ importedCount: number; items: DriveLinkItem[] }> => {
    const remote = await callAppsScript(scriptUrl, { action: 'list_files' }, 30000);
    const remoteFiles = Array.isArray(remote.files) ? remote.files : [];
    const existingSnap = await getDocs(query(collection(firestoreDb, 'driveItems'), limit(300)));
    const existingDocs = existingSnap.docs.map((d) => ({
      docId: d.id,
      data: d.data() as DriveLinkItem & { deletedAt?: string | null },
    }));

    const byFileId = new Map<string, { docId: string; data: DriveLinkItem & { deletedAt?: string | null } }>();
    const byLinkUrl = new Map<string, { docId: string; data: DriveLinkItem & { deletedAt?: string | null } }>();
    existingDocs.forEach((row) => {
      if (row.data.driveFileId) byFileId.set(row.data.driveFileId, row);
      if (row.data.category === 'enlace' && row.data.url) byLinkUrl.set(row.data.url, row);
    });

    const seenFileIds = new Set<string>();
    const resultItems: DriveLinkItem[] = [];
    let importedCount = 0;

    for (const rf of remoteFiles) {
      if (rf.fileId) seenFileIds.add(rf.fileId);
      const displayUrl =
        rf.category === 'foto' && rf.fileId
          ? driveFileToImageUrl(rf.fileId, rf.driveUrl || rf.url)
          : rf.url || rf.driveUrl || '';

      const existingMatch =
        (rf.fileId ? byFileId.get(rf.fileId) : undefined) ||
        (rf.category === 'enlace' && rf.url ? byLinkUrl.get(rf.url) : undefined);

      if (existingMatch) {
        const updated: DriveLinkItem & { deletedAt?: string | null } = {
          ...existingMatch.data,
          category: rf.category || existingMatch.data.category,
          title: rf.title || existingMatch.data.title,
          url: displayUrl || existingMatch.data.url,
          driveFileId: rf.fileId || existingMatch.data.driveFileId || null,
          driveUrl: rf.driveUrl || existingMatch.data.driveUrl || null,
          subfolder: rf.subfolder || existingMatch.data.subfolder,
          deletedAt: null,
        };
        await setDoc(doc(firestoreDb, 'driveItems', existingMatch.docId), updated);
        resultItems.push(updated);
      } else {
        const id = makeId('drv');
        const created: DriveLinkItem & { deletedAt?: string | null } = {
          id,
          category: rf.category || 'documento',
          title: String(rf.title || rf.filename || 'Archivo de Drive').slice(0, 200),
          url: displayUrl,
          driveFileId: rf.fileId || null,
          driveUrl: rf.driveUrl || rf.url || null,
          subfolder: rf.subfolder || 'MULTIMEDIA',
          uploadedByName: rf.uploadedByName || 'Google Drive',
          createdAt: rf.updatedAt || nowIso(),
          deletedAt: null,
        };
        await setDoc(doc(firestoreDb, 'driveItems', id), created);
        resultItems.push(created);
        importedCount += 1;
      }
    }

    // Remove stale Drive-backed items whose file no longer exists in Drive (keep local-only manual links without driveFileId)
    for (const row of existingDocs) {
      if (row.data.driveFileId && !seenFileIds.has(row.data.driveFileId)) {
        await deleteDoc(doc(firestoreDb, 'driveItems', row.docId)).catch(() => undefined);
      } else if (!row.data.driveFileId && !row.data.deletedAt) {
        resultItems.push(row.data);
      }
    }

    return { importedCount, items: resultItems };
  };

  if (pathname === '/api/drive/connect' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const scriptUrl = validateDriveScriptUrl(String(body.scriptUrl || ''));
    if (!scriptUrl) {
      throw new Error('Pega la URL válida de Apps Script que termina en /exec.');
    }
    const result = await callAppsScript(scriptUrl, { action: 'init' }, 30000);
    const existing = (await fetchDriveConfig()) || {};
    const nextDrive = {
      ...existing,
      ...(result.folderIds || {}),
      driveScriptUrl: scriptUrl,
      driveFolderUrls: result.urls || {},
      driveLastSyncAt: nowIso(),
      driveLastSyncError: null,
      updatedAt: nowIso(),
    };
    await setDoc(doc(firestoreDb, 'config', 'drive'), nextDrive);
    let importedCount = 0;
    try {
      const scanned = await syncDriveFilesFromScript(scriptUrl);
      importedCount = scanned.importedCount;
    } catch {
      // Non-blocking if user is connecting an older Apps Script version before updating it
    }
    const defaults = buildDefaultSiteConfig();
    const siteSnap = await getDoc(doc(firestoreDb, 'config', 'site')).catch(() => null);
    const siteData = siteSnap && siteSnap.exists() ? (siteSnap.data() as SiteConfig) : defaults;
    return {
      ok: true,
      folderIds: result.folderIds || {},
      urls: result.urls || {},
      importedCount,
      config: { ...defaults, ...siteData, ...nextDrive },
    } as T;
  }

  if (pathname === '/api/drive/reset' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const existing = (await fetchDriveConfig()) || {};
    const cleanDrive = {
      driveOwnerEmail: String(existing.driveOwnerEmail || 'vesodermat.app@gmail.com'),
      driveScriptUrl: '',
      driveRootFolderId: null,
      driveUsersFolderId: null,
      drivePatientsPhotosFolderId: null,
      driveTrackingFolderId: null,
      driveGiftCardFolderId: null,
      drivePresentationFolderId: null,
      driveCollaboratorsFolderId: null,
      driveMultimediaFolderId: null,
      drivePatientsSheetId: null,
      driveTrackingSheetId: null,
      driveFolderUrls: {},
      driveLastSyncAt: null,
      driveLastSyncError: null,
      updatedAt: nowIso(),
    };
    await setDoc(doc(firestoreDb, 'config', 'drive'), cleanDrive);
    const itemsSnap = await getDocs(query(collection(firestoreDb, 'driveItems'), limit(300)));
    for (const d of itemsSnap.docs) {
      await deleteDoc(doc(firestoreDb, 'driveItems', d.id)).catch(() => undefined);
    }
    const defaults = buildDefaultSiteConfig();
    const siteSnap = await getDoc(doc(firestoreDb, 'config', 'site')).catch(() => null);
    const siteData = siteSnap && siteSnap.exists() ? (siteSnap.data() as SiteConfig) : defaults;
    await logAudit(me, 'reiniciar_drive', 'config', 'drive', 'Vínculos y archivos antiguos de Google Drive limpiados para nueva vinculación.');
    return {
      ok: true,
      deletedItems: itemsSnap.size,
      config: { ...defaults, ...siteData, ...cleanDrive },
    } as T;
  }

  if (pathname === '/api/drive/sync-files' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    if (!validateDriveScriptUrl(scriptUrl)) {
      throw new Error('Vincula primero Google Drive (Apps Script).');
    }
    const scanned = await syncDriveFilesFromScript(scriptUrl);
    await saveDriveSyncState(true);
    return {
      ok: true,
      importedCount: scanned.importedCount,
      totalCount: scanned.items.length,
      items: scanned.items,
      driveLastSyncAt: nowIso(),
    } as T;
  }

  if (pathname === '/api/drive/sync-now' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    if (!validateDriveScriptUrl(scriptUrl)) {
      throw new Error('Primero vincula la URL de Google Apps Script en Configuración → Drive.');
    }
    const usersSnap = await getDocs(query(collection(firestoreDb, 'users'), limit(150)));
    const logsSnap = await getDocs(query(collection(firestoreDb, 'treatmentLogs'), limit(150)));
    let patientsSynced = 0;
    let trackingSynced = 0;
    for (const d of usersSnap.docs) {
      const ok = await syncPatientRowToDrive(d.data() as PublicUser);
      if (ok) patientsSynced += 1;
    }
    for (const d of logsSnap.docs) {
      const ok = await syncTrackingRowToDrive(d.data() as TreatmentProgressEntry);
      if (ok) trackingSynced += 1;
    }
    let filesSynced = 0;
    try {
      const scanned = await syncDriveFilesFromScript(scriptUrl);
      filesSynced = scanned.items.length;
    } catch {
      filesSynced = 0;
    }
    await saveDriveSyncState(true);
    return {
      ok: true,
      patientsSynced,
      trackingSynced,
      filesSynced,
      driveLastSyncAt: nowIso(),
    } as T;
  }

  if (pathname === '/api/drive/collaborator-logo' && method === 'POST') {
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    const rawDataUrl = String(body.dataUrl || '');
    let mimeType = String(body.mimeType || 'image/webp');
    let base64Data = String(body.base64Data || '');
    if (rawDataUrl) {
      const m = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mimeType = m[1];
        base64Data = m[2];
      }
    }
    if (!base64Data) throw new Error('Imagen inválida.');
    const reconstructedDataUrl = rawDataUrl || `data:${mimeType};base64,${base64Data}`;
    const filename = sanitizeDriveFilename(
      String(body.filename || `${body.collaboratorName || 'logo'}.webp`),
      '.webp'
    );
    let driveFileId: string | undefined;
    let driveUrl: string | undefined;
    if (validateDriveScriptUrl(scriptUrl)) {
      const res = await callAppsScript(scriptUrl, {
        action: 'upload_file',
        target: 'colaboradores',
        filename,
        mimeType,
        base64Data,
        replaceByName: true,
      });
      driveFileId = res.fileId;
      driveUrl = res.url || driveFileToImageUrl(res.fileId, res.url);
    } else if (reconstructedDataUrl.length > 450000) {
      throw new Error('Vincula primero Google Drive (Apps Script) para guardar logos grandes en COLABORADORES.');
    }
    const displayUrl =
      reconstructedDataUrl.length <= 450000
        ? reconstructedDataUrl
        : driveFileToImageUrl(driveFileId, driveUrl);
    return {
      ok: true,
      fileId: driveFileId,
      driveUrl: driveUrl || null,
      url: displayUrl,
      logoUrl: displayUrl,
    } as T;
  }

  if (pathname === '/api/drive/multimedia' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    if (!validateDriveScriptUrl(scriptUrl)) {
      throw new Error('Vincula primero Google Drive (Apps Script).');
    }
    const rawCategory = String(body.category || '').toLowerCase();
    const target: DriveUploadTarget = body.target
      ? (String(body.target) as DriveUploadTarget)
      : rawCategory === 'video'
        ? 'multimedia_videos'
        : rawCategory === 'documento'
          ? 'multimedia_documentos'
          : 'multimedia_fotos';
    const rawDataUrl = String(body.dataUrl || '');
    let mimeType = String(body.mimeType || 'application/octet-stream');
    let base64Data = String(body.base64Data || '');
    if (rawDataUrl) {
      const m = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mimeType = m[1];
        base64Data = m[2];
      }
    }
    if (!base64Data) throw new Error('Archivo inválido.');
    const res = await callAppsScript(scriptUrl, {
      action: 'upload_file',
      target,
      filename: sanitizeDriveFilename(String(body.filename || 'archivo')),
      mimeType,
      base64Data,
    });
    const itemCategory =
      target === 'multimedia_videos' ? 'video' : target === 'multimedia_documentos' ? 'documento' : 'foto';
    const subfolderLabel =
      target === 'multimedia_videos'
        ? 'MULTIMEDIA/VIDEOS'
        : target === 'multimedia_documentos'
          ? 'MULTIMEDIA/DOCUMENTOS'
          : 'MULTIMEDIA/FOTOS';
    const item: DriveLinkItem = {
      id: makeId('drv'),
      category: itemCategory,
      title: String(body.title || body.filename || 'Archivo'),
      url: itemCategory === 'foto' ? driveFileToImageUrl(res.fileId, res.url) : (res.url || driveFileToImageUrl(res.fileId, res.url)),
      driveFileId: res.fileId || null,
      driveUrl: res.url || null,
      subfolder: subfolderLabel,
      uploadedByName: me.fullName,
      createdAt: nowIso(),
    };
    await setDoc(doc(firestoreDb, 'driveItems', item.id), { ...item, deletedAt: null });
    return { ok: true, item } as T;
  }

  if (pathname === '/api/drive-items' && method === 'GET') {
    const snap = await getDocs(query(collection(firestoreDb, 'driveItems'), limit(300)));
    const items = snap.docs
      .map((d) => d.data() as DriveLinkItem & { deletedAt?: string | null })
      .filter((i) => !i.deletedAt)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { items } as T;
  }

  if (pathname === '/api/drive-items' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const id = makeId('drv');
    const item = {
      id,
      category: body.category || 'enlace',
      title: String(body.title || 'Enlace').slice(0, 200),
      url: String(body.url || ''),
      driveFileId: null,
      driveUrl: null,
      subfolder: 'ENLACES',
      uploadedByName: me.fullName,
      createdAt: nowIso(),
      deletedAt: null,
    };
    await setDoc(doc(firestoreDb, 'driveItems', id), item);
    let syncedToDrive = false;
    const driveCfg = await fetchDriveConfig();
    const scriptUrl = String(driveCfg?.driveScriptUrl || '');
    if (validateDriveScriptUrl(scriptUrl)) {
      try {
        await callAppsScript(scriptUrl, {
          action: 'save_link',
          date: new Date().toLocaleDateString('es-EC'),
          title: item.title,
          url: item.url,
          uploadedByName: me.fullName,
        });
        syncedToDrive = true;
      } catch {
        syncedToDrive = false;
      }
    }
    return { item, syncedToDrive } as T;
  }

  if (pathname.startsWith('/api/drive-items/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    await deleteDoc(doc(firestoreDb, 'driveItems', id));
    return { ok: true } as T;
  }

  // ---------- 5. CATALOG CRUD ----------
  const handleSimpleCrud = async (base: string, colName: string, idPrefix: string) => {
    if (pathname === base && method === 'GET') {
      const snap = await getDocs(query(collection(firestoreDb, colName), limit(200)));
      const items = snap.docs.map((d) => d.data() as { deletedAt?: string | null }).filter((i) => !i.deletedAt);
      return { items, data: items } as T;
    }
    if (pathname === base && method === 'POST') {
      const id = makeId(idPrefix);
      const item = stripUndefined({ ...body, id, isActive: body.isActive ?? true, deletedAt: null });
      await setDoc(doc(firestoreDb, colName, id), item);
      return { item } as T;
    }
    if (pathname.startsWith(`${base}/`) && method === 'PUT') {
      const id = pathname.slice(base.length + 1);
      await setDoc(doc(firestoreDb, colName, id), stripUndefined({ ...body, id }), { merge: true });
      const snap = await getDoc(doc(firestoreDb, colName, id));
      return { item: snap.data() } as T;
    }
    if (pathname.startsWith(`${base}/`) && method === 'DELETE') {
      const id = pathname.slice(base.length + 1);
      await deleteDoc(doc(firestoreDb, colName, id));
      return { ok: true } as T;
    }
    return null;
  };

  if (pathname.startsWith('/api/specialties')) {
    const r = await handleSimpleCrud('/api/specialties', 'specialties', 'spec');
    if (r) return r;
  }
  if (pathname.startsWith('/api/services')) {
    const r = await handleSimpleCrud('/api/services', 'services', 'srv');
    if (r) return r;
  }
  if (pathname.startsWith('/api/combos')) {
    const r = await handleSimpleCrud('/api/combos', 'combos', 'cmb');
    if (r) return r;
  }

  if (pathname.startsWith('/api/collaborators')) {
    if (pathname === '/api/collaborators' && method === 'GET') {
      const snap = await getDocs(query(collection(firestoreDb, 'collaborators'), limit(100)));
      const items = snap.docs.map((d) => d.data() as CollaboratorPartner).filter((i) => !i.deletedAt);
      return { items } as T;
    }
    if (pathname === '/api/collaborators' && method === 'POST') {
      const id = makeId('col');
      const accessCode = String(body.accessCode || '').trim();
      const pub = stripUndefined({
        id,
        name: String(body.name || '').trim(),
        ownerName: body.ownerName ? String(body.ownerName).trim() : '',
        category: String(body.category || '').trim(),
        logoUrl: String(body.logoUrl || ''),
        description: String(body.description || ''),
        vipBenefits: Array.isArray(body.vipBenefits) ? body.vipBenefits : [],
        defaultPoints: Number(body.defaultPoints || 0),
        isActive: body.isActive ?? true,
        deletedAt: null,
      });
      await setDoc(doc(firestoreDb, 'collaborators', id), pub);
      if (accessCode) {
        await setDoc(doc(firestoreDb, 'collaboratorSecrets', id), {
          collaboratorId: id,
          accessCode,
          updatedAt: nowIso(),
        });
      }
      return { item: pub } as T;
    }
    if (pathname.startsWith('/api/collaborators/') && (method === 'PUT' || method === 'PATCH')) {
      const id = pathname.split('/')[3];
      const accessCode = typeof body.accessCode === 'string' ? body.accessCode.trim() : '';
      const updates: Record<string, unknown> = { ...body };
      delete updates.accessCode;
      await updateDoc(doc(firestoreDb, 'collaborators', id), stripUndefined(updates));
      if (accessCode) {
        await setDoc(doc(firestoreDb, 'collaboratorSecrets', id), {
          collaboratorId: id,
          accessCode,
          updatedAt: nowIso(),
        });
      }
      const snap = await getDoc(doc(firestoreDb, 'collaborators', id));
      return { item: snap.data() } as T;
    }
    if (pathname.startsWith('/api/collaborators/') && method === 'DELETE') {
      const id = pathname.split('/')[3];
      await deleteDoc(doc(firestoreDb, 'collaborators', id));
      await deleteDoc(doc(firestoreDb, 'collaboratorSecrets', id)).catch(() => undefined);
      return { ok: true } as T;
    }
  }

  // ---------- 6. EVENTS & ATOMIC RSVP ----------
  if (pathname.startsWith('/api/events/') && pathname.endsWith('/rsvp') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión para inscribirte.');
    const eventId = pathname.split('/')[3];
    const eventRef = doc(firestoreDb, 'events', eventId);
    const rsvpRef = doc(firestoreDb, 'events', eventId, 'rsvps', me.id);
    const [evtSnap, rsvpSnap] = await Promise.all([getDoc(eventRef), getDoc(rsvpRef)]);
    if (!evtSnap.exists()) throw new Error('Evento no encontrado.');
    const evt = evtSnap.data() as EventItem;
    const currentCount = Number(evt.registeredCount || 0);
    const batch = writeBatch(firestoreDb);
    if (rsvpSnap.exists()) {
      batch.delete(rsvpRef);
      batch.update(eventRef, { registeredCount: Math.max(0, currentCount - 1) });
      await batch.commit();
      return { joined: false } as T;
    }
    batch.set(rsvpRef, { userId: me.id, userName: me.fullName, createdAt: nowIso() });
    batch.update(eventRef, { registeredCount: currentCount + 1 });
    await batch.commit();
    return { joined: true } as T;
  }

  if (pathname.startsWith('/api/events/') && pathname.endsWith('/info-request') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión para pedir información.');
    const eventId = pathname.split('/')[3];
    await createNotificationDoc(me, {
      title: 'Solicitud de información de evento',
      body: `${me.fullName} pidió información sobre el evento ${eventId}. ${String(body.message || '')}`.trim(),
      category: 'evento',
      recipientRoles: ['superadmin', 'admin', 'gerente'],
    });
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/events')) {
    const r = await handleSimpleCrud('/api/events', 'events', 'evt');
    if (r) return r;
  }

  // ---------- 7. USERS ----------
  if (pathname === '/api/users' && method === 'GET') {
    const roleFilter = parsed.searchParams.get('role');
    const includeDeleted = parsed.searchParams.get('includeDeleted') === 'true';
    const colRef = collection(firestoreDb, 'users');
    const q = roleFilter ? query(colRef, where('role', '==', roleFilter), limit(150)) : query(colRef, limit(150));
    const snap = await getDocs(q);
    let data = snap.docs.map((d) => d.data() as PublicUser);
    if (!includeDeleted) data = data.filter((u) => !u.deletedAt);
    return { data } as T;
  }

  if (pathname === '/api/users/cleanup-non-superadmin' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || me.role !== 'superadmin') {
      throw new Error('Solo el SuperAdmin puede limpiar la lista de usuarios.');
    }
    const snap = await getDocs(query(collection(firestoreDb, 'users'), limit(500)));
    let deletedCount = 0;
    let keptCount = 0;
    for (const d of snap.docs) {
      const u = d.data() as PublicUser;
      const isProtected =
        u.role === 'superadmin' ||
        d.id === 'usr_superadmin_andrey' ||
        (u.username || '').trim().toUpperCase() === 'ANDREY';
      if (isProtected) {
        keptCount += 1;
        continue;
      }
      await deleteDoc(doc(firestoreDb, 'users', d.id));
      deletedCount += 1;
    }
    await logAudit(
      me,
      'limpieza_usuarios',
      'user',
      'all',
      `Limpieza ejecutada: ${deletedCount} usuario(s) eliminados de Firestore; ${keptCount} cuenta(s) SuperAdmin conservada(s).`
    );
    return { ok: true, deletedCount, keptCount } as T;
  }

  if (pathname === '/api/users' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (username.length < 3) {
      throw new Error('El nombre de usuario debe tener al menos 3 caracteres.');
    }
    if (password.length < 6) {
      throw new Error('La contraseña debe tener al menos 6 caracteres.');
    }
    const requestedRole = (body.role || 'paciente') as UserRole;
    if (requestedRole === 'superadmin') {
      throw new Error('No se puede crear otro SuperAdmin desde aquí.');
    }
    if (!isAdminRole(me.role) && !['paciente', 'empleado', 'colaborador'].includes(requestedRole)) {
      throw new Error('Un gerente solo puede crear pacientes, empleados o colaboradores.');
    }
    const synthEmail = String(body.email || '').trim().includes('@')
      ? String(body.email).trim().toLowerCase()
      : usernameToSyntheticEmail(username);
    const normalizedInputUser = username.toLowerCase();

    // Comprobar si ya existe en Firestore antes de tocar Firebase Auth
    const existingUsersSnap = await getDocs(query(collection(firestoreDb, 'users'), limit(500)));
    const matchingFirestoreDoc = existingUsersSnap.docs.find((d) => {
      const u = d.data() as PublicUser;
      const uName = (u.username || '').trim().toLowerCase();
      const uEmail = (u.email || '').trim().toLowerCase();
      return uName === normalizedInputUser || uEmail === synthEmail;
    });
    if (matchingFirestoreDoc) {
      const match = matchingFirestoreDoc.data() as PublicUser;
      if (match.role === 'superadmin' || matchingFirestoreDoc.id === 'usr_superadmin_andrey') {
        throw new Error(`El usuario @${username} ya pertenece a la cuenta principal de SuperAdmin.`);
      }
      if (match.deletedAt) {
        throw new Error(
          `El usuario @${match.username} ya existe en "Inactivos" dentro de la app. Restáuralo o elimínalo definitivamente antes de volver a crearlo.`
        );
      }
      throw new Error(`El usuario @${match.username} ya está registrado en la lista de usuarios activos.`);
    }

    const now = nowIso();
    let newUser!: PublicUser;
    try {
      newUser = await createAuthAccountWithRollback(synthEmail, password, async (authAccount) => {
        const id = authAccount.uid;
        const createdProfile: PublicUser = stripUndefined({
          id,
          username,
          fullName: String(body.fullName || username).trim(),
          email: authAccount.email || synthEmail,
          phone: String(body.phone || '').trim(),
          role: requestedRole,
          isActive: true,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
          avatarUrl: '/pwa-192x192.png',
          driveFolderId: null,
          collaboratorId: body.collaboratorId ? String(body.collaboratorId) : null,
          points: Number(body.points || 0),
          isVip: Boolean(body.isVip),
          vipSince: body.isVip ? now : null,
          vipExpiresAt: null,
          isMinor: Boolean(body.isMinor),
          guardianName: body.guardianName || null,
          guardianConsent: Boolean(body.guardianConsent),
          acceptedPolicies: true,
          acceptedDataHandling: true,
          diseases: Array.isArray(body.diseases) ? body.diseases : [],
          formResponses: body.formResponses || {},
          nationalId: String(body.nationalId || '').trim(),
          mustChangePassword: Boolean(body.mustChangePassword),
        });
        await setDoc(doc(firestoreDb, 'users', id), createdProfile);
        return createdProfile;
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        throw new Error(
          `El acceso "${synthEmail}" sigue guardado en Firebase Console → Authentication → Users (aunque no aparezca en Firestore → users). Bórralo ahí o usa otro nombre de usuario.`
        );
      }
      throw new Error(mapFirebaseAuthError(err));
    }

    void syncPatientRowToDrive(newUser);
    await logAudit(me, 'usuario_creado', 'user', newUser.id, `Usuario creado: ${newUser.fullName}`);
    return { user: newUser } as T;
  }

  if (pathname.startsWith('/api/users/') && pathname.endsWith('/reset-password') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const id = pathname.split('/')[3];
    if (id === 'usr_superadmin_andrey') {
      throw new Error('La cuenta de SuperAdmin principal está protegida y no se puede restablecer.');
    }
    const oldRef = doc(firestoreDb, 'users', id);
    const oldSnap = await getDoc(oldRef);
    if (!oldSnap.exists()) {
      throw new Error('Usuario no encontrado.');
    }
    const target = oldSnap.data() as PublicUser;
    if (target.role === 'superadmin') {
      throw new Error('La cuenta de SuperAdmin está protegida y no se puede restablecer.');
    }
    if (!isAdminRole(me.role) && ['admin', 'gerente'].includes(target.role)) {
      throw new Error('No tienes permiso para restablecer la contraseña de este rol.');
    }

    const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let suffix = '';
    const randBytes = new Uint8Array(8);
    crypto.getRandomValues(randBytes);
    for (let i = 0; i < 8; i++) {
      suffix += chars[randBytes[i] % chars.length];
    }
    const provisionalPassword = `VESO-${suffix.slice(0, 4)}-${suffix.slice(4)}`;
    const targetEmail =
      target.email && target.email.includes('@')
        ? target.email.toLowerCase()
        : usernameToSyntheticEmail(target.username);

    const now = nowIso();
    if (id.startsWith('usr_')) {
      try {
        const migrated = await createAuthAccountWithRollback(targetEmail, provisionalPassword, async (authAccount) => {
          const nextProfile: PublicUser = stripUndefined({
            ...target,
            id: authAccount.uid,
            email: authAccount.email || targetEmail,
            mustChangePassword: true,
            isActive: true,
            deletedAt: null,
            updatedAt: now,
          });
          await setDoc(doc(firestoreDb, 'users', authAccount.uid), nextProfile);
          return nextProfile;
        });
        if (isAdminRole(me.role)) {
          await deleteDoc(oldRef).catch(() =>
            updateDoc(oldRef, { deletedAt: now, isActive: false, updatedAt: now })
          );
        } else {
          await updateDoc(oldRef, { deletedAt: now, isActive: false, updatedAt: now });
        }
        await logAudit(
          me,
          'password_reset',
          'user',
          migrated.id,
          `Contraseña temporal generada para @${target.username} (cambio obligatorio al iniciar sesión)`
        );
        return { provisionalPassword, user: migrated, migrated: true } as T;
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code !== 'auth/email-already-in-use') {
          throw new Error(mapFirebaseAuthError(err));
        }
      }
    }

    // Si ya tiene cuenta real en Firebase Auth, el navegador no puede sobrescribir la clave
    // de otro usuario sin Firebase Admin SDK (clave de servicio en servidor).
    await updateDoc(oldRef, { mustChangePassword: true, updatedAt: now }).catch(() => undefined);
    throw new Error(
      `El usuario @${target.username} ya tiene acceso activo en Firebase Authentication. Por seguridad de Firebase, para cambiarle la contraseña desde cero hazlo en Firebase Console → Authentication → Users (${targetEmail}), o usa un correo/usuario nuevo.`
    );
  }

  if (pathname.startsWith('/api/users/') && pathname.endsWith('/restore') && method === 'POST') {
    const id = pathname.split('/')[3];
    await updateDoc(doc(firestoreDb, 'users', id), {
      deletedAt: null,
      isActive: true,
      purged: false,
      updatedAt: nowIso(),
    });
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/users/') && (method === 'PUT' || method === 'PATCH')) {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const id = pathname.split('/')[3];
    const targetRef = doc(firestoreDb, 'users', id);
    const targetSnap = await getDoc(targetRef);
    if (!targetSnap.exists()) throw new Error('Usuario no encontrado.');
    const existing = targetSnap.data() as PublicUser;

    if (id === 'usr_superadmin_andrey' || existing.role === 'superadmin') {
      if (me.role !== 'superadmin') {
        throw new Error('No tienes permiso para modificar una cuenta de SuperAdmin.');
      }
    }
    if (!isAdminRole(me.role) && !['paciente', 'empleado', 'colaborador'].includes(existing.role)) {
      throw new Error('No tienes permiso para modificar este rol.');
    }

    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    const allowedFields = [
      'fullName',
      'phone',
      'nationalId',
      'role',
      'isVip',
      'vipSince',
      'vipExpiresAt',
      'collaboratorId',
      'diseases',
      'points',
      'isActive',
      'mustChangePassword',
      'avatarUrl',
      'formResponses',
    ];
    const updates: Record<string, unknown> = { updatedAt: nowIso() };
    for (const key of allowedFields) {
      if (key in body && body[key] !== undefined) {
        updates[key] = body[key];
      }
    }
    if ((id === 'usr_superadmin_andrey' || existing.role === 'superadmin') && updates.role && updates.role !== 'superadmin') {
      updates.role = 'superadmin';
    }
    if (!isAdminRole(me.role) && updates.role && !['paciente', 'empleado', 'colaborador'].includes(String(updates.role))) {
      delete updates.role;
    }

    if (newPassword.length >= 6 && id.startsWith('usr_')) {
      const targetEmail =
        existing.email && existing.email.includes('@')
          ? existing.email.toLowerCase()
          : usernameToSyntheticEmail(existing.username);
      try {
        const migrated = await createAuthAccountWithRollback(targetEmail, newPassword, async (authAccount) => {
          const nextProfile: PublicUser = stripUndefined({
            ...existing,
            ...updates,
            id: authAccount.uid,
            email: authAccount.email || targetEmail,
            mustChangePassword: false,
            updatedAt: nowIso(),
          });
          await setDoc(doc(firestoreDb, 'users', authAccount.uid), nextProfile);
          return nextProfile;
        });
        if (isAdminRole(me.role)) {
          await deleteDoc(targetRef).catch(() =>
            updateDoc(targetRef, { deletedAt: nowIso(), isActive: false, updatedAt: nowIso() })
          );
        } else {
          await updateDoc(targetRef, { deletedAt: nowIso(), isActive: false, updatedAt: nowIso() });
        }
        void syncPatientRowToDrive(migrated);
        await logAudit(me, 'usuario_editado', 'user', migrated.id, `Usuario actualizado y activado: ${migrated.fullName}`);
        return { user: migrated, migrated: true } as T;
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code !== 'auth/email-already-in-use') {
          throw new Error(mapFirebaseAuthError(err));
        }
      }
    }

    await updateDoc(targetRef, stripUndefined(updates));
    const snap = await getDoc(targetRef);
    const user = snap.data() as PublicUser;
    if (user) {
      if (user.id === me.id) cachedUserProfile = user;
      void syncPatientRowToDrive(user);
    }
    await logAudit(me, 'usuario_editado', 'user', id, `Usuario actualizado: ${user?.fullName || id}`);
    const passwordWarning =
      newPassword.length >= 6
        ? 'Datos guardados. Para cambiar la contraseña de un usuario ya activo en Firebase Auth, usa Firebase Console → Authentication.'
        : undefined;
    return { user, passwordWarning } as T;
  }

  if (pathname.startsWith('/api/users/') && pathname.endsWith('/purge') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isAdminRole(me.role)) throw new Error('Permiso denegado.');
    const id = pathname.split('/')[3];
    if (id === 'usr_superadmin_andrey') throw new Error('El SuperAdmin principal está protegido.');
    const targetRef = doc(firestoreDb, 'users', id);
    const targetSnap = await getDoc(targetRef);
    if (targetSnap.exists()) {
      const target = targetSnap.data() as PublicUser;
      if (target.role === 'superadmin' || (target.username || '').trim().toUpperCase() === 'ANDREY') {
        throw new Error('La cuenta de SuperAdmin está protegida.');
      }
      await deleteDoc(targetRef);
      await logAudit(me, 'usuario_purgado', 'user', id, `Registro eliminado definitivamente de Firestore: @${target.username}`);
    }
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/users/') && method === 'DELETE') {
    // Borrado de usuario: la cuenta deja de poder entrar y se van con ella su plan,
    // sus reservas, sus registros de tratamiento y sus tarjetas VESO.
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');
    const id = pathname.split('/')[3];
    if (id === 'usr_superadmin_andrey') throw new Error('El SuperAdmin principal está protegido.');
    if (parsed.searchParams.get('soft') === '1') {
      await updateDoc(doc(firestoreDb, 'users', id), { deletedAt: nowIso(), isActive: false, updatedAt: nowIso() });
      return { ok: true, hard: false } as T;
    }
    if (id === me.id) throw new Error('No puedes eliminar tu propia cuenta desde aquí.');
    const targetRef = doc(firestoreDb, 'users', id);
    const targetSnap = await getDoc(targetRef);
    if (!targetSnap.exists()) return { ok: true, alreadyGone: true, hard: true } as T;
    const target = targetSnap.data() as PublicUser;
    if (target.role === 'superadmin' || (target.username || '').trim().toUpperCase() === 'ANDREY') {
      throw new Error('La cuenta de SuperAdmin está protegida.');
    }

    // Si la cuenta ya estaba eliminada (purged), este segundo borrado quita la fila
    // de Inactivos para que no queden cuentas de prueba a la vista.
    const alreadyPurged = Boolean((target as PublicUser & { purged?: boolean }).purged);
    if (alreadyPurged) {
      await deleteDoc(targetRef);
      return { ok: true, hard: true, purgedRow: true, removed: { plans: 0, bookings: 0, logs: 0, cards: 0 } } as T;
    }

    const removed = { plans: 0, bookings: 0, logs: 0, cards: 0 };
    const wipe = async (
      collectionName: 'planRegistry' | 'bookings' | 'treatmentLogs' | 'giftCards',
      field: 'userId' | 'patientUserId' | 'ownerUserId',
      key: keyof typeof removed
    ) => {
      try {
        const snap = await getDocs(query(collection(firestoreDb, collectionName), where(field, '==', id), limit(100)));
        for (const d of snap.docs) {
          try {
            await deleteDoc(d.ref);
            removed[key] += 1;
          } catch {
            // Si la regla no deja borrar ese documento (por ejemplo un Gerente), se sigue con el resto.
          }
        }
      } catch {
        // Sin permiso para listar esa colección: se omite.
      }
    };
    await wipe('planRegistry', 'userId', 'plans');
    await wipe('bookings', 'patientUserId', 'bookings');
    await wipe('treatmentLogs', 'patientUserId', 'logs');
    await wipe('giftCards', 'ownerUserId', 'cards');

    // La cuenta queda marcada como eliminada y SIN datos personales: no puede volver a entrar
    // y si alguien intenta registrarse otra vez con ese usuario, el login lo rechaza.
    await updateDoc(targetRef, {
      deletedAt: nowIso(),
      isActive: false,
      purged: true,
      fullName: 'Cuenta eliminada',
      phone: '',
      email: '',
      nationalId: '',
      avatarUrl: '',
      formResponses: {},
      diseases: [],
      points: 0,
      isVip: false,
      updatedAt: nowIso(),
    });
    await logAudit(me, 'usuario_eliminado', 'user', id, `Cuenta eliminada con sus registros: @${target.username}`).catch(() => undefined);
    return { ok: true, hard: true, removed } as T;
  }

  // ---------- 8. GIFT CARDS & REQUESTS ----------
  if (pathname === '/api/gift-cards/min-points' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    const points = await computeGiftCardMinPoints();
    return { points } as T;
  }

  if (pathname === '/api/gift-cards' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { data: [] } as T;
    const colRef = collection(firestoreDb, 'giftCards');
    const q =
      me.role === 'paciente'
        ? query(colRef, where('ownerUserId', '==', me.id), limit(50))
        : query(colRef, limit(100));
    const snap = await getDocs(q);
    const data = snap.docs
      .map((d) => d.data() as GiftCardRecord)
      .filter((c) => !c.deletedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { data } as T;
  }

  if (pathname === '/api/gift-cards' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const cardType = body.cardType === 'regalo_temporal' ? 'regalo_temporal' : 'vip';
    const balanceUsd = Number(body.balanceUsd || 0);
    if (cardType === 'regalo_temporal' && balanceUsd > 50) {
      throw new Error('Las Gift Cards de regalo temporal tienen un máximo de $50 USD.');
    }
    const now = new Date();
    const expiresAt =
      cardType === 'regalo_temporal'
        ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
        : body.expiresAt || null;

    const ownerName = String(body.ownerName || 'Paciente VESO').trim();
    const id = makeId('gc');
    const code = String(body.code || generateGiftCardCode(ownerName)).toUpperCase();
    const points = Math.max(0, Math.round(Number(body.points || 0)));
    const tx: GiftCardTransaction = {
      id: makeId('tx'),
      type: 'emision',
      amountUsd: balanceUsd,
      pointsDelta: points,
      note: String(body.note || (cardType === 'regalo_temporal' ? `Regalo de ${me.fullName} (1 mes)` : 'Emisión de tarjeta')),
      byUserName: me.fullName,
      at: now.toISOString(),
    };
    let fallbackImg = '';
    if (!body.imageUrl) {
      const siteSnap = await getDoc(doc(firestoreDb, 'config', 'site')).catch(() => null);
      if (siteSnap?.exists()) {
        fallbackImg = String((siteSnap.data() as { giftCardImageUrl?: string }).giftCardImageUrl || '');
      }
    }
    const card: GiftCardRecord & { updatedAt: string; deletedAt: string | null } = {
      id,
      code,
      ownerUserId: String(body.ownerUserId || me.id),
      ownerName,
      issuedByUserId: me.id,
      issuedByName: me.fullName,
      cardType,
      familiar: body.familiar === true,
      giftFromName: String(body.giftFromName || '').slice(0, 160),
      giftMessage: String(body.giftMessage || '').slice(0, 400),
      status: 'activa',
      balanceUsd,
      points,
      imageUrl: String(body.imageUrl || (fallbackImg.length <= 450000 ? fallbackImg : '')),
      note: String(body.note || ''),
      expiresAt,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      transactions: [{ ...tx, byUserId: me.id } as GiftCardTransaction],
      deletedAt: null,
    };
    await setDoc(doc(firestoreDb, 'giftCards', id), card);
    await logAudit(me, 'giftcard_emitida', 'giftCard', id, `Gift Card ${code} emitida a ${ownerName}`);
    return { card } as T;
  }

  // Pedido de main: borrar una tarjeta VESO de verdad (Admin y Gerente), con el saldo y el historial.
  // Las reglas solo dejan borrar a Admin/SuperAdmin, asi que a Gerente se le avisa con un mensaje claro.
  if (pathname.startsWith('/api/gift-cards/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    if (!['superadmin', 'admin', 'gerente'].includes(me.role)) {
      throw new Error('Solo Admin y Gerente pueden borrar tarjetas.');
    }
    const cardId = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'giftCards', cardId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Esa tarjeta ya no existe.');
    const card = snap.data() as GiftCardRecord;
    try {
      await deleteDoc(ref);
    } catch {
      throw new Error(
        'Solo un Administrador puede borrar tarjetas. Para que Gerente tambien pueda, falta publicar el cambio de reglas.'
      );
    }
    if (card.ownerUserId) {
      const rest = await getDocs(
        query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', card.ownerUserId), limit(10))
      ).catch(() => null);
      const stillVip = rest?.docs.some((d) => {
        const g = d.data() as GiftCardRecord;
        return !g.deletedAt && g.cardType === 'vip';
      });
      if (rest && !stillVip) {
        await updateDoc(doc(firestoreDb, 'users', card.ownerUserId), { isVip: false, updatedAt: nowIso() }).catch(
          () => undefined
        );
      }
    }
    await logAudit(me, 'tarjeta_borrada', 'giftCard', cardId, `Borro la tarjeta ${card.code} de ${card.ownerName}`).catch(
      () => undefined
    );
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/gift-cards/') && pathname.endsWith('/mutate') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    const cardId = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'giftCards', cardId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Tarjeta no encontrada.');
    const card = snap.data() as GiftCardRecord & { updatedAt: string };
    // Candado del canje: si este movimiento ya se aplicó (misma clave), no se vuelve a sumar.
    // Evita que un doble toque o un reintento acrediten los puntos dos veces.
    const idempotencyKey = String((body as { idempotencyKey?: string }).idempotencyKey || '').trim();
    if (idempotencyKey && (card.transactions || []).some((t) => t.id === idempotencyKey)) {
      return { card, alreadyApplied: true } as T;
    }
    const balanceDelta = Number(body.balanceDelta || 0);
    const pointsDelta = Math.round(Number(body.pointsDelta || 0));
    const nextBalance = Math.max(0, Number((Number(card.balanceUsd || 0) + balanceDelta).toFixed(2)));
    const nextPoints = Math.max(0, Math.round(Number(card.points || 0) + pointsDelta));
    const nextStatus = (body.status || card.status) as GiftCardRecord['status'];
    const tx: GiftCardTransaction & { byUserId: string } = {
      id: idempotencyKey || makeId('tx'),
      type:
        body.status && body.status !== card.status
          ? 'estado'
          : balanceDelta > 0
            ? 'recarga'
            : balanceDelta < 0
              ? 'consumo'
              : pointsDelta >= 0
                ? 'puntos_sumados'
                : 'puntos_canjeados',
      amountUsd: balanceDelta,
      pointsDelta,
      note: String(body.note || 'Actualización'),
      byUserId: me.id,
      byUserName: me.fullName,
      at: nowIso(),
    };
    const nextTxs = [tx, ...(card.transactions || [])].slice(0, 80);
    await updateDoc(ref, {
      balanceUsd: nextBalance,
      points: nextPoints,
      status: nextStatus,
      transactions: nextTxs,
      updatedAt: nowIso(),
      ...(body.note ? { note: String(body.note).slice(0, 600) } : {}),
    });
    const updatedSnap = await getDoc(ref);
    return { card: updatedSnap.data() } as T;
  }

  // Punto 34 del Word: reporte de beneficio por colaborador. Cada canje del escaner deja una
  // transaccion con id "canje_<colaboradorId>_<canjeId>" dentro de la Gift Card del paciente,
  // asi que el reporte se arma leyendo esas transacciones: no hace falta coleccion nueva.
  if (pathname === '/api/reports/collaborators' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('No tienes permiso para ver este reporte.');
    const [colSnap, cardsSnap] = await Promise.all([
      getDocs(query(collection(firestoreDb, 'collaborators'), limit(200))),
      getDocs(query(collection(firestoreDb, 'giftCards'), limit(500))),
    ]);
    type RepRow = {
      collaboratorId: string;
      name: string;
      logoUrl: string;
      scans: number;
      people: Set<string>;
      points: number;
      lastScanAt: string;
    };
    const rows = new Map<string, RepRow>();
    // Todos los colaboradores entran al reporte desde el primer dia (aunque tengan 0 escaneos).
    colSnap.docs.forEach((d) => {
      const c = d.data() as { name?: string; logoUrl?: string };
      rows.set(d.id, {
        collaboratorId: d.id,
        name: c.name || 'Colaborador',
        logoUrl: c.logoUrl || '',
        scans: 0,
        people: new Set<string>(),
        points: 0,
        lastScanAt: '',
      });
    });
    cardsSnap.docs.forEach((d) => {
      const card = d.data() as {
        ownerUserId?: string;
        transactions?: Array<{ id?: string; pointsDelta?: number; at?: string }>;
      };
      const owner = card.ownerUserId || d.id;
      (card.transactions || []).forEach((tx) => {
        const txId = String(tx.id || '');
        if (!txId.startsWith('canje_')) return;
        const rest = txId.slice('canje_'.length);
        // El id del canje no lleva guion bajo, asi que el ultimo separador cierra el colaborador.
        const cut = rest.lastIndexOf('_');
        const collabId = cut > 0 ? rest.slice(0, cut) : rest;
        let row = rows.get(collabId);
        if (!row) {
          row = {
            collaboratorId: collabId,
            name: 'Colaborador dado de baja',
            logoUrl: '',
            scans: 0,
            people: new Set<string>(),
            points: 0,
            lastScanAt: '',
          };
          rows.set(collabId, row);
        }
        row.scans += 1;
        row.people.add(owner);
        row.points += Math.max(0, Math.round(Number(tx.pointsDelta || 0)));
        const at = String(tx.at || '');
        if (at > row.lastScanAt) row.lastScanAt = at;
      });
    });
    return {
      rows: [...rows.values()]
        .map((r) => ({
          collaboratorId: r.collaboratorId,
          name: r.name,
          logoUrl: r.logoUrl,
          scans: r.scans,
          people: r.people.size,
          points: r.points,
          lastScanAt: r.lastScanAt,
        }))
        .sort((a, b) => b.scans - a.scans || a.name.localeCompare(b.name)),
    } as T;
  }

  if (pathname === '/api/gift-card-requests' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { items: [], data: [], isFirstTime: false } as T;
    const colRef = collection(firestoreDb, 'giftCardRequests');
    const q = isOperationalRole(me.role)
      ? query(colRef, limit(100))
      : query(colRef, where('requesterUserId', '==', me.id), limit(50));
    const snap = await getDocs(q);
    const data = snap.docs
      .map((d) => d.data() as GiftCardRequest)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // Compute isFirstTime for current user
    let isFirstTime = !me.isVip;
    if (isFirstTime) {
      const myGcSnap = await getDocs(query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', me.id), limit(5))).catch(() => null);
      if (myGcSnap && !myGcSnap.empty) {
        isFirstTime = !myGcSnap.docs.some((d) => {
          const gc = d.data() as GiftCardRecord;
          return !gc.deletedAt && gc.cardType === 'vip';
        });
      }
    }
    return { items: data, data, isFirstTime } as T;
  }

  if (pathname === '/api/gift-card-requests' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión para solicitar una Gift Card.');
    // Compute isFirstTime & bonusPoints server-side (ignore untrusted client values)
    // Punto 37: VESO Wallet Familiar, solo para el personal de la empresa.
    const isFamiliar = body.requestType === 'familiar';
    if (isFamiliar && !['superadmin', 'admin', 'gerente', 'empleado'].includes(me.role)) {
      throw new Error('La VESO Wallet Familiar es solo para el personal de la empresa.');
    }
    const isRecharge = body.requestType === 'recarga' && Boolean(body.giftCardId);
    const targetUserId = String(body.targetUserId || '').trim();
    const isGift = !isRecharge && body.requestType === 'regalo' && targetUserId.length > 0;
    if (isGift) {
      if (targetUserId === me.id) throw new Error('No puedes regalarte una Gift Card a ti mismo.');
      // No se lee el documento del otro paciente: las reglas no dejan que un paciente lea a otro.
      // El destinatario viene del buscador del servidor, que ya verificó que existe.
      if (Number(body.amountUsd || 0) > 50) {
        throw new Error('El regalo máximo entre pacientes es de $50 USD.');
      }
    }
    let isFirstTime = false;
    if (!isRecharge && !isGift) {
      const myGcSnap = await getDocs(query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', me.id), limit(10))).catch(() => null);
      const hasVipCard = Boolean(
        myGcSnap?.docs.some((d) => {
          const gc = d.data() as GiftCardRecord;
          return !gc.deletedAt && gc.cardType === 'vip';
        })
      );
      isFirstTime = !hasVipCard;
    }
    const serverBonusPoints = isFirstTime ? 25 : 0;
    const id = makeId('gcr');
    const reqDoc: GiftCardRequest = {
      id,
      requesterUserId: me.id,
      requesterUsername: me.username,
      fullName: String(body.fullName || me.fullName),
      nationalId: String(body.nationalId || me.nationalId || ''),
      amountUsd: Math.max(1, Number(body.amountUsd || 0)),
      isFirstTime,
      bonusPoints: serverBonusPoints,
      status: 'pendiente',
      createdAt: nowIso(),
      resolvedAt: null,
      resolvedByUserId: null,
      resolvedByName: null,
      note: String(body.note || ''),
      requestType: isFamiliar ? 'familiar' : isRecharge ? 'recarga' : isGift ? 'regalo' : 'nueva',
      familiar: isFamiliar,
      targetUserId: isGift ? targetUserId : null,
      targetName: isGift ? String(body.targetName || '').slice(0, 160) : '',
      giftCardId: body.giftCardId || null,
      paymentBank: String(body.paymentBank || ''),
      paymentReceipt: String(body.paymentReceipt || ''),
      paymentOrderName: String(body.paymentOrderName || '').slice(0, 160),
      paymentNote: String(body.paymentNote || ''),
    };
    await setDoc(doc(firestoreDb, 'giftCardRequests', id), reqDoc);
    await createNotificationDoc(me, {
      title: isFamiliar
        ? 'Nueva solicitud de VESO Wallet Familiar'
        : isGift
          ? 'Nueva solicitud de regalo de Gift Card'
          : 'Nueva solicitud de Gift Card',
      body: isGift
        ? `${reqDoc.fullName} quiere regalar $${reqDoc.amountUsd.toFixed(2)} a ${reqDoc.targetName || 'otro paciente'}.`
        : `${reqDoc.fullName} solicitó $${reqDoc.amountUsd.toFixed(2)}.`,
      category: 'vip',
      recipientRoles: ['superadmin', 'admin', 'gerente'],
    }).catch(() => undefined);
    return { request: reqDoc } as T;
  }

  // Borrar una solicitud (solo Admin): sirve para limpiar solicitudes de prueba o duplicadas.
  if (pathname.startsWith('/api/gift-card-requests/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me || !isAdminRole(me.role)) throw new Error('Solo Admin puede eliminar solicitudes.');
    const reqId = pathname.split('/')[3];
    if (!reqId) throw new Error('Solicitud no válida.');
    await deleteDoc(doc(firestoreDb, 'giftCardRequests', reqId));
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/gift-card-requests/') && pathname.endsWith('/resolve') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const reqId = pathname.split('/')[3];
    const reqRef = doc(firestoreDb, 'giftCardRequests', reqId);
    const snap = await getDoc(reqRef);
    if (!snap.exists()) throw new Error('Solicitud no encontrada.');
    const r = snap.data() as GiftCardRequest;
    const isApprove =
      body.action === 'aprobar' || body.decision === 'aprobar' || body.status === 'aprobada';
    const status = isApprove ? 'aprobada' : 'rechazada';
    await updateDoc(reqRef, {
      status,
      resolvedAt: nowIso(),
      resolvedByUserId: me.id,
      resolvedByName: me.fullName,
      note: String(body.note || r.note || ''),
    });
    if (status === 'aprobada') {
      const bonusPts = Math.max(0, Math.round(Number(r.bonusPoints || 0)));
      if (r.requestType === 'regalo' && r.targetUserId) {
        // Los puntos del regalo NUNCA vienen del cliente: se calculan aqui, al confirmar el pago,
        // como el minimo de pointsAwarded (> 0) entre los servicios activos de ese momento.
        // Cualquier "points" que haya mandado la peticion se ignora.
        const giftPoints = await computeGiftCardMinPoints();
        await handleVesoApiRequest('/api/gift-cards', {
          method: 'POST',
          body: JSON.stringify({
            ownerUserId: r.targetUserId,
            ownerName: r.targetName || 'Paciente VESO',
            cardType: 'regalo_temporal',
            balanceUsd: r.amountUsd,
            points: giftPoints,
            note: `Regalo de ${r.fullName} (1 mes)`,
            giftFromName: r.fullName,
            giftMessage: r.note,
          }),
        });
      } else if (r.requestType === 'recarga' && r.giftCardId) {
        await handleVesoApiRequest(`/api/gift-cards/${r.giftCardId}/mutate`, {
          method: 'POST',
          body: JSON.stringify({
            balanceDelta: r.amountUsd,
            pointsDelta: bonusPts,
            note: 'Recarga confirmada',
          }),
        });
      } else {
        const created = await handleVesoApiRequest<{ card?: { id?: string } }>('/api/gift-cards', {
          method: 'POST',
          body: JSON.stringify({
            ownerUserId: r.requesterUserId,
            ownerName: r.fullName,
            cardType: 'vip',
            familiar: r.familiar === true,
            balanceUsd: r.amountUsd,
            points: bonusPts,
            note: r.familiar === true ? 'VESO Wallet Familiar' : 'Solicitud confirmada',
          }),
        });
        // Punto 43 ampliado: el regalo que caduco sin usarse no se pierde. Al quedar confirmada
        // la VESO Wallet, el saldo de los regalos vencidos SIN acreditar se suma a la Wallet,
        // una sola vez por regalo, y cada regalo queda marcado como ya acreditado.
        const walletId = String(created?.card?.id || '');
        if (walletId && r.requesterUserId) {
          try {
            const giftsSnap = await getDocs(
              query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', r.requesterUserId), limit(50))
            );
            const nowMs = Date.now();
            for (const g of giftsSnap.docs) {
              const gift = g.data() as {
                cardType?: string;
                balanceUsd?: number;
                expiresAt?: string;
                giftCreditAppliedAt?: string | null;
                giftCreditAppliedToCardId?: string | null;
              };
              if (gift.cardType !== 'regalo_temporal') continue;
              if (gift.giftCreditAppliedAt) continue;
              const expiresMs = gift.expiresAt ? new Date(gift.expiresAt).getTime() : 0;
              // Un regalo cuenta como caducado si la fecha ya paso o si el personal lo marco vencido.
              const isExpired = (gift as { status?: string }).status === 'vencida' || (expiresMs > 0 && expiresMs < nowMs);
              if (!isExpired) continue;
              const giftBalance = Number(gift.balanceUsd || 0);
              if (giftBalance <= 0) continue;
              const amount = Number(giftBalance.toFixed(2));
              await handleVesoApiRequest(`/api/gift-cards/${walletId}/mutate`, {
                method: 'POST',
                body: JSON.stringify({
                  balanceDelta: amount,
                  note: 'Saldo de tu regalo caducado acreditado en tu VESO Wallet',
                  idempotencyKey: `regalo_caducado_${g.id}`,
                }),
              });
              await updateDoc(doc(firestoreDb, 'giftCards', g.id), {
                balanceUsd: 0,
                giftCreditAppliedAt: nowIso(),
                giftCreditAppliedToCardId: walletId,
                updatedAt: nowIso(),
              }).catch(() => undefined);
            }
          } catch {
            // Si algo falla aqui, la Wallet queda creada igual; el regalo se puede acreditar luego.
          }
        }
      }
      if (bonusPts > 0 && r.requesterUserId) {
        const uRef = doc(firestoreDb, 'users', r.requesterUserId);
        const uSnap = await getDoc(uRef).catch(() => null);
        if (uSnap?.exists()) {
          const uData = uSnap.data() as PublicUser;
          await updateDoc(uRef, {
            points: Math.max(0, Number(uData.points || 0) + bonusPts),
            isVip: true,
            updatedAt: nowIso(),
          }).catch(() => undefined);
        }
      }
    }
    return { ok: true } as T;
  }

  // ---------- 8b. PLANES Y MEMBRESÍAS (AURA / DERMALUX / ELIXIR) ----------
  if (pathname === '/api/plan-registry' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { data: [] } as T;
    const colRef = collection(firestoreDb, 'planRegistry');
    const q = isOperationalRole(me.role)
      ? query(colRef, limit(200))
      : query(colRef, where('userId', '==', me.id), limit(20));
    const snap = await getDocs(q);
    const data = snap.docs
      .map((d) => d.data() as PlanRecord)
      .filter((r) => !r.deletedAt)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { data } as T;
  }

  if (pathname === '/api/plan-registry' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión para solicitar tu plan.');
    const planId = String(body.planId || '').trim();
    const planName = String(body.planName || '').trim();
    const planPrice = Math.max(0, Number(body.planPrice || 0));
    if (!planId || !planName) throw new Error('Selecciona un plan válido.');
    if (!Number.isFinite(planPrice)) throw new Error('El precio del plan no es válido.');

    const mineSnap = await getDocs(
      query(collection(firestoreDb, 'planRegistry'), where('userId', '==', me.id), limit(20))
    ).catch(() => null);
    const duplicated = mineSnap?.docs
      .map((d) => d.data() as PlanRecord)
      .some((r) => {
        if (r.deletedAt || r.planId !== planId) return false;
        const st = effectivePlanStatus(r);
        return st === 'pendiente' || st === 'activo';
      });
    if (duplicated) {
      throw new Error('Ya tienes una solicitud o una membresía activa de este plan.');
    }

    const now = nowIso();
    const record: PlanRecord = {
      id: makeId('pln'),
      userId: me.id,
      fullName: String(body.fullName || me.fullName).trim().slice(0, 160),
      nationalId: String(body.nationalId || me.nationalId || '').trim().slice(0, 40),
      planId,
      planName: planName.slice(0, 120),
      planPrice,
      paymentDate: '',
      nextPaymentDate: '',
      status: 'activo',
      cancelReason: '',
      createdByUserId: me.id,
      createdByName: me.fullName,
      createdAt: now,
      updatedAt: now,
      confirmedByUserId: '',
      confirmedByName: '',
      confirmedAt: null,
      paymentBank: String(body.paymentBank || '').slice(0, 140),
      paymentReceipt: String(body.paymentReceipt || '').slice(0, 200),
      paymentOrderName: String(body.paymentOrderName || '').slice(0, 160),
      paymentNote: String(body.paymentNote || '').slice(0, 600),
      deletedAt: null,
    };
    await setDoc(doc(firestoreDb, 'planRegistry', record.id), record);
    await createNotificationDoc(me, {
      title: 'Nueva solicitud de plan',
      body: `${record.fullName} solicitó el plan ${record.planName} ($${record.planPrice.toFixed(2)}).`,
      category: 'vip',
      recipientRoles: ['superadmin', 'admin', 'gerente', 'empleado'],
    }).catch(() => undefined);
    return { plan: record } as T;
  }

  if (pathname.startsWith('/api/plan-registry/') && pathname.endsWith('/confirm') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const planDocId = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'planRegistry', planDocId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Registro de plan no encontrado.');
    const rec = snap.data() as PlanRecord;
    if (rec.confirmedAt) throw new Error('Esta solicitud ya fue confirmada.');
    if (rec.status === 'anulado') throw new Error('Esta solicitud fue anulada.');
    const paymentDate = normalizePlanDate(body.paymentDate) || planTodayISO();
    const nextPaymentDate = normalizePlanDate(body.nextPaymentDate) || addOneMonthISO(paymentDate);
    await updateDoc(ref, {
      status: 'activo',
      paymentDate,
      nextPaymentDate,
      cancelReason: '',
      confirmedByUserId: me.id,
      confirmedByName: me.fullName,
      confirmedAt: nowIso(),
      updatedAt: nowIso(),
    });
    await createNotificationDoc(me, {
      title: 'Tu plan VESO está activo',
      body: `${rec.planName} confirmado. Próximo pago: ${nextPaymentDate}.`,
      category: 'vip',
      recipientUserIds: [rec.userId],
    }).catch(() => undefined);
    const updated = await getDoc(ref);
    return { plan: updated.data() } as T;
  }

  if (pathname.startsWith('/api/plan-registry/') && pathname.endsWith('/mutate') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const planDocId = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'planRegistry', planDocId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Registro de plan no encontrado.');
    const rec = snap.data() as PlanRecord;
    const action = String(body.action || '');
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    if (action === 'reactivar') {
      const base = normalizePlanDate(body.paymentDate) || planTodayISO();
      patch.status = 'activo';
      patch.paymentDate = base;
      patch.nextPaymentDate = normalizePlanDate(body.nextPaymentDate) || addOneMonthISO(base);
      patch.cancelReason = '';
      if (!rec.confirmedAt) {
        patch.confirmedByUserId = me.id;
        patch.confirmedByName = me.fullName;
        patch.confirmedAt = nowIso();
      }
    } else if (action === 'desactivar') {
      patch.status = 'inactivo';
      patch.cancelReason = String(body.reason || 'Inactivado por falta de pago').slice(0, 600);
    } else if (action === 'anular') {
      patch.status = 'anulado';
      patch.cancelReason = String(body.reason || 'Membresía anulada').slice(0, 600);
    } else if (action === 'fechas') {
      const paymentDate = normalizePlanDate(body.paymentDate);
      const nextPaymentDate = normalizePlanDate(body.nextPaymentDate);
      if (!paymentDate && !nextPaymentDate) throw new Error('Indica una fecha válida.');
      if (paymentDate) patch.paymentDate = paymentDate;
      if (nextPaymentDate) patch.nextPaymentDate = nextPaymentDate;
      if (rec.status === 'anulado') throw new Error('Un plan anulado no se puede reprogramar.');
      patch.status = 'activo';
      patch.cancelReason = '';
    } else {
      throw new Error('Acción no reconocida.');
    }
    await updateDoc(ref, patch);
    const updated = await getDoc(ref);
    return { plan: updated.data() } as T;
  }

  if (pathname.startsWith('/api/plan-registry/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me || !isAdminRole(me.role)) throw new Error('Permiso denegado.');
    const planDocId = pathname.split('/')[3];
    await deleteDoc(doc(firestoreDb, 'planRegistry', planDocId));
    return { ok: true } as T;
  }

  // ---------- 9. QR LOOKUP & MANAGE ----------
  if (pathname.startsWith('/api/qr/lookup/') && method === 'GET') {
    const code = decodeURIComponent(pathname.slice('/api/qr/lookup/'.length)).trim().toUpperCase();
    const q = query(collection(firestoreDb, 'giftCards'), where('code', '==', code), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) throw new Error('No encontramos ninguna Gift Card con ese código.');
    const card = snap.docs[0].data() as GiftCardRecord;
    let patient: PublicUser | null = null;
    try {
      const pSnap = await getDoc(doc(firestoreDb, 'users', card.ownerUserId));
      if (pSnap.exists()) patient = pSnap.data() as PublicUser;
    } catch {
      patient = null;
    }
    const expired =
      card.expiresAt && new Date(card.expiresAt).getTime() < Date.now() && card.status === 'activa';
    let siteGiftCardImg = '';
    if (!card.imageUrl) {
      const sSnap = await getDoc(doc(firestoreDb, 'config', 'site')).catch(() => null);
      if (sSnap?.exists()) {
        siteGiftCardImg = String((sSnap.data() as { giftCardImageUrl?: string }).giftCardImageUrl || '');
      }
    }
    return {
      giftCard: {
        id: card.id,
        code: card.code,
        ownerUserId: card.ownerUserId,
        ownerName: card.ownerName,
        isVip: Boolean(patient?.isVip ?? card.cardType === 'vip'),
        cardType: card.cardType,
        status: expired ? 'vencida' : card.status,
        points: card.points,
        balanceUsd: card.balanceUsd,
        expiresAt: card.expiresAt,
        note: card.note,
        imageUrl: card.imageUrl || siteGiftCardImg,
      },
      patient: patient
        ? {
            id: patient.id,
            username: patient.username,
            fullName: patient.fullName,
            phone: patient.phone,
            nationalId: patient.nationalId || '',
            diseases: patient.diseases || [],
            isVip: patient.isVip,
            points: patient.points,
            avatarUrl: patient.avatarUrl,
            isActive: patient.isActive,
          }
        : null,
      expiredMessage: expired ? 'Esta Gift Card temporal ya venció.' : null,
    } as T;
  }

  // Canje del beneficio en el escáner del colaborador: abona a la tarjeta los puntos
  // configurados del colaborador, una sola vez por canje.
  if (pathname === '/api/qr/redeem' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión con tu clave de colaborador.');
    const collaboratorId = String((me as { collaboratorId?: string }).collaboratorId || '').trim();
    if (!collaboratorId) throw new Error('Esta cuenta no está vinculada a un colaborador aliado.');
    const code = String(body.code || '').trim().toUpperCase();
    const canjeId = String(body.canjeId || '').trim();
    if (!code || !canjeId) throw new Error('Falta el código de la tarjeta o el identificador del canje.');
    const partnerSnap = await getDoc(doc(firestoreDb, 'collaborators', collaboratorId));
    if (!partnerSnap.exists()) throw new Error('No encontramos el colaborador.');
    const partner = partnerSnap.data() as { name?: string; defaultPoints?: number };
    const awardPoints = Math.max(0, Math.round(Number(partner.defaultPoints || 0)));
    const cardQuery = query(collection(firestoreDb, 'giftCards'), where('code', '==', code), limit(1));
    const cardSnap = await getDocs(cardQuery);
    if (cardSnap.empty) throw new Error('No encontramos ninguna Gift Card con ese código.');
    const cardId = cardSnap.docs[0].id;
    const cardOwner = cardSnap.docs[0].data() as { ownerUserId?: string; ownerName?: string };
    // Punto 7 del Word: a un paciente inactivo se le bloquea la suma automatica de puntos
    // por canje. El ajuste manual del escaner sigue disponible para el caso raro en el local.
    if (cardOwner.ownerUserId) {
      // OJO: las reglas de Firestore solo dejan leer el documento de otro usuario al personal.
      // El colaborador recibe "Missing or insufficient permissions", asi que esta lectura va
      // como best effort: si no se puede leer, el canje sigue (el aviso de inactivo solo
      // aparece cuando la lectura si funciona, por ejemplo desde el panel).
      const ownerSnap = await getDoc(doc(firestoreDb, 'users', cardOwner.ownerUserId)).catch(() => null);
      const owner = ownerSnap && ownerSnap.exists() ? (ownerSnap.data() as { isActive?: boolean }) : null;
      if (owner && owner.isActive === false) {
        throw new Error('El paciente está inactivo: no se pueden sumar puntos por canje.');
      }
    }
    const idempotencyKey = `canje_${collaboratorId}_${canjeId}`;
    const applied = await handleVesoApiRequest<{ alreadyApplied?: boolean }>(
      `/api/gift-cards/${cardId}/mutate`,
      {
        method: 'POST',
        body: JSON.stringify({
          pointsDelta: awardPoints,
          note: `Canje en ${partner.name || 'colaborador'}`,
          idempotencyKey,
        }),
      }
    );
    // Punto 7 del Word: el canje deja una linea corta en el Seguimiento del paciente.
    // OJO: las reglas solo dejan crear un registro de seguimiento a nombre propio o al personal,
    // asi que el colaborador no puede escribir aqui. La linea del Seguimiento se arma leyendo
    // la transaccion del canje que ya queda guardada en la Gift Card (ver TreatmentTrackingView).
    return {
      awardedPoints: awardPoints,
      partnerName: partner.name || 'Colaborador',
      alreadyApplied: Boolean(applied?.alreadyApplied),
    } as T;
  }

  if (pathname === '/api/qr/manage' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const q = query(collection(firestoreDb, 'giftCards'), where('code', '==', code), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) throw new Error('Gift Card no encontrada.');
    const card = snap.docs[0].data() as GiftCardRecord;
    if (body.balanceDelta || body.pointsDelta || body.status) {
      await handleVesoApiRequest(`/api/gift-cards/${card.id}/mutate`, {
        method: 'POST',
        body: JSON.stringify({
          balanceDelta: body.balanceDelta,
          pointsDelta: body.pointsDelta,
          status: body.status,
          note: body.note,
        }),
      });
    }
    if (body.patientUpdates && card.ownerUserId) {
      await updateDoc(doc(firestoreDb, 'users', card.ownerUserId), {
        ...stripUndefined(body.patientUpdates),
        updatedAt: nowIso(),
      }).catch(() => undefined);
    }
    return handleVesoApiRequest<T>(`/api/qr/lookup/${encodeURIComponent(code)}`);
  }

  // Punto 35 del Word: los enlaces de redes sociales los pueden cambiar Admin, Gerente y Empleado.
  // Se guardan en config/site con el resto de la configuracion, pero esta ruta solo toca esas tres claves.
  if (pathname === '/api/social-links' && method === 'PUT') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    if (!['superadmin', 'admin', 'gerente', 'empleado'].includes(me.role)) {
      throw new Error('No tienes permiso para cambiar los enlaces de redes sociales.');
    }
    const clean = (v: unknown) => String(v ?? '').trim().slice(0, 500);
    const patch = {
      contactInstagram: clean(body.instagram),
      contactFacebook: clean(body.facebook),
      contactTikTok: clean(body.tiktok),
      updatedAt: nowIso(),
    };
    await setDoc(doc(firestoreDb, 'config', 'site'), patch, { merge: true });
    await logAudit(me, 'redes_sociales', 'config', 'site', 'Actualizo los enlaces de redes sociales').catch(() => undefined);
    return { ok: true, config: patch } as T;
  }

  // Punto 36 del Word: buzon de sugerencias (guardadas en treatmentLogs con kind 'sugerencia').
  if (pathname === '/api/suggestions' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    const col = collection(firestoreDb, 'treatmentLogs');
    const staff = isOperationalRole(me.role);
    const snap = staff
      ? await getDocs(query(col, limit(300)))
      : await getDocs(query(col, where('patientUserId', '==', me.id), limit(100)));
    const items = snap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .filter((d) => d.kind === 'sugerencia' && !d.deletedAt)
      .map((d) => ({
        id: String(d.id || ''),
        category: String(d.conditionName || ''),
        text: String(d.notes || ''),
        authorUserId: String(d.patientUserId || ''),
        authorName: String(d.patientName || ''),
        createdAt: String(d.recordedAt || ''),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items } as T;
  }

  if (pathname.startsWith('/api/suggestions/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    if (!isOperationalRole(me.role)) throw new Error('Solo el personal puede eliminar sugerencias.');
    const id = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'treatmentLogs', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Esa sugerencia ya no existe.');
    const current = snap.data() as { kind?: string; conditionName?: string; recordedAt?: string };
    if (current.kind !== 'sugerencia') throw new Error('Ese registro no es una sugerencia.');
    await updateDoc(ref, { deletedAt: nowIso() });
    // Al eliminar la sugerencia se elimina tambien su aviso, para que no quede en Avisos
    // la notificacion de algo que ya no existe.
    try {
      const nSnap = await getDocs(query(collection(firestoreDb, 'notifications'), limit(300)));
      const expectedTitle = `Nueva sugerencia: ${current.conditionName || ''}`;
      for (const n of nSnap.docs) {
        const data = n.data() as { suggestionId?: string; title?: string; createdAt?: string; deletedAt?: string | null };
        if (data.deletedAt) continue;
        const sameSuggestion = data.suggestionId ? data.suggestionId === id : false;
        const legacyMatch =
          !data.suggestionId &&
          String(data.title || '') === expectedTitle &&
          (!data.createdAt || data.createdAt === current.recordedAt);
        if (sameSuggestion || legacyMatch) {
          await updateDoc(n.ref, { deletedAt: nowIso() }).catch(() => undefined);
        }
      }
    } catch {
      // Sin permiso para listar avisos: la sugerencia igual queda eliminada.
    }
    await logAudit(me, 'sugerencia_eliminada', 'treatmentLog', id, 'Elimino una sugerencia del buzon').catch(() => undefined);
    return { ok: true } as T;
  }

  // ---------- 10. BOOKINGS & NON-PII OCCUPIED SLOTS ----------
  const makeSlotId = (date: string, time: string): string => {
    const safeDate = String(date || '').replace(/[^0-9-]/g, '').slice(0, 12);
    const safeTime = String(time || '').replace(/[^0-9]/g, '').slice(0, 6);
    if (!safeDate || !safeTime) return '';
    return `${safeDate}_${safeTime}`;
  };

  if (pathname === '/api/bookings/occupied' && method === 'GET') {
    const dateParam = parsed.searchParams.get('date');
    const colRef = collection(firestoreDb, 'bookingSlots');
    const q = dateParam
      ? query(colRef, where('date', '==', dateParam), limit(60))
      : query(colRef, limit(200));
    const snap = await getDocs(q);
    const slots = snap.docs
      .map((d) => d.data() as OccupiedSlot)
      .filter((s) => s.active === true);
    return { slots } as T;
  }

  // Horas bloqueadas por Admin/Gerente (reunión, viaje u otra ausencia).
  // Viven en bookingSlots para que una reserva nunca pueda ocuparlas.
  // Las reglas de Firestore solo aceptan las llaves id/date/time/active/status/bookingId/updatedAt,
  // asi que el bloqueo se marca con el prefijo BLOCK_PREFIX dentro de bookingId.
  if (pathname === '/api/bookings/blocked' && (method === 'GET' || method === 'POST')) {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) {
      throw new Error('Solo Admin y Gerente pueden bloquear horas de servicio.');
    }
    const colRef = collection(firestoreDb, 'bookingSlots');
    const BLOCK_PREFIX = 'bloqueo:';

    if (method === 'GET') {
      const date = String(parsed.searchParams.get('date') || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Indica una fecha válida (AAAA-MM-DD).');
      const snap = await getDocs(query(colRef, where('date', '==', date), limit(60)));
      const blocked = snap.docs
        .map((d) => d.data() as OccupiedSlot)
        .filter((s) => s.active === true && String(s.bookingId || '').startsWith(BLOCK_PREFIX))
        .map((s) => ({
          id: s.id,
          time: s.time,
          note: String(s.bookingId || '').slice(BLOCK_PREFIX.length),
        }))
        .sort((a, b) => a.time.localeCompare(b.time));
      return { date, blocked } as T;
    }

    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Indica una fecha válida (AAAA-MM-DD).');
    const action = body.action === 'unblock' ? 'unblock' : 'block';
    const times = Array.from(
      new Set<string>(
        (Array.isArray(body.times) ? body.times : [])
          .map((t: unknown) => String(t || '').trim())
          .filter((t: string) => /^\d{1,2}:\d{2}$/.test(t))
      )
    );
    if (times.length === 0) throw new Error('Elige al menos una hora.');
    const note = String(body.note || '').trim().slice(0, 100);
    const now = nowIso();
    const done: string[] = [];
    const skipped: Array<{ time: string; reason: string }> = [];

    for (const time of times) {
      const slotId = makeSlotId(date, time);
      if (!slotId) {
        skipped.push({ time, reason: 'Hora inválida' });
        continue;
      }
      const slotRef = doc(firestoreDb, 'bookingSlots', slotId);
      const slotSnap = await getDoc(slotRef).catch(() => null);
      const existing = slotSnap && slotSnap.exists() ? (slotSnap.data() as OccupiedSlot) : null;
      const alreadyBlocked = Boolean(
        existing && existing.active && String(existing.bookingId || '').startsWith(BLOCK_PREFIX)
      );

      if (action === 'block') {
        if (existing && existing.active && !alreadyBlocked) {
          skipped.push({ time, reason: 'Ya hay una reserva a esa hora' });
          continue;
        }
        // Solo las llaves que permiten las reglas vigentes.
        await setDoc(slotRef, {
          id: slotId,
          date,
          time,
          active: true,
          status: 'pendiente',
          bookingId: `${BLOCK_PREFIX}${note}`.slice(0, 120),
          updatedAt: now,
        });
        done.push(time);
      } else {
        if (!alreadyBlocked) {
          skipped.push({ time, reason: 'Esa hora no estaba bloqueada' });
          continue;
        }
        // Quitar el bloqueo: se desactiva el espacio (Gerente no puede borrar, solo Admin).
        await updateDoc(slotRef, { active: false, status: 'cancelada', updatedAt: now });
        done.push(time);
      }
    }

    return { date, action, done, skipped } as T;
  }

  if (pathname === '/api/bookings' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { data: [] } as T;
    const colRef = collection(firestoreDb, 'bookings');
    const q = isOperationalRole(me.role)
      ? query(colRef, limit(150))
      : query(colRef, where('patientUserId', '==', me.id), limit(60));
    const snap = await getDocs(q);
    const data = snap.docs
      .map((d) => d.data() as BookingRecord & { deletedAt?: string | null })
      .filter((b) => !b.deletedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { data } as T;
  }

  if (pathname === '/api/bookings' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Debes iniciar sesión para agendar.');
    const isStaffOp = isOperationalRole(me.role);
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) throw new Error('Selecciona al menos un servicio para continuar.');

    const source: 'paciente' | 'walkin' | 'agendado_staff' =
      isStaffOp && (body.source === 'walkin' || body.source === 'agendado_staff')
        ? body.source
        : 'paciente';

    const scheduledDate = String(body.scheduledDate || items[0]?.day || new Date().toISOString().slice(0, 10)).trim();
    const scheduledTime = String(body.scheduledTime || items[0]?.hour || '').trim();
    const slotId = makeSlotId(scheduledDate, scheduledTime);

    // Verificar si el horario ya está ocupado (para paciente y agendado por staff)
    if (slotId && source !== 'walkin') {
      const slotSnap = await getDoc(doc(firestoreDb, 'bookingSlots', slotId));
      if (slotSnap.exists()) {
        const existingSlot = slotSnap.data() as OccupiedSlot;
        const blockedMark = String(existingSlot.bookingId || '');
        if (existingSlot.active && blockedMark.startsWith('bloqueo:')) {
          const blockedNote = blockedMark.slice('bloqueo:'.length);
          throw new Error(
            `La clínica no atiende a las ${scheduledTime} del ${scheduledDate}${blockedNote ? ` (${blockedNote})` : ''}. Elige otra hora disponible.`
          );
        }
        if (existingSlot.active) {
          throw new Error(`El horario ${scheduledTime} del ${scheduledDate} ya está ocupado. Elige otra hora disponible.`);
        }
      }
    }

    const totalUsd = Math.max(0, Number(Number(body.totalUsd ?? items.reduce((s: number, i: { price?: number }) => s + Number(i.price || 0), 0)).toFixed(2)));
    const pointsEarned = Math.max(0, Math.round(Number(body.pointsEarned ?? items.reduce((s: number, i: { points?: number }) => s + Number(i.points || 0), 0))));
    const giftCardId = body.giftCardId ? String(body.giftCardId) : null;
    const giftCardCode = body.giftCardCode ? String(body.giftCardCode).toUpperCase() : null;
    const requestedGcUsd = Math.max(0, Number(Number(body.giftCardDiscountUsd ?? body.giftCardUsedUsd ?? 0).toFixed(2)));
    const requestedGcPts = Math.max(0, Math.round(Number(body.giftCardPointsUsed || 0)));
    const giftCardDiscountUsd = Math.min(totalUsd, requestedGcUsd);
    const finalUsd = Math.max(0, Number((totalUsd - giftCardDiscountUsd).toFixed(2)));
    const extraDueUsd = Math.max(0, Number(Number(body.extraDueUsd ?? finalUsd).toFixed(2)));

    const allowedStaffStatus =
      body.status === 'completada' || body.status === 'confirmada' || body.status === 'pendiente'
        ? body.status
        : source === 'walkin'
          ? 'confirmada'
          : 'pendiente';
    const initialStatus: BookingRecord['status'] = isStaffOp ? allowedStaffStatus : 'pendiente';

    const patientUserId = isStaffOp && body.patientUserId ? String(body.patientUserId) : me.id;
    const patientName = isStaffOp && body.patientName ? String(body.patientName).trim() : me.fullName;
    const patientUsername = isStaffOp && body.patientUsername !== undefined ? String(body.patientUsername).trim() : me.username;
    const patientNationalId = isStaffOp && body.patientNationalId !== undefined ? String(body.patientNationalId).trim() : String(me.nationalId || '');
    const patientPhone = isStaffOp && body.patientPhone !== undefined ? String(body.patientPhone).trim() : String(me.phone || '');

    const specialtyIds = Array.from(
      new Set<string>(
        (Array.isArray(body.specialtyIds) ? body.specialtyIds : items.map((i: { specialtyId?: string }) => i.specialtyId))
          .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0)
      )
    );
    const specialtyNames = Array.from(
      new Set<string>(
        (Array.isArray(body.specialtyNames) ? body.specialtyNames : items.map((i: { specialtyName?: string }) => i.specialtyName))
          .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0)
      )
    );

    const id = makeId('bok');
    const now = nowIso();
    let giftCardDeducted = false;

    // Descuento inmediato de Gift Card solo si lo ejecuta staff operativo
    if (isStaffOp && body.deductGiftCardNow && giftCardId && (giftCardDiscountUsd > 0 || requestedGcPts > 0)) {
      await handleVesoApiRequest(`/api/gift-cards/${giftCardId}/mutate`, {
        method: 'POST',
        body: JSON.stringify({
          balanceDelta: -giftCardDiscountUsd,
          pointsDelta: -requestedGcPts,
          note: source === 'walkin' ? `Servicio en local (${id})` : `Reservación agendada (${id})`,
        }),
      });
      giftCardDeducted = true;
    }

    const booking: BookingRecord & { updatedAt: string; deletedAt: string | null } = {
      id,
      patientUserId,
      patientName: patientName || 'Paciente VESO',
      patientUsername,
      patientNationalId,
      patientPhone,
      scheduledDate,
      scheduledTime,
      specialtyIds,
      specialtyNames,
      items: items.map((it: Record<string, unknown>) => ({
        id: String(it.id || ''),
        kind: it.kind === 'combo' ? 'combo' : 'service',
        name: String(it.name || 'Servicio'),
        price: Number(it.price || 0),
        points: Number(it.points || 0),
        doctor: String(it.doctor || 'Equipo VESO'),
        day: String(it.day || scheduledDate),
        hour: String(it.hour || scheduledTime || 'Por confirmar'),
        ...(it.specialtyId ? { specialtyId: String(it.specialtyId) } : {}),
        ...(it.specialtyName ? { specialtyName: String(it.specialtyName) } : {}),
      })),
      totalUsd,
      giftCardId,
      giftCardCode,
      giftCardDiscountUsd,
      giftCardUsedUsd: giftCardDiscountUsd,
      giftCardPointsUsed: requestedGcPts,
      giftCardDeducted,
      extraDueUsd,
      finalUsd,
      pointsEarned,
      pointsAwardedDone: false,
      status: initialStatus,
      source,
      paymentNote: String(body.paymentNote || '').slice(0, 600),
      createdByUserId: me.id,
      createdByName: me.fullName,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await setDoc(doc(firestoreDb, 'bookings', id), stripUndefined(booking as unknown as Record<string, unknown>));

    // Sincronizar slot ocupado (sin datos personales)
    if (slotId && /^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
      const slotDoc: OccupiedSlot = {
        id: slotId,
        date: scheduledDate,
        time: scheduledTime,
        active: initialStatus !== 'cancelada',
        status: initialStatus,
        bookingId: id,
        updatedAt: now,
      };
      await setDoc(doc(firestoreDb, 'bookingSlots', slotId), slotDoc).catch((err) => {
        console.warn('No se pudo actualizar bookingSlot:', err);
      });
    }

    // Acreditar puntos al paciente Y a su Gift Card al confirmar o completar inmediatamente
    if (isStaffOp && (initialStatus === 'confirmada' || initialStatus === 'completada') && pointsEarned > 0 && patientUserId) {
      let credited = false;
      if (patientUserId !== me.id) {
        const pRef = doc(firestoreDb, 'users', patientUserId);
        const pSnap = await getDoc(pRef).catch(() => null);
        if (pSnap?.exists()) {
          const pData = pSnap.data() as PublicUser;
          if (pData.role === 'paciente') {
            await updateDoc(pRef, {
              points: Math.max(0, Number(pData.points || 0) + pointsEarned),
              updatedAt: nowIso(),
            }).catch(() => undefined);
            credited = true;
          }
        }
      }
      // Sumar puntos también a la Gift Card vinculada o activa del paciente
      let targetGcId = giftCardId;
      if (!targetGcId && patientUserId) {
        const gcQ = await getDocs(
          query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', patientUserId), limit(10))
        ).catch(() => null);
        const activeGc = gcQ?.docs
          .map((d) => d.data() as GiftCardRecord)
          .find((gc) => !gc.deletedAt && gc.status === 'activa');
        if (activeGc) targetGcId = activeGc.id;
      }
      if (targetGcId) {
        await handleVesoApiRequest(`/api/gift-cards/${targetGcId}/mutate`, {
          method: 'POST',
          body: JSON.stringify({
            balanceDelta: 0,
            pointsDelta: pointsEarned,
            note: `Puntos por ${source === 'walkin' ? 'servicio' : 'reservación'} confirmada (${id})`,
          }),
        }).catch(() => undefined);
        credited = true;
      }
      if (credited) {
        booking.pointsAwardedDone = true;
        await updateDoc(doc(firestoreDb, 'bookings', id), { pointsAwardedDone: true, updatedAt: nowIso() }).catch(() => undefined);
      }
    }

    // Notificaciones
    if (source === 'paciente') {
      const extraTxt = extraDueUsd > 0 && giftCardCode ? ` Saldo extra pendiente: $${extraDueUsd.toFixed(2)}.` : '';
      await createNotificationDoc(me, {
        title: 'Nueva reservación recibida',
        body: `${me.fullName} reservó para ${scheduledDate} ${scheduledTime} ($${totalUsd.toFixed(2)}).${extraTxt}`,
        category: 'cita',
        recipientRoles: ['superadmin', 'admin', 'gerente', 'empleado'],
      }).catch(() => undefined);
    } else if (patientUserId && patientUserId !== me.id) {
      await createNotificationDoc(me, {
        title: source === 'walkin' ? 'Servicio registrado en VESO' : 'Cita agendada para ti',
        body:
          source === 'walkin'
            ? `Se registró tu atención del ${scheduledDate} ${scheduledTime} por $${totalUsd.toFixed(2)}.`
            : `Se agendó tu cita para el ${scheduledDate} a las ${scheduledTime}.`,
        category: 'cita',
        recipientUserIds: [patientUserId],
      }).catch(() => undefined);
    }

    await logAudit(
      me,
      'reserva_creada',
      'booking',
      id,
      `${source === 'walkin' ? 'Servicio en local' : 'Reserva'} ${scheduledDate} ${scheduledTime} - ${booking.patientName} ($${totalUsd.toFixed(2)})`
    );

    return { booking } as T;
  }

  if (
    pathname.startsWith('/api/bookings/') &&
    pathname.endsWith('/apply-giftcard') &&
    method === 'POST'
  ) {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const id = pathname.split('/')[3];
    const bRef = doc(firestoreDb, 'bookings', id);
    const bSnap = await getDoc(bRef);
    if (!bSnap.exists()) throw new Error('Reservación no encontrada.');
    const b = bSnap.data() as BookingRecord;

    const cardId = String(body.giftCardId || b.giftCardId || '');
    if (!cardId) throw new Error('No se encontró la Gift Card vinculada.');
    const amountUsd = Math.max(0, Number(Number(body.amountUsd || 0).toFixed(2)));
    const pointsUsed = Math.max(0, Math.round(Number(body.pointsUsed || 0)));
    if (amountUsd <= 0 && pointsUsed <= 0) throw new Error('Ingresa un monto o puntos válidos a descontar.');

    await handleVesoApiRequest(`/api/gift-cards/${cardId}/mutate`, {
      method: 'POST',
      body: JSON.stringify({
        balanceDelta: -amountUsd,
        pointsDelta: -pointsUsed,
        note: `Descuento aplicado a reservación ${id}`,
      }),
    });

    const prevUsed = b.giftCardDeducted ? Number(b.giftCardUsedUsd || b.giftCardDiscountUsd || 0) : 0;
    const prevPts = b.giftCardDeducted ? Number(b.giftCardPointsUsed || 0) : 0;
    const nextUsed = Math.min(b.totalUsd, Number((prevUsed + amountUsd).toFixed(2)));
    const nextPts = prevPts + pointsUsed;
    const nextFinal = Math.max(0, Number((b.totalUsd - nextUsed).toFixed(2)));

    await updateDoc(bRef, {
      giftCardId: cardId,
      ...(body.giftCardCode ? { giftCardCode: String(body.giftCardCode).toUpperCase() } : {}),
      giftCardDiscountUsd: nextUsed,
      giftCardUsedUsd: nextUsed,
      giftCardPointsUsed: nextPts,
      giftCardDeducted: true,
      finalUsd: nextFinal,
      extraDueUsd: nextFinal,
      updatedAt: nowIso(),
    });
    await logAudit(me, 'reserva_giftcard_descontada', 'booking', id, `Descuento $${amountUsd.toFixed(2)} y ${pointsUsed} pts aplicados.`);
    const updated = await getDoc(bRef);
    return { booking: updated.data() } as T;
  }

  if (
    pathname.startsWith('/api/bookings/') &&
    pathname.endsWith('/status') &&
    (method === 'POST' || method === 'PATCH')
  ) {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión.');
    const id = pathname.split('/')[3];
    const bRef = doc(firestoreDb, 'bookings', id);
    const bSnap = await getDoc(bRef);
    if (!bSnap.exists()) throw new Error('Reservación no encontrada.');
    const b = bSnap.data() as BookingRecord;
    const nextStatus = body.status as BookingRecord['status'];
    const now = nowIso();

    if (isOperationalRole(me.role)) {
      const updates: Record<string, unknown> = { status: nextStatus, updatedAt: now };
      if ((nextStatus === 'confirmada' || nextStatus === 'completada') && !b.pointsAwardedDone && b.pointsEarned > 0) {
        let credited = false;
        if (b.patientUserId) {
          const pRef = doc(firestoreDb, 'users', b.patientUserId);
          const pSnap = await getDoc(pRef).catch(() => null);
          if (pSnap?.exists()) {
            const pData = pSnap.data() as PublicUser;
            if (pData.role === 'paciente') {
              await updateDoc(pRef, {
                points: Math.max(0, Number(pData.points || 0) + b.pointsEarned),
                updatedAt: now,
              }).catch(() => undefined);
              credited = true;
            }
          }
        }
        let targetGcId = b.giftCardId || null;
        if (!targetGcId && b.patientUserId) {
          const gcQ = await getDocs(
            query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', b.patientUserId), limit(10))
          ).catch(() => null);
          const activeGc = gcQ?.docs
            .map((d) => d.data() as GiftCardRecord)
            .find((gc) => !gc.deletedAt && gc.status === 'activa');
          if (activeGc) targetGcId = activeGc.id;
        }
        if (targetGcId) {
          await handleVesoApiRequest(`/api/gift-cards/${targetGcId}/mutate`, {
            method: 'POST',
            body: JSON.stringify({
              balanceDelta: 0,
              pointsDelta: b.pointsEarned,
              note: `Puntos por reservación confirmada (${id})`,
            }),
          }).catch(() => undefined);
          credited = true;
        }
        if (credited) {
          updates.pointsAwardedDone = true;
        }
      }
      await updateDoc(bRef, updates);
    } else {
      await updateDoc(bRef, { status: 'cancelada', updatedAt: now });
    }

    // Actualizar slot asociado
    const slotDate = b.scheduledDate || b.items[0]?.day || '';
    const slotTime = b.scheduledTime || b.items[0]?.hour || '';
    const slotId = makeSlotId(slotDate, slotTime);
    if (slotId && /^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
      const slotRef = doc(firestoreDb, 'bookingSlots', slotId);
      const slotSnap = await getDoc(slotRef).catch(() => null);
      if (slotSnap?.exists() && (slotSnap.data() as OccupiedSlot).bookingId === id) {
        await updateDoc(slotRef, {
          active: nextStatus !== 'cancelada',
          status: isOperationalRole(me.role) ? nextStatus : 'cancelada',
          updatedAt: now,
        }).catch(() => undefined);
      }
    }

    if (isOperationalRole(me.role) && b.patientUserId && b.patientUserId !== me.id) {
      await createNotificationDoc(me, {
        title: `Tu reservación está ${nextStatus}`,
        body: `Actualización de tu cita del ${slotDate} ${slotTime}.`,
        category: 'cita',
        recipientUserIds: [b.patientUserId],
      }).catch(() => undefined);
    }

    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/bookings/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me || !isAdminRole(me.role)) throw new Error('Solo Admin o SuperAdmin pueden eliminar reservaciones.');
    const id = pathname.split('/')[3];
    const bRef = doc(firestoreDb, 'bookings', id);
    const bSnap = await getDoc(bRef).catch(() => null);
    if (bSnap?.exists()) {
      const b = bSnap.data() as BookingRecord;
      const slotDate = b.scheduledDate || b.items[0]?.day || '';
      const slotTime = b.scheduledTime || b.items[0]?.hour || '';
      const slotId = makeSlotId(slotDate, slotTime);
      if (slotId) {
        const slotRef = doc(firestoreDb, 'bookingSlots', slotId);
        const sSnap = await getDoc(slotRef).catch(() => null);
        if (sSnap?.exists() && (sSnap.data() as OccupiedSlot).bookingId === id) {
          await deleteDoc(slotRef).catch(() => undefined);
        }
      }
    }
    await deleteDoc(bRef);
    return { ok: true } as T;
  }

  // ---------- 11. GOALS & STAFF AGENDA ----------
  if (pathname === '/api/goals' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { items: [] } as T;
    const colRef = collection(firestoreDb, 'goals');
    const q = isOperationalRole(me.role)
      ? query(colRef, limit(100))
      : query(colRef, where('assignedUserId', '==', me.id), limit(50));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as GoalChecklistItem & { deletedAt?: string | null }).filter((g) => !g.deletedAt);
    return { items } as T;
  }

  if (pathname === '/api/goals' && method === 'POST') {
    const id = makeId('gol');
    const item = { ...body, id, status: 'pendiente', checkedAt: null, confirmedByUserId: null, confirmedByName: null, confirmedAt: null, createdAt: nowIso(), deletedAt: null };
    await setDoc(doc(firestoreDb, 'goals', id), item);
    return { item } as T;
  }

  // Punto 2 del Word: una meta creada tambien se puede editar (Admin y Gerente).
  if (pathname.startsWith('/api/goals/') && method === 'PUT') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('No tienes permiso para editar metas.');
    const id = pathname.split('/')[3];
    const src = (body || {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    for (const key of ['title', 'description', 'assignedUserId', 'assignedName', 'dueDate', 'dueTime', 'dueTimeEnd']) {
      if (key in src) patch[key] = src[key];
    }
    await updateDoc(doc(firestoreDb, 'goals', id), patch);
    return { ok: true } as T;
  }

  // Pedido de gerencia: una meta equivocada tambien se puede borrar (Admin y Gerente).
  if (pathname.startsWith('/api/goals/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('No tienes permiso para borrar metas.');
    const id = pathname.split('/')[3];
    await deleteDoc(doc(firestoreDb, 'goals', id));
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/goals/') && pathname.endsWith('/check') && method === 'POST') {
    const id = pathname.split('/')[3];
    await updateDoc(doc(firestoreDb, 'goals', id), { status: 'marcado', checkedAt: nowIso(), notCompletedByName: null, notCompletedAt: null });
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/goals/') && pathname.endsWith('/confirm') && method === 'POST') {
    const me = await getCurrentProfile();
    const id = pathname.split('/')[3];
    await updateDoc(doc(firestoreDb, 'goals', id), {
      status: 'confirmado',
      confirmedByUserId: me?.id || '',
      confirmedByName: me?.fullName || '',
      confirmedAt: nowIso(),
      notCompletedByName: null,
      notCompletedAt: null,
    });
    return { ok: true } as T;
  }

  // Punto 33 del Word: "No completada" - gerencia/admin dejan la tarea con una X en rojo.
  if (pathname.startsWith('/api/goals/') && pathname.endsWith('/notcomplete') && method === 'POST') {
    const me = await getCurrentProfile();
    const id = pathname.split('/')[3];
    await updateDoc(doc(firestoreDb, 'goals', id), {
      status: 'pendiente',
      checkedAt: null,
      notCompletedByUserId: me?.id || '',
      notCompletedByName: me?.fullName || '',
      notCompletedAt: nowIso(),
    });
    return { ok: true } as T;
  }

  if (pathname.startsWith('/api/staff-agenda')) {
    const r = await handleSimpleCrud('/api/staff-agenda', 'staffAgenda', 'agd');
    if (r) return r;
  }

  // Punto 8 del Word: registro de logros de pacientes.
  // Se guarda en treatmentLogs con kind 'logro': las reglas del proyecto en vivo no
  // permiten colecciones nuevas (patientAchievements daba "Missing or insufficient
  // permissions") y esas reglas solo se pueden desplegar desde la consola de Firebase.
  // treatmentLogs ya esta permitida para pacientes y personal.
  if (pathname === '/api/achievements' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { items: [] } as T;
    const logCol = collection(firestoreDb, 'treatmentLogs');
    const q = isOperationalRole(me.role)
      ? query(logCol, limit(200))
      : query(logCol, where('patientUserId', '==', me.id), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .filter((r) => r.kind === 'logro' && !r.deletedAt)
      .map((r) => ({
        id: String(r.id || ''),
        patientUserId: String(r.patientUserId || ''),
        patientName: String(r.patientName || ''),
        title: String(r.title || ''),
        note: String(r.notes || ''),
        date: String(r.recordedDate || ''),
        at: String(r.recordedAt || ''),
        createdByName: String(r.recordedByName || ''),
        source: String(r.source || 'manual'),
      }))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { items } as T;
  }

  if (pathname === '/api/achievements' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Inicia sesión para registrar logros.');
    if (!isOperationalRole(me.role)) throw new Error('Solo Admin, Gerente y Doctores registran logros.');
    const src = (body || {}) as Record<string, unknown>;
    const patientUserId = String(src.patientUserId || '').trim();
    const title = String(src.title || '').trim().slice(0, 200);
    if (!patientUserId || !title) throw new Error('Falta el paciente o el nombre del logro.');
    const id = makeId('ach');
    const nowAch = new Date();
    const entry = {
      id,
      kind: 'logro',
      patientUserId,
      patientName: String(src.patientName || ''),
      conditionName: 'Logros',
      // score es obligatorio en las reglas (1-10). No es un avance: se excluye del promedio.
      score: 10,
      title,
      notes: String(src.note || '').slice(0, 2000),
      photoMediaId: null,
      photoUrl: null,
      recordedAt: nowAch.toISOString(),
      recordedDate: nowAch.toLocaleDateString('es-EC'),
      recordedTime: nowAch.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
      recordedByUserId: me.id,
      recordedByName: me.fullName || '',
      source: src.source === 'auto' ? 'auto' : 'manual',
      deletedAt: null,
    };
    await setDoc(doc(firestoreDb, 'treatmentLogs', id), entry);
    return { item: entry } as T;
  }

  if (pathname.startsWith('/api/achievements/') && method === 'DELETE') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Solo Admin y Gerente eliminan logros.');
    const id = pathname.slice('/api/achievements/'.length);
    await updateDoc(doc(firestoreDb, 'treatmentLogs', id), { deletedAt: nowIso() });
    return { ok: true } as T;
  }

  // Punto 9 del Word: feedback del paciente (durante / despues). Maximo 5: al sexto
  // se borra el mas antiguo. Otros roles solo leen. Tambien vive en treatmentLogs
  // (kind 'feedback') por el mismo motivo que los logros.
  if (pathname === '/api/patient-feedback') {
    const me = await getCurrentProfile();
    if (!me) return { items: [] } as T;
    const logCol = collection(firestoreDb, 'treatmentLogs');
    const targetId = String(parsed.searchParams.get('patientUserId') || '').trim();
    const patientId = targetId && isOperationalRole(me.role) ? targetId : me.id;
    if (method === 'GET') {
      const snap = await getDocs(query(logCol, where('patientUserId', '==', patientId), limit(100)));
      const items = snap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter((r) => r.kind === 'feedback' && !r.deletedAt)
        .map((r) => ({
          id: String(r.id || ''),
          patientUserId: String(r.patientUserId || ''),
          patientName: String(r.patientName || ''),
          moment: r.moment === 'despues' ? 'despues' : 'durante',
          feeling: String(r.notes || ''),
          score: Number(r.score || 0),
          createdAt: String(r.recordedAt || ''),
          date: String(r.recordedDate || ''),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { items } as T;
    }
    if (method === 'POST') {
      if (me.role !== 'paciente') throw new Error('Solo el paciente registra cómo se sintió.');
      const feeling = String(body.feeling || '').trim().slice(0, 400);
      if (!feeling) throw new Error('Escribe cómo te sentiste.');
      const id = makeId('fbk');
      const nowFb = new Date();
      const rating = Math.min(5, Math.max(1, Number(body.score || 3)));
      const entry = {
        id,
        kind: 'feedback',
        patientUserId: me.id,
        patientName: me.fullName,
        conditionName: 'Cómo se sintió',
        score: rating,
        title: 'Cómo se sintió',
        notes: feeling,
        photoMediaId: null,
        photoUrl: null,
        recordedAt: nowFb.toISOString(),
        recordedDate: nowFb.toLocaleDateString('es-EC'),
        recordedTime: nowFb.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
        recordedByUserId: me.id,
        recordedByName: me.fullName || '',
        moment: body.moment === 'despues' ? 'despues' : 'durante',
        deletedAt: null,
      };
      const prevSnap = await getDocs(query(logCol, where('patientUserId', '==', me.id), limit(100)));
      const prev = prevSnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter((r) => r.kind === 'feedback')
        .map((r) => ({ id: String(r.id || ''), at: String(r.recordedAt || '') }))
        .sort((a, b) => a.at.localeCompare(b.at));
      if (prev.length >= 5) {
        for (const old of prev.slice(0, prev.length - 4)) {
          await deleteDoc(doc(firestoreDb, 'treatmentLogs', old.id));
        }
      }
      await setDoc(doc(firestoreDb, 'treatmentLogs', id), entry);
      return { item: entry } as T;
    }
  }

  // Punto 8: logros automaticos basicos por numero de visitas (1, 5, 10 y 25).
  if (pathname === '/api/achievements-auto' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { visits: 0, milestones: [] } as T;
    const target = String(parsed.searchParams.get('patientUserId') || '').trim();
    const patientId = target && isOperationalRole(me.role) ? target : me.id;
    const snap = await getDocs(
      query(collection(firestoreDb, 'bookings'), where('patientUserId', '==', patientId), limit(300))
    );
    const visits = snap.docs
      .map((d) => d.data() as { deletedAt?: string | null; status?: string })
      .filter((b) => !b.deletedAt && !['cancelada', 'cancelado'].includes(String(b.status || '').toLowerCase()))
      .length;
    const milestones = [1, 5, 10, 25].filter((m) => visits >= m);
    return { visits, milestones } as T;
  }

  // ---------- 12. TREATMENT LOGS ----------
  if (pathname === '/api/treatment-logs' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { data: [] } as T;
    const colRef = collection(firestoreDb, 'treatmentLogs');
    const q = isOperationalRole(me.role)
      ? query(colRef, limit(100))
      : query(colRef, where('patientUserId', '==', me.id), limit(50));
    const snap = await getDocs(q);
    const data = snap.docs
      .map((d) => d.data() as TreatmentProgressEntry & { recordedAt?: string; deletedAt?: string | null })
      .filter((t) => !t.deletedAt)
      .sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')));
    return { data } as T;
  }

  if (pathname === '/api/treatment-logs' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) throw new Error('Debes iniciar sesión.');
    const id = makeId('trt');
    const now = new Date();
    const entry: TreatmentProgressEntry & {
      recordedAt: string;
      recordedByUserId: string;
      deletedAt: string | null;
    } = {
      id,
      // Punto 22: la etiqueta "mejor / peor" de una foto viaja como kind 'etiqueta_foto'.
      ...(body.kind === 'etiqueta_foto' || body.kind === 'logro' || body.kind === 'feedback'
        ? { kind: body.kind as 'etiqueta_foto' | 'logro' | 'feedback' }
        : {}),
      patientUserId: String(body.patientUserId || me.id),
      patientName: String(body.patientName || me.fullName),
      conditionName: String(body.conditionName || 'Seguimiento'),
      score: Math.min(10, Math.max(1, Number(body.score || 5))),
      title: String(body.title || 'Registro de avance'),
      notes: String(body.notes || ''),
      photoMediaId: body.photoMediaId || null,
      photoUrl: body.photoUrl ? await resolvePublicMediaUrl(String(body.photoUrl)) : null,
      recordedAt: now.toISOString(),
      recordedDate: body.recordedDate || now.toLocaleDateString('es-EC'),
      recordedTime: body.recordedTime || now.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
      recordedByUserId: me.id,
      recordedByName: me.fullName,
      deletedAt: null,
    };
    await setDoc(doc(firestoreDb, 'treatmentLogs', id), entry);
    void syncTrackingRowToDrive(entry, me.username);
    return { entry } as T;
  }

  // ---------- 13. NOTIFICATIONS ----------
  if (pathname === '/api/notifications' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me) return { data: [], presets: DEFAULT_NOTIFICATION_PRESETS } as T;
    const colRef = collection(firestoreDb, 'notifications');
    let docs: Record<string, unknown>[] = [];
    if (isManagerRole(me.role)) {
      const snap = await getDocs(query(colRef, limit(60)));
      docs = snap.docs.map((d) => d.data() as Record<string, unknown>);
    } else {
      const [byUser, byRole] = await Promise.all([
        getDocs(query(colRef, where('recipientUserIds', 'array-contains', me.id), limit(40))),
        getDocs(query(colRef, where('recipientRoles', 'array-contains', me.role), limit(40))),
      ]);
      const seen = new Set<string>();
      for (const s of [...byUser.docs, ...byRole.docs]) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        docs.push(s.data() as Record<string, unknown>);
      }
    }
    const data = docs
      .filter((d) => !d.deletedAt)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .map((d) => decorateNotification(d, me.id));

    return { data, presets: DEFAULT_NOTIFICATION_PRESETS } as T;
  }

  if (pathname === '/api/notifications' && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me || !isOperationalRole(me.role)) throw new Error('Permiso denegado.');
    const item = await createNotificationDoc(me, {
      title: String(body.title || 'Notificación VESO'),
      body: String(body.body || ''),
      category: (body.category as NotificationItem['category']) || 'general',
      recipientUserIds: Array.isArray(body.recipientUserIds) ? body.recipientUserIds : [],
      recipientRoles: Array.isArray(body.recipientRoles) ? body.recipientRoles : [],
    });
    return { item: decorateNotification(item as unknown as Record<string, unknown>, me.id) } as T;
  }

  if (pathname.startsWith('/api/notifications/') && pathname.endsWith('/read') && method === 'POST') {
    const me = await getCurrentProfile();
    if (!me) return { ok: false } as T;
    const id = pathname.split('/')[3];
    const ref = doc(firestoreDb, 'notifications', id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const readBy = new Set<string>(Array.isArray(snap.data().readByUserIds) ? snap.data().readByUserIds : []);
      readBy.add(me.id);
      await updateDoc(ref, { readByUserIds: Array.from(readBy).slice(0, 200) });
    }
    return { ok: true } as T;
  }

  // ---------- 14. STATS, AUDIT & BACKUPS ----------
  if (pathname === '/api/stats' && method === 'GET') {
    const me = await getCurrentProfile();
    if (!me || !isManagerRole(me.role)) throw new Error('Permiso denegado.');

    // Las cifras se piden como agregaciones al servidor (count / sum / average):
    // Firestore cobra una fracción mínima por agregación en vez de leer cientos de
    // documentos. Solo el ranking de servicios necesita documentos, así que se
    // calcula con las últimas 100 reservas.
    const usersCol = collection(firestoreDb, 'users');
    const bookingsCol = collection(firestoreDb, 'bookings');
    const gcCol = collection(firestoreDb, 'giftCards');
    const goalsCol = collection(firestoreDb, 'goals');
    const logsCol = collection(firestoreDb, 'treatmentLogs');

    const [
      patientsAgg,
      vipAgg,
      bookingsAgg,
      completedAgg,
      revenueAgg,
      pointsAgg,
      activeGcAgg,
      balanceAgg,
      goalsPendingAgg,
      goalsCoralAgg,
      goalsConfirmedAgg,
      logsAgg,
      scoreAgg,
      recentBookingsSnap,
    ] = await Promise.all([
      getCountFromServer(query(usersCol, where('role', '==', 'paciente'), where('deletedAt', '==', null))),
      getCountFromServer(query(usersCol, where('isVip', '==', true), where('deletedAt', '==', null))),
      getCountFromServer(query(bookingsCol, where('deletedAt', '==', null))),
      getCountFromServer(
        query(bookingsCol, where('status', '==', 'completada'), where('deletedAt', '==', null))
      ),
      getAggregateFromServer(query(bookingsCol, where('status', '==', 'completada'), where('deletedAt', '==', null)), {
        total: sum('finalUsd'),
      }),
      getAggregateFromServer(query(gcCol, where('deletedAt', '==', null)), { total: sum('points') }),
      getCountFromServer(query(gcCol, where('status', '==', 'activa'), where('deletedAt', '==', null))),
      getAggregateFromServer(query(gcCol, where('deletedAt', '==', null)), { total: sum('balanceUsd') }),
      getCountFromServer(query(goalsCol, where('status', '==', 'pendiente'))),
      getCountFromServer(query(goalsCol, where('status', '==', 'marcado'))),
      getCountFromServer(query(goalsCol, where('status', '==', 'confirmado'))),
      getCountFromServer(query(logsCol)),
      getAggregateFromServer(query(logsCol), { avg: average('score') }),
      getDocs(query(bookingsCol, orderBy('createdAt', 'desc'), limit(100))),
    ]);

    diagAddReads(100, 'bookings'); // el ranking de servicios necesita esos documentos
    const recentBookings = recentBookingsSnap.docs
      .map((d) => d.data() as BookingRecord & { deletedAt?: string | null })
      .filter((b) => !b.deletedAt);

    const bookingsByStatus: Record<string, number> = {};
    const serviceCounts = new Map<string, number>();
    for (const b of recentBookings) {
      bookingsByStatus[b.status] = (bookingsByStatus[b.status] || 0) + 1;
      for (const it of b.items || []) {
        serviceCounts.set(it.name, (serviceCounts.get(it.name) || 0) + 1);
      }
    }
    const topServices = Array.from(serviceCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const totalRevenueUsd = Number(revenueAgg.data().total || 0);
    const totalPointsIssued = Number(pointsAgg.data().total || 0);
    const giftCardBalanceTotal = Number(balanceAgg.data().total || 0);
    const avgTreatmentScore = Number(Number(scoreAgg.data().avg || 0).toFixed(1));

    const live = isLivePublishedHost();
    const res: StatsResponse = {
      kpis: {
        totalPatients: patientsAgg.data().count,
        vipCount: vipAgg.data().count,
        totalBookings: bookingsAgg.data().count,
        completedBookings: completedAgg.data().count,
        totalRevenueUsd: Number(totalRevenueUsd.toFixed(2)),
        totalPointsIssued,
        activeGiftCards: activeGcAgg.data().count,
        giftCardBalanceTotal: Number(giftCardBalanceTotal.toFixed(2)),
        goalsPending: goalsPendingAgg.data().count,
        goalsCoral: goalsCoralAgg.data().count,
        goalsConfirmed: goalsConfirmedAgg.data().count,
        avgTreatmentScore,
        treatmentEntries: logsAgg.data().count,
      },
      bookingsByStatus,
      topServices,
      system: {
        version: VESO_APP_VERSION,
        env: live ? 'production' : 'development',
        uptimeSec: 0,
        totalRequests: 0,
        totalErrors: 0,
        slowRequests: 0,
        avgLatencyMs: 0,
        bandwidthInKb: 0,
        bandwidthOutKb: 0,
        activeRealtimeClients: 0,
        backupsCount: 0,
      },
    };
    return res as T;
  }

  if (pathname === '/api/audit-logs' && method === 'GET') {
    const snap = await getDocs(
      query(collection(firestoreDb, 'auditLogs'), orderBy('at', 'desc'), limit(30))
    ).catch(() => getDocs(query(collection(firestoreDb, 'auditLogs'), limit(30))));
    return { data: snap.docs.map((d) => d.data()) } as T;
  }

  if (pathname === '/api/backups' && method === 'GET') {
    return { backups: [] } as T;
  }

  if (pathname === '/api/backups' && method === 'POST') {
    return { ok: true, message: 'Firebase respalda automáticamente los datos en la nube.' } as T;
  }

  if (pathname === '/api/backups/restore' && method === 'POST') {
    return { ok: true, message: 'Los respaldos se administran desde Firebase Console.' } as T;
  }

  throw new Error(`Operación no disponible en modo nube: ${method} ${pathname}`);
}

export async function exportCsvFromFirestore(
  type: 'pacientes' | 'reservas' | 'giftcards' | 'tratamientos' | 'auditoria'
): Promise<void> {
  const escapeCell = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };
  let headers: string[] = [];
  let rows: Array<Array<unknown>> = [];

  if (type === 'pacientes') {
    const snap = await getDocs(query(collection(firestoreDb, 'users'), limit(500)));
    headers = ['ID', 'Usuario', 'Nombre', 'Rol', 'Teléfono', 'VIP', 'Puntos'];
    rows = snap.docs.map((d) => {
      const u = d.data() as PublicUser;
      return [u.id, u.username, u.fullName, u.role, u.phone, u.isVip ? 'Sí' : 'No', u.points];
    });
  } else if (type === 'reservas') {
    const snap = await getDocs(query(collection(firestoreDb, 'bookings'), limit(500)));
    headers = ['ID', 'Paciente', 'Estado', 'Total USD', 'Final USD', 'Fecha'];
    rows = snap.docs.map((d) => {
      const b = d.data() as BookingRecord;
      return [b.id, b.patientName, b.status, b.totalUsd, b.finalUsd, b.createdAt];
    });
  } else if (type === 'giftcards') {
    const snap = await getDocs(query(collection(firestoreDb, 'giftCards'), limit(500)));
    headers = ['Código', 'Titular', 'Tipo', 'Estado', 'Saldo USD', 'Puntos', 'Vence'];
    rows = snap.docs.map((d) => {
      const g = d.data() as GiftCardRecord;
      return [g.code, g.ownerName, g.cardType, g.status, g.balanceUsd, g.points, g.expiresAt || ''];
    });
  } else if (type === 'tratamientos') {
    const snap = await getDocs(query(collection(firestoreDb, 'treatmentLogs'), limit(500)));
    headers = ['Fecha', 'Paciente', 'Condición', 'Puntaje', 'Título', 'Notas'];
    rows = snap.docs.map((d) => {
      const t = d.data() as TreatmentProgressEntry;
      return [t.recordedDate, t.patientName, t.conditionName, t.score, t.title, t.notes];
    });
  } else {
    const snap = await getDocs(query(collection(firestoreDb, 'auditLogs'), limit(500)));
    headers = ['Fecha', 'Usuario', 'Rol', 'Acción', 'Resumen'];
    rows = snap.docs.map((d) => {
      const a = d.data() as Record<string, unknown>;
      return [a.at, a.actorName, a.actorRole, a.action, a.summary];
    });
  }

  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `veso-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function subscribeVesoLiveUpdates(
  user: PublicUser,
  callbacks: {
    onNotification?: (latestTitle?: string, latestBody?: string) => void;
    onGiftCardsChanged?: () => void;
    onPlansChanged?: () => void;
    onBookingsChanged?: () => void;
    onSlotsChanged?: () => void;
    onGoalsChanged?: () => void;
    onConfigChanged?: () => void;
  }
): () => void {
  const unsubs: Unsubscribe[] = [];
  const isOperationalUser = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role);

  const countFirst = (label: string, snap: { size?: number }) => diagAddReads(snap?.size || 0, label);
  const countChanges = (label: string, snap: { docChanges?: () => unknown[] }) => {
    try {
      diagAddReads(snap?.docChanges?.().length || 0, label);
    } catch {
      // ignore
    }
  };

  try {
    unsubs.push(
      onSnapshot(
        doc(firestoreDb, 'config', 'site'),
        (snap) => {
          if (snap.exists()) diagAddReads(1, 'config');
          callbacks.onConfigChanged?.();
        },
        (err) => console.warn('config snapshot:', err.message)
      )
    );

    const ntfQ = isManagerRole(user.role)
      ? query(collection(firestoreDb, 'notifications'), limit(20))
      : query(collection(firestoreDb, 'notifications'), where('recipientUserIds', 'array-contains', user.id), limit(20));

    let initialized = false;
    const seenIds = new Set<string>();
    unsubs.push(
      onSnapshot(
        ntfQ,
        (snap) => {
          if (!initialized) {
            countFirst('notifications', snap);
            snap.docs.forEach((d) => seenIds.add(d.id));
            initialized = true;
            return;
          }
          countChanges('notifications', snap);
          for (const change of snap.docChanges()) {
            if (change.type === 'added' && !seenIds.has(change.doc.id)) {
              seenIds.add(change.doc.id);
              const d = change.doc.data() as Record<string, unknown>;
              callbacks.onNotification?.(String(d.title || 'Nueva notificación'), String(d.body || ''));
            }
          }
        },
        (err) => console.warn('notifications snapshot:', err.message)
      )
    );

    if (user.role !== 'colaborador') {
      const gcQ =
        user.role === 'paciente'
          ? query(collection(firestoreDb, 'giftCards'), where('ownerUserId', '==', user.id), limit(30))
          : query(collection(firestoreDb, 'giftCards'), limit(50));
      let gcFirst = true;
      unsubs.push(
        onSnapshot(
          gcQ,
          (snap) => {
            if (gcFirst) {
              gcFirst = false;
              countFirst('giftCards', snap);
            } else {
              countChanges('giftCards', snap);
            }
            callbacks.onGiftCardsChanged?.();
          },
          (err) => console.warn('giftCards snapshot:', err.message)
        )
      );

      const bokQ =
        user.role === 'paciente'
          ? query(collection(firestoreDb, 'bookings'), where('patientUserId', '==', user.id), limit(50))
          : query(collection(firestoreDb, 'bookings'), limit(100));
      let bokFirst = true;
      unsubs.push(
        onSnapshot(
          bokQ,
          (snap) => {
            if (bokFirst) {
              bokFirst = false;
              countFirst('bookings', snap);
              return;
            }
            countChanges('bookings', snap);
            callbacks.onBookingsChanged?.();
          },
          (err) => console.warn('bookings snapshot:', err.message)
        )
      );

      // Horarios ocupados: esta escucha es SOLO una señal de cambio.
      // Antes se escuchaba la colección completa (150 documentos en cada apertura);
      // ahora se escucha únicamente el día de hoy y solo para pacientes, porque el
      // personal ya recibe la señal por la escucha de reservas. El detalle del día
      // que se está viendo se pide aparte con /api/bookings/occupied?date=…
      if (!isOperationalUser) {
        let slotFirst = true;
        unsubs.push(
          onSnapshot(
            query(collection(firestoreDb, 'bookingSlots'), where('date', '==', planTodayISO()), limit(40)),
            (snap) => {
              if (slotFirst) {
                slotFirst = false;
                countFirst('bookingSlots', snap);
                return;
              }
              countChanges('bookingSlots', snap);
              callbacks.onSlotsChanged?.();
            },
            (err) => console.warn('bookingSlots snapshot:', err.message)
          )
        );
      }
    }

    const planQ = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role)
      ? query(collection(firestoreDb, 'planRegistry'), limit(100))
      : query(collection(firestoreDb, 'planRegistry'), where('userId', '==', user.id), limit(20));
    let planFirst = true;
    unsubs.push(
      onSnapshot(
        planQ,
        (snap) => {
          if (planFirst) {
            planFirst = false;
            countFirst('planRegistry', snap);
            return;
          }
          countChanges('planRegistry', snap);
          callbacks.onPlansChanged?.();
        },
        (err) => console.warn('planRegistry snapshot:', err.message)
      )
    );

    if (isOperationalUser) {
      let goalsFirst = true;
      unsubs.push(
        onSnapshot(
          query(collection(firestoreDb, 'goals'), limit(50)),
          (snap) => {
            if (goalsFirst) {
              goalsFirst = false;
              countFirst('goals', snap);
              return;
            }
            countChanges('goals', snap);
            callbacks.onGoalsChanged?.();
          },
          (err) => console.warn('goals snapshot:', err.message)
        )
      );
    }
  } catch (err) {
    console.warn('No se pudo suscribir a cambios en tiempo real:', err);
  }

  return () => {
    for (const u of unsubs) {
      try {
        u();
      } catch {
        // ignore
      }
    }
  };
}
