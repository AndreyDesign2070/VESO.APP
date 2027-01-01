import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bell, MessageCircle } from 'lucide-react';
import {
  planDateLabel,
  planPaymentReminder,
  planSuspendedByPayment,
  planTodayISO,
  type PlanRecord,
} from '../lib/vesoPlans';

/**
 * Punto 31: avisos de pago del plan del paciente.
 * Se calcula al abrir la app (sin proceso programado y sin escribir nada en la base):
 *  - cuando el proximo pago cae a 3 dias, a 1 dia o hoy, sale el recordatorio;
 *  - cuando ya pasaron los 3 dias de gracia sin pago confirmado, sale el aviso de
 *    "Servicios suspendidos por pago".
 * El aviso vuelve a salir cada vez que el paciente entra a la app hasta que el pago
 * quede confirmado por el personal.
 */

interface PlanPaymentReminderModalProps {
  plan: PlanRecord | null;
  whatsapp?: string;
  onGoToPlan?: () => void;
}

function buildWhatsappUrl(phone: string | undefined, text: string): string {
  const clean = String(phone || '').replace(/[^0-9]/g, '');
  if (!clean) return '';
  return `https://wa.me/${clean}?text=${encodeURIComponent(text)}`;
}

export const PlanPaymentReminderModal: React.FC<PlanPaymentReminderModalProps> = ({
  plan,
  whatsapp,
  onGoToPlan,
}) => {
  const today = planTodayISO();
  const reminder = useMemo(() => (plan ? planPaymentReminder(plan, today) : null), [plan, today]);
  const suspended = useMemo(() => planSuspendedByPayment(plan, today), [plan, today]);
  // Se cierra solo por esta apertura de la app; al volver a entrar aparece otra vez.
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setDismissed(false);
  }, [plan?.id, plan?.nextPaymentDate, reminder?.kind, suspended]);

  if (!plan || dismissed) return null;
  if (!reminder && !suspended) return null;

  const planName = plan.planName || 'plan VESO';
  const price = Math.max(0, Number(plan.planPrice) || 0).toFixed(2);
  const dueLabel = planDateLabel(plan.nextPaymentDate);

  const title = suspended
    ? 'Servicios suspendidos por pago'
    : reminder?.kind === 'hoy'
      ? `Hoy vence tu ${planName}`
      : reminder?.kind === 'manana'
        ? `Mañana vence tu ${planName}`
        : `Tu ${planName} se renueva en 3 días`;

  const message = suspended
    ? `Pasaron los 3 días de gracia del pago de ${dueLabel} por $${price} y no vimos tu pago confirmado. Envía tu comprobante para reactivar tus servicios.`
    : reminder?.kind === 'hoy'
      ? `Tu pago es hoy (${dueLabel}) por $${price}. Envía tu comprobante para que el personal lo confirme.`
      : reminder?.kind === 'manana'
        ? `Tu pago es mañana (${dueLabel}) por $${price}. Puedes adelantarlo con una transferencia y enviar el comprobante.`
        : `Tu pago es el ${dueLabel} por $${price}. Puedes adelantarlo con una transferencia y enviar el comprobante.`;

  const waUrl = buildWhatsappUrl(
    whatsapp,
    suspended
      ? `Hola VESO Integral, quiero regularizar el pago de mi ${planName} (${dueLabel} · $${price}). Adjunto mi comprobante.`
      : `Hola VESO Integral, envío el comprobante del pago de mi ${planName} (${dueLabel} · $${price}).`
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plan-reminder-title"
    >
      <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
              suspended ? 'bg-[#fdecef] text-[#c0243f]' : 'bg-[#fff0f3] text-[#412a56]'
            }`}
          >
            {suspended ? <AlertTriangle className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
          </span>
          <h4
            id="plan-reminder-title"
            className={`text-base font-bold ${suspended ? 'text-[#c0243f]' : 'text-[#412a56]'}`}
          >
            {title}
          </h4>
        </div>
        <p className="text-sm leading-relaxed text-[#1d1822]/85">{message}</p>
        {!suspended && (
          <p className="text-xs leading-relaxed text-[#1d1822]/70">
            Si ya hiciste el pago, el personal lo confirma y este aviso desaparece.
          </p>
        )}
        <div className="space-y-2">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#ffb5c0] text-xs font-bold text-[#412a56]"
            >
              <MessageCircle className="h-4 w-4" />
              Enviar comprobante por WhatsApp
            </a>
          )}
          {onGoToPlan && (
            <button
              type="button"
              onClick={() => {
                setDismissed(true);
                onGoToPlan();
              }}
              className="w-full min-h-[42px] rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer"
            >
              Ver mi plan y cómo pagar
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="w-full min-h-[38px] rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
