export type UserRole = 'superadmin' | 'admin' | 'gerente' | 'empleado' | 'colaborador' | 'paciente';

export interface UserRecord {
  id: string;
  username: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  passwordHash: string;
  isActive: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  avatarUrl: string | null;
  driveFolderId: string | null;
  collaboratorId: string | null;
  points: number;
  isVip: boolean;
  vipSince: string | null;
  vipExpiresAt: string | null;
  isMinor: boolean;
  guardianName: string | null;
  guardianConsent: boolean;
  acceptedPolicies: boolean;
  acceptedDataHandling: boolean;
  diseases: string[];
  formResponses: Record<string, string>;
  nationalId?: string;
  mustChangePassword?: boolean;
}

export type PublicUser = Omit<UserRecord, 'passwordHash'>;

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
  userAgent: string;
}

export interface SiteConfig {
  appName: string;
  tagline: string;
  heroTitle: string;
  heroSubtitle: string;
  heroBannerImageUrl: string;
  appIconUrl: string;
  splashImageUrl: string;
  scheduleDays: string;
  scheduleHours: string;
  scheduleNotes: string;
  aboutTitle: string;
  aboutSummary: string;
  mission: string;
  vision: string;
  values: string[];
  contactPhone: string;
  contactWhatsapp: string;
  contactWhatsapp2: string;
  contactEmail: string;
  contactAddress: string;
  contactInstagram: string;
  contactMapUrl: string;
  paymentIntro: string;
  paymentAccounts: Array<{
    id: string;
    bankName: string;
    accountType: string;
    accountNumber: string;
    holderName: string;
    holderId: string;
    qrImageUrl: string;
  }>;
  banks: string[];
  policyTitle: string;
  policyText: string;
  dataHandlingTitle: string;
  dataHandlingText: string;
  vipMonthlyPrice: number;
  vipTiers: Array<{ id: string; name: string; monthlyPrice: number; description?: string }>;
  vipBenefitsSummary: string[];
  giftCardImageUrl: string;
  driveRootFolderId: string | null;
  driveUsersFolderId: string | null;
  drivePatientsPhotosFolderId: string | null;
  driveTrackingFolderId: string | null;
  driveGiftCardFolderId: string | null;
  drivePresentationFolderId: string | null;
  driveCollaboratorsFolderId: string | null;
  driveMultimediaFolderId: string | null;
  drivePatientsSheetId: string | null;
  driveTrackingSheetId: string | null;
  driveOwnerEmail: string;
  driveScriptUrl: string;
  driveLastSyncAt: string | null;
  driveLastSyncError: string | null;
  driveFolderUrls: Record<string, string>;
  updatedAt: string;
}

export interface SpecialtyItem {
  id: string;
  name: string;
  description: string;
  doctorName: string;
  doctorTitle: string;
  doctorWhatsapp: string;
  cardImageUrl: string;
  scheduleHint: string;
  isActive: boolean;
  deletedAt: string | null;
}

export interface ServiceItem {
  id: string;
  specialtyId: string;
  name: string;
  description: string;
  price: number;
  pointsAwarded: number;
  durationMinutes: number;
  availableDays: string[];
  availableHours: string[];
  doctors: string[];
  isActive: boolean;
  deletedAt: string | null;
}

export interface ComboPackage {
  id: string;
  title: string;
  description: string;
  serviceIds: string[];
  originalPrice: number;
  promoPrice: number;
  pointsAwarded: number;
  validFrom?: string;
  validUntil: string;
  isIndefinite?: boolean;
  isActive: boolean;
  deletedAt: string | null;
}

export interface CollaboratorPartner {
  id: string;
  name: string;
  ownerName?: string;
  category: string;
  logoUrl: string;
  description: string;
  vipBenefits: string[];
  defaultPoints: number;
  accessCode: string;
  isActive: boolean;
  deletedAt: string | null;
}

export interface EventItem {
  id: string;
  title: string;
  description: string;
  date: string;
  time: string;
  location: string;
  imageUrl: string;
  capacity: number;
  registeredUserIds: string[];
  isActive: boolean;
  deletedAt: string | null;
}

export interface GiftCardTransaction {
  id: string;
  type: 'recarga' | 'consumo' | 'puntos_sumados' | 'puntos_canjeados' | 'estado' | 'emision';
  amountUsd: number;
  pointsDelta: number;
  note: string;
  byUserId: string;
  byUserName: string;
  at: string;
}

