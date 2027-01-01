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
  HeartHandshake,
  Crown,
  Gem,
  Star,
  ArrowLeft,
  Trash2,
} from 'lucide-react';
import { VesoDesignImage } from './VesoDesignImage';
import { apiRequest, clearETagCache } from '../lib/api';
import { QrCanvas } from './QrCanvas';
import { PaymentProofNotice } from './PaymentProofNotice';
import { PasswordInput } from './PasswordInput';
import type {
  CollaboratorPartner,
  GiftCardRecord,
  GiftCardRequest,
  PublicUser,
  SiteConfig,
} from '../lib/types';
import { canHaveFamiliarWallet, WALLET_FAMILIAR_BENEFITS } from '../lib/vesoWalletFamiliar';
import {
  effectivePlanStatus,
  planBadgeLabel,
  planStatusLabel,
  planTodayISO,
  type PlanRecord,
} from '../lib/vesoPlans';

interface MembershipVipViewProps {
  config: SiteConfig;
  user: PublicUser | null;
  allUsers?: PublicUser[];
  collaborators: CollaboratorPartner[];
  giftCards: GiftCardRecord[];
  plans: PlanRecord[];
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
  plans,
  selectedPartner,
  onSelectPartner,
  onRequireLogin,
  onRefreshData,
}) => {
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  // Punto 28: dos pestañas, primero se elige VESO Wallet o Planes VIP.
  const [memberTab, setMemberTab] = useState<'wallet' | 'planes'>('wallet');
  // Punto 37: VESO Wallet Familiar del personal de la empresa.
  const [familiarBusy, setFamiliarBusy] = useState(false);
  // Pedido de main: borrar una tarjeta VESO con confirmacion (Admin y Gerente).
  const [deleteCardTarget, setDeleteCardTarget] = useState<GiftCardRecord | null>(null);
  const myFamiliarCard = (giftCards || []).find(
    (g) => g.ownerUserId === user?.id && g.familiar === true && !g.deletedAt && g.status === 'activa'
  );

  // Solicitudes formales de Gift Card VESO
  const [requests, setRequests] = useState<GiftCardRequest[]>([]);
  const [isFirstTime, setIsFirstTime] = useState(true);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqFullName, setReqFullName] = useState(user?.fullName || '');
  const [reqNationalId, setReqNationalId] = useState('');
  const [reqAmountUsd, setReqAmountUsd] = useState<string>('');
  const [reqBank, setReqBank] = useState('');
  const [reqReceipt, setReqReceipt] = useState('');
  const [reqOrderName, setReqOrderName] = useState('');
  const [reqConfirmPassword, setReqConfirmPassword] = useState('');

  // Planes y membresías (AURA / DERMALUX / ELIXIR)
  const [selectedPlan, setSelectedPlan] = useState<{ id: string; name: string; price: number; description?: string } | null>(null);
  const [planSearch, setPlanSearch] = useState('');
  const [planDates, setPlanDates] = useState<Record<string, { paymentDate: string; nextPaymentDate: string }>>({});
  const [planAction, setPlanAction] = useState<{ id: string; action: 'desactivar' | 'anular' } | null>(null);
  const [planReason, setPlanReason] = useState('');

  // Regalo temporal de 1 mes (mismo sistema de puntos que VIP)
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
  const [minGiftPoints, setMinGiftPoints] = useState<number | null>(null);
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
  const isAdminUser = Boolean(user && ['superadmin', 'admin'].includes(user.role));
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

  const loadMinGiftPoints = useCallback(async () => {
    try {
      const res = await apiRequest<{ points: number }>('/api/gift-cards/min-points', { useETag: false });
      setMinGiftPoints(Math.max(0, Math.round(Number(res.points) || 0)));
    } catch {
      setMinGiftPoints(null);
    }
  }, []);

  useEffect(() => {
    if (isManager) return;
    loadMinGiftPoints();
  }, [isManager, loadMinGiftPoints]);

  // Al abrir el formulario de regalo se refresca el mínimo vigente en ese momento.
  useEffect(() => {
    if (isManager || !giftTargetId) return;
    loadMinGiftPoints();
  }, [isManager, giftTargetId, loadMinGiftPoints]);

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
    setSelectedPlan(null);
    setReqFullName(user.fullName);
    setReqNationalId(user.nationalId || user.formResponses?.cedula || '');
    setReqAmountUsd('');
    setReqBank(bankOptions[0] || '');
    setReqReceipt('');
    setReqOrderName('');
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
    if (!reqReceipt.trim()) {
      setFeedback({ ok: false, text: 'Escribe el número de comprobante de la transferencia.' });
      return;
    }
    if (!reqOrderName.trim()) {
      setFeedback({ ok: false, text: 'Escribe el nombre de la ordenanza (como aparece en la transferencia).' });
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
      const composed = [
        reqBank ? `Banco: ${reqBank}` : '',
        reqReceipt.trim() ? `Comprobante: ${reqReceipt.trim()}` : '',
        reqOrderName.trim() ? `Ordenanza: ${reqOrderName.trim()}` : '',
      ]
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
          paymentOrderName: reqOrderName.trim(),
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
          ? 'Solicitud de recarga enviada. Gerencia acreditará el saldo a tu VESO Wallet una vez verificado el pago.'
          : isFirstTime
            ? 'Solicitud de VESO Wallet enviada. Gerencia y administración la revisarán (+25 puntos de regalo al aprobarse por primera vez).'
            : 'Solicitud de VESO Wallet enviada correctamente.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  // Solo Admin: borrar una solicitud (por ejemplo una de prueba).
  const handleDeleteRequest = async (requestId: string) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gift-card-requests/${requestId}`, { method: 'DELETE' });
      await loadRequests();
      setFeedback({ ok: true, text: 'Solicitud eliminada.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar la solicitud.' });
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
      const resolved = requests.find((r) => r.id === requestId);
      const wasGift = resolved?.requestType === 'regalo';
      setFeedback({
        ok: true,
        text:
          action === 'aprobar'
            ? wasGift
              ? `Solicitud aprobada: Gift Card de regalo de 1 mes emitida a nombre de ${resolved?.targetName || 'el destinatario'}.`
              : 'Solicitud aprobada: VESO Wallet emitido y puntos acreditados al paciente.'
            : 'Solicitud rechazada y paciente notificado.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo procesar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  // ---------- Planes y membresías ----------
  const isOperational = Boolean(user && ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role));
  const myPlans = useMemo(
    () => (user ? plans.filter((p) => p.userId === user.id) : []),
    [plans, user]
  );
  const myActivePlan = useMemo(
    () => myPlans.find((p) => effectivePlanStatus(p) === 'activo') || null,
    [myPlans]
  );
  const planRowStatus = useCallback((plan: PlanRecord) => effectivePlanStatus(plan), []);

  const filteredPlans = useMemo(() => {
    const q = planSearch.trim().toLowerCase();
    const rows = plans.filter((p) => !p.deletedAt);
    const filtered = q
      ? rows.filter(
          (p) =>
            p.fullName.toLowerCase().includes(q) ||
            String(p.nationalId || '').toLowerCase().includes(q) ||
            p.planName.toLowerCase().includes(q)
        )
      : rows;
    return [...filtered].sort((a, b) => {
      const rank = (p: PlanRecord) => (planRowStatus(p) === 'pendiente' ? 0 : 1);
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [plans, planSearch, planRowStatus]);

  const openPlanRequest = (tier: { id: string; name: string; monthlyPrice: number; description?: string }) => {
    if (!user) return onRequireLogin();
    if (!isPatient) return;
    setSelectedPlan({
      id: tier.id,
      name: tier.name,
      price: Number(tier.monthlyPrice || 0),
      description: tier.description || '',
    });
    setReqFullName(user.fullName);
    setReqNationalId(user.nationalId || user.formResponses?.cedula || '');
    setReqAmountUsd(String(Number(tier.monthlyPrice || 0)));
    setReqBank(bankOptions[0] || '');
    setReqReceipt('');
    setReqConfirmPassword('');
    setFeedback(null);
    setShowRequestModal(true);
  };

  const handleSubmitPlanRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isPatient || !selectedPlan || busy) return;
    if (!reqFullName.trim() || reqNationalId.trim().length < 5) {
      setFeedback({ ok: false, text: 'Ingresa tu nombre completo y una cédula válida.' });
      return;
    }
    if (!reqReceipt.trim()) {
      setFeedback({ ok: false, text: 'Escribe el número de comprobante de la transferencia.' });
      return;
    }
    if (!reqOrderName.trim()) {
      setFeedback({ ok: false, text: 'Escribe el nombre de la ordenanza (como aparece en la transferencia).' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const composed = [
        reqBank ? `Banco: ${reqBank}` : '',
        reqReceipt.trim() ? `Comprobante: ${reqReceipt.trim()}` : '',
        reqOrderName.trim() ? `Ordenanza: ${reqOrderName.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      await apiRequest('/api/plan-registry', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          fullName: reqFullName.trim(),
          nationalId: reqNationalId.trim(),
          planId: selectedPlan.id,
          planName: selectedPlan.name,
          planPrice: selectedPlan.price,
          paymentBank: reqBank.trim(),
          paymentReceipt: reqReceipt.trim(),
          paymentOrderName: reqOrderName.trim(),
          paymentNote: composed,
        }),
      });
      setShowRequestModal(false);
      setSelectedPlan(null);
      setReqReceipt('');
      setReqBank('');
      onRefreshData();
      setFeedback({
        ok: true,
        text: `Solicitud del ${planBadgeLabel(selectedPlan.name)} enviada. El personal confirmará tu pago y tu plan quedará activo.`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  /**
   * Punto 26: cada pago confirmado de un plan acumula su valor y sus puntos en la VESO Wallet
   * del paciente. El monto y los puntos se configuran por plan (Configuración > Planes VIP).
   * La clave de idempotencia evita acreditar dos veces el mismo pago.
   */
  const creditPlanToWallet = async (plan: PlanRecord, paymentDate: string) => {
    const tiers = config.vipTiers || [];
    const tier =
      tiers.find((t) => t.id === plan.planId) ||
      tiers.find((t) => String(t.name || '').trim().toUpperCase() === String(plan.planName || '').trim().toUpperCase());
    const creditUsd = Math.max(0, Number(tier?.walletCreditUsd) || 0);
    const creditPoints = Math.max(0, Math.round(Number(tier?.points) || 0));
    if (creditUsd <= 0 && creditPoints <= 0) return;
    const owned = giftCards.filter((c) => c.ownerUserId === plan.userId && !c.deletedAt && c.status === 'activa');
    const wallet = owned.find((c) => c.cardType !== 'regalo_temporal') || owned[0];
    if (!wallet) return;
    await apiRequest(`/api/gift-cards/${wallet.id}/mutate`, {
      method: 'POST',
      body: JSON.stringify({
        balanceDelta: creditUsd,
        pointsDelta: creditPoints,
        note: `Plan ${plan.planName} · pago del ${paymentDate}`,
        idempotencyKey: `plan-${plan.id}-${paymentDate}`,
      }),
    }).catch(() => undefined);
  };

  const handleConfirmPlan = async (plan: PlanRecord) => {
    if (!isOperational || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const confirmDate = planTodayISO();
      await apiRequest(`/api/plan-registry/${plan.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ paymentDate: confirmDate }),
      });
      // Punto 26: el pago confirmado acumula valor y puntos del plan en la VESO Wallet.
      await creditPlanToWallet(plan, confirmDate);
      onRefreshData();
      setFeedback({ ok: true, text: `Pago confirmado: ${plan.fullName} ya tiene el ${planBadgeLabel(plan.planName)} activo.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo confirmar el pago.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePlanMutate = async (
    plan: PlanRecord,
    action: 'reactivar' | 'desactivar' | 'anular' | 'fechas',
    extra: { reason?: string; paymentDate?: string; nextPaymentDate?: string } = {}
  ) => {
    if (!isOperational || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/plan-registry/${plan.id}/mutate`, {
        method: 'POST',
        body: JSON.stringify({ action, ...extra }),
      });
      // Punto 26: una reactivación con fecha de pago nueva también acumula en la VESO Wallet.
      if (action === 'reactivar' && extra.paymentDate && extra.paymentDate !== plan.paymentDate) {
        await creditPlanToWallet(plan, extra.paymentDate);
      }
      setPlanAction(null);
      setPlanReason('');
      onRefreshData();
      setFeedback({ ok: true, text: 'Registro de plan actualizado.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar el plan.' });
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
    if (busy) return;
    // Antes, si no habia persona elegida, el boton no hacia nada y no avisaba.
    if (!giftTargetId) {
      setFeedback({ ok: false, text: 'Primero busca y elige a la persona que recibe la Gift Card.' });
      return;
    }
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
      if (!isManager) {
        // El paciente no emite la tarjeta: pide el regalo y el personal confirma el pago.
        const target = giftResults.find((u) => u.id === giftTargetId);
        await apiRequest('/api/gift-card-requests', {
          method: 'POST',
          retries: 0,
          body: JSON.stringify({
            fullName: user.fullName,
            nationalId: user.nationalId || user.formResponses?.cedula || '',
            amountUsd: amount,
            requestType: 'regalo',
            targetUserId: giftTargetId,
            targetName: target?.fullName || '',
            paymentBank: giftBank.trim(),
            paymentReceipt: giftReceipt.trim(),
            paymentNote: `${rawNote}${paymentParts.length ? ` · ${paymentParts.join(' · ')}` : ''}`.slice(0, 600),
          }),
        });
        setGiftTargetId('');
        setGiftQuery('');
        setGiftResults([]);
        setGiftBalance('');
        setGiftBank('');
        setGiftReceipt('');
        setGiftNote('');
        await loadRequests();
        onRefreshData();
        setFeedback({
          ok: true,
          text: `Solicitud de regalo enviada para ${target?.fullName || 'tu contacto'}. El personal confirmará el pago y la Gift Card de 1 mes se emitirá a su nombre.`,
        });
        return;
      }
      const targetName = giftResults.find((u) => u.id === giftTargetId)?.fullName || 'Paciente VESO';
      await apiRequest('/api/gift-cards', {
        method: 'POST',
        body: JSON.stringify({
          ownerUserId: giftTargetId,
          // Antes no se mandaba el nombre: la tarjeta salia como "Paciente VESO".
          ownerName: targetName,
          cardType: 'regalo_temporal',
          balanceUsd: amount,
          points: Math.max(0, issuePoints),
          startDate: giftStartDate || undefined,
          // El aviso del beneficiario muestra quien regala y su dedicatoria tambien
          // cuando la tarjeta la emite el personal desde el panel.
          giftFromName: user.fullName,
          giftMessage: rawNote,
          note: `${rawNote}${paymentParts.length ? ` · ${paymentParts.join(' · ')}` : ''}`,
        }),
      });
      setGiftTargetId('');
      setGiftQuery('');
      setGiftResults([]);
      setGiftBalance('');
      setGiftBank('');
      setGiftReceipt('');
      setGiftNote('');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({ ok: true, text: `Gift Card temporal enviada de parte de ${user.fullName} (válida por 1 mes).` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar el regalo.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCard = async () => {
    if (!deleteCardTarget || busy) return;
    const target = deleteCardTarget;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gift-cards/${target.id}`, { method: 'DELETE' });
      clearETagCache('/api/gift-cards');
      setDeleteCardTarget(null);
      onRefreshData();
      setFeedback({
        ok: true,
        text: `Tarjeta ${target.code} borrada: se eliminaron el saldo, los puntos y el historial de movimientos.`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo borrar la tarjeta.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestFamiliar = async () => {
    if (familiarBusy || !user) return;
    setFamiliarBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/gift-card-requests', {
        method: 'POST',
        body: JSON.stringify({
          requestType: 'familiar',
          amountUsd: 10,
          fullName: user.fullName,
          note: 'VESO Wallet Familiar',
        }),
      });
      await loadRequests();
      setFeedback({
        ok: true,
        text: 'Solicitud de VESO Wallet Familiar enviada. Gerencia o administración la revisará.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la solicitud.' });
    } finally {
      setFamiliarBusy(false);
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
      setFeedback({ ok: true, text: 'VESO Wallet emitido y activado correctamente.' });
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
      setFeedback({ ok: true, text: 'Tarjeta actualizada correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar la tarjeta.' });
    } finally {
      setBusy(false);
    }
  };

  const renderGiftCardDetail = (card: GiftCardRecord) => {
    const owner = userById.get(card.ownerUserId);
    const cedula = owner?.nationalId || owner?.formResponses?.cedula || '';
    // Punto 42: el diseno propio de la VESO Wallet manda; la gift card conserva el suyo.
    const cardImage =
      card.imageUrl ||
      (card.cardType === 'regalo_temporal'
        ? config.giftCardImageUrl
        : config.walletCardImageUrl || config.giftCardImageUrl);

    return (
      <div key={card.id} className="overflow-hidden rounded-3xl border border-[#ffb5c0] bg-white shadow-sm veso-bento-card">
        {/* Imagen superior de la Gift Card */}
        <div className="relative overflow-hidden bg-[#412a56] p-5 text-white veso-mesh-card">
          {cardImage && (
            <>
              <VesoDesignImage
                src={cardImage}
                alt="VESO Wallet"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover veso-parallax-bg"
              />
              <div className="pointer-events-none absolute inset-0 bg-[#412a56]/62" />
            </>
          )}
          <div className="relative flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#ffb5c0]">
                {card.cardType === 'regalo_temporal' ? 'GIFT CARD TEMPORAL (1 MES)' : 'VESO WALLET'}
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
                <button
                  type="button"
                  onClick={() => handleMutateCard(card.id, 'estado', { status: 'vencida' })}
                  title="Marcar la tarjeta como vencida"
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#e6dccb] px-3 text-xs font-semibold text-[#3e2b56] cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5" />
                  Marcar vencida
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteCardTarget(card)}
                  title="Borrar tarjeta definitivamente"
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-red-300 bg-white px-3 text-xs font-semibold text-red-600 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Borrar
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
            {isManager ? 'Administración de VESO Wallet y Gift Cards' : 'VESO Wallet y Membresía VIP'}
          </h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            {isManager
              ? `Panel exclusivo para Empleado, Gerente y Administración: aprueba solicitudes, emite tarjetas, recarga/descuenta saldo, ajusta puntos y suspende o anula VESO Wallets y Gift Cards.${config.vipMonthlyPrice > 0 ? ` Valor mensual VIP: $${config.vipMonthlyPrice} USD.` : ''}`
              : 'El VESO Wallet es exclusivo de nuestra clínica e independiente de los colaboradores aliados.'}
          </p>
        </div>
        {isManager && (
          <span className="inline-flex items-center rounded-xl bg-[#ffb5c0] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#412a56]">
            Modo administración
          </span>
        )}
      </div>

      {/* Punto 28: dos pestañas, VESO Wallet y Planes VIP */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-[#e5dce9] bg-white p-1.5">
        {([
          { id: 'wallet' as const, label: 'VESO Wallet', hint: 'Saldo, puntos y Gift Cards' },
          { id: 'planes' as const, label: 'Planes VIP', hint: 'ESSENTIAL · GOLD · BLACK' },
        ]).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMemberTab(t.id)}
            className={`flex-1 min-h-[46px] rounded-xl px-3 py-1.5 text-left transition-colors cursor-pointer ${
              memberTab === t.id ? 'bg-[#412a56] text-white' : 'bg-[#fff0f3] text-[#412a56] hover:bg-[#ffe4ea]'
            }`}
          >
            <span className="block text-sm font-bold">{t.label}</span>
            <span className={`block text-[11px] ${memberTab === t.id ? 'text-[#ffb5c0]' : 'text-[#412a56]/70'}`}>
              {t.hint}
            </span>
          </button>
        ))}
      </div>

      {memberTab === 'wallet' && isManager && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
          <div className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 veso-bento-card">
            <p className="text-[11px] font-bold text-[#412a56]/75">Solicitudes pendientes</p>
            <p className="mt-1 text-2xl font-bold text-[#412a56] tabular-nums">{pendingRequests.length}</p>
          </div>
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 veso-bento-card">
            <p className="text-[11px] font-bold text-[#412a56]/75">Wallets y Gift Cards activas</p>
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

      {feedback?.ok && isPatient && (
        <PaymentProofNotice whatsapp={config.contactWhatsapp} />
      )}

      {/* Punto 41 del Word: la doctora en Membresías, con la tarjeta VESO flotando a su lado */}
      {memberTab === 'planes' && config.doctorPhotoUrl ? (
        <div className="relative overflow-hidden rounded-3xl bg-[#f7f2e8] px-5 pt-5 sm:flex sm:items-end sm:gap-4">
          <div className="relative z-10 pb-4 sm:max-w-[62%] sm:pb-6">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#412a56]/55">Membresía VESO</p>
            <p className="mt-1 text-xl font-bold leading-tight text-[#412a56] sm:text-2xl">
              Elige tu plan con la Dra. Verónica Solís Bowen
            </p>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-[#1d1822]/70 sm:text-sm">
              Essential, Gold y Black: los mismos beneficios de siempre, con el descuento de cada nivel.
            </p>
          </div>
          <div className="flex w-full items-end justify-center gap-4 sm:w-auto sm:shrink-0 sm:gap-5">
            <div className="mb-10 w-24 shrink-0 rotate-[-8deg] rounded-xl bg-gradient-to-br from-[#412a56] to-[#8e3d63] p-2 text-white shadow-lg sm:mb-14 sm:w-28">
              <p className="text-[8px] font-bold uppercase tracking-wider text-[#ffb5c0]">VESO Wallet</p>
              <p className="mt-1 text-[10px] font-bold">Membresía</p>
              <div className="mt-1 h-1.5 w-6 rounded bg-[#ffb5c0]/70" />
            </div>
            <img
              src={config.doctorPhotoUrl}
              alt="Dra. Verónica Solís Bowen"
              className="h-44 w-auto shrink-0 object-contain object-bottom sm:h-52"
            />
          </div>
        </div>
      ) : null}

      {/* Planes VIP (AURA / DERMALUX / ELIXIR): el paciente los solicita desde aquí */}
      {memberTab === 'planes' && (config.vipTiers || []).length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {(config.vipTiers || []).map((tier, idx) => {
            const myPlan = myPlans.find(
              (p) => p.planId === tier.id && ['pendiente', 'activo'].includes(effectivePlanStatus(p))
            );
            const dark = idx === 2;
            // Acabado metalico por plan: plateado (Essential), dorado (Gold) y negro (Black).
            const metalClass =
              [
                'border-[#c6ccd6] bg-gradient-to-br from-[#f7f8fa] via-[#dfe3e9] to-[#b7bec8] text-[#241f2a]',
                'border-[#d7b968] bg-gradient-to-br from-[#fcf2cc] via-[#e9ce87] to-[#c6a04b] text-[#3a2a08]',
                'border-[#4a4152] bg-gradient-to-br from-[#3b3442] via-[#221d27] to-[#0b0910] text-white',
              ][Math.min(idx, 2)] || 'border-[#ffb5c0] bg-[#fff0f3] text-[#412a56]';
            const cardClass = `relative overflow-hidden rounded-3xl border p-4 veso-bento-card ${metalClass}`;
            // Punto 42: diseno propio del plan, si se subio en Configuracion.
            const planImage = [config.planEssentialImageUrl, config.planGoldImageUrl, config.planBlackImageUrl][idx] || '';
            const body = (
              <>
                <VesoDesignImage
                  src={planImage}
                  alt={`Diseno ${tier.name}`}
                  className="mb-2 h-24 w-full rounded-2xl object-cover"
                />
                <p className={`text-[11px] font-bold uppercase tracking-wider ${dark ? 'text-[#ffb5c0]' : 'text-[#412a56]/70'}`}>
                  Plan VIP
                </p>
                <h3 className="mt-0.5 flex items-center gap-1.5 text-lg font-bold">
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${dark ? 'bg-white/15 text-[#e290a5]' : 'bg-[#e290a5]/20 text-[#3e2b56]'}`}>
                    {idx === 2 ? <Crown className="h-4 w-4" /> : idx === 1 ? <Gem className="h-4 w-4" /> : <Star className="h-4 w-4" />}
                  </span>
                  {tier.name}
                </h3>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  ${Number(tier.monthlyPrice || 0).toFixed(2)}{' '}
                  <span className={`text-xs font-medium ${dark ? 'text-white/75' : 'text-[#412a56]/70'}`}>/ mes</span>
                </p>
                {tier.description && (
                  <p className={`mt-1.5 text-xs ${dark ? 'text-white/80' : 'text-[#1d1822]/75'}`}>{tier.description}</p>
                )}
                {(Number(tier.walletCreditUsd) > 0 || Number(tier.points) > 0) && (
                  <p
                    className={`mt-2 inline-flex flex-wrap items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      dark ? 'bg-white/12 text-[#ffb5c0]' : 'bg-white text-[#412a56]'
                    }`}
                  >
                    <span>Acumula en tu VESO Wallet:</span>
                    {Number(tier.walletCreditUsd) > 0 && <strong>${Number(tier.walletCreditUsd).toFixed(2)}</strong>}
                    {Number(tier.points) > 0 && (
                      <strong>
                        {Number(tier.walletCreditUsd) > 0 ? '+' : ''}
                        {Math.round(Number(tier.points))} pts
                      </strong>
                    )}
                    <span>por pago</span>
                  </p>
                )}
                {myPlan ? (
                  <span
                    className={`mt-3 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      effectivePlanStatus(myPlan) === 'pendiente'
                        ? 'bg-[#ffb5c0] text-[#412a56]'
                        : dark
                          ? 'bg-white/15 text-[#ffb5c0]'
                          : 'bg-[#412a56] text-[#ffb5c0]'
                    }`}
                  >
                    {effectivePlanStatus(myPlan) === 'pendiente' ? 'Solicitud pendiente de pago' : 'Tu plan está activo'}
                  </span>
                ) : isPatient ? (
                  <span
                    className={`mt-3 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      dark ? 'bg-[#ffb5c0] text-[#412a56]' : 'bg-[#412a56] text-[#ffb5c0]'
                    }`}
                  >
                    Solicitar plan
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <span className={`mt-3 block text-[11px] font-semibold ${dark ? 'text-white/70' : 'text-[#1d1822]/60'}`}>
                    Lo solicita el paciente desde su cuenta.
                  </span>
                )}
              </>
            );
            return isPatient ? (
              <button
                key={tier.id}
                type="button"
                onClick={() => openPlanRequest(tier)}
                className={`${cardClass} text-left transition-transform hover:scale-[1.01] cursor-pointer`}
              >
                {body}
              </button>
            ) : (
              <div key={tier.id} className={cardClass}>
                {body}
              </div>
            );
          })}
        </div>
      )}

      {/* Punto 37: VESO Wallet Familiar para el personal de la empresa */}
      {memberTab === 'wallet' && user && canHaveFamiliarWallet(user.role) && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#e290a5]">Exclusiva del personal VESO</p>
              <h3 className="mt-1 flex items-center gap-2 text-lg font-bold text-[#412a56]">
                <HeartHandshake className="h-5 w-5 text-[#e290a5]" />
                VESO Wallet Familiar
              </h3>
              <p className="mt-1 text-xs text-[#1d1822]/70">
                Funciona igual que tu VESO Wallet (saldo, puntos y recargas), con estos beneficios ya incluidos:
              </p>
            </div>
            {myFamiliarCard && (
              <span className="rounded-xl bg-[#412a56] px-3 py-1.5 text-xs font-bold text-white">
                Activa · {myFamiliarCard.code}
              </span>
            )}
          </div>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {WALLET_FAMILIAR_BENEFITS.map((b) => (
              <li key={b} className="flex items-start gap-2 text-sm text-[#1d1822]/85">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#e290a5]" />
                <span>{b}</span>
              </li>
            ))}
          </ul>
          {myFamiliarCard ? (
            <p className="mt-3 text-xs font-semibold text-[#412a56] tabular-nums">
              Saldo: ${myFamiliarCard.balanceUsd.toFixed(2)} · Puntos: {myFamiliarCard.points}
            </p>
          ) : (
            <button
              type="button"
              onClick={handleRequestFamiliar}
              disabled={familiarBusy}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              <HeartHandshake className="h-4 w-4" />
              {familiarBusy ? 'Enviando…' : 'Solicitar VESO Wallet Familiar'}
            </button>
          )}
        </div>
      )}

      {/* Sección exclusiva VESO Wallet para pacientes */}
      {memberTab === 'wallet' && isPatient && (
        <div className="overflow-hidden rounded-3xl bg-[#412a56] p-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <p className="text-xs font-bold uppercase tracking-wider text-[#ffb5c0]">VESO Wallet</p>
              <h3 className="mt-1 text-xl font-bold">
                {myVipCard ? 'Recarga tu VESO Wallet' : 'Solicita tu VESO Wallet'}
              </h3>
              <p className="mt-1.5 text-sm text-white/85">
                {myVipCard
                  ? `Tu cuenta ya tiene el VESO Wallet ${myVipCard.code} (1 por cuenta). Solicita una recarga cuando lo necesites.`
                  : 'Recargable con código QR para tus tratamientos en VESO Dermatología Integral. Solo 1 VESO Wallet por cuenta.'}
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
              {myVipCard ? 'Recargar VESO Wallet' : 'Pedir VESO Wallet'}
            </button>
          </div>
        </div>
      )}

      {/* Solicitudes pendientes para Gerente / Admin / SuperAdmin */}
      {memberTab === 'wallet' && isManager && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
              <Clock className="h-5 w-5 text-[#e290a5]" />
              Solicitudes de VESO Wallet ({pendingRequests.length} pendientes)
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
                            : r.requestType === 'regalo'
                              ? 'bg-[#e290a5] text-white'
                              : 'bg-[#412a56] text-white'
                        }`}
                      >
                        {r.requestType === 'recarga'
                          ? 'RECARGA'
                          : r.requestType === 'regalo'
                            ? 'REGALO'
                            : r.requestType === 'familiar'
                              ? 'WALLET FAMILIAR'
                              : 'PEDIDO'}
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
                      {r.requestType === 'regalo' && r.targetName ? ` · para ${r.targetName}` : ''}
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
                        {isAdminUser && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteRequest(r.id)}
                            title="Eliminar solicitud"
                            aria-label="Eliminar solicitud"
                            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fdf4f6] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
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

      {/* Registro de planes (personal operativo) */}
      {memberTab === 'planes' && isOperational && (
        <div className="space-y-3 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
              <Award className="h-5 w-5 text-[#e290a5]" />
              Registro de planes ({filteredPlans.length})
            </h3>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#412a56]/60" />
              <input
                type="text"
                value={planSearch}
                onChange={(e) => setPlanSearch(e.target.value)}
                placeholder="Buscar por nombre o cédula…"
                className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white pl-9 pr-3 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>
          </div>

          {filteredPlans.length === 0 ? (
            <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-sm text-[#1d1822]/65">
              {planSearch.trim()
                ? 'No hay planes que coincidan con esa búsqueda.'
                : 'Todavía no hay solicitudes ni membresías registradas.'}
            </p>
          ) : (
            <div className="divide-y divide-[#e5dce9]">
              {filteredPlans.map((plan) => {
                const st = effectivePlanStatus(plan);
                const dates = planDates[plan.id] || {
                  paymentDate: plan.paymentDate || '',
                  nextPaymentDate: plan.nextPaymentDate || '',
                };
                const chip =
                  st === 'activo'
                    ? 'bg-[#412a56] text-white'
                    : st === 'pendiente'
                      ? 'bg-[#ffb5c0] text-[#412a56]'
                      : st === 'inactivo'
                        ? 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                        : 'bg-[#f6f3f8] text-[#412a56]/70';
                return (
                  <div key={plan.id} className="space-y-2 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-[#412a56]">{plan.fullName}</p>
                          <span className="rounded-md bg-[#412a56] px-2 py-0.5 text-[10px] font-bold uppercase text-[#ffb5c0]">
                            {planBadgeLabel(plan.planName)}
                          </span>
                          <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${chip}`}>
                            {planStatusLabel(st)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[#1d1822]/65 tabular-nums">
                          CI {plan.nationalId || '—'} · ${Number(plan.planPrice || 0).toFixed(2)} / mes
                          {plan.confirmedByName ? ` · confirmó ${plan.confirmedByName}` : ''}
                          {plan.cancelReason ? ` · ${plan.cancelReason}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {st === 'pendiente' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleConfirmPlan(plan)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5 text-[#ffb5c0]" />
                              Confirmar pago
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setPlanAction({ id: plan.id, action: 'anular' });
                                setPlanReason('Solicitud rechazada');
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                              Rechazar
                            </button>
                          </>
                        )}
                        {st !== 'pendiente' && st !== 'anulado' && (
                          <>
                            {st === 'inactivo' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handlePlanMutate(plan, 'reactivar')}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                              >
                                <RefreshCw className="h-3.5 w-3.5 text-[#ffb5c0]" />
                                Reactivar
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setPlanAction({ id: plan.id, action: 'desactivar' });
                                  setPlanReason('Inactivado por falta de pago');
                                }}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                              >
                                <Clock className="h-3.5 w-3.5" />
                                Inactivar
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setPlanAction({ id: plan.id, action: 'anular' });
                                setPlanReason('Membresía anulada');
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Anular
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {st !== 'pendiente' && st !== 'anulado' && (
                      <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-[#f6f3f8] p-3">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#412a56]/70">Fecha de pago</label>
                          <input
                            type="date"
                            value={dates.paymentDate}
                            onChange={(e) =>
                              setPlanDates((prev) => ({
                                ...prev,
                                [plan.id]: { ...dates, paymentDate: e.target.value },
                              }))
                            }
                            className="mt-0.5 min-h-[36px] rounded-xl border border-[#e5dce9] bg-white px-2 text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#412a56]/70">Próximo pago</label>
                          <input
                            type="date"
                            value={dates.nextPaymentDate}
                            onChange={(e) =>
                              setPlanDates((prev) => ({
                                ...prev,
                                [plan.id]: { ...dates, nextPaymentDate: e.target.value },
                              }))
                            }
                            className="mt-0.5 min-h-[36px] rounded-xl border border-[#e5dce9] bg-white px-2 text-xs tabular-nums"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handlePlanMutate(plan, 'fechas', {
                              paymentDate: dates.paymentDate,
                              nextPaymentDate: dates.nextPaymentDate,
                            })
                          }
                          className="min-h-[36px] rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          Guardar fecha
                        </button>
                        <span className="text-[10px] text-[#1d1822]/60">
                          Se muestra inactivo 3 días después del próximo pago.
                        </span>
                      </div>
                    )}

                    {planAction?.id === plan.id && (
                      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#e290a5] bg-[#fff0f3] p-3">
                        <input
                          type="text"
                          value={planReason}
                          onChange={(e) => setPlanReason(e.target.value)}
                          placeholder="Motivo"
                          className="min-h-[36px] flex-1 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handlePlanMutate(plan, planAction.action, { reason: planReason.trim() || undefined })
                          }
                          className="min-h-[36px] rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          Confirmar {planAction.action === 'anular' ? 'anulación' : 'inactivación'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPlanAction(null);
                            setPlanReason('');
                          }}
                          className="min-h-[36px] rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Historial de solicitudes propias y regalos para el paciente (con etiquetas PEDIDO / RECARGA / REGALO) */}
      {memberTab === 'wallet' && isPatient && (requests.length > 0 || myGiftMovements.length > 0) && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
          <h3 className="text-base font-bold text-[#412a56]">Mis solicitudes y movimientos de VESO Wallet</h3>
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
                      {r.requestType === 'recarga'
                        ? 'RECARGA'
                        : r.requestType === 'regalo'
                          ? 'REGALO'
                          : r.requestType === 'familiar'
                            ? 'WALLET FAMILIAR'
                            : 'PEDIDO'}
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
      {memberTab === 'wallet' && user && (
        <div className="space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">
            {isManager ? 'VESO Wallets y Gift Cards emitidas' : 'Mi VESO Wallet'}
          </h3>

          {giftCards.length === 0 ? (
            <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-6 text-center">
              <CreditCard className="mx-auto h-8 w-8 text-[#412a56]" />
              <p className="mt-2 text-sm font-semibold text-[#412a56]">
                {isManager ? 'Aún no se han emitido tarjetas' : 'Aún no tienes un VESO Wallet activo'}
              </p>
              <p className="mt-1 text-xs text-[#1d1822]/70">
                {isManager
                  ? 'Aprueba una solicitud pendiente o emite un VESO Wallet desde el panel inferior.'
                  : 'Usa el botón "Pedir VESO Wallet" para solicitar tu tarjeta digital con código QR.'}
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
      {memberTab === 'wallet' && (isManager || isPatient) && (
        <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-5">
          <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
            <Gift className="h-5 w-5 text-[#e290a5]" />
            {isManager ? 'Emitir VESO Wallet o Gift Card (1 mes)' : 'Regalar Gift Card (1 mes)'}
          </h3>
          <p className="mt-1 text-xs text-[#1d1822]/75">
            Busca a un usuario registrado en VESO Integral para emitirle un VESO Wallet o enviarle una Gift Card.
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
                  {isManager ? (
                    <input
                      type="number"
                      min={0}
                      value={issuePoints}
                      onChange={(e) => setIssuePoints(Math.max(0, Number(e.target.value) || 0))}
                      placeholder="0"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                    />
                  ) : (
                    <>
                      <div
                        aria-readonly="true"
                        aria-label="Puntos iniciales calculados automáticamente"
                        className="mt-1 flex min-h-[44px] items-center rounded-xl border border-[#e5dce9] bg-[#f6f3f8] px-3.5 text-sm font-bold text-[#412a56] tabular-nums"
                      >
                        {minGiftPoints === null ? '—' : `${minGiftPoints} pts`}
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-[#1d1822]/70">
                        Se calcula automáticamente: es el puntaje del servicio más barato. Lo fija el personal al confirmar el pago.
                      </p>
                    </>
                  )}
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
                  <span className="font-bold">Vence automáticamente (+1 mes):</span>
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
                {isManager ? (
                  <>Regalo temporal: máximo <strong>$50 USD</strong>, vigencia de <strong>1 mes</strong> desde la fecha elegida y <strong>manejo de puntos igual que VIP</strong>. Se enviará automáticamente con el mensaje: <em>&ldquo;De parte de: {user?.fullName}&rdquo;</em>.</>
                ) : (
                  <>Regalo temporal: máximo <strong>$50 USD</strong> y vigencia de <strong>1 mes</strong>. Al enviar, el personal confirma tu pago y la Gift Card se emite a nombre de la persona que elijas, con el mensaje <em>&ldquo;De parte de: {user?.fullName}&rdquo;</em>.</>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendTempGift}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-4 text-sm font-bold text-[#412a56] cursor-pointer"
                >
                  <Gift className="h-4 w-4" />
                  Regalar temporal (1 mes)
                </button>
                {isManager && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleIssueVipCard}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white cursor-pointer"
                  >
                    <Plus className="h-4 w-4 text-[#ffb5c0]" />
                    Emitir VESO Wallet
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Aliados colaboradores VIP (resumen rápido) */}
      {memberTab === 'wallet' && collaborators.length > 0 && (
        <div className="space-y-3 border-t border-[#e5dce9] pt-4">
          <div>
            <h3 className="text-base font-bold text-[#412a56]">Aliados colaboradores VIP</h3>
            <p className="text-xs text-[#1d1822]/70">
              Beneficios adicionales con aliados externos (independientes de la solicitud de VESO Wallet).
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

      {/* Modal para paciente: Pedir / Recargar VESO Wallet */}
      {showRequestModal && isPatient && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={selectedPlan ? handleSubmitPlanRequest : handleSubmitGiftCardRequest}
            className="w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#ffb5c0]">
                  {selectedPlan ? 'Plan mensual VESO' : 'VESO Wallet'}
                </p>
                <h3 className="text-lg font-bold text-[#412a56]">
                  {selectedPlan ? `Solicitar ${planBadgeLabel(selectedPlan.name)}` : myVipCard ? 'Recargar VESO Wallet' : 'Pedir VESO Wallet'}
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

            {!selectedPlan && !myVipCard && isFirstTime && (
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
                <label className="block text-xs font-semibold text-[#412a56]">
                  {selectedPlan ? 'Valor mensual' : 'Valor (USD) *'}
                </label>
                {selectedPlan ? (
                  <div className="mt-1 flex min-h-[44px] items-center rounded-xl border border-[#e5dce9] bg-[#f6f3f8] px-3.5 text-sm font-bold text-[#412a56] tabular-nums">
                    ${selectedPlan.price.toFixed(2)} / mes
                  </div>
                ) : (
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
                )}
              </div>
            </div>

            {selectedPlan && (
              <div className="rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] p-3.5 text-xs text-[#412a56]">
                {(config.paymentAccounts || []).length === 0 ? (
                  <p className="font-semibold">
                    La clínica todavía no publica una cuenta bancaria. Adjunta tu comprobante y el personal confirmará tu pago.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="font-bold uppercase tracking-wide">Datos para tu pago</p>
                    {(config.paymentAccounts || []).map((acc) => (
                      <div key={acc.id} className="rounded-xl bg-white px-3 py-2">
                        <p className="font-bold">{acc.bankName} · {acc.accountType}</p>
                        {acc.accountNumber && <p className="tabular-nums">Cuenta: {acc.accountNumber}</p>}
                        {acc.holderName && <p>Titular: {acc.holderName}{acc.holderId ? ` · ${acc.holderId}` : ''}</p>}
                        {acc.paymentLink && (
                          <a href={acc.paymentLink} target="_blank" rel="noreferrer" className="font-semibold underline">
                            Abrir link de pago
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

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
              <label className="block text-xs font-semibold text-[#412a56]">Nombre de la ordenanza *</label>
              <input
                type="text"
                required
                value={reqOrderName}
                onChange={(e) => setReqOrderName(e.target.value)}
                placeholder="Como aparece en la transferencia"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
              <p className="mt-1 text-[10px] text-[#1d1822]/60">
                Es el nombre de quien hizo la transferencia. Nos sirve para controlar tu pago.
              </p>
            </div>

            {!selectedPlan && (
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
            )}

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
                {busy ? 'Enviando…' : selectedPlan ? 'Enviar solicitud' : myVipCard ? 'Solicitar recarga' : 'Solicitar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteCardTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/50 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-6">
            <h3 className="text-lg font-bold text-[#412a56]">
              ¿Borrar la tarjeta {deleteCardTarget.code}?
            </h3>
            <p className="mt-2 text-sm text-[#1d1822]/80">
              Se borran el saldo (${deleteCardTarget.balanceUsd.toFixed(2)}), los {deleteCardTarget.points} puntos y todo
              el historial de movimientos de {deleteCardTarget.ownerName}. Esta acción no se puede deshacer.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCardTarget(null)}
                className="min-h-[40px] rounded-xl border border-[#e5dce9] px-4 text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleDeleteCard}
                disabled={busy}
                className="min-h-[40px] rounded-xl bg-red-600 px-4 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                Borrar definitivamente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default MembershipVipView;
