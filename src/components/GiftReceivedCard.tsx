import React, { useMemo, useState } from 'react';
import { Gift, PartyPopper, ArrowRight } from 'lucide-react';
import type { GiftCardRecord, SiteConfig } from '../lib/types';

// Punto 43 del Word: cuando un paciente regala una Gift Card, el beneficiario ve
// "TIENES UN REGALO" con el diseno de la tarjeta y un icono de regalo dorado.
// Si pasa un mes sin usarla, ve "TU GIFT CARD HA CADUCADO" y puede pedir su VESO Wallet.

interface GiftReceivedCardProps {
  cards: GiftCardRecord[];
  config?: SiteConfig | null;
  onGoToWallet: () => void;
}

const DISMISS_KEY = 'veso_gift_dismissed';

export const GiftReceivedCard: React.FC<GiftReceivedCardProps> = ({ cards, config, onGoToWallet }) => {
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(DISMISS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const gift = useMemo(() => {
    const gifts = (cards || []).filter((c) => c.cardType === 'regalo_temporal' && !c.deletedAt);
    if (gifts.length === 0) return null;
    const now = Date.now();
    const isExpired = (c: GiftCardRecord) =>
      c.status === 'vencida' || (Boolean(c.expiresAt) && new Date(String(c.expiresAt)).getTime() < now);
    // Primero un regalo vigente; si no hay, el ultimo vencido (para avisar de la caducidad).
    const active = gifts.find((c) => !isExpired(c) && c.status === 'activa');
    if (active) return { card: active, expired: false };
    const expired = gifts
      .filter((c) => isExpired(c))
      .sort((a, b) => String(b.expiresAt || '').localeCompare(String(a.expiresAt || '')))[0];
    return expired ? { card: expired, expired: true } : null;
  }, [cards]);

  if (!gift) return null;
  if (dismissed.includes(gift.card.id)) return null;

  const dismiss = () => {
    const next = [...dismissed, gift.card.id].slice(-20);
    setDismissed(next);
    try {
      window.localStorage.setItem(DISMISS_KEY, JSON.stringify(next));
    } catch {
      // sin localStorage: solo se oculta en esta vista
    }
  };

  const design = gift.card.imageUrl || config?.giftCardImageUrl || '';
  const sender = gift.card.giftFromName || '';
  const message = gift.card.giftMessage || '';

  return (
    <div className="relative overflow-hidden rounded-3xl border border-[#e6dccb] bg-white p-5">
      <button
        type="button"
        onClick={dismiss}
        className="absolute right-3 top-3 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#1d1822]/50 cursor-pointer"
        aria-label="Ocultar aviso de regalo"
      >
        Ocultar
      </button>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#f6e7c4]">
          <Gift className="h-6 w-6 text-[#c99a2e]" strokeWidth={2.2} />
        </div>
        <div className="min-w-0 flex-1">
          {gift.expired ? (
            <>
              <h3 className="flex items-center gap-2 text-base font-bold text-[#3e2b56]">
                <PartyPopper className="h-4 w-4 text-[#e290a5]" />
                TU GIFT CARD HA CADUCADO
              </h3>
              <p className="mt-1 text-sm text-[#1d1822]/80">
                El regalo {sender ? `de ${sender} ` : ''}no se usó en el mes de vigencia. Solicita tu VESO Wallet y
                puedes volver a recibir un regalo.
              </p>
            </>
          ) : (
            <>
              <h3 className="flex items-center gap-2 text-base font-bold text-[#3e2b56]">
                <PartyPopper className="h-4 w-4 text-[#e290a5]" />
                ¡TIENES UN REGALO!
              </h3>
              <p className="mt-1 text-sm text-[#1d1822]/80">
                {sender ? `${sender} te regaló una Gift Card de VESO` : 'Te regalaron una Gift Card de VESO'}
                {gift.card.expiresAt
                  ? ` · vence el ${new Date(String(gift.card.expiresAt)).toLocaleDateString('es-EC')}`
                  : ''}
              </p>
              {message && (
                <p className="mt-2 rounded-xl bg-[#f4efe6] px-3 py-2 text-sm italic text-[#3e2b56]">"{message}"</p>
              )}
              <p className="mt-2 text-xs font-semibold text-[#3e2b56] tabular-nums">
                Saldo: ${Number(gift.card.balanceUsd || 0).toFixed(2)} · Puntos: {gift.card.points}
              </p>
            </>
          )}
        </div>
        {design && (
          <img
            src={design}
            alt="Diseño de la Gift Card"
            className="h-20 w-32 shrink-0 rounded-xl object-cover"
            referrerPolicy="no-referrer"
          />
        )}
      </div>
      <button
        type="button"
        onClick={onGoToWallet}
        className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#3e2b56] px-5 text-sm font-semibold text-white cursor-pointer"
      >
        {gift.card.giftCreditAppliedAt
          ? 'Saldo acreditado en tu VESO Wallet'
          : gift.expired
            ? 'Solicitar mi VESO Wallet'
            : 'Usar mi regalo'}
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
};

export default GiftReceivedCard;
