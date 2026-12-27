import fs from 'fs';
import path from 'path';
import { hashPassword, newId } from './security.js';
import type { AuditLogEntry, PublicUser, UserRecord, UserRole, VesoDatabase } from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'veso-db.json');

export const APP_VERSION = '1.0.0';
export const APP_ENV = process.env.VESO_ENV === 'production' || process.env.NODE_ENV === 'production' ? 'production' : 'development';

function ensureDirs(): void {
  for (const dir of [DATA_DIR, BACKUPS_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

export const PRIMARY_SUPERADMIN_ID = 'usr_superadmin_andrey';
export const PRIMARY_SUPERADMIN_USERNAME = (process.env.SUPERADMIN_USERNAME || 'ANDREY').trim().toUpperCase();
const PRIMARY_SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || '1310857063';

export function isProtectedSuperAdmin(user: { id?: string; username?: string; role?: UserRole }): boolean {
  return (
    user.role === 'superadmin' ||
    user.id === PRIMARY_SUPERADMIN_ID ||
    (user.username || '').trim().toUpperCase() === PRIMARY_SUPERADMIN_USERNAME
  );
}

function buildPrimarySuperAdmin(now = new Date().toISOString()): UserRecord {
  return {
    id: PRIMARY_SUPERADMIN_ID,
    username: PRIMARY_SUPERADMIN_USERNAME,
    fullName: 'Andrey Alarcón',
    email: 'admin@vesointegral.com',
    phone: '+593 99 000 0000',
    role: 'superadmin',
    passwordHash: hashPassword(PRIMARY_SUPERADMIN_PASSWORD),
    isActive: true,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    createdBy: 'sistema',
    avatarUrl: '/pwa-192x192.png',
    driveFolderId: null,
    collaboratorId: null,
    points: 0,
    isVip: true,
    vipSince: now,
    vipExpiresAt: null,
    isMinor: false,
    guardianName: null,
    guardianConsent: false,
    acceptedPolicies: true,
    acceptedDataHandling: true,
    diseases: [],
    formResponses: {},
    mustChangePassword: false,
  };
}

export function ensureProtectedSuperAdmin(db: VesoDatabase): boolean {
  if (!Array.isArray(db.users)) db.users = [];
  const now = new Date().toISOString();
  const existing = db.users.find(
    (u) =>
      u.id === PRIMARY_SUPERADMIN_ID ||
      (u.username || '').trim().toUpperCase() === PRIMARY_SUPERADMIN_USERNAME
  );
  if (!existing) {
    db.users.unshift(buildPrimarySuperAdmin(now));
    return true;
  }
  let changed = false;
  if (existing.role !== 'superadmin') {
    existing.role = 'superadmin';
    changed = true;
  }
  if (!existing.isActive) {
    existing.isActive = true;
    changed = true;
  }
  if (existing.deletedAt !== null) {
    existing.deletedAt = null;
    changed = true;
  }
  if (existing.username !== PRIMARY_SUPERADMIN_USERNAME) {
    existing.username = PRIMARY_SUPERADMIN_USERNAME;
    changed = true;
  }
  if (!existing.passwordHash || !existing.passwordHash.startsWith('scrypt:')) {
    existing.passwordHash = hashPassword(PRIMARY_SUPERADMIN_PASSWORD);
    changed = true;
  }
  if (existing.mustChangePassword) {
    existing.mustChangePassword = false;
    changed = true;
  }
  if (changed) existing.updatedAt = now;
  return changed;
}

function createInitialDb(): VesoDatabase {
  const now = new Date().toISOString();
  const superAdmin = buildPrimarySuperAdmin(now);

  return {
    version: APP_VERSION,
    updatedAt: now,
    config: {
      appName: 'VESO Integral',
      tagline: '#Tupielyaeligió',
      heroTitle: 'VESO Dermatología Integral',
      heroSubtitle: 'Atención médica centrada en el bienestar integral de la piel, el cabello y las uñas.',
      heroBannerImageUrl: '',
      appIconUrl: '/pwa-192x192.png',
      splashImageUrl: '/splash-veso.jpg',
      scheduleDays: '',
      scheduleHours: '',
      scheduleNotes: 'Para consultar horarios o programar una cita, comunícate por teléfono o WhatsApp.',
      aboutTitle: 'Quiénes somos',
      aboutSummary:
        'VESO Dermatología Integral es un centro médico especializado fundado por la Dra. Verónica Solís Bowen. Ofrecemos atención médica centrada en el bienestar integral de la piel, el cabello y las uñas, bajo un modelo ético, humano y empático con apoyo multidisciplinario.',
      mission: '',
      vision: '',
      values: [],
      contactPhone: '05 600 0040',
      contactWhatsapp: '593996325798',
      contactWhatsapp2: '',
      contactEmail: 'vesodermatologia@gmail.com',
      contactAddress: 'Avenida Reales Tamarindos y Atanacio Santos, Portoviejo, Manabí, Ecuador',
      contactInstagram: '',
      contactMapUrl: '',
      paymentIntro:
        'No se procesan pagos dentro de la aplicación. Aquí se mostrarán las cuentas bancarias y códigos QR cuando sean configurados.',
      paymentAccounts: [],
      banks: [],
      policyTitle: 'Políticas de VESO Integral',
      policyText:
        'Acepto las políticas de uso, citas y membresía de VESO Dermatología Integral.',
      dataHandlingTitle: 'Manejo correcto de mis datos personales',
      dataHandlingText:
        'Autorizo a VESO Dermatología Integral a tratar mis datos personales y de salud de forma confidencial.',
      vipMonthlyPrice: 0,
      vipTiers: [
        { id: 'tier_aura', name: 'AURA', monthlyPrice: 0 },
        { id: 'tier_dermalux', name: 'DERMALUX', monthlyPrice: 0 },
        { id: 'tier_elixir', name: 'ELIXIR', monthlyPrice: 0 },
      ],
      vipBenefitsSummary: [],
      giftCardImageUrl: '',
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
      driveOwnerEmail: 'vesodermat.app@gmail.com',
      driveScriptUrl: '',
      driveLastSyncAt: null,
      driveLastSyncError: null,
      driveFolderUrls: {},
      updatedAt: now,
    },
    users: [superAdmin],
    sessions: [],
    specialties: [
      {
        id: 'spec_dermatologia',
        name: 'Dermatología',
        description: 'Diagnóstico, tratamiento y prevención de patologías de la piel, cabello y uñas (acné, rosácea, psoriasis, vitíligo, melasma, dermatitis atópica y alopecia).',
        doctorName: 'Dra. Verónica Solís Bowen',
        doctorTitle: 'Fundadora y Directora',
        doctorWhatsapp: '593996325798',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_reumatologia',
        name: 'Reumatología',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_cardiologia',
        name: 'Cardiología',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_endocrinologia',
        name: 'Endocrinología',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_ginecologia',
        name: 'Ginecología',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_medicina_familiar',
        name: 'Medicina Familiar',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_psicologia',
        name: 'Psicología',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
      {
        id: 'spec_nutricion',
        name: 'Nutrición / Bioquímica',
        description: '',
        doctorName: '',
        doctorTitle: '',
        doctorWhatsapp: '',
        cardImageUrl: '',
        scheduleHint: '',
        isActive: true,
        deletedAt: null,
      },
    ],
    services: [
      { id: 'srv_ipl', specialtyId: 'spec_dermatologia', name: 'Luz Pulsada Intensa (IPL)', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_laser_co2', specialtyId: 'spec_dermatologia', name: 'Láser CO2 Fraccionado', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_hifu', specialtyId: 'spec_dermatologia', name: 'HIFU (Ultrasonido Focalizado)', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_crioterapia', specialtyId: 'spec_dermatologia', name: 'Crioterapia', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_mesoterapia', specialtyId: 'spec_dermatologia', name: 'Mesoterapia (Facial y Capilar)', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_hydrafacial', specialtyId: 'spec_dermatologia', name: 'Hydrafacial', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_carbon_peel', specialtyId: 'spec_dermatologia', name: 'Carbón Peel', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_dermatoscopia', specialtyId: 'spec_dermatologia', name: 'Dermatoscopia', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_biopsia', specialtyId: 'spec_dermatologia', name: 'Biopsias de piel', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
      { id: 'srv_cirugia_derm', specialtyId: 'spec_dermatologia', name: 'Cirugía dermatológica', description: '', price: 0, pointsAwarded: 0, durationMinutes: 0, availableDays: [], availableHours: [], doctors: [], isActive: true, deletedAt: null },
    ],
    combos: [],
    collaborators: [],
    events: [],
    giftCards: [],
    giftCardRequests: [],
    bookings: [],
    staffAgenda: [],
    goals: [],
    notifications: [
      {
        id: 'ntf_bienvenida',
        title: 'Bienvenido a VESO Integral',
        body: 'Configura tu clínica, agrega colaboradores y gestiona pacientes desde el panel de control.',
        category: 'general',
        recipientUserIds: ['usr_superadmin_andrey'],
        recipientRoles: ['superadmin', 'admin'],
        createdByUserId: 'usr_superadmin_andrey',
        createdByName: 'Andrey Alarcón',
        createdAt: now,
        readByUserIds: [],
        deletedAt: null,
      },
    ],
    notificationPresets: [
      {
        id: 'pre_cita',
        title: 'Recordatorio de cita',
        body: 'Te recordamos tu próxima consulta en VESO Integral. Por favor llega 10 minutos antes.',
        category: 'cita',
      },
      {
        id: 'pre_vip',
        title: 'Beneficio VIP activo',
        body: 'Tu membresía VIP VESO está activa. Presenta tu código QR con nuestros aliados para sumar puntos.',
        category: 'vip',
      },
      {
        id: 'pre_puntos',
        title: '¡Sumaste puntos VESO!',
        body: 'Se han acreditado nuevos puntos en tu cuenta y Gift Card digital.',
        category: 'puntos',
      },
      {
        id: 'pre_meta',
        title: 'Revisión de metas pendiente',
        body: 'Recuerda actualizar y confirmar tus tareas en el checklist de equipo.',
        category: 'meta',
      },
    ],
    treatmentLogs: [],
    driveItems: [],
    registrationFields: [
      { id: 'fld_birth', key: 'fechaNacimiento', label: 'Fecha de nacimiento', type: 'date', required: true, options: [] },
      { id: 'fld_city', key: 'ciudad', label: 'Ciudad de residencia', type: 'text', required: false, options: [] },
      { id: 'fld_skin', key: 'tipoPiel', label: 'Tipo de piel', type: 'select', required: false, options: ['Seca', 'Grasa', 'Mixta', 'Sensible', 'Normal', 'No estoy seguro'] },
      { id: 'fld_diseases', key: 'enfermedades', label: 'Enfermedades o condiciones cutáneas', type: 'select', required: false, options: ['Psoriasis', 'Vitíligo', 'Dermatitis atópica', 'Melasma', 'Acné'] },
      { id: 'fld_allergies', key: 'alergias', label: 'Alergias conocidas', type: 'text', required: false, options: [] },
    ],
    auditLogs: [
      {
        id: newId('aud'),
        actorUserId: 'sistema',
        actorName: 'Sistema',
        actorRole: 'sistema',
        action: 'inicializacion',
        targetType: 'sistema',
        targetId: 'veso-db',
        summary: 'Base de datos inicializada con rol SuperAdmin.',
        at: now,
      },
    ],
    media: [],
    pushSubscriptions: [],
  };
}

let dbCache: VesoDatabase | null = null;
let lastBackupAt = 0;

export function getDb(): VesoDatabase {
  ensureDirs();
  if (dbCache) return dbCache;
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      dbCache = JSON.parse(raw) as VesoDatabase;
      let migrated = false;
      if (!dbCache.config.driveOwnerEmail) {
        dbCache.config.driveOwnerEmail = 'vesodermat.app@gmail.com';
        migrated = true;
      }
      if (typeof dbCache.config.giftCardImageUrl !== 'string') {
        dbCache.config.giftCardImageUrl = '';
        migrated = true;
      }
      if (typeof dbCache.config.driveScriptUrl !== 'string') {
        dbCache.config.driveScriptUrl = '';
        migrated = true;
      }
      if (!dbCache.config.driveFolderUrls || typeof dbCache.config.driveFolderUrls !== 'object') {
        dbCache.config.driveFolderUrls = {};
        migrated = true;
      }
      for (const fk of [
        'drivePatientsPhotosFolderId',
        'driveTrackingFolderId',
        'driveGiftCardFolderId',
        'drivePresentationFolderId',
        'driveCollaboratorsFolderId',
        'driveMultimediaFolderId',
        'driveLastSyncAt',
        'driveLastSyncError',
      ] as const) {
        if (dbCache.config[fk] === undefined) {
          dbCache.config[fk] = null;
          migrated = true;
        }
      }
      if (typeof dbCache.config.heroBannerImageUrl !== 'string') {
        dbCache.config.heroBannerImageUrl = '';
        migrated = true;
      }
      if (typeof dbCache.config.contactWhatsapp2 !== 'string') {
        dbCache.config.contactWhatsapp2 = '';
        migrated = true;
      }
      if (!Array.isArray(dbCache.giftCardRequests)) {
        dbCache.giftCardRequests = [];
        migrated = true;
      }
      if (!Array.isArray(dbCache.pushSubscriptions)) {
        dbCache.pushSubscriptions = [];
        migrated = true;
      }
      if (!Array.isArray(dbCache.config.banks)) {
        dbCache.config.banks = [];
        migrated = true;
      }
      if (!Array.isArray(dbCache.config.vipTiers) || dbCache.config.vipTiers.length === 0) {
        dbCache.config.vipTiers = [
          { id: 'tier_aura', name: 'AURA', monthlyPrice: 0 },
          { id: 'tier_dermalux', name: 'DERMALUX', monthlyPrice: 0 },
          { id: 'tier_elixir', name: 'ELIXIR', monthlyPrice: 0 },
        ];
        migrated = true;
      }
      if (Array.isArray(dbCache.registrationFields)) {
        const skinField = dbCache.registrationFields.find((f) => f.key === 'tipoPiel');
        if (skinField && !skinField.options.includes('No estoy seguro')) {
          skinField.options = [...skinField.options, 'No estoy seguro'];
          migrated = true;
        }
        const diseaseField = dbCache.registrationFields.find((f) => f.key === 'enfermedades');
        const requiredConditions = ['Psoriasis', 'Vitíligo', 'Dermatitis atópica', 'Melasma', 'Acné'];
        if (diseaseField) {
          const hasAll = requiredConditions.every((c) => diseaseField.options.includes(c));
          if (diseaseField.type !== 'select' || !hasAll) {
            diseaseField.type = 'select';
            diseaseField.options = requiredConditions;
            migrated = true;
          }
        }
      }
      if (ensureProtectedSuperAdmin(dbCache)) {
        migrated = true;
      }
      if (migrated) {
        persistDb(false);
      }
      return dbCache;
    } catch {
      // Si el archivo se corrompe, intenta recuperar el último respaldo válido
      const backups = listBackups();
      if (backups.length > 0) {
        const latest = fs.readFileSync(path.join(BACKUPS_DIR, backups[0].fileName), 'utf8');
        dbCache = JSON.parse(latest) as VesoDatabase;
        if (ensureProtectedSuperAdmin(dbCache)) {
          persistDb(false);
        }
        return dbCache;
      }
    }
  }
  dbCache = createInitialDb();
  persistDb(true);
  return dbCache;
}

export function persistDb(forceBackup = false): void {
  ensureDirs();
  if (!dbCache) return;
  dbCache.updatedAt = new Date().toISOString();
  const serialized = JSON.stringify(dbCache, null, 2);
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, serialized, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, DB_FILE);

  const now = Date.now();
  if (forceBackup || now - lastBackupAt > 15 * 60 * 1000) {
    createBackupSnapshot();
    lastBackupAt = now;
  }
}

export function createBackupSnapshot(): { fileName: string; sizeBytes: number; createdAt: string } {
  ensureDirs();
  if (!dbCache) getDb();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `veso-backup-${stamp}.json`;
  const target = path.join(BACKUPS_DIR, fileName);
  const content = JSON.stringify(dbCache, null, 2);
  fs.writeFileSync(target, content, { encoding: 'utf8', mode: 0o600 });
  // Retener últimos 15 respaldos
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();
  for (const oldFile of files.slice(15)) {
    fs.unlinkSync(path.join(BACKUPS_DIR, oldFile));
  }
  return {
    fileName,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    createdAt: new Date().toISOString(),
  };
}

export function listBackups(): Array<{ fileName: string; sizeBytes: number; createdAt: string }> {
  ensureDirs();
  return fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .map((fileName) => {
      const stat = fs.statSync(path.join(BACKUPS_DIR, fileName));
      return {
        fileName,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    });
}

export function restoreBackup(fileName: string): { restored: boolean; recordCount: number } {
  ensureDirs();
  const safeName = path.basename(fileName);
  const candidate = path.resolve(BACKUPS_DIR, safeName);
  if (!candidate.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(candidate)) {
    throw new Error('Respaldo no encontrado.');
  }
  const raw = fs.readFileSync(candidate, 'utf8');
  const parsed = JSON.parse(raw) as VesoDatabase;
  if (!Array.isArray(parsed.users) || !parsed.config) {
    throw new Error('El respaldo seleccionado no es válido.');
  }
  // Conservar sesiones activas actuales para evitar expulsión brusca durante pruebas
  const activeSessions = dbCache?.sessions ?? [];
  dbCache = {
    ...parsed,
    sessions: activeSessions.length > 0 ? activeSessions : parsed.sessions ?? [],
  };
  ensureProtectedSuperAdmin(dbCache);
  persistDb(false);
  return { restored: true, recordCount: dbCache.users.length + dbCache.bookings.length + dbCache.giftCards.length };
}

export function toPublicUser(user: UserRecord): PublicUser {
  const { passwordHash: _ignored, ...safe } = user;
  return safe;
}

export function addAuditLog(
  actor: { id: string; fullName: string; role: UserRole | 'sistema' },
  action: string,
  targetType: string,
  targetId: string,
  summary: string
): void {
  const db = getDb();
  const entry: AuditLogEntry = {
    id: newId('aud'),
    actorUserId: actor.id,
    actorName: actor.fullName,
    actorRole: actor.role,
    action,
    targetType,
    targetId,
    summary,
    at: new Date().toISOString(),
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 600) db.auditLogs.length = 600;
}

export function isAdminRole(role: UserRole): boolean {
  return role === 'superadmin' || role === 'admin';
}

export function isManagerOrAbove(role: UserRole): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'gerente';
}

export function isOperationalRole(role: UserRole): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'gerente' || role === 'empleado';
}

export function expireGiftCardsIfNeeded(db: VesoDatabase): boolean {
  const nowMs = Date.now();
  let changed = false;
  for (const gc of db.giftCards) {
    if (gc.status === 'activa' && gc.expiresAt && new Date(gc.expiresAt).getTime() < nowMs) {
      gc.status = 'vencida';
      gc.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}
