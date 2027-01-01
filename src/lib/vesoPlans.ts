// Planes y membresías VESO (AURA / DERMALUX / ELIXIR)
// El estado real no se guarda "apagado a mano": se calcula con las fechas.
// Un plan vence cuando pasa la fecha de próximo pago más los días de gracia.

export type StoredPlanStatus = 'activo' | 'inactivo' | 'anulado';
export type PlanStatus = 'pendiente' | 'activo' | 'inactivo' | 'anulado';

export interface PlanRecord {
  id: string;
  userId: string;
  fullName: string;
  nationalId: string;
  planId: string;
  planName: string;
  planPrice: number;
  paymentDate: string;
  nextPaymentDate: string;
  status: StoredPlanStatus;
  cancelReason: string;
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  confirmedByUserId: string;
  confirmedByName: string;
  confirmedAt: string | null;
  paymentBank?: string;
  paymentReceipt?: string;
  paymentOrderName?: string;
  paymentNote?: string;
  deletedAt?: string | null;
}

/** Días de gracia después de la fecha de pago antes de mostrar el plan como inactivo. */
export const PLAN_GRACE_DAYS = 3;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Fecha de hoy en formato YYYY-MM-DD, en hora local del dispositivo. */
export function planTodayISO(base: Date = new Date()): string {
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
}

/** Suma días a una fecha YYYY-MM-DD y devuelve YYYY-MM-DD. */
export function addDaysISO(iso: string, days: number): string {
  if (!iso) return '';
  const parts = iso.split('-').map((p) => Number(p));
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return planTodayISO(d);
}

/** Suma un mes a una fecha YYYY-MM-DD, ajustando el día al último del mes destino. */
export function addOneMonthISO(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-').map((p) => Number(p));
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return '';
  const [y, m, day] = parts;
  const target = new Date(y, m, 1); // mes siguiente (m es 1-based)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return planTodayISO(target);
}

/** Valida una fecha YYYY-MM-DD; devuelve '' si no sirve. */
export function normalizePlanDate(value: unknown): string {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [y, m, d] = raw.split('-').map(Number);
  const probe = new Date(y, m - 1, d);
  if (probe.getFullYear() !== y || probe.getMonth() !== m - 1 || probe.getDate() !== d) return '';
  return raw;
}

/** Fecha de vencimiento con gracia (nextPaymentDate + 3 días). */
export function planDueWithGrace(rec: Pick<PlanRecord, 'nextPaymentDate'>): string {
  return rec.nextPaymentDate ? addDaysISO(rec.nextPaymentDate, PLAN_GRACE_DAYS) : '';
}

/** Estado que ve el usuario. Solo tres estados reales: activo, inactivo, anulado (más la solicitud pendiente). */
export function effectivePlanStatus(rec: PlanRecord, todayISO: string = planTodayISO()): PlanStatus {
  if (rec.status === 'anulado') return 'anulado';
  if (!rec.confirmedAt) return 'pendiente';
  if (rec.status === 'inactivo') return 'inactivo';
  const due = planDueWithGrace(rec);
  if (due && todayISO > due) return 'inactivo';
  return 'activo';
}

export function planStatusLabel(status: PlanStatus): string {
  switch (status) {
    case 'pendiente':
      return 'Pendiente de pago';
    case 'activo':
      return 'Activo';
    case 'inactivo':
      return 'Inactivo';
    case 'anulado':
      return 'Anulado';
    default:
      return status;
  }
}

/** Etiqueta corta para mostrar al paciente: "Plan Aura". */
export function planBadgeLabel(planName: string): string {
  const clean = String(planName || '').trim();
  if (!clean) return 'Plan VESO';
  const lower = clean.toLowerCase();
  const title = lower.charAt(0).toUpperCase() + lower.slice(1);
  return lower.startsWith('plan') ? clean : `Plan ${title}`;
}

/** Días de "fromISO" a "toISO" (positivo si toISO es futuro). 0 si alguna fecha no sirve. */
export function planDaysBetween(fromISO: string, toISO: string): number {
  const a = normalizePlanDate(fromISO);
  const b = normalizePlanDate(toISO);
  if (!a || !b) return Number.NaN;
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  const da = new Date(pa[0], pa[1] - 1, pa[2]).getTime();
  const db = new Date(pb[0], pb[1] - 1, pb[2]).getTime();
  return Math.round((db - da) / (24 * 60 * 60 * 1000));
}

export type PlanPaymentReminderKind = 'hoy' | 'manana' | 'en-3-dias';

export interface PlanPaymentReminder {
  kind: PlanPaymentReminderKind;
  daysLeft: number;
  planName: string;
  planPrice: number;
  dueDate: string;
}

/**
 * Aviso de pago del plan activo del paciente.
 * Solo para planes activos y solo cuando el próximo pago cae a 3 días, a 1 día o hoy.
 * Se calcula al abrir la app: no hay proceso programado ni nada que se guarde en la base.
 */
export function planPaymentReminder(
  rec: PlanRecord | null | undefined,
  todayISO: string = planTodayISO()
): PlanPaymentReminder | null {
  if (!rec) return null;
  if (effectivePlanStatus(rec, todayISO) !== 'activo') return null;
  const dueDate = normalizePlanDate(rec.nextPaymentDate);
  if (!dueDate) return null;
  const daysLeft = planDaysBetween(todayISO, dueDate);
  if (!Number.isFinite(daysLeft)) return null;
  const kind: PlanPaymentReminderKind | null =
    daysLeft === 0 ? 'hoy' : daysLeft === 1 ? 'manana' : daysLeft === 3 ? 'en-3-dias' : null;
  if (!kind) return null;
  return {
    kind,
    daysLeft,
    planName: planBadgeLabel(rec.planName),
    planPrice: Math.max(0, Number(rec.planPrice) || 0),
    dueDate,
  };
}

/**
 * Punto 31: el plan quedo suspendido por falta de pago.
 * Es el caso en que ya paso la fecha de pago mas los 3 dias de gracia y el personal
 * todavia no confirmo el pago nuevo.
 */
export function planSuspendedByPayment(
  rec: PlanRecord | null | undefined,
  todayISO: string = planTodayISO()
): boolean {
  if (!rec) return false;
  if (rec.status === 'anulado') return false;
  if (!rec.confirmedAt) return false;
  const due = planDueWithGrace(rec);
  if (!due) return false;
  return todayISO > due;
}

/** dd/mm/yyyy a partir de YYYY-MM-DD. */
export function planDateLabel(iso: string): string {
  const clean = normalizePlanDate(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}
