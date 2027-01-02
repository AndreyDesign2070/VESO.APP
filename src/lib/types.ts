export type UserRole = 'superadmin' | 'admin' | 'gerente' | 'empleado' | 'colaborador' | 'paciente';

export interface PublicUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  isActive: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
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
  tempPasswordIssuedAt?: string | null;
  tempPasswordExpiresAt?: string | null;
}

export interface PasswordResetRequestItem {
  id: string;
  userId: string;
  username: string;
  fullName: string;
  phone?: string;
  role: UserRole;
  maskedNationalId?: string;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  requestExpiresAt?: string;
  consentConfirmed?: boolean;
  approvedByUid?: string;
  approvedByName?: string;
  approvedByRole?: UserRole;
  approvedAt?: string;
  tempPasswordExpiresAt?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  rejectReason?: string;
}

export interface PaymentAccount {
  id: string;
  bankName: string;
  accountType: string;
  accountNumber: string;
  holderName: string;
  holderId: string;
  qrImageUrl: string;
  /** Link de pago (PayPal, DeUna, link bancario, etc.). Opcional. */
  paymentLink?: string;
}

/** Punto 30: foto de antes y despues que Admin y Gerente publican en la Galeria VESO. */
export interface GalleryItem {
  id: string;
  title: string;
  service: string;
  note?: string;
  /** Referencia a la imagen (veso-media://public/<id>) o una URL directa. */
  beforeUrl: string;
  afterUrl: string;
  createdAt: string;
  createdByUserId?: string;
  createdByName?: string;
}

export interface SiteConfig {
  appName: string;
  tagline: string;
  heroTitle: string;
  heroSubtitle: string;
  heroBannerImageUrl?: string;
  appIconUrl: string;
  collaboratorAppIconUrl?: string;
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
  contactWhatsapp2?: string;
  contactEmail: string;
  contactAddress: string;
  contactInstagram: string;
  // Punto 35 del Word: enlaces de Facebook y TikTok (Instagram ya existia).
  contactFacebook?: string;
  contactTikTok?: string;
  contactMapUrl: string;
  paymentIntro: string;
  paymentAccounts: PaymentAccount[];
  banks?: string[];
  policyTitle: string;
  policyText: string;
  dataHandlingTitle: string;
  dataHandlingText: string;
  vipMonthlyPrice: number;
  vipTiers?: Array<{
    id: string;
    name: string;
    monthlyPrice: number;
    description?: string;
    /** Saldo (USD) que se acumula en la VESO Wallet del paciente al confirmar cada pago del plan. */
    walletCreditUsd?: number;
    /** Puntos que se acumulan en la VESO Wallet del paciente al confirmar cada pago del plan. */
    points?: number;
  }>;
  vipBenefitsSummary: string[];
  giftCardImageUrl?: string;
  /** Punto 42: disenos de cada tarjeta, subidos desde Configuracion. */
  walletCardImageUrl?: string;
  specialtyCardImageUrl?: string;
  planEssentialImageUrl?: string;
  planGoldImageUrl?: string;
  planBlackImageUrl?: string;
  /** Punto 41: foto de la doctora recortada para la mascota de bienvenida y para su ficha. */
  mascotImageUrl?: string;
  doctorPhotoUrl?: string;
  driveRootFolderId?: string | null;
  driveUsersFolderId?: string | null;
  drivePatientsPhotosFolderId?: string | null;
  driveTrackingFolderId?: string | null;
  driveGiftCardFolderId?: string | null;
  drivePresentationFolderId?: string | null;
  driveCollaboratorsFolderId?: string | null;
  driveMultimediaFolderId?: string | null;
  drivePatientsSheetId?: string | null;
  driveTrackingSheetId?: string | null;
  driveOwnerEmail?: string;
  driveScriptUrl?: string;
  /** Catalogo editable de condiciones de la piel (registro y ficha del paciente). */
  skinConditions?: string[];
  gallery?: GalleryItem[];
  driveLastSyncAt?: string | null;
  driveLastSyncError?: string | null;
  driveFolderUrls?: Record<string, string>;
}

export interface SpecialtyDoctor {
  id: string;
  name: string;
  title: string;
  whatsapp: string;
}

