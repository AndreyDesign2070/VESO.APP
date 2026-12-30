import React, { useEffect, useMemo, useState } from 'react';
import { Bell } from 'lucide-react';
import { planDateLabel, planPaymentReminder, planTodayISO, type PlanRecord } from '../lib/vesoPlans';

/**
 * Aviso de pago del plan del paciente.
 * Se calcula al abrir la app (sin proceso programado y sin escribir nada en la base):
 * si el próximo pago cae a 3 días, a 1 día o hoy, se muestra una sola vez al día.
 */

const seenKey = (planId: string) => `veso.planPayReminder.${planId}`;

function readSeen(planId: string): string {
  try {
    return window.localStorage.getItem(seenKey(planId)) || '';
  } catch {
    return '';
  }
}

function markSeen(planId: string, todayISO: string): void {
  try {
    window.localStorage.setItem(seenKey(planId), todayISO);
  } catch {
    // Sin almacenamiento: el aviso se vuelve a mostrar en la próxima apertura. No es crítico.
  }
}

interface PlanPaymentReminderModalProps {
  plan: PlanRecord | null;
}

export const PlanPaymentReminderModal: React.FC<PlanPaymentReminderModalProps> = ({ plan }) => {
  const reminder = useMemo(() => (plan ? planPaymentReminder(plan) : null), [plan]);
  const [open, setOpen] = useState(false);
  const today = planTodayISO();

  useEffect(() => {
    if (!plan || !reminder) {
      setOpen(false);
      return;
    }
    setOpen(readSeen(plan.id) !== today);
  }, [plan?.id, reminder?.kind, reminder?.dueDate, today]);

  if (!plan || !reminder || !open) return null;

  const title =
    reminder.kind === 'hoy'
      ? `Hoy vence tu ${reminder.planName}`
      : reminder.kind === 'manana'
        ? `Mañana vence tu ${reminder.planName}`
        : `Tu ${reminder.planName} se renueva en 3 días`;

  const when =
    reminder.kind === 'hoy'
      ? 'Tu pago es hoy'
      : reminder.kind === 'manana'
        ? 'Tu pago es mañana'
        : 'Tu pago es';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plan-reminder-title"
    >
      <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#fff0f3] text-[#412a56]">
            <Bell className="h-5 w-5" />
          </span>
          <h4 id="plan-reminder-title" className="text-base font-bold text-[#412a56]">
            {title}
          </h4>
        </div>
        <p className="text-sm leading-relaxed text-[#1d1822]/85">
          {when} el <span className="font-bold text-[#412a56]">{planDateLabel(reminder.dueDate)}</span> por{' '}
          <span className="font-bold text-[#412a56]">${reminder.planPrice.toFixed(2)}</span>.
        </p>
        <p className="text-xs leading-relaxed text-[#1d1822]/70">
          Si ya hiciste el pago, el personal lo confirma y este aviso desaparece.
        </p>
        <button
          type="button"
          autoFocus
          onClick={() => {
            markSeen(plan.id, today);
            setOpen(false);
          }}
          className="w-full min-h-[42px] rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer"
        >
          Entendido
        </button>
      </div>
    </div>
  );
};
