import React from 'react';
import { MessageCircle } from 'lucide-react';

interface PaymentProofNoticeProps {
  /** WhatsApp de VESO (config.contactWhatsapp). */
  whatsapp?: string;
  /** Texto que se abre en WhatsApp; si no se pasa, va uno genérico. */
  waText?: string;
}

function buildWaUrl(phoneRaw: string | undefined, text: string): string {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  let target = digits;
  if (target.length === 10 && target.startsWith('0')) {
    target = `593${target.slice(1)}`;
  }
  const encoded = encodeURIComponent(text);
  return target ? `https://wa.me/${target}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/**
 * Punto 18 del Word: al terminar una reserva o solicitud que el personal debe
 * confirmar, el paciente ve el aviso de enviar su comprobante de pago por
 * WhatsApp con el botón de VESO en la misma ventana.
 */
export const PaymentProofNotice: React.FC<PaymentProofNoticeProps> = ({ whatsapp, waText }) => {
  const text =
    waText || 'Hola VESO Integral, envío mi comprobante de pago para que confirmen mi solicitud.';
  return (
    <div className="space-y-2.5 rounded-2xl border border-[#e290a5] bg-[#fff0f3] p-3.5">
      <p className="flex items-start gap-2 text-xs font-bold leading-snug text-[#412a56]">
        <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#e290a5]" />
        Enviar su comprobante de pago al WhatsApp de VESO para que el personal confirme su
        solicitud.
      </p>
      <a
        href={buildWaUrl(whatsapp, text)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-bold text-white"
      >
        <MessageCircle className="h-4 w-4 text-[#ffb5c0]" />
        Enviar comprobante por WhatsApp
      </a>
    </div>
  );
};

export default PaymentProofNotice;
