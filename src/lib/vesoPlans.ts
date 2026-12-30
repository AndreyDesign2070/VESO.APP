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