export interface SpecialtyItem {
  id: string;
  name: string;
  description: string;
  /** Espejo del primer doctor de `doctors` (compatibilidad con datos y pantallas viejas). */
  doctorName: string;
  doctorTitle: string;
  doctorWhatsapp: string;
  /** Punto 11 del Word: hasta 3 doctores por especialidad. */
  doctors?: SpecialtyDoctor[];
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
  /** Puntos que GANA el paciente al comprar el servicio (cifra pequena). */
  pointsAwarded: number;
  /** Cuanto VALE el servicio en puntos: lo que cuesta cambiarlo por puntos (ej. 1200). */
  pointsValue?: number;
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
  accessCode?: string;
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
  registeredCount?: number;
  registeredUserIds?: string[];
  isActive: boolean;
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

export interface PublicBootstrap {
  version: string;
  env: string;
  config: SiteConfig;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  collaborators: CollaboratorPartner[];
  events: EventItem[];
  registrationFields: RegistrationFormField[];
}

export interface GiftCardTransaction {
  id: string;
  type: string;
  amountUsd: number;
  pointsDelta: number;
  note: string;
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
  /** Punto 37: VESO Wallet Familiar del personal de la empresa (mismo comportamiento, beneficios aparte). */
  familiar?: boolean;
  /** Punto 43: quien regalo la Gift Card y el mensaje que dejo. */
  giftFromName?: string;
  giftMessage?: string;
  /** Punto 43 ampliado: el regalo caducado ya se acredito en la VESO Wallet del paciente. */
  giftCreditAppliedAt?: string | null;
  giftCreditAppliedToCardId?: string | null;
  status: 'activa' | 'desactivada' | 'anulada' | 'vencida';
  balanceUsd: number;
  points: number;
  imageUrl: string;
  note: string;
  expiresAt: string | null;
  createdAt: string;
  deletedAt?: string | null;
  transactions: GiftCardTransaction[];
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
  requestType?: 'nueva' | 'recarga' | 'regalo' | 'familiar';
  /** Punto 37: la solicitud es para una VESO Wallet Familiar. */
  familiar?: boolean;
  targetUserId?: string | null;
  targetName?: string;
  giftCardId?: string | null;
  paymentBank?: string;
  paymentReceipt?: string;
  /** Punto 32: nombre de la ordenanza tal como aparece en la transferencia. */
  paymentOrderName?: string;
  paymentNote?: string;
}

export interface OccupiedSlot {
  id: string;
  date: string;
  time: string;
  active: boolean;
  status: 'pendiente' | 'confirmada' | 'completada' | 'cancelada';
  bookingId: string;
  updatedAt: string;
  /**
   * Hora bloqueada por Admin/Gerente (reunión, viaje): se ve pero no se puede elegir.
   * Las reglas de Firestore no permiten llaves nuevas en bookingSlots, así que el
   * bloqueo se marca con el prefijo `bloqueo:` dentro de `bookingId`
   * (el resto de bookingId es el motivo).
   */
}

export interface BookingRecord {
  id: string;
  patientUserId: string;
  patientName: string;
  patientUsername?: string;
  patientNationalId?: string;
  patientPhone?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  specialtyIds?: string[];
  specialtyNames?: string[];
  items: Array<{
    id: string;
    kind: 'service' | 'combo';
    name: string;
    price: number;
    points: number;
    doctor: string;
    day: string;
    hour: string;
    specialtyId?: string;
    specialtyName?: string;
  }>;
  totalUsd: number;
  giftCardId?: string | null;
  giftCardCode: string | null;
  giftCardDiscountUsd: number;
  giftCardUsedUsd?: number;
  giftCardPointsUsed?: number;
  giftCardDeducted?: boolean;
  extraDueUsd?: number;
  finalUsd: number;
  pointsEarned: number;
  pointsAwardedDone?: boolean;
  status: 'pendiente' | 'confirmada' | 'completada' | 'cancelada';
  source?: 'paciente' | 'walkin' | 'agendado_staff';
  paymentNote: string;
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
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
  // Punto 33 del Word: gerencia/admin tambien pueden marcar la tarea como NO completada (X en rojo).
  // Se guarda como status 'pendiente' + notCompletedAt, porque las reglas de Firestore solo permiten
  // los estados pendiente/marcado/confirmado (asi no hay que publicar reglas nuevas).
  status: 'pendiente' | 'marcado' | 'confirmado';
  checkedAt: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  notCompletedByName?: string | null;
  notCompletedAt?: string | null;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: 'cita' | 'vip' | 'puntos' | 'meta' | 'evento' | 'general';
  createdByName: string;
  createdAt: string;
  isRead?: boolean;
  recipientRoles?: UserRole[];
  recipientUserIds?: string[];
}

export interface TreatmentProgressEntry {
  id: string;
  /**
   * 'puntos' = registro corto de puntos ganados en un colaborador (punto 7 del Word).
   * 'logro' = logro de paciente (punto 8) y 'feedback' = como se sintio (punto 9):
   * viven aqui porque las reglas del proyecto no permiten colecciones nuevas.
   */
  kind?: 'avance' | 'puntos' | 'logro' | 'feedback' | 'etiqueta_foto';
  patientUserId: string;
  patientName: string;
  conditionName: string;
  /** Especialidad a la que pertenece el avance y sus fotos (punto 25). */
  specialty?: string;
  score: number;
  title: string;
  notes: string;
  photoMediaId: string | null;
  photoUrl: string | null;
  recordedDate: string;
  recordedTime: string;
  recordedByName: string;
}

export type TreatmentPhotoSlot = 'before' | 'after';

export interface TreatmentPhotoRef {
  mediaId: string;
  uploadedAt: string;
  sizeBytes?: number;
}

export interface TreatmentPhotoPair {
  id: string;
  patientUserId: string;
  conditionKey: string;
  conditionName: string;
  before: TreatmentPhotoRef | null;
  after: TreatmentPhotoRef | null;
  updatedAt: string;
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
}

export interface StatsResponse {
  kpis: {
    totalPatients: number;
    vipCount: number;
    totalBookings: number;
    completedBookings: number;
    totalRevenueUsd: number;
    totalPointsIssued: number;
    activeGiftCards: number;
    giftCardBalanceTotal: number;
    goalsPending: number;
    goalsCoral: number;
    goalsConfirmed: number;
    avgTreatmentScore: number;
    treatmentEntries: number;
  };
  bookingsByStatus: Record<string, number>;
  topServices: Array<{ name: string; count: number }>;
  system: {
    version: string;
    env: string;
    uptimeSec: number;
    totalRequests: number;
    totalErrors: number;
    slowRequests: number;
    avgLatencyMs: number;
    bandwidthInKb: number;
    bandwidthOutKb: number;
    activeRealtimeClients: number;
    backupsCount: number;
  } | null;
}

export interface CartItem {
  cartId: string;
  id: string;
  kind: 'service' | 'combo';
  name: string;
  price: number;
  points: number;
  doctor: string;
  day: string;
  hour: string;
}