export interface GiftCardRecord {
  id: string;
  code: string;
  ownerUserId: string;
  ownerName: string;
  issuedByUserId: string;
  issuedByName: string;
  cardType: 'vip' | 'regalo_temporal';
  status: 'activa' | 'desactivada' | 'anulada' | 'vencida';
  balanceUsd: number;
  points: number;
  imageUrl: string;
  note: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  transactions: GiftCardTransaction[];
  deletedAt: string | null;
}

export interface GiftCardRequest {
  id: string;
  requesterUserId: string;
  requesterUsername: string;
  fullName: string;
  nationalId: string;
  amountUsd: number;
  isFirstTime: boolean;
  bonusPoints: number;
  status: 'pendiente' | 'aprobada' | 'rechazada';
  createdAt: string;
  resolvedAt: string | null;
  resolvedByUserId: string | null;
  resolvedByName: string | null;
  note: string;
  requestType?: 'nueva' | 'recarga';
  giftCardId?: string | null;
  paymentBank?: string;
  paymentReceipt?: string;
  paymentNote?: string;
}

export interface BookingRecord {
  id: string;
  patientUserId: string;
  patientName: string;
  items: Array<{
    id: string;
    kind: 'service' | 'combo';
    name: string;
    price: number;
    points: number;
    doctor: string;
    day: string;
    hour: string;
  }>;
  totalUsd: number;
  giftCardCode: string | null;
  giftCardDiscountUsd: number;
  finalUsd: number;
  pointsEarned: number;
  status: 'pendiente' | 'confirmada' | 'completada' | 'cancelada';
  paymentNote: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StaffAgendaEntry {
  id: string;
  staffUserId: string;
  staffName: string;
  type: 'vacaciones' | 'dia_libre' | 'cumpleanos' | 'capacitacion' | 'turno';
  title: string;
  date: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  notes: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface GoalChecklistItem {
  id: string;
  assignedUserId: string;
  assignedName: string;
  title: string;
  description: string;
  dueDate: string;
  dueTime?: string;
  dueTimeEnd?: string;
  /** pendiente = sin marcar | marcado = coral #ffb5c0 | confirmado = morado #412a56 */
  status: 'pendiente' | 'marcado' | 'confirmado';
  checkedAt: string | null;
  confirmedByUserId: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  createdAt: string;
  deletedAt: string | null;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: 'cita' | 'vip' | 'puntos' | 'meta' | 'evento' | 'general';
  recipientUserIds: string[];
  recipientRoles: UserRole[];
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  readByUserIds: string[];
  deletedAt: string | null;
}

export interface TreatmentProgressEntry {
  id: string;
  patientUserId: string;
  patientName: string;
  conditionName: string;
  score: number; // 1 to 10
  title: string;
  notes: string;
  photoMediaId: string | null;
  photoUrl: string | null;
  recordedAt: string;
  recordedDate: string;
  recordedTime: string;
  recordedByUserId: string;
  recordedByName: string;
  deletedAt: string | null;
}

export interface DriveLinkItem {
  id: string;
  category: 'imagen' | 'foto' | 'video' | 'enlace' | 'documento' | 'lista' | 'tarjeta' | 'giftcard';
  title: string;
  url: string;
  driveFileId: string | null;
  driveUrl?: string | null;
  subfolder?: string;
  uploadedByName: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface RegistrationFormField {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'tel' | 'email' | 'date' | 'textarea' | 'select';
  required: boolean;
  options: string[];
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole | 'sistema';
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  at: string;
}

export interface MediaRecord {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  visibility: 'public' | 'private';
  ownerUserId: string;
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
    | 'multimedia_documento';
  driveFileId?: string | null;
  driveUrl?: string | null;
  createdAt: string;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  role: UserRole;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceLabel: string;
  createdAt: string;
  updatedAt: string;
}

export interface VesoDatabase {
  version: string;
  updatedAt: string;
  config: SiteConfig;
  users: UserRecord[];
  sessions: SessionRecord[];
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  collaborators: CollaboratorPartner[];
  events: EventItem[];
  giftCards: GiftCardRecord[];
  giftCardRequests: GiftCardRequest[];
  bookings: BookingRecord[];
  staffAgenda: StaffAgendaEntry[];
  goals: GoalChecklistItem[];
  notifications: NotificationItem[];
  notificationPresets: Array<{ id: string; title: string; body: string; category: NotificationItem['category'] }>;
  treatmentLogs: TreatmentProgressEntry[];
  driveItems: DriveLinkItem[];
  registrationFields: RegistrationFormField[];
  auditLogs: AuditLogEntry[];
  media: MediaRecord[];
  pushSubscriptions: PushSubscriptionRecord[];
}
