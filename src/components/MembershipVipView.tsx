import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Gift,
  Award,
  Search,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Ban,
  RefreshCw,
  Share2,
  X,
  Check,
  Clock,
  Copy,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
} from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { QrCanvas } from './QrCanvas';
import { PasswordInput } from './PasswordInput';
import type {
  CollaboratorPartner,
  GiftCardRecord,
  GiftCardRequest,
  PublicUser,
  SiteConfig,
} from '../lib/types';

interface MembershipVipViewProps {
  config: SiteConfig;
  user: PublicUser | null;
  allUsers?: PublicUser[];
  collaborators: CollaboratorPartner[];
  giftCards: GiftCardRecord[];
  selectedPartner: CollaboratorPartner | null;
  onSelectPartner: (p: CollaboratorPartner | null) => void;
  onRequireLogin: () => void;
  onRefreshData: () => void;
}

export const MembershipVipView: React.FC<MembershipVipViewProps> = ({
  config,
  user,
  allUsers = [],
  collaborators,
  giftCards,
  selectedPartner,
  onSelectPartner,
  onRequireLogin,
  onRefreshData,
}) => {
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Solicitudes formales de Gift Card VESO
  const [requests, setRequests] = useState<GiftCardRequest[]>([]);
  const [isFirstTime, setIsFirstTime] = useState(true);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqFullName, setReqFullName] = useState(user?.fullName || '');
  const [reqNationalId, setReqNationalId] = useState('');
  const [reqAmountUsd, setReqAmountUsd] = useState<string>('');
  const [reqBank, setReqBank] = useState('');
  const [reqReceipt, setReqReceipt] = useState('');
  const [reqConfirmPassword, setReqConfirmPassword] = useState('');

  // Regalo temporal de 3 días (mismo sistema de puntos que VIP)
  const [giftQuery, setGiftQuery] = useState('');
  const [giftResults, setGiftResults] = useState<Array<{ id: string; username: string; fullName: string }>>([]);
  const [giftSearching, setGiftSearching] = useState(false);
  const [giftSearchDone, setGiftSearchDone] = useState(false);
  const [giftSearchError, setGiftSearchError] = useState<string | null>(null);
  const [giftTargetId, setGiftTargetId] = useState('');
  const [giftNote, setGiftNote] = useState('Te comparto un regalo especial de VESO Integral.');
  const [giftBank, setGiftBank] = useState('');
  const [giftReceipt, setGiftReceipt] = useState('');
  const [giftBalance, setGiftBalance] = useState<string>('');
  const [giftPoints, setGiftPoints] = useState<string>('');
  const [expandedTxCards, setExpandedTxCards] = useState<Record<string, boolean>>({});

  // Lista compacta filtrable de Gift Cards para Gerente / Admin / SuperAdmin
  const [cardSearch, setCardSearch] = useState('');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [cardStatusFilter, setCardStatusFilter] = useState<'todas' | 'activa' | 'desactivada' | 'vencida' | 'anulada'>('todas');

  // Panel admin/gerente emisión y recarga
  const [issueAmount, setIssueAmount] = useState(0);
  const [issuePoints, setIssuePoints] = useState(0);
  const [mutateAmount, setMutateAmount] = useState<Record<string, number>>({});
  const [mutatePoints, setMutatePoints] = useState<Record<string, number>>({});
  const [giftStartDate, setGiftStartDate] = useState<string>(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  });

  const isManager = Boolean(user && ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role));
  const isPatient = user?.role === 'paciente';
  const myVipCard = isPatient
    ? giftCards.find((g) => g.ownerUserId === user?.id && g.cardType === 'vip' && !g.deletedAt)
    : undefined;

  // Lista de bancos combinada: bancos agregados en Configuración → Pagos + bancos de cuentas registradas
  const bankOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (raw?: string) => {
      const name = String(raw || '').trim();
      if (!name) return;
      const key = name.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(name);
    };
    for (const b of config.banks || []) add(b);
    for (const acc of config.paymentAccounts || []) add(acc.bankName);
    return list;
  }, [config.banks, config.paymentAccounts]);

  // Mapa rápido de usuario por ID para buscar/mostrar cédula en la lista de Gift Cards
  const userById = useMemo(() => {
    const map = new Map<string, PublicUser>();
    for (const u of allUsers) map.set(u.id, u);
    return map;
  }, [allUsers]);

  const filteredManagerCards = useMemo(() => {
    if (!isManager) return [];
    const q = cardSearch.trim().toLowerCase();
    return giftCards.filter((card) => {
      if (cardStatusFilter !== 'todas' && card.status !== cardStatusFilter) return false;
      if (!q) return true;
      const owner = userById.get(card.ownerUserId);
      const cedula = (owner?.nationalId || owner?.formResponses?.cedula || '').toLowerCase();
      return (
        card.ownerName.toLowerCase().includes(q) ||
        card.code.toLowerCase().includes(q) ||
        cedula.includes(q) ||
        (owner?.username || '').toLowerCase().includes(q)
      );
    });
  }, [isManager, cardSearch, cardStatusFilter, giftCards, userById]);

  const managerSummary = useMemo(() => {
    const activeCards = giftCards.filter((g) => g.status === 'activa');
    const totalBalance = activeCards.reduce((sum, g) => sum + Number(g.balanceUsd || 0), 0);
    return {
      activeCount: activeCards.length,
      totalBalance,
    };
  }, [giftCards]);

  const selectedManagerCard = useMemo(() => {
    if (!isManager || !selectedCardId) return null;
    return giftCards.find((c) => c.id === selectedCardId) || null;
  }, [isManager, selectedCardId, giftCards]);

  // Movimientos de regalos temporales del paciente (enviados y recibidos)
  const myGiftMovements = useMemo(() => {
    if (!isPatient || !user) return [];
    return giftCards
      .filter((g) => g.cardType === 'regalo_temporal' && (g.ownerUserId === user.id || g.issuedByUserId === user.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [isPatient, user, giftCards]);

  const loadRequests = useCallback(async () => {
    if (!user || user.role === 'colaborador') {
      setRequests([]);
      return;
    }
    try {
      const res = await apiRequest<{ items: GiftCardRequest[]; isFirstTime: boolean }>(
        '/api/gift-card-requests',
        { useETag: false }
      );
      setRequests(res.items || []);
      setIsFirstTime(Boolean(res.isFirstTime));
    } catch {
      setRequests([]);
    }
  }, [user]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests, giftCards]);

  useEffect(() => {
    if (user?.fullName && !reqFullName) {
      setReqFullName(user.fullName);
    }
  }, [user?.fullName, reqFullName]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setCopiedCode(null);
    }
  };

  const openRequestModal = () => {
    if (!user) return onRequireLogin();
    if (!isPatient) return;
    setReqFullName(user.fullName);
    setReqNationalId(user.nationalId || user.formResponses?.cedula || '');
    setReqAmountUsd('');
    setReqBank(bankOptions[0] || '');
    setReqReceipt('');
    setReqConfirmPassword('');
    setFeedback(null);
    setShowRequestModal(true);
  };

  const handleSubmitGiftCardRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isPatient || busy) return;
    const numericAmount = Number(reqAmountUsd);
    if (!reqFullName.trim() || reqNationalId.trim().length < 5 || !Number.isFinite(numericAmount) || numericAmount < 1) {
      setFeedback({ ok: false, text: 'Ingresa tu nombre completo, cédula válida y el valor en USD (mínimo $1).' });
      return;
    }
    if (!reqConfirmPassword) {
      setFeedback({ ok: false, text: 'Confirma tu contraseña para enviar la solicitud.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const requestType = myVipCard ? 'recarga' : 'nueva';
      const composed = [reqBank ? `Banco: ${reqBank}` : '', reqReceipt.trim() ? `Comprobante: ${reqReceipt.trim()}` : '']
        .filter(Boolean)
        .join(' · ');
      await apiRequest('/api/gift-card-requests', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          fullName: reqFullName.trim(),
          nationalId: reqNationalId.trim(),
          amountUsd: numericAmount,
          confirmPassword: reqConfirmPassword,
          requestType,
          giftCardId: myVipCard?.id,
          paymentBank: reqBank.trim(),
          paymentReceipt: reqReceipt.trim(),
          paymentNote: composed,
        }),
      });
      setShowRequestModal(false);
      setReqAmountUsd('');
      setReqBank('');
      setReqReceipt('');
      setReqConfirmPassword('');
      await loadRequests();
      onRefreshData();
      setFeedback({
        ok: true,
        text: myVipCard
          ? 'Solicitud de recarga enviada. Gerencia acreditará el saldo a tu Gift Card una vez verificado el pago.'
          : isFirstTime
            ? 'Solicitud de Gift Card VESO enviada. Gerencia y administración la revisarán (+25 puntos de regalo al aprobarse por primera vez).'
            : 'Solicitud de Gift Card VESO enviada correctamente.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveRequest = async (requestId: string, action: 'aprobar' | 'rechazar') => {
    if (!isManager || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gift-card-requests/${requestId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      clearETagCache('/api/gift-cards');
      await loadRequests();
      onRefreshData();
      setFeedback({
        ok: true,
        text:
          action === 'aprobar'
            ? 'Solicitud aprobada: Gift Card VESO emitida y puntos acreditados al paciente.'
            : 'Solicitud rechazada y paciente notificado.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo procesar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSearchUsers = async () => {
    if (!user) return onRequireLogin();
    const q = giftQuery.trim();
    if (q.length < 2) {
      setGiftResults([]);
      setGiftSearchDone(false);
      return;
    }
    setGiftSearching(true);
    setGiftSearchError(null);
    try {
      const res = await apiRequest<{ data: Array<{ id: string; username: string; fullName: string }> }>(
        `/api/patient-search?q=${encodeURIComponent(q)}`,
        { useETag: false }
      );
      setGiftResults(res.data || []);
    } catch (err) {
      setGiftResults([]);
      setGiftSearchError(err instanceof Error ? err.message : 'No se pudo buscar. Intenta otra vez.');
    } finally {
      setGiftSearching(false);
      setGiftSearchDone(true);
    }
  };

  // Búsqueda mientras se escribe (con pausa corta para no disparar en cada tecla)
  useEffect(() => {
    const q = giftQuery.trim();
    if (q.length < 2) {
      setGiftResults([]);
      setGiftSearchDone(false);
      setGiftSearchError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSearchUsers();
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftQuery]);

  const handleSendTempGift = async () => {
    if (!user) return onRequireLogin();
    if (!giftTargetId || busy) return;
    const amount = Number(giftBalance) || 0;
    if (!isManager && amount <= 0) {
      setFeedback({ ok: false, text: 'Ingresa el valor en USD previamente cancelado para regalar la Gift Card.' });
      return;
    }
    if (amount > 50) {
      setFeedback({ ok: false, text: 'El valor máximo para regalar una Gift Card temporal es $50 USD.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const paymentParts = [
        giftBank.trim() ? `Banco: ${giftBank.trim()}` : '',
        giftReceipt.trim() ? `Comprobante: ${giftReceipt.trim()}` : '',
      ].filter(Boolean);
      const rawNote = giftNote.trim();
      await apiRequest('/api/gift-cards', {
        method: 'POST',
        body: JSON.stringify({
          ownerUserId: giftTargetId,
          cardType: 'regalo_temporal',
          balanceUsd: amount,
          points: isManager ? Math.max(0, issuePoints) : Math.max(0, Number(giftPoints) || 0),
          startDate: giftStartDate || undefined,
          note: `${rawNote}${paymentParts.length ? ` · ${paymentParts.join(' · ')}` : ''}`,
        }),
      });
      setGiftTargetId('');
      setGiftQuery('');
      setGiftResults([]);
      setGiftBalance('');
      setGiftPoints('');
      setGiftBank('');
      setGiftReceipt('');
      setGiftNote('');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({ ok: true, text: `Gift Card temporal enviada de parte de ${user.fullName} (válida por 3 días).` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar el regalo.' });
    } finally {
      setBusy(false);
    }
  };

  const handleIssueVipCard = async () => {
    if (!isManager || !giftTargetId || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/gift-cards', {
        method: 'POST',
        body: JSON.stringify({
          ownerUserId: giftTargetId,
          cardType: 'vip',
          balanceUsd: issueAmount,
          points: issuePoints,
          note: 'Membresía VIP VESO',
        }),
      });
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({ ok: true, text: 'Gift Card VIP emitida y activada correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo emitir la tarjeta.' });
    } finally {
      setBusy(false);
    }
  };

  const handleMutateCard = async (
    cardId: string,
    action: 'recarga' | 'consumo' | 'puntos' | 'estado',
    extra: { amountUsd?: number; pointsDelta?: number; status?: 'activa' | 'desactivada' | 'anulada'; note?: string }
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gift-cards/${cardId}/mutate`, {
        method: 'POST',
        body: JSON.stringify({ action, ...extra }),
      });
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({ ok: true, text: 'Gift Card actualizada correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar la tarjeta.' });
    } finally {
      setBusy(false);
    }
  };

  const renderGiftCardDetail = (card: GiftCardRecord) => {
    const owner = userById.get(card.ownerUserId);
    const cedula = owner?.nationalId || owner?.formResponses?.cedula || '';
    const cardImage = card.imageUrl || config.giftCardImageUrl;

    return (
      <div key={card.id} className="overflow-hidden rounded-3xl border border-[#ffb5c0] bg-white shadow-sm veso-bento-card">
        {/* Imagen superior de la Gift Card */}
        <div className="relative overflow-hidden bg-[#412a56] p-5 text-white veso-mesh-card">
          {cardImage && (
            <>
              <img
                src={cardImage}
                alt="Gift Card VESO"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover veso-parallax-bg"
                referrerPolicy="no-referrer"
              />
              <div className="pointer-events-none absolute inset-0 bg-[#412a56]/62" />
            </>
          )}
          <div className="relative flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#ffb5c0]">
                {card.cardType === 'regalo_temporal' ? 'GIFT CARD TEMPORAL (3 DÍAS)' : 'GIFT CARD VESO'}
              </p>
              <h4 className="mt-1 text-lg font-bold">{card.ownerName}</h4>
              {cedula && <p className="text-[11px] text-white/80">CI: {cedula}</p>}
            </div>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                card.status === 'activa' ? 'bg-[#ffb5c0] text-[#412a56]' : 'bg-white/20 text-white'
              }`}
            >
              {card.status === 'vencida' ? 'Gift Card Vencida' : card.status}
            </span>
          </div>

          <div className="relative mt-4 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div>
                <p className="text-xs text-white/75">Saldo disponible</p>
                <p className="text-2xl font-bold tabular-nums">${card.balanceUsd.toFixed(2)}</p>
              </div>
              <p className="text-xs font-semibold text-[#ffb5c0] tabular-nums">
                {card.points} puntos acumulados
              </p>
              {card.expiresAt && (
                <p className="text-[11px] text-white/75">
                  Vence: {new Date(card.expiresAt).toLocaleDateString('es-EC')}
                </p>
              )}
            </div>
            {card.status !== 'vencida' && <QrCanvas value={card.code} size={96} />}
          </div>
        </div>

        {/* Código VESO-XXX-XXX destacado DIRECTAMENTE debajo de la imagen */}
        <div className="flex items-center justify-between gap-2 border-b border-[#ffb5c0]/60 bg-[#fff0f3] px-5 py-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#412a56]/70">
              Código de lectura manual
            </p>
            <p className="font-mono text-lg font-bold tracking-widest text-[#412a56] tabular-nums">
              {card.code}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopyCode(card.code)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3.5 text-xs font-bold text-white cursor-pointer"
          >
            {copiedCode === card.code ? <Check className="h-3.5 w-3.5 text-[#ffb5c0]" /> : <Copy className="h-3.5 w-3.5 text-[#ffb5c0]" />}
            {copiedCode === card.code ? 'Copiado' : 'Copiar'}
          </button>
        </div>

        <div className="p-4">
          {card.status === 'vencida' && (
            <div className="mb-3 rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 py-2 text-center text-xs font-bold text-[#412a56]">
              Gift Card Vencida
            </div>
          )}

          {isManager && (
            <div className="mb-3 space-y-2.5 border-b border-[#e5dce9] pb-3">
              <div className="flex flex-wrap gap-2">
                <input
                  type="number"
                  min={1}
                  placeholder="$ USD"
                  value={mutateAmount[card.id] ?? 0}
                  onChange={(e) => setMutateAmount((p) => ({ ...p, [card.id]: Number(e.target.value) || 0 }))}
                  className="w-24 min-h-[38px] rounded-xl border border-[#e5dce9] px-2.5 text-xs tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'recarga', { amountUsd: mutateAmount[card.id] ?? 0 })}
                  className="min-h-[38px] rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  + Recargar
                </button>
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'consumo', { amountUsd: mutateAmount[card.id] ?? 0 })}
                  className="min-h-[38px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  − Descontar
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="number"
                  placeholder="Pts"
                  value={mutatePoints[card.id] ?? 0}
                  onChange={(e) => setMutatePoints((p) => ({ ...p, [card.id]: Number(e.target.value) || 0 }))}
                  className="w-24 min-h-[38px] rounded-xl border border-[#e5dce9] px-2.5 text-xs tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'puntos', { pointsDelta: Math.abs(mutatePoints[card.id] ?? 0) })}
                  className="min-h-[38px] rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  + Puntos
                </button>
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'puntos', { pointsDelta: -Math.abs(mutatePoints[card.id] ?? 0) })}
                  className="min-h-[38px] rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  − Puntos
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleMutateCard(card.id, 'estado', {
                      status: card.status === 'activa' ? 'desactivada' : 'activa',
                    })
                  }
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {card.status === 'activa' ? 'Desactivar' : 'Activar'}
                </button>
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'estado', { status: 'anulada' })}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#1d1822] px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Anular
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              setExpandedTxCards((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
            }
            aria-expanded={Boolean(expandedTxCards[card.id])}
            className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-[#412a56] transition-colors hover:bg-[#fff0f3] cursor-pointer"
          >
            <span>Movimientos recientes ({card.transactions.length})</span>
            {expandedTxCards[card.id] ? (
              <ChevronUp className="h-4 w-4 text-[#412a56]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#412a56]" />
            )}
          </button>
          {expandedTxCards[card.id] && (
            <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto px-2 text-xs text-[#1d1822]/75">
              {card.transactions.length === 0 ? (
                <p className="py-1 text-[#1d1822]/55">Sin movimientos registrados.</p>
              ) : (
                card.transactions.slice(0, 10).map((tx) => (
                  <div key={tx.id} className="flex justify-between gap-2">
                    <span className="truncate">{tx.note}</span>
                    <span className="shrink-0 font-semibold text-[#412a56] tabular-nums">
                      {tx.amountUsd !== 0 ? `${tx.amountUsd > 0 ? '+' : ''}$${tx.amountUsd.toFixed(2)}` : ''}
                      {tx.pointsDelta !== 0 ? ` ${tx.pointsDelta > 0 ? '+' : ''}${tx.pointsDelta} pts` : ''}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const pendingRequests = requests.filter((r) => r.status === 'pendiente');
  const scannerBaseUrl = `${window.location.origin}/escaner`;

  return (
    <div className="space-y-6 veso-fade-in">
      {/* Encabezado principal */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">
            {isManager ? 'Administración de Gift Cards VESO' : 'Gift Card VESO y Membresía VIP'}
          </h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            {isManager
              ? `Panel exclusivo para Empleado, Gerente y Administración: aprueba solicitudes, emite tarjetas, recarga/descuenta saldo, ajusta puntos y suspende o anula Gift Cards.${config.vipMonthlyPrice > 0 ? ` Valor mensual VIP: $${config.vipMonthlyPrice} USD.` : ''}`
              : 'La Gift Card VESO es exclusiva de nuestra clínica e independiente de los colaboradores aliados.'}
          </p>
        </div>
        {isManager && (
          <span className="inline-flex items-center rounded-xl bg-[#ffb5c0] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#412a56]">
            Modo administración
          </span>
        )}
      </div>

      {isManager && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
          <div className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 veso-bento-card">
            <p className="text-[11px] font-bold text-[#412a56]/75">Solicitudes pendientes</p>
            <p className="mt-1 text-2xl font-bold text-[#412a56] tabular-nums">{pendingRequests.length}</p>
          </div>
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 veso-bento-card">
            <p className="text-[11px] font-bold text-[#412a56]/75">Gift Cards activas</p>
            <p className="mt-1 text-2xl font-bold text-[#412a56] tabular-nums">{managerSummary.activeCount}</p>
          </div>
          <div className="col-span-2 rounded-3xl bg-[#412a56] p-4 text-white sm:col-span-1 veso-mesh-card veso-bento-card">
            <p className="text-[11px] font-bold text-[#ffb5c0]">Saldo activo total</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">${managerSummary.totalBalance.toFixed(2)}</p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#ffb5c0]" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#412a56]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Planes VIP (AURA / DERMALUX / ELIXIR) */}
      {(config.vipTiers || []).length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {(config.vipTiers || []).map((tier, idx) => (
            <div
              key={tier.id}
              className={`rounded-3xl border p-4 veso-bento-card ${
                idx === 2
                  ? 'border-[#412a56] bg-[#412a56] text-white veso-mesh-card'
                  : 'border-[#ffb5c0] bg-[#fff0f3] text-[#412a56]'
              }`}
            >
              <p className={`text-[11px] font-bold uppercase tracking-wider ${idx === 2 ? 'text-[#ffb5c0]' : 'text-[#412a56]/70'}`}>
                Plan VIP
              </p>
              <h3 className="mt-0.5 text-lg font-bold">{tier.name}</h3>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                ${Number(tier.monthlyPrice || 0).toFixed(2)}{' '}
                <span className={`text-xs font-medium ${idx === 2 ? 'text-white/75' : 'text-[#412a56]/70'}`}>/ mes</span>
              </p>
              {tier.description && (
                <p className={`mt-1.5 text-xs ${idx === 2 ? 'text-white/80' : 'text-[#1d1822]/75'}`}>
                  {tier.description}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Sección exclusiva Gift Card VESO para pacientes */}
      {isPatient && (
        <div className="overflow-hidden rounded-3xl bg-[#412a56] p-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <p className="text-xs font-bold uppercase tracking-wider text-[#ffb5c0]">Gift Card oficial VESO</p>
              <h3 className="mt-1 text-xl font-bold">
                {myVipCard ? 'Recarga tu Gift Card VIP' : 'Solicita tu Gift Card digital'}
              </h3>
              <p className="mt-1.5 text-sm text-white/85">
                {myVipCard
                  ? `Tu cuenta ya tiene la Gift Card ${myVipCard.code} (1 tarjeta VIP por cuenta). Solicita una recarga cuando lo necesites.`
                  : 'Recargable con código QR para tus tratamientos en VESO Dermatología Integral. Solo 1 Gift Card VIP por cuenta.'}
              </p>
              {!myVipCard && isFirstTime && (
                <div className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#ffb5c0]/20 px-3.5 py-2 text-xs font-bold text-[#ffb5c0]">
                  <Award className="h-4 w-4 shrink-0" />
                  +25 puntos de regalo por ser tu primera vez
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={openRequestModal}
              disabled={busy}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-5 text-sm font-bold text-[#412a56] hover:bg-[#e290a5] cursor-pointer"
            >
              <CreditCard className="h-4 w-4" />
              {myVipCard ? 'Recargar Gift Card' : 'Pedir Gift Card'}
            </button>
          </div>
        </div>
      )}

      {/* Solicitudes pendientes para Gerente / Admin / SuperAdmin */}
      {isManager && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
              <Clock className="h-5 w-5 text-[#e290a5]" />
              Solicitudes de Gift Card VESO ({pendingRequests.length} pendientes)
            </h3>
          </div>
          {requests.length === 0 ? (
            <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-sm text-[#1d1822]/65">
              No hay solicitudes registradas por el momento.
            </p>
          ) : (
            <div className="divide-y divide-[#e5dce9]">
              {requests.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-[#412a56]">{r.fullName}</p>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          r.requestType === 'recarga'
                            ? 'bg-[#ffb5c0] text-[#412a56]'
                            : 'bg-[#412a56] text-white'
                        }`}
                      >
                        {r.requestType === 'recarga' ? 'RECARGA' : 'PEDIDO'}
                      </span>
                      <span className="text-xs text-[#1d1822]/65">@{r.requesterUsername} · CI {r.nationalId}</span>
                      {r.isFirstTime && r.bonusPoints > 0 && (
                        <span className="rounded-lg bg-[#fff0f3] px-2 py-0.5 text-[11px] font-bold text-[#412a56] border border-[#e290a5]">
                          +{r.bonusPoints} pts primera vez
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs font-semibold text-[#412a56] tabular-nums">
                      Valor solicitado: ${r.amountUsd.toFixed(2)} USD
                      {r.paymentNote ? ` · ${r.paymentNote}` : ''} · {new Date(r.createdAt).toLocaleString('es-EC')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === 'pendiente' ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleResolveRequest(r.id, 'aprobar')}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#412a56] px-3.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5 text-[#ffb5c0]" />
                          Confirmar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleResolveRequest(r.id, 'rechazar')}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#e5dce9] bg-white px-3.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          Rechazar
                        </button>
                      </>
                    ) : (
                      <span
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold capitalize ${
                          r.status === 'aprobada'
                            ? 'bg-[#412a56] text-white'
                            : 'bg-[#fff0f3] text-[#412a56] border border-[#e290a5]'
                        }`}
                      >
                        {r.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Historial de solicitudes propias y regalos para el paciente (con etiquetas PEDIDO / RECARGA / REGALO) */}
      {isPatient && (requests.length > 0 || myGiftMovements.length > 0) && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
          <h3 className="text-base font-bold text-[#412a56]">Mis solicitudes y movimientos de Gift Card</h3>
          <div className="divide-y divide-[#e5dce9]">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        r.requestType === 'recarga'
                          ? 'bg-[#ffb5c0] text-[#412a56]'
                          : 'bg-[#412a56] text-white'
                      }`}
                    >
                      {r.requestType === 'recarga' ? 'RECARGA' : 'PEDIDO'}
                    </span>
                    <p className="font-bold text-[#412a56] tabular-nums">
                      ${r.amountUsd.toFixed(2)} USD · CI {r.nationalId}
                    </p>
                  </div>
                  <p className="text-xs text-[#1d1822]/65">
                    {new Date(r.createdAt).toLocaleString('es-EC')}
                    {r.paymentNote ? ` · ${r.paymentNote}` : ''}
                    {r.isFirstTime && r.bonusPoints > 0 ? ` · Incluye +${r.bonusPoints} pts de regalo` : ''}
                  </p>
                </div>
                <span
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold capitalize ${
                    r.status === 'aprobada'
                      ? 'bg-[#412a56] text-white'
                      : r.status === 'rechazada'
                        ? 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                        : 'bg-[#ffb5c0] text-[#412a56]'
                  }`}
                >
                  {r.status}
                </span>
              </div>
            ))}

            {myGiftMovements.map((g) => {
              const sentByMe = g.issuedByUserId === user?.id;
              return (
                <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#e290a5] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        REGALO
                      </span>
                      <p className="font-bold text-[#412a56] tabular-nums">
                        ${g.balanceUsd.toFixed(2)} USD · {g.points} pts
                      </p>
                      <span className="font-mono text-xs font-semibold text-[#412a56]/80">{g.code}</span>
                    </div>
                    <p className="text-xs text-[#1d1822]/65">
                      {sentByMe ? `Enviado a ${g.ownerName}` : `Recibido de ${g.issuedByName}`} ·{' '}
                      {new Date(g.createdAt).toLocaleString('es-EC')}
                    </p>
                  </div>
                  <span
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold capitalize ${
                      g.status === 'activa'
                        ? 'bg-[#412a56] text-white'
                        : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                    }`}
                  >
                    {g.status === 'vencida' ? 'Vencida' : g.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Gift Cards Digitales */}
      {user && (
        <div className="space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">
            {isManager ? 'Gift Cards emitidas y control' : 'Mi Gift Card digital'}
          </h3>

          {giftCards.length === 0 ? (
            <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-6 text-center">
              <CreditCard className="mx-auto h-8 w-8 text-[#412a56]" />
              <p className="mt-2 text-sm font-semibold text-[#412a56]">
                {isManager ? 'Aún no se han emitido Gift Cards' : 'Aún no tienes Gift Cards activas'}
              </p>
              <p className="mt-1 text-xs text-[#1d1822]/70">
                {isManager
                  ? 'Aprueba una solicitud pendiente o emite una Gift Card VIP desde el panel inferior.'
                  : 'Usa el botón "Pedir Gift Card" para solicitar tu tarjeta digital con código QR.'}
              </p>
            </div>
          ) : isManager ? (
            <div className="space-y-4">
              {/* Buscador compacto por nombre o cédula + filtros de estado */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#412a56]/60" />
                  <input
                    type="text"
                    value={cardSearch}
                    onChange={(e) => {
                      setCardSearch(e.target.value);
                      if (selectedCardId) setSelectedCardId(null);
                    }}
                    placeholder="Filtrar Gift Cards por nombre, cédula o código VESO-123-45A…"
                    className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white pl-10 pr-4 text-sm focus:border-[#412a56] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { id: 'todas', label: 'Todas' },
                    { id: 'activa', label: 'Activas' },
                    { id: 'desactivada', label: 'Desactivadas' },
                    { id: 'vencida', label: 'Vencidas' },
                    { id: 'anulada', label: 'Anuladas' },
                  ] as const).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setCardStatusFilter(st.id);
                        if (selectedCardId) setSelectedCardId(null);
                      }}
                      className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                        cardStatusFilter === st.id
                          ? 'bg-[#412a56] text-white'
                          : 'border border-[#e5dce9] bg-white text-[#412a56] hover:border-[#ffb5c0]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedManagerCard ? (
                <div className="space-y-3 veso-fade-in">
                  <button
                    type="button"
                    onClick={() => setSelectedCardId(null)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#fff0f3] px-3.5 text-xs font-bold text-[#412a56] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Volver a la lista ({filteredManagerCards.length})
                  </button>
                  <div className="max-w-xl">
                    {renderGiftCardDetail(selectedManagerCard)}
                  </div>
                </div>
              ) : filteredManagerCards.length === 0 ? (
                <p className="rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
                  No se encontraron Gift Cards con ese criterio.
                </p>
              ) : (
                <div className="divide-y divide-[#e5dce9] overflow-hidden rounded-3xl border border-[#e5dce9] bg-white">
                  {filteredManagerCards.map((card) => {
                    const owner = userById.get(card.ownerUserId);
                    const cedula = owner?.nationalId || owner?.formResponses?.cedula || '';
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => setSelectedCardId(card.id)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#fff0f3] cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-bold text-[#412a56]">{card.ownerName}</p>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                card.cardType === 'regalo_temporal'
                                  ? 'bg-[#e290a5] text-white'
                                  : 'bg-[#412a56] text-[#ffb5c0]'
                              }`}
                            >
                              {card.cardType === 'regalo_temporal' ? 'REGALO' : 'VIP'}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                                card.status === 'activa' ? 'bg-[#ffb5c0] text-[#412a56]' : 'bg-[#f6f3f8] text-[#412a56]'
                              }`}
                            >
                              {card.status === 'vencida' ? 'Vencida' : card.status}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-[#1d1822]/70 tabular-nums">
                            {cedula ? `CI ${cedula} · ` : ''}
                            <span className="font-mono font-semibold text-[#412a56]">{card.code}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right tabular-nums">
                            <p className="text-sm font-bold text-[#412a56]">${card.balanceUsd.toFixed(2)}</p>
                            <p className="text-[11px] font-semibold text-[#1d1822]/65">
                              {card.points} pts
                            </p>
                          </div>
                          <ChevronRight className="h-4 w-4 text-[#412a56]/60" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {giftCards.map((card) => renderGiftCardDetail(card))}
            </div>
          )}
        </div>
      )}

      {/* Emitir Gift Card (Admin/Gerente) o Regalar temporal (Paciente) */}
      {(isManager || isPatient) && (
        <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-5">
          <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
            <Gift className="h-5 w-5 text-[#e290a5]" />
            {isManager ? 'Emitir Gift Card VESO o temporal (3 días)' : 'Regalar Gift Card temporal (3 días)'}
          </h3>
          <p className="mt-1 text-xs text-[#1d1822]/75">
            Busca a un usuario registrado en VESO Integral para emitirle o enviarle una Gift Card digital.
          </p>

          <div className="mt-4 flex gap-2">
            <input
              type="text"
              value={giftQuery}
              onChange={(e) => setGiftQuery(e.target.value)}
              placeholder="Buscar por nombre o usuario…"
              className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm"
            />
            <button
              type="button"
              onClick={handleSearchUsers}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white cursor-pointer"
            >
              <Search className="h-4 w-4" />
              Buscar
            </button>
          </div>

          {giftSearching && (
            <p className="mt-2 text-xs font-semibold text-[#412a56]/70">Buscando pacientes…</p>
          )}
          {!giftSearching && giftSearchError && (
            <p className="mt-2 text-xs font-semibold text-[#8a2b26]">{giftSearchError}</p>
          )}
          {!giftSearching && !giftSearchError && giftSearchDone && giftResults.length === 0 && (
            <p className="mt-2 text-xs font-semibold text-[#8a2b26]">
              No encontramos un paciente con ese nombre. Solo se puede regalar a pacientes ya registrados en la app.
            </p>
          )}

          {giftResults.length > 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {giftResults.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setGiftTargetId(u.id)}
                  className={`rounded-xl border p-3 text-left text-sm cursor-pointer ${
                    giftTargetId === u.id ? 'border-[#412a56] bg-[#412a56] text-white' : 'border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  <p className="font-bold">{u.fullName}</p>
                  <p className="text-xs opacity-75">@{u.username}</p>
                </button>
              ))}
            </div>
          )}

          {giftTargetId && (
            <div className="mt-4 space-y-3 rounded-2xl bg-white p-4">
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Dedicatoria o nota</label>
                <input
                  type="text"
                  value={giftNote}
                  onChange={(e) => setGiftNote(e.target.value)}
                  placeholder="Dedicatoria o nota"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold text-[#412a56]">
                    {isManager ? 'Saldo inicial (USD)' : 'Valor a regalar (USD, máx. $50) *'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={isManager ? undefined : 50}
                    step="0.01"
                    value={isManager ? issueAmount : giftBalance}
                    onChange={(e) => {
                      if (isManager) {
                        const v = Number(e.target.value) || 0;
                        setIssueAmount(v);
                        setGiftBalance(String(v));
                      } else {
                        setGiftBalance(e.target.value);
                      }
                    }}
                    placeholder="Máx. 50.00"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#412a56]">Puntos iniciales (VIP o regalo)</label>
                  <input
                    type="number"
                    min={0}
                    value={isManager ? issuePoints : giftPoints}
                    onChange={(e) => {
                      if (isManager) {
                        setIssuePoints(Math.max(0, Number(e.target.value) || 0));
                      } else {
                        setGiftPoints(e.target.value);
                      }
                    }}
                    placeholder="0"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#412a56]">Fecha de inicio (regalo temporal)</label>
                  <input
                    type="date"
                    value={giftStartDate}
                    onChange={(e) => setGiftStartDate(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                  />
                </div>
                <div className="flex flex-col justify-center rounded-xl border border-[#ffb5c0] bg-[#fff0f3] px-3 py-2 text-xs text-[#412a56]">
                  <span className="font-bold">Vence automáticamente (+3 días):</span>
                  <span className="tabular-nums">
                    {(() => {
                      if (!giftStartDate) return '—';
                      const base = new Date(`${giftStartDate}T00:00:00-05:00`);
                      if (Number.isNaN(base.getTime())) return '—';
                      const end = new Date(base.getTime() + 3 * 24 * 60 * 60 * 1000);
                      return `${base.toLocaleDateString('es-EC')} → ${end.toLocaleDateString('es-EC')}`;
                    })()}
                  </span>
                </div>
              </div>

              {!isManager && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-[#412a56]">Banco de transferencia</label>
                    <select
                      value={giftBank}
                      onChange={(e) => setGiftBank(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                    >
                      <option value="">Selecciona un banco…</option>
                      {bankOptions.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#412a56]">N° de comprobante</label>
                    <input
                      type="text"
                      value={giftReceipt}
                      onChange={(e) => setGiftReceipt(e.target.value)}
                      placeholder="Ej: 12345678"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                    />
                  </div>
                </div>
              )}

              <p className="rounded-xl bg-[#fff0f3] px-3 py-2 text-[11px] font-semibold text-[#412a56]">
                Regalo temporal: máximo <strong>$50 USD</strong>, vigencia de <strong>3 días</strong> desde la fecha elegida y <strong>manejo de puntos igual que VIP</strong>. Se enviará automáticamente con el mensaje: <em>&ldquo;De parte de: {user?.fullName}&rdquo;</em>.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendTempGift}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-4 text-sm font-bold text-[#412a56] cursor-pointer"
                >
                  <Gift className="h-4 w-4" />
                  Regalar temporal (3 días)
                </button>
                {isManager && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleIssueVipCard}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white cursor-pointer"
                  >
                    <Plus className="h-4 w-4 text-[#ffb5c0]" />
                    Emitir Gift Card VESO
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Aliados colaboradores VIP (resumen rápido) */}
      {collaborators.length > 0 && (
        <div className="space-y-3 border-t border-[#e5dce9] pt-4">
          <div>
            <h3 className="text-base font-bold text-[#412a56]">Aliados colaboradores VIP</h3>
            <p className="text-xs text-[#1d1822]/70">
              Beneficios adicionales con aliados externos (independientes de la solicitud de Gift Card VESO).
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {collaborators.map((partner) => {
              const active = selectedPartner?.id === partner.id;
              return (
                <button
                  key={partner.id}
                  type="button"
                  onClick={() => onSelectPartner(active ? null : partner)}
                  className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                    active ? 'border-[#412a56] bg-[#f6f3f8]' : 'border-[#e5dce9] bg-white hover:border-[#e290a5]'
                  }`}
                >
                  {partner.logoUrl ? (
                    <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#412a56] text-sm font-bold text-white">
                      {partner.name.slice(0, 2).toUpperCase()}
                      <img
                        src={partner.logoUrl}
                        alt={partner.name}
                        className="absolute inset-0 h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    </span>
                  ) : (
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-sm font-bold text-white">
                      {partner.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div>
                    <p className="text-sm font-bold text-[#412a56]">{partner.name}</p>
                    <p className="text-xs text-[#1d1822]/65">{partner.category} · +{partner.defaultPoints} pts por visita</p>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedPartner && (
            <div className="rounded-3xl bg-[#412a56] p-6 text-white veso-fade-in">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-[#ffb5c0]">BENEFICIO VIP EN {selectedPartner.name.toUpperCase()}</p>
                  <h4 className="mt-1 text-xl font-bold">{selectedPartner.name}</h4>
                </div>
              </div>
              <ul className="mt-4 space-y-2 text-sm">
                {selectedPartner.vipBenefits.map((benefit, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <Award className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb5c0]" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
              {isManager && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/10 p-3.5 text-xs">
                  <span>Link exclusivo para el escáner QR de {selectedPartner.name}:</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${scannerBaseUrl}?aliado=${selectedPartner.id}`);
                      setFeedback({ ok: true, text: 'Enlace del escáner copiado para compartir al colaborador.' });
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white px-3 font-semibold text-[#412a56] cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Copiar link escáner
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal para paciente: Pedir / Recargar Gift Card VESO */}
      {showRequestModal && isPatient && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitGiftCardRequest}
            className="w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#ffb5c0]">Gift Card oficial VESO</p>
                <h3 className="text-lg font-bold text-[#412a56]">
                  {myVipCard ? 'Recargar Gift Card' : 'Pedir Gift Card'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {!myVipCard && isFirstTime && (
              <div className="flex items-center gap-2 rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] px-3.5 py-2.5 text-xs font-bold text-[#412a56]">
                <Award className="h-4 w-4 shrink-0 text-[#412a56]" />
                <span>+25 puntos de regalo al ser la primera vez</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Nombre completo *</label>
              <input
                required
                type="text"
                value={reqFullName}
                onChange={(e) => setReqFullName(e.target.value)}
                placeholder="Tu nombre completo"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Cédula *</label>
                <input
                  required
                  type="text"
                  minLength={5}
                  value={reqNationalId}
                  onChange={(e) => setReqNationalId(e.target.value)}
                  placeholder="Ej: 1310000000"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm tabular-nums focus:border-[#412a56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Valor (USD) *</label>
                <input
                  required
                  type="number"
                  min={1}
                  step="0.01"
                  value={reqAmountUsd}
                  onChange={(e) => setReqAmountUsd(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm tabular-nums focus:border-[#412a56] focus:outline-none"
                />
              </div>
            </div>

            {/* Lista desplegable de Bancos + Número de comprobante lado a lado */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Banco</label>
                <select
                  value={reqBank}
                  onChange={(e) => setReqBank(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none"
                >
                  <option value="">Selecciona banco…</option>
                  {bankOptions.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
                {bankOptions.length === 0 && (
                  <p className="mt-1 text-[10px] text-[#1d1822]/60">
                    Gerencia aún no agrega bancos en Configuración → Pagos.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">N° de comprobante</label>
                <input
                  type="text"
                  value={reqReceipt}
                  onChange={(e) => setReqReceipt(e.target.value)}
                  placeholder="Ej: 12345678"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm tabular-nums focus:border-[#412a56] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Confirmar contraseña *</label>
              <PasswordInput
                required
                value={reqConfirmPassword}
                onChange={(e) => setReqConfirmPassword(e.target.value)}
                placeholder="Ingresa tu contraseña"
                wrapperClassName="mt-1"
                className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] pl-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[46px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Enviando…' : myVipCard ? 'Solicitar recarga' : 'Solicitar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
export default MembershipVipView;
