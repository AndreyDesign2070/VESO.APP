import type {
  NotificationItem,
  RegistrationFormField,
  ServiceItem,
  SiteConfig,
  SpecialtyItem,
} from './types';

export const VESO_APP_VERSION = '2.0.0-firebase';

export function buildDefaultSiteConfig(now = new Date().toISOString()): SiteConfig & { updatedAt: string } {
  return {
    appName: 'VESO Integral',
    tagline: '#Tupielyaeligió',
    heroTitle: 'VESO Dermatología Integral',
    heroSubtitle: 'Atención médica centrada en el bienestar integral de la piel, el cabello y las uñas.',
    heroBannerImageUrl: '',
    appIconUrl: '/pwa-192x192.png',
    collaboratorAppIconUrl: '',
    splashImageUrl: '/assets/aistudio/IMAGEN_1_1f1d66ea.jpg',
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
    policyText: 'Acepto las políticas de uso, citas y membresía de VESO Dermatología Integral.',
    dataHandlingTitle: 'Manejo correcto de mis datos personales',
    dataHandlingText:
      'Autorizo a VESO Dermatología Integral a tratar mis datos personales y de salud de forma confidencial.',
    vipMonthlyPrice: 0,
    vipTiers: [
      { id: 'tier_essential', name: 'ESSENTIAL', monthlyPrice: 50, description: '10 % DESCUENTO', walletCreditUsd: 0, points: 0 },
      { id: 'tier_gold', name: 'GOLD', monthlyPrice: 100, description: '15 % DESCUENTO', walletCreditUsd: 0, points: 0 },
      { id: 'tier_black', name: 'BLACK', monthlyPrice: 150, description: '25 % DESCUENTO', walletCreditUsd: 0, points: 0 },
    ],
    vipBenefitsSummary: [],
    giftCardImageUrl: '',
    mascotImageUrl: 'https://lh3.googleusercontent.com/d/1b0hmQuvVf4pYk0t80wUjNUBxSgLy-U-8=w1200',
    doctorPhotoUrl: 'https://lh3.googleusercontent.com/d/1R4Gb7mypVOuB2k1fAh6qgK8cd4BfHGRb=w1200',
    driveOwnerEmail: 'vesodermat.app@gmail.com',
    driveScriptUrl: '',
    driveLastSyncAt: null,
    driveLastSyncError: null,
    driveFolderUrls: {},
    updatedAt: now,
  };
}

export const DEFAULT_SPECIALTIES: SpecialtyItem[] = [
  {
    id: 'spec_dermatologia',
    name: 'Dermatología',
    description:
      'Diagnóstico, tratamiento y prevención de patologías de la piel, cabello y uñas (acné, rosácea, psoriasis, vitíligo, melasma, dermatitis atópica y alopecia).',
    doctorName: 'Dra. Verónica Solís Bowen',
    doctorTitle: 'Fundadora y Directora',
    doctorWhatsapp: '593996325798',
    cardImageUrl: '',
    scheduleHint: '',
    isActive: true,
    deletedAt: null,
  },
  { id: 'spec_reumatologia', name: 'Reumatología', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_cardiologia', name: 'Cardiología', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_endocrinologia', name: 'Endocrinología', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_ginecologia', name: 'Ginecología', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_medicina_familiar', name: 'Medicina Familiar', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_psicologia', name: 'Psicología', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
  { id: 'spec_nutricion', name: 'Nutrición / Bioquímica', description: '', doctorName: '', doctorTitle: '', doctorWhatsapp: '', cardImageUrl: '', scheduleHint: '', isActive: true, deletedAt: null },
];

export const DEFAULT_SERVICES: ServiceItem[] = [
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
];

export const DEFAULT_REGISTRATION_FIELDS: RegistrationFormField[] = [
  { id: 'fld_birth', key: 'fechaNacimiento', label: 'Fecha de nacimiento', type: 'date', required: true, options: [] },
  { id: 'fld_city', key: 'ciudad', label: 'Ciudad de residencia', type: 'text', required: false, options: [] },
  { id: 'fld_skin', key: 'tipoPiel', label: 'Tipo de piel', type: 'select', required: false, options: ['Seca', 'Grasa', 'Mixta', 'Sensible', 'Normal', 'No estoy seguro'] },
  { id: 'fld_diseases', key: 'enfermedades', label: 'Enfermedades o condiciones cutáneas', type: 'select', required: false, options: ['Psoriasis', 'Vitíligo', 'Dermatitis atópica', 'Melasma', 'Acné'] },
  { id: 'fld_allergies', key: 'alergias', label: 'Alergias conocidas', type: 'text', required: false, options: [] },
];

export const DEFAULT_NOTIFICATION_PRESETS: Array<{
  id: string;
  title: string;
  body: string;
  category: NotificationItem['category'];
}> = [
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
];

/**
 * Planes VIP vigentes: Essential, Gold y Black.
 * Los planes anteriores (Aura, Dermalux y Elixir) se retiraron: al leer la configuración
 * guardada se migran al plan nuevo que ocupa su lugar, conservando precio, descripción,
 * saldo y puntos, para que no quede ningún nombre viejo a la vista.
 */
export const VESO_VIP_TIERS = [
  { id: 'tier_essential', name: 'ESSENTIAL' },
  { id: 'tier_gold', name: 'GOLD' },
  { id: 'tier_black', name: 'BLACK' },
];

const LEGACY_VIP_TIER_IDS = ['tier_aura', 'tier_dermalux', 'tier_elixir'];
const LEGACY_VIP_TIER_NAMES = ['aura', 'dermalux', 'elixir'];

export function migrateVipTiers(
  tiers?: SiteConfig['vipTiers'],
): SiteConfig['vipTiers'] {
  if (!Array.isArray(tiers) || tiers.length === 0) return tiers;
  return tiers.map((tier, index) => {
    if (!tier) return tier;
    const id = String(tier.id || '');
    const name = String(tier.name || '').trim().toLowerCase();
    const byId = LEGACY_VIP_TIER_IDS.indexOf(id);
    const legacyIndex = byId >= 0 ? byId : LEGACY_VIP_TIER_NAMES.indexOf(name);
    if (legacyIndex < 0) return tier;
    const target = VESO_VIP_TIERS[legacyIndex] || VESO_VIP_TIERS[index] || VESO_VIP_TIERS[0];
    return { ...tier, id: target.id, name: target.name };
  });
}
