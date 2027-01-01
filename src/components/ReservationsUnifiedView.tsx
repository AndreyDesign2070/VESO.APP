import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Filter,
  Lock,
  MessageCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { PaymentProofNotice } from './PaymentProofNotice';
import type {
  BookingRecord,
  ComboPackage,
  GiftCardRecord,
  OccupiedSlot,
  PublicUser,
  ServiceItem,
  SiteConfig,
  SpecialtyItem,
} from '../lib/types';

interface ReservationsUnifiedViewProps {
  user: PublicUser;
  config: SiteConfig;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  bookings: BookingRecord[];
  giftCards: GiftCardRecord[];
  allUsers: PublicUser[];
  onRefreshData: () => void;
  slotTick?: number;
  /** Punto 23: abrir la vista directamente en una pestaña y con un paciente elegido. */
  initialTab?: StaffTab;
  initialPatientId?: string;
}

type StaffTab = 'reservaciones' | 'servicios' | 'agendar' | 'bloqueos';

// Marca de hora bloqueada por Admin/Gerente dentro de bookingId (ver OccupiedSlot).
const BLOCK_MARK = 'bloqueo:';

const DEFAULT_HOURS = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
];

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function currentHourSlot(): string {
  const h = new Date().getHours();
  const clamped = Math.min(19, Math.max(8, h));
  return `${String(clamped).padStart(2, '0')}:00`;
}

function normalizeHour(raw: string): string {
  const s = String(raw || '').trim();
  const match = s.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return s;
}

function buildHourOptions(selectedServices: ServiceItem[]): string[] {
  const set = new Set<string>();
  selectedServices.forEach((srv) => {
    (srv.availableHours || []).forEach((h) => {
      const norm = normalizeHour(h);
      if (norm) set.add(norm);
    });
  });
  const list = set.size > 0 ? Array.from(set) : DEFAULT_HOURS;
  return list.sort((a, b) => a.localeCompare(b));
}

function buildWhatsappUrl(phoneRaw: string | undefined, text: string): string {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  let target = digits;
  if (target.length === 10 && target.startsWith('0')) {
    target = `593${target.slice(1)}`;
  }
  const encoded = encodeURIComponent(text);
  return target ? `https://wa.me/${target}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

// Punto 19: la tarjeta que el paciente pide para si mismo se llama VESO Wallet;
// la que se regala de paciente a paciente sigue siendo Gift Card.
function cardLabel(card?: { cardType?: string } | null): string {
  return card?.cardType === 'regalo_temporal' ? 'Gift Card' : 'VESO Wallet';
}

function isGiftCardUsable(gc: GiftCardRecord): boolean {
  if (gc.status !== 'activa' || gc.deletedAt) return false;
  if (gc.expiresAt && new Date(gc.expiresAt).getTime() < Date.now()) return false;
  return true;
}

function statusPillClass(status: BookingRecord['status']): string {
  if (status === 'completada') return 'bg-[#412a56] text-white';
  if (status === 'confirmada') return 'bg-[#ffb5c0] text-[#412a56]';
  if (status === 'cancelada') return 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]/70 line-through';
  return 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]';
}

function sourceLabel(source?: BookingRecord['source']): string {
  if (source === 'walkin') return 'En local';
  if (source === 'agendado_staff') return 'Agendado por staff';
  return 'Paciente';
}

export const ReservationsUnifiedView: React.FC<ReservationsUnifiedViewProps> = ({
  user,
  config,
  specialties,
  services,
  combos,
  bookings,
  giftCards,
  allUsers,
  onRefreshData,
  slotTick,
  initialTab,
  initialPatientId,
}) => {
  const isAdminOrSuper = user.role === 'superadmin' || user.role === 'admin';
  const isOperational = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role);
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);

  const [staffTab, setStaffTab] = useState<StaffTab>('reservaciones');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // ---------- ESTADO COMÚN DE HORARIOS OCUPADOS ----------
  const [occupiedByDate, setOccupiedByDate] = useState<Record<string, Set<string>>>({});
  // Horas bloqueadas por Admin/Gerente: hora -> motivo
  const [blockedByDate, setBlockedByDate] = useState<Record<string, Record<string, string>>>({});

  const loadOccupiedForDate = useCallback(async (date: string) => {
    if (!date) return;
    try {
      const res = await apiRequest<{ slots: OccupiedSlot[] }>(
        `/api/bookings/occupied?date=${encodeURIComponent(date)}`,
        { useETag: false }
      );
      const set = new Set<string>();
      const blockedMap: Record<string, string> = {};
      (res.slots || []).forEach((s) => {
        if (!s.active) return;
        const hour = normalizeHour(s.time);
        set.add(hour);
        const mark = String(s.bookingId || '');
        if (mark.startsWith(BLOCK_MARK)) blockedMap[hour] = mark.slice(BLOCK_MARK.length);
      });
      setOccupiedByDate((prev) => ({ ...prev, [date]: set }));
      setBlockedByDate((prev) => ({ ...prev, [date]: blockedMap }));
    } catch {
      // Fallback: conservar lo cargado
    }
  }, []);

  // ---------- ESTADO PACIENTE ----------
  const [patSpecFilter, setPatSpecFilter] = useState<string>('todas');
  const [patSelectedIds, setPatSelectedIds] = useState<string[]>([]);
  const [patComboIds, setPatComboIds] = useState<string[]>([]);
  // Punto 15: banner que recomienda al paciente elegir un paquete.
  const [hidePkgBanner, setHidePkgBanner] = useState(false);
  const [patDate, setPatDate] = useState<string>(todayIsoDate());
  const [patHour, setPatHour] = useState<string>('');
  const [patUseGiftCard, setPatUseGiftCard] = useState<boolean>(false);
  const [patSelectedCardId, setPatSelectedCardId] = useState<string>('');
  const [patNote, setPatNote] = useState<string>('');
  const [patBusy, setPatBusy] = useState<boolean>(false);
  const [patResultModal, setPatResultModal] = useState<{
    insufficient: boolean;
    totalUsd: number;
    cardBalanceUsd: number;
    cardPoints: number;
    extraUsd: number;
    date: string;
    hour: string;
    servicesSummary: string;
  } | null>(null);

  // ---------- ESTADO STAFF TAB 1: RESERVACIONES ----------
  const [fltCedula, setFltCedula] = useState('');
  const [fltUsuario, setFltUsuario] = useState('');
  const [fltDate, setFltDate] = useState('');
  const [fltSpecialty, setFltSpecialty] = useState('todas');
  const [fltStatus, setFltStatus] = useState<'todas' | BookingRecord['status']>('todas');
  const [detailBooking, setDetailBooking] = useState<BookingRecord | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalDeductUsd, setModalDeductUsd] = useState('');
  const [modalDeductPts, setModalDeductPts] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // ---------- ESTADO STAFF TAB 2: SERVICIOS (WALK-IN) ----------
  const [wkSpecFilter, setWkSpecFilter] = useState('todas');
  const [wkSelectedIds, setWkSelectedIds] = useState<string[]>([]);
  const [wkDate, setWkDate] = useState(todayIsoDate());
  const [wkHour, setWkHour] = useState(currentHourSlot());
  const [wkGcQuery, setWkGcQuery] = useState('');
  const [wkSearched, setWkSearched] = useState(false);
  const [wkFoundUser, setWkFoundUser] = useState<PublicUser | null>(null);
  const [wkFoundCard, setWkFoundCard] = useState<GiftCardRecord | null>(null);
  const [wkUseCard, setWkUseCard] = useState(false);
  const [wkApplyUsd, setWkApplyUsd] = useState('');
  const [wkApplyPts, setWkApplyPts] = useState('');
  const [wkClientName, setWkClientName] = useState('');
  const [wkClientPhone, setWkClientPhone] = useState('');
  const [wkNote, setWkNote] = useState('');
  const [wkStatus] = useState<'completada' | 'confirmada'>('confirmada');
  const [wkBusy, setWkBusy] = useState(false);

  // ---------- ESTADO STAFF TAB 3: AGENDAR ----------
  const [agPatientQuery, setAgPatientQuery] = useState('');
  const [agSelectedPatient, setAgSelectedPatient] = useState<PublicUser | null>(null);

  // Punto 23: si se entra desde la ficha del paciente, abrir la pestaña y el paciente.
  useEffect(() => {
    if (initialTab) setStaffTab(initialTab);
    if (initialPatientId) {
      const found = allUsers.find((u) => u.id === initialPatientId) || null;
      if (found) {
        setAgGuestMode(false);
        setAgSelectedPatient(found);
      }
    }
    // Solo al entrar con datos desde la ficha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPatientId, initialTab]);
  const [agGuestMode, setAgGuestMode] = useState(false);
  const [agGuestName, setAgGuestName] = useState('');
  const [agGuestCedula, setAgGuestCedula] = useState('');
  const [agGuestPhone, setAgGuestPhone] = useState('');
  const [agSpecFilter, setAgSpecFilter] = useState('todas');
  const [agSelectedIds, setAgSelectedIds] = useState<string[]>([]);
  const [agDate, setAgDate] = useState(todayIsoDate());
  const [agHour, setAgHour] = useState('');
  const [agUseCard, setAgUseCard] = useState(false);
  const [agDeductNow, setAgDeductNow] = useState(false);
  const [agApplyUsd, setAgApplyUsd] = useState('');
  const [agStatus, setAgStatus] = useState<'pendiente' | 'confirmada'>('confirmada');
  const [agNote, setAgNote] = useState('');
  const [agBusy, setAgBusy] = useState(false);

  // ---------- ESTADO STAFF TAB 4: BLOQUEO DE HORAS ----------
  const [blDate, setBlDate] = useState<string>(todayIsoDate());
  const [blTimes, setBlTimes] = useState<string[]>([]);
  const [blNote, setBlNote] = useState<string>('');
  const [blBusy, setBlBusy] = useState(false);

  const blBlocked = blockedByDate[blDate] || {};
  const blOccupied = occupiedByDate[blDate] || new Set<string>();

  const handleBlockHours = async (action: 'block' | 'unblock', times: string[]) => {
    if (!isManager) return;
    if (!blDate || times.length === 0) {
      setFeedback({ ok: false, text: 'Elige la fecha y al menos una hora.' });
      return;
    }
    setBlBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        done: string[];
        skipped: Array<{ time: string; reason: string }>;
      }>('/api/bookings/blocked', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({ date: blDate, times, action, note: blNote.trim() }),
      });
      const doneCount = (res.done || []).length;
      const skipped = res.skipped || [];
      setFeedback({
        ok: skipped.length === 0,
        text:
          action === 'block'
            ? `${doneCount} hora(s) bloqueada(s) el ${blDate}.${
                skipped.length
                  ? ` No se pudo: ${skipped.map((s) => `${s.time} (${s.reason})`).join(', ')}.`
                  : ''
              }`
            : `${doneCount} bloqueo(s) quitado(s) el ${blDate}.${
                skipped.length ? ` Sin cambios: ${skipped.map((s) => s.time).join(', ')}.` : ''
              }`,
      });
      setBlTimes([]);
      await loadOccupiedForDate(blDate);
      clearETagCache();
      onRefreshData();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo guardar el bloqueo.',
      });
    } finally {
      setBlBusy(false);
    }
  };

  const activeDateForLoad = !isOperational
    ? patDate
    : staffTab === 'servicios'
      ? wkDate
      : staffTab === 'agendar'
        ? agDate
        : staffTab === 'bloqueos'
          ? blDate
          : '';

  useEffect(() => {
    if (activeDateForLoad) {
      void loadOccupiedForDate(activeDateForLoad);
    }
  }, [activeDateForLoad, bookings.length, loadOccupiedForDate]);

  // La escucha de horarios ahora es acotada (solo hoy), así que refrescamos el día
  // visible cuando llega una señal de cambio y cuando el usuario vuelve a la app.
  useEffect(() => {
    if (slotTick === undefined || !activeDateForLoad) return;
    void loadOccupiedForDate(activeDateForLoad);
  }, [slotTick, activeDateForLoad, loadOccupiedForDate]);

  useEffect(() => {
    const refreshVisibleDate = () => {
      if (activeDateForLoad && document.visibilityState !== 'hidden') {
        void loadOccupiedForDate(activeDateForLoad);
      }
    };
    window.addEventListener('focus', refreshVisibleDate);
    document.addEventListener('visibilitychange', refreshVisibleDate);
    return () => {
      window.removeEventListener('focus', refreshVisibleDate);
      document.removeEventListener('visibilitychange', refreshVisibleDate);
    };
  }, [activeDateForLoad, loadOccupiedForDate]);

  const specNameById = useMemo(() => {
    const map = new Map<string, string>();
    specialties.forEach((sp) => map.set(sp.id, sp.name));
    return map;
  }, [specialties]);

  const myActiveGiftCards = useMemo(
    () => giftCards.filter((gc) => gc.ownerUserId === user.id && isGiftCardUsable(gc)),
    [giftCards, user.id]
  );

  const patSelectedServices = useMemo(
    () => services.filter((s) => patSelectedIds.includes(s.id)),
    [services, patSelectedIds]
  );
  const patSelectedCombos = useMemo(
    () => combos.filter((c) => patComboIds.includes(c.id)),
    [combos, patComboIds]
  );
  const patHours = useMemo(() => buildHourOptions(patSelectedServices), [patSelectedServices]);
  // Paquete que más ahorra entre los vigentes: es el que se recomienda en el banner.
  const patBestPackage = useMemo(() => {
    const today = todayIsoDate();
    const valid = combos.filter((c) => {
      if (!c.isActive || c.deletedAt) return false;
      if (!c.isIndefinite && c.validUntil && c.validUntil < today) return false;
      return Number(c.promoPrice || 0) > 0;
    });
    if (valid.length === 0) return null;
    return valid
      .slice()
      .sort((a, b) => {
        const saveA = Number(a.originalPrice || 0) - Number(a.promoPrice || 0);
        const saveB = Number(b.originalPrice || 0) - Number(b.promoPrice || 0);
        return saveB - saveA;
      })[0];
  }, [combos]);
  const patOccupied = occupiedByDate[patDate] || new Set<string>();
  const patBlocked = blockedByDate[patDate] || {};
  const patTotalUsd = useMemo(
    () =>
      Number(
        (
          patSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0) +
          patSelectedCombos.reduce((s, x) => s + Number(x.promoPrice || 0), 0)
        ).toFixed(2)
      ),
    [patSelectedServices, patSelectedCombos]
  );
  const patTotalPoints = useMemo(
    () =>
      patSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0) +
      patSelectedCombos.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [patSelectedServices, patSelectedCombos]
  );
  const patActiveCard = useMemo(
    () => myActiveGiftCards.find((g) => g.id === patSelectedCardId) || myActiveGiftCards[0] || null,
    [myActiveGiftCards, patSelectedCardId]
  );
  const patCanShowGiftCard = user.isVip || myActiveGiftCards.length > 0;
  const patCardLabel = cardLabel(patActiveCard);
  const patCardBalance = patActiveCard ? Number(patActiveCard.balanceUsd || 0) : 0;
  const patCardPoints = patActiveCard ? Number(patActiveCard.points || 0) : Number(user.points || 0);
  const patGiftCardApplied =
    patUseGiftCard && patActiveCard ? Math.min(patCardBalance, patTotalUsd) : 0;
  const patExtraUsd = Math.max(0, Number((patTotalUsd - patGiftCardApplied).toFixed(2)));
  const patCardInsufficient = patUseGiftCard && patActiveCard !== null && patCardBalance < patTotalUsd;
  // Punto 27: si el saldo (o los puntos) no alcanza, los números van en rojo y se avisa corto.
  const patShortUsd = patCardInsufficient ? Math.max(0, Number((patTotalUsd - patCardBalance).toFixed(2))) : 0;

  const filteredPatientServices = useMemo(
    () => services.filter((s) => patSpecFilter === 'todas' || s.specialtyId === patSpecFilter),
    [services, patSpecFilter]
  );

  // Punto 29: la reserva del paciente sale PENDIENTE y pasa a CONFIRMADA cuando el personal
  // la confirma. El paciente no tiene tiempo real, así que refrescamos al volver a la pestaña
  // y cada minuto mientras mira sus reservaciones.
  useEffect(() => {
    if (!isPatient) return;
    const tick = () => {
      clearETagCache('/api/bookings');
      onRefreshData();
    };
    const id = window.setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', tick);
    };
  }, [isPatient, onRefreshData]);

  // ---------- HANDLER: CONFIRMAR RESERVACIÓN (PACIENTE) ----------
  const handlePatientConfirm = async () => {
    setFeedback(null);
    if (patSelectedServices.length === 0 && patSelectedCombos.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio o paquete para reservar.' });
      return;
    }
    if (!patDate) {
      setFeedback({ ok: false, text: 'Elige el día de tu reservación.' });
      return;
    }
    if (!patHour || patOccupied.has(normalizeHour(patHour))) {
      setFeedback({ ok: false, text: 'Selecciona una hora disponible.' });
      return;
    }

    setPatBusy(true);
    try {
      const items = [
        ...patSelectedServices.map((srv) => ({
          id: srv.id,
          kind: 'service' as const,
          name: srv.name,
          price: Number(srv.price || 0),
          points: Number(srv.pointsAwarded || 0),
          doctor: srv.doctors?.[0] || 'Equipo VESO',
          day: patDate,
          hour: patHour,
          specialtyId: srv.specialtyId,
          specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
        })),
        ...patSelectedCombos.map((cb) => ({
          id: cb.id,
          kind: 'combo' as const,
          name: cb.title,
          price: Number(cb.promoPrice || 0),
          points: Number(cb.pointsAwarded || 0),
          doctor: 'Equipo VESO',
          day: patDate,
          hour: patHour,
          specialtyName: 'Paquetes',
        })),
      ];
      const servicesSummary = items.map((i) => i.name).join(', ');
      const insufficient = patUseGiftCard && patActiveCard !== null && patCardBalance < patTotalUsd;
      const discountUsd = patUseGiftCard && patActiveCard ? Math.min(patCardBalance, patTotalUsd) : 0;
      const extraUsd = Math.max(0, Number((patTotalUsd - discountUsd).toFixed(2)));

      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'paciente',
          scheduledDate: patDate,
          scheduledTime: patHour,
          items,
          totalUsd: patTotalUsd,
          pointsEarned: patTotalPoints,
          giftCardId: patUseGiftCard && patActiveCard ? patActiveCard.id : null,
          giftCardCode: patUseGiftCard && patActiveCard ? patActiveCard.code : null,
          giftCardDiscountUsd: discountUsd,
          giftCardUsedUsd: discountUsd,
          giftCardPointsUsed: 0,
          finalUsd: extraUsd,
          extraDueUsd: extraUsd,
          paymentNote: patNote.trim(),
        }),
      });

      setPatResultModal({
        insufficient,
        totalUsd: patTotalUsd,
        cardBalanceUsd: patCardBalance,
        cardPoints: patCardPoints,
        extraUsd,
        date: patDate,
        hour: patHour,
        servicesSummary,
      });

      setPatSelectedIds([]);
      setPatComboIds([]);
      setPatHour('');
      setPatUseGiftCard(false);
      setPatNote('');
      clearETagCache('/api/bookings');
      await loadOccupiedForDate(patDate);
      onRefreshData();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo registrar la reservación.' });
    } finally {
      setPatBusy(false);
    }
  };

  // ---------- STAFF: FILTRAR RESERVACIONES ----------
  const filteredStaffBookings = useMemo(() => {
    const qCed = fltCedula.trim().toLowerCase();
    const qUsr = fltUsuario.trim().toLowerCase();
    return bookings.filter((b) => {
      if (fltStatus !== 'todas' && b.status !== fltStatus) return false;
      if (fltDate) {
        const bDate = b.scheduledDate || b.items[0]?.day || '';
        if (bDate !== fltDate) return false;
      }
      if (qCed) {
        const ced = String(b.patientNationalId || '').toLowerCase();
        if (!ced.includes(qCed)) return false;
      }
      if (qUsr) {
        const u = String(b.patientUsername || '').toLowerCase();
        const n = String(b.patientName || '').toLowerCase();
        if (!u.includes(qUsr) && !n.includes(qUsr)) return false;
      }
      if (fltSpecialty !== 'todas') {
        const ids = b.specialtyIds || b.items.map((i) => i.specialtyId).filter(Boolean);
        const matchesId = ids.includes(fltSpecialty);
        const targetName = specNameById.get(fltSpecialty);
        const matchesName =
          targetName &&
          ((b.specialtyNames || []).includes(targetName) ||
            b.items.some((i) => i.specialtyName === targetName));
        if (!matchesId && !matchesName) return false;
      }
      return true;
    });
  }, [bookings, fltCedula, fltUsuario, fltDate, fltSpecialty, fltStatus, specNameById]);

  const linkedDetailCard = useMemo(() => {
    if (!detailBooking) return null;
    if (detailBooking.giftCardId) {
      const byId = giftCards.find((g) => g.id === detailBooking.giftCardId);
      if (byId) return byId;
    }
    if (detailBooking.giftCardCode) {
      const byCode = giftCards.find((g) => g.code === detailBooking.giftCardCode);
      if (byCode) return byCode;
    }
    return (
      giftCards.find(
        (g) => g.ownerUserId === detailBooking.patientUserId && isGiftCardUsable(g)
      ) || null
    );
  }, [detailBooking, giftCards]);

  const handleUpdateBookingStatus = async (bookingId: string, status: BookingRecord['status']) => {
    setModalBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      clearETagCache('/api/bookings');
      clearETagCache('/api/users');
      onRefreshData();
      if (detailBooking && detailBooking.id === bookingId) {
        setDetailBooking({ ...detailBooking, status });
      }
      setFeedback({ ok: true, text: `Reservación actualizada a "${status}".` });
      if (activeDateForLoad) await loadOccupiedForDate(activeDateForLoad);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar.' });
    } finally {
      setModalBusy(false);
    }
  };

  const handleApplyGiftCardInModal = async () => {
    if (!detailBooking || !linkedDetailCard) return;
    const amountUsd = Math.max(0, Number(modalDeductUsd || 0));
    const pointsUsed = Math.max(0, Math.round(Number(modalDeductPts || 0)));
    if (amountUsd <= 0 && pointsUsed <= 0) {
      setFeedback({ ok: false, text: 'Ingresa el monto USD o puntos a descontar.' });
      return;
    }
    if (amountUsd > linkedDetailCard.balanceUsd) {
      setFeedback({ ok: false, text: 'El monto supera el saldo disponible de tu tarjeta.' });
      return;
    }
    setModalBusy(true);
    try {
      const res = await apiRequest<{ booking: BookingRecord }>(
        `/api/bookings/${detailBooking.id}/apply-giftcard`,
        {
          method: 'POST',
          body: JSON.stringify({
            giftCardId: linkedDetailCard.id,
            giftCardCode: linkedDetailCard.code,
            amountUsd,
            pointsUsed,
          }),
        }
      );
      setDetailBooking(res.booking);
      setModalDeductUsd('');
      setModalDeductPts('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({
        ok: true,
        text: `Descuento aplicado: $${amountUsd.toFixed(2)}${pointsUsed > 0 ? ` y ${pointsUsed} pts` : ''}.`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo descontar el saldo de la tarjeta.' });
    } finally {
      setModalBusy(false);
    }
  };

  const handleDeleteBooking = async (bookingId: string) => {
    setModalBusy(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setDetailBooking(null);
      clearETagCache('/api/bookings');
      onRefreshData();
      setFeedback({ ok: true, text: 'Reservación eliminada.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    } finally {
      setModalBusy(false);
    }
  };

  // ---------- STAFF TAB 2: SERVICIOS (WALK-IN) ----------
  const wkSelectedServices = useMemo(
    () => services.filter((s) => wkSelectedIds.includes(s.id)),
    [services, wkSelectedIds]
  );
  const wkFilteredServices = useMemo(
    () => services.filter((s) => wkSpecFilter === 'todas' || s.specialtyId === wkSpecFilter),
    [services, wkSpecFilter]
  );
  const wkTotalUsd = useMemo(
    () => Number(wkSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0).toFixed(2)),
    [wkSelectedServices]
  );
  const wkTotalPts = useMemo(
    () => wkSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [wkSelectedServices]
  );
  const wkOccupied = occupiedByDate[wkDate] || new Set<string>();
  const wkBlocked = blockedByDate[wkDate] || {};
  const wkHourBusy = wkOccupied.has(normalizeHour(wkHour));
  const wkGcUnlocked = wkSelectedServices.length >= 1;
  const wkDeductUsdNum =
    wkUseCard && wkFoundCard
      ? Math.min(Number(wkApplyUsd || 0), Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)
      : 0;
  const wkDeductPtsNum =
    wkUseCard && wkFoundCard
      ? Math.min(Math.max(0, Math.round(Number(wkApplyPts || 0))), Number(wkFoundCard.points || 0))
      : 0;
  const wkRemainingUsd = Math.max(0, Number((wkTotalUsd - wkDeductUsdNum).toFixed(2)));
  // Punto 27: lo mismo para los puntos y el saldo cuando el personal descuenta de la tarjeta.
  const wkUsdShort =
    wkUseCard && wkFoundCard
      ? Math.max(0, Number((Number(wkApplyUsd || 0) - Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)).toFixed(2)))
      : 0;
  const wkPtsShort =
    wkUseCard && wkFoundCard
      ? Math.max(0, Math.round(Number(wkApplyPts || 0)) - Number(wkFoundCard.points || 0))
      : 0;

  const handleWalkinSearchGiftCard = () => {
    const q = wkGcQuery.trim().toLowerCase();
    setWkSearched(true);
    setWkUseCard(false);
    setWkApplyUsd('');
    setWkApplyPts('');
    if (!q) {
      setWkFoundUser(null);
      setWkFoundCard(null);
      return;
    }
    const matchedUser =
      allUsers.find(
        (u) =>
          (u.nationalId || '').trim().toLowerCase() === q ||
          u.username.toLowerCase() === q ||
          (u.nationalId || '').toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.fullName.toLowerCase().includes(q)
      ) || null;
    const matchedCard =
      giftCards.find(
        (gc) =>
          isGiftCardUsable(gc) &&
          ((matchedUser && gc.ownerUserId === matchedUser.id) ||
            gc.code.toLowerCase() === q ||
            gc.code.toLowerCase().includes(q) ||
            gc.ownerName.toLowerCase().includes(q))
      ) || null;

    setWkFoundUser(matchedUser);
    setWkFoundCard(matchedCard);
    if (matchedUser) {
      setWkClientName(matchedUser.fullName);
      setWkClientPhone(matchedUser.phone || '');
    } else if (matchedCard) {
      setWkClientName(matchedCard.ownerName);
    }
    if (matchedCard) {
      const suggested = Math.min(Number(matchedCard.balanceUsd || 0), wkTotalUsd);
      setWkApplyUsd(suggested > 0 ? suggested.toFixed(2) : '0');
    }
  };

  const handleWalkinSubmit = async () => {
    setFeedback(null);
    if (wkSelectedServices.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio.' });
      return;
    }
    setWkBusy(true);
    try {
      const items = wkSelectedServices.map((srv) => ({
        id: srv.id,
        kind: 'service' as const,
        name: srv.name,
        price: Number(srv.price || 0),
        points: Number(srv.pointsAwarded || 0),
        doctor: srv.doctors?.[0] || 'Equipo VESO',
        day: wkDate,
        hour: wkHour,
        specialtyId: srv.specialtyId,
        specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
      }));
      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'walkin',
          status: wkStatus,
          patientUserId: wkFoundUser?.id || wkFoundCard?.ownerUserId || user.id,
          patientName: wkClientName.trim() || wkFoundUser?.fullName || wkFoundCard?.ownerName || 'Cliente en local',
          patientUsername: wkFoundUser?.username || '',
          patientNationalId: wkFoundUser?.nationalId || '',
          patientPhone: wkClientPhone.trim() || wkFoundUser?.phone || '',
          scheduledDate: wkDate,
          scheduledTime: wkHour,
          items,
          totalUsd: wkTotalUsd,
          pointsEarned: wkTotalPts,
          giftCardId: wkUseCard && wkFoundCard ? wkFoundCard.id : null,
          giftCardCode: wkUseCard && wkFoundCard ? wkFoundCard.code : null,
          giftCardDiscountUsd: wkDeductUsdNum,
          giftCardUsedUsd: wkDeductUsdNum,
          giftCardPointsUsed: wkDeductPtsNum,
          deductGiftCardNow: wkUseCard && Boolean(wkFoundCard) && (wkDeductUsdNum > 0 || wkDeductPtsNum > 0),
          finalUsd: wkRemainingUsd,
          extraDueUsd: wkRemainingUsd,
          paymentNote: wkNote.trim(),
        }),
      });
      setWkSelectedIds([]);
      setWkGcQuery('');
      setWkSearched(false);
      setWkFoundUser(null);
      setWkFoundCard(null);
      setWkUseCard(false);
      setWkApplyUsd('');
      setWkApplyPts('');
      setWkClientName('');
      setWkClientPhone('');
      setWkNote('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      clearETagCache('/api/users');
      await loadOccupiedForDate(wkDate);
      onRefreshData();
      setFeedback({ ok: true, text: 'Servicio en local registrado correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo registrar el servicio.' });
    } finally {
      setWkBusy(false);
    }
  };

  // ---------- STAFF TAB 3: AGENDAR PARA PACIENTE ----------
  const agPatientsList = useMemo(() => {
    const q = agPatientQuery.trim().toLowerCase();
    const patients = allUsers.filter((u) => u.role === 'paciente' && !u.deletedAt && u.isActive);
    if (!q) return patients.slice(0, 8);
    return patients
      .filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          (u.nationalId || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allUsers, agPatientQuery]);

  const agPatientCard = useMemo(() => {
    if (!agSelectedPatient) return null;
    return giftCards.find((g) => g.ownerUserId === agSelectedPatient.id && isGiftCardUsable(g)) || null;
  }, [agSelectedPatient, giftCards]);

  const agSelectedServices = useMemo(
    () => services.filter((s) => agSelectedIds.includes(s.id)),
    [services, agSelectedIds]
  );
  const agFilteredServices = useMemo(
    () => services.filter((s) => agSpecFilter === 'todas' || s.specialtyId === agSpecFilter),
    [services, agSpecFilter]
  );
  const agHours = useMemo(() => buildHourOptions(agSelectedServices), [agSelectedServices]);
  const agOccupied = occupiedByDate[agDate] || new Set<string>();
  const agBlocked = blockedByDate[agDate] || {};
  const agTotalUsd = useMemo(
    () => Number(agSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0).toFixed(2)),
    [agSelectedServices]
  );
  const agTotalPts = useMemo(
    () => agSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [agSelectedServices]
  );
  const agDiscountUsd =
    agUseCard && agPatientCard
      ? Math.min(Number(agApplyUsd || agPatientCard.balanceUsd), Number(agPatientCard.balanceUsd), agTotalUsd)
      : 0;
  const agFinalUsd = Math.max(0, Number((agTotalUsd - agDiscountUsd).toFixed(2)));

  const handleStaffBookSubmit = async () => {
    setFeedback(null);
    if (!agGuestMode && !agSelectedPatient) {
      setFeedback({ ok: false, text: 'Selecciona un paciente o activa datos manuales.' });
      return;
    }
    if (agGuestMode && !agGuestName.trim()) {
      setFeedback({ ok: false, text: 'Ingresa el nombre del paciente.' });
      return;
    }
    if (agSelectedServices.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio.' });
      return;
    }
    if (!agHour || agOccupied.has(normalizeHour(agHour))) {
      setFeedback({ ok: false, text: 'Elige una hora disponible.' });
      return;
    }

    setAgBusy(true);
    try {
      const items = agSelectedServices.map((srv) => ({
        id: srv.id,
        kind: 'service' as const,
        name: srv.name,
        price: Number(srv.price || 0),
        points: Number(srv.pointsAwarded || 0),
        doctor: srv.doctors?.[0] || 'Equipo VESO',
        day: agDate,
        hour: agHour,
        specialtyId: srv.specialtyId,
        specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
      }));

      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'agendado_staff',
          status: agStatus,
          patientUserId: agGuestMode ? user.id : agSelectedPatient!.id,
          patientName: agGuestMode ? agGuestName.trim() : agSelectedPatient!.fullName,
          patientUsername: agGuestMode ? '' : agSelectedPatient!.username,
          patientNationalId: agGuestMode ? agGuestCedula.trim() : agSelectedPatient!.nationalId || '',
          patientPhone: agGuestMode ? agGuestPhone.trim() : agSelectedPatient!.phone || '',
          scheduledDate: agDate,
          scheduledTime: agHour,
          items,
          totalUsd: agTotalUsd,
          pointsEarned: agTotalPts,
          giftCardId: agUseCard && agPatientCard ? agPatientCard.id : null,
          giftCardCode: agUseCard && agPatientCard ? agPatientCard.code : null,
          giftCardDiscountUsd: agDiscountUsd,
          giftCardUsedUsd: agDiscountUsd,
          deductGiftCardNow: agUseCard && Boolean(agPatientCard) && agDeductNow && agDiscountUsd > 0,
          finalUsd: agFinalUsd,
          extraDueUsd: agFinalUsd,
          paymentNote: agNote.trim(),
        }),
      });

      setAgSelectedPatient(null);
      setAgPatientQuery('');
      setAgGuestName('');
      setAgGuestCedula('');
      setAgGuestPhone('');
      setAgSelectedIds([]);
      setAgHour('');
      setAgUseCard(false);
      setAgDeductNow(false);
      setAgApplyUsd('');
      setAgNote('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      await loadOccupiedForDate(agDate);
      onRefreshData();
      setFeedback({ ok: true, text: 'Reservación agendada y sincronizada en tiempo real.' });
      setStaffTab('reservaciones');
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo agendar.' });
    } finally {
      setAgBusy(false);
    }
  };

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const openDetailModal = (b: BookingRecord) => {
    setDetailBooking(b);
    setConfirmDeleteId(null);
    const pendingExtra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
    setModalDeductUsd(pendingExtra > 0 ? pendingExtra.toFixed(2) : '');
    // Los puntos vienen prellenados con lo que valen los servicios solicitados:
    // el del servicio si es uno, o la suma si son varios. Siguen siendo editables.
    const itemsPoints = (b.items || []).reduce((sum, it) => sum + Number(it.points || 0), 0);
    const points = itemsPoints > 0 ? itemsPoints : Number(b.pointsEarned || 0);
    setModalDeductPts(points > 0 ? String(Math.round(points)) : '');
  };

  // =========================================================================
  // VISTA PACIENTE
  // =========================================================================
  if (!isOperational) {
    return (
      <div className="space-y-5 min-w-0 veso-fade-in">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#412a56]">
            <CalendarDays className="h-6 w-6 shrink-0 text-[#e290a5]" />
            <span>Reservación y citas</span>
          </h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            Selecciona uno o varios servicios, elige el día y una hora disponible para tu reservación.
          </p>
        </div>

        {feedback && (
          <div
            className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
              feedback.ok
                ? 'bg-[#412a56] text-white'
                : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
            }`}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb5c0]" />
            <span className="min-w-0 break-words">{feedback.text}</span>
          </div>
        )}

        {/* Punto 15: recomendación de paquete al paciente */}
        {patBestPackage && !hidePkgBanner && (
          <section className="rounded-3xl border border-[#e290a5] bg-[#412a56] p-4 sm:p-5 text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#ffb5c0]">
                  <Sparkles className="h-3.5 w-3.5" /> Recomendado para ti
                </p>
                <p className="mt-1 text-base font-bold">Ahorra eligiendo un paquete</p>
                <p className="mt-1 text-xs text-white/80">
                  {patBestPackage.title} · ahorras $
                  {Math.max(
                    0,
                    Number(patBestPackage.originalPrice || 0) - Number(patBestPackage.promoPrice || 0)
                  ).toFixed(2)}{' '}
                  · +{patBestPackage.pointsAwarded} pts
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHidePkgBanner(true)}
                aria-label="Ocultar recomendación"
                className="shrink-0 rounded-lg p-1 text-white/70 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPatSpecFilter('todas');
                  document
                    .getElementById('veso-paquetes')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
                className="min-h-[40px] rounded-xl bg-[#ffb5c0] px-4 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                Ver paquetes
              </button>
              <button
                type="button"
                onClick={() => toggleId(patComboIds, patBestPackage.id, setPatComboIds)}
                className={`min-h-[40px] rounded-xl border px-4 text-xs font-bold cursor-pointer ${
                  patComboIds.includes(patBestPackage.id)
                    ? 'border-[#ffb5c0] bg-white/15 text-white'
                    : 'border-white/40 text-white hover:bg-white/10'
                }`}
              >
                {patComboIds.includes(patBestPackage.id) ? 'Paquete agregado ✓' : 'Agregar este paquete'}
              </button>
              <span className="text-xs font-bold tabular-nums text-white/85">
                ${Number(patBestPackage.promoPrice || 0).toFixed(2)}{' '}
                <s className="font-medium text-white/50">
                  ${Number(patBestPackage.originalPrice || 0).toFixed(2)}
                </s>
              </span>
            </div>
          </section>
        )}

        {/* 1. Servicios con filtro por especialidad */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">1. Elige uno o varios servicios</h3>
            <span className="rounded-xl bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56] tabular-nums">
              {patSelectedIds.length + patComboIds.length} seleccionados
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setPatSpecFilter('todas')}
              className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                patSpecFilter === 'todas'
                  ? 'bg-[#412a56] text-[#ffb5c0]'
                  : 'border border-[#e5dce9] bg-white text-[#412a56]'
              }`}
            >
              Todas
            </button>
            {specialties.map((sp) => (
              <button
                key={sp.id}
                type="button"
                onClick={() => setPatSpecFilter(sp.id)}
                className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                  patSpecFilter === sp.id
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                {sp.name}
              </button>
            ))}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {filteredPatientServices.map((srv) => {
              const selected = patSelectedIds.includes(srv.id);
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => toggleId(patSelectedIds, srv.id, setPatSelectedIds)}
                  className={`flex w-full min-w-0 items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#412a56] bg-[#412a56] text-white'
                      : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-bold break-words">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          selected
                            ? 'border-[#ffb5c0] bg-[#ffb5c0] text-[#412a56]'
                            : 'border-[#e5dce9] bg-[#fff0f3]'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="truncate">{srv.name}</span>
                    </p>
                    <p className={`mt-1 text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                      {specNameById.get(srv.specialtyId) || 'VESO'}
                      {srv.durationMinutes > 0 ? ` · ${srv.durationMinutes} min` : ''} · +{srv.pointsAwarded} pts
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold tabular-nums">
                    ${Number(srv.price || 0).toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>

          {combos.length > 0 && patSpecFilter === 'todas' && (
            <div id="veso-paquetes" className="border-t border-[#e5dce9] pt-4 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wide text-[#e290a5]">Paquetes promocionales</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {combos.map((cb) => {
                  const selected = patComboIds.includes(cb.id);
                  return (
                    <button
                      key={cb.id}
                      type="button"
                      onClick={() => toggleId(patComboIds, cb.id, setPatComboIds)}
                      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#412a56] bg-[#412a56] text-white'
                          : 'border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{cb.title}</p>
                        <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#412a56]/70'}`}>
                          Paquete · +{cb.pointsAwarded} pts
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums">
                        ${Number(cb.promoPrice || 0).toFixed(2)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 2. Día y hora */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">2. Elige día y hora</h3>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
              <Calendar className="h-4 w-4 text-[#e290a5]" />
              Día de tu reservación
            </label>
            <input
              type="date"
              min={todayIsoDate()}
              value={patDate}
              onChange={(e) => {
                setPatDate(e.target.value);
                setPatHour('');
              }}
              className="mt-1.5 w-full max-w-xs min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
            />
          </div>

          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
              <Clock className="h-4 w-4 text-[#e290a5]" />
              Horas para {patDate}
              <span className="ml-auto text-[11px] font-medium text-[#1d1822]/55">
                En gris = no disponible
              </span>
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {patHours.map((h) => {
                const blocked = Boolean(patBlocked[normalizeHour(h)]);
                const busy = patOccupied.has(normalizeHour(h));
                const active = patHour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={busy}
                    onClick={() => setPatHour(h)}
                    title={blocked && patBlocked[normalizeHour(h)] ? patBlocked[normalizeHour(h)] : undefined}
                    className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                      blocked
                        ? 'border-dashed border-[#c9b8d4] bg-[#efe9f3] text-[#412a56]/70 cursor-not-allowed'
                        : busy
                          ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                          : active
                            ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                            : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                    }`}
                  >
                    <span>{h}</span>
                    <span className="text-[10px] font-medium">
                      {blocked ? 'No disponible' : busy ? 'Ocupada' : active ? 'Elegida' : 'Libre'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. VESO Wallet y confirmación */}
        <section className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">3. Resumen y confirmación</h3>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#412a56] tabular-nums">
              <Award className="h-4 w-4 text-[#e290a5]" />+{patTotalPoints} pts
            </span>
          </div>

          {patCanShowGiftCard && (
            <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CreditCard className="h-5 w-5 shrink-0 text-[#e290a5]" />
                  <span className="text-sm font-bold text-[#412a56]">¿Deseas usar tu {patCardLabel}?</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPatUseGiftCard((v) => !v)}
                  className={`min-h-[38px] rounded-xl px-4 text-xs font-bold transition-colors cursor-pointer ${
                    patUseGiftCard
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'bg-[#ffb5c0] text-[#412a56]'
                  }`}
                >
                  {patUseGiftCard ? `Usando ${patCardLabel} ✓` : `Usar ${patCardLabel}`}
                </button>
              </div>

              {patUseGiftCard && (
                <div className="space-y-2 border-t border-[#e5dce9] pt-3">
                  {myActiveGiftCards.length === 0 ? (
                    <p className="text-xs font-semibold text-[#412a56]/75">
                      No tienes saldo disponible en tu tarjeta VESO en este momento.
                    </p>
                  ) : (
                    <>
                      {myActiveGiftCards.length > 1 && (
                        <select
                          value={patActiveCard?.id || ''}
                          onChange={(e) => setPatSelectedCardId(e.target.value)}
                          className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56]"
                        >
                          {myActiveGiftCards.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.code} · Saldo ${c.balanceUsd.toFixed(2)} · {c.points} pts
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-xl bg-[#fff0f3] p-2.5">
                          <p className="text-[#412a56]/70">Saldo disponible</p>
                          <p
                            className={`text-base font-bold tabular-nums ${
                              patCardInsufficient ? 'text-[#c0243f]' : 'text-[#412a56]'
                            }`}
                          >
                            ${patCardBalance.toFixed(2)}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#fff0f3] p-2.5">
                          <p className="text-[#412a56]/70">Puntos</p>
                          <p className="text-base font-bold text-[#412a56] tabular-nums">
                            {patCardPoints} pts
                          </p>
                        </div>
                      </div>
                      {patCardInsufficient ? (
                        <div className="flex items-start gap-2 rounded-xl border border-[#c0243f] bg-white p-3 text-xs font-semibold text-[#c0243f]">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p>
                            Tu saldo no alcanza: te faltan{' '}
                            <span className="font-bold tabular-nums">${patShortUsd.toFixed(2)} USD</span>. Recarga tu{' '}
                            {patCardLabel} o paga ese valor en efectivo en caja.
                          </p>
                        </div>
                      ) : patTotalUsd > 0 ? (
                        <p className="text-xs font-semibold text-[#412a56]">
                          Tu saldo cubre el 100% de esta reservación (${patTotalUsd.toFixed(2)}). Quedará pendiente hasta confirmación.
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <input
            type="text"
            value={patNote}
            onChange={(e) => setPatNote(e.target.value)}
            placeholder="Nota adicional para tu cita (opcional)"
            className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm"
          />

          <div className="space-y-1.5 rounded-2xl bg-white p-3.5 text-sm">
            <div className={`flex justify-between ${patCardInsufficient ? 'text-[#c0243f]' : 'text-[#1d1822]/75'}`}>
              <span>Total servicios</span>
              <span className="font-semibold tabular-nums">${patTotalUsd.toFixed(2)}</span>
            </div>
            {patUseGiftCard && patGiftCardApplied > 0 && (
              <div className="flex justify-between text-[#412a56]">
                <span>A cubrir con tu saldo</span>
                <span className="font-semibold tabular-nums">-${patGiftCardApplied.toFixed(2)}</span>
              </div>
            )}
            <div
              className={`flex justify-between border-t border-[#e5dce9] pt-2 text-base font-bold ${
                patCardInsufficient ? 'text-[#c0243f]' : 'text-[#412a56]'
              }`}
            >
              <span>{patUseGiftCard && patActiveCard ? 'Valor extra a pagar' : 'Total estimado'}</span>
              <span className="tabular-nums">${patExtraUsd.toFixed(2)}</span>
            </div>
            {patCardInsufficient && (
              <p className="text-[11px] font-bold text-[#c0243f]">
                Ese valor extra se paga en caja (efectivo) al llegar, o recarga tu {patCardLabel}.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={patBusy}
            onClick={handlePatientConfirm}
            className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
          >
            {patBusy ? 'Guardando reservación…' : 'Confirmar reservación'}
          </button>
        </section>

        {/* Mis reservaciones */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">Mis reservaciones</h3>
            <button
              type="button"
              onClick={() => {
                clearETagCache('/api/bookings');
                onRefreshData();
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Actualizar estado
            </button>
          </div>
          {bookings.length === 0 ? (
            <p className="rounded-2xl bg-[#fff0f3] p-4 text-center text-sm text-[#412a56]/70">
              Aún no tienes reservaciones registradas.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {bookings.map((b) => {
                const bDate = b.scheduledDate || b.items[0]?.day || '';
                const bHour = b.scheduledTime || b.items[0]?.hour || '';
                const extra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
                return (
                  <div
                    key={b.id}
                    className="rounded-2xl border border-[#e5dce9] bg-white p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-sm font-bold text-[#412a56] break-words">
                        {b.items.map((i) => i.name).join(', ')}
                      </p>
                      <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${statusPillClass(b.status)}`}>
                        {b.status === 'pendiente'
                          ? 'Pendiente de confirmación'
                          : b.status === 'confirmada'
                            ? 'Confirmada'
                            : b.status === 'completada'
                              ? 'Completada'
                              : b.status === 'cancelada'
                                ? 'Cancelada'
                                : b.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#1d1822]/70 tabular-nums">
                      {bDate} · {bHour} · Total ${Number(b.totalUsd || 0).toFixed(2)}
                    </p>
                    {b.giftCardCode && (
                      <p className="text-xs font-semibold text-[#412a56] tabular-nums">
                        Tarjeta: {b.giftCardCode} (-${Number(b.giftCardDiscountUsd || 0).toFixed(2)})
                        {extra > 0 ? ` · Extra $${extra.toFixed(2)}` : ''}
                      </p>
                    )}
                    {b.status === 'pendiente' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <a
                          href={buildWhatsappUrl(
                            config.contactWhatsapp,
                            `Hola VESO Integral, tengo una reservación pendiente el ${bDate} a las ${bHour} (${b.items.map((i) => i.name).join(', ')}).${extra > 0 ? ` Valor pendiente: $${extra.toFixed(2)}.` : ''}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => handleUpdateBookingStatus(b.id, 'cancelada')}
                          className="min-h-[34px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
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
        </section>

        {/* Modal de resultado (aviso de saldo insuficiente o confirmación pendiente) */}
        {patResultModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setPatResultModal(null)}
          >
            <div
              className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-4 veso-fade-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {patResultModal.insufficient ? (
                    <AlertTriangle className="h-6 w-6 shrink-0 text-[#e290a5]" />
                  ) : (
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-[#412a56]" />
                  )}
                  <h3 className="text-lg font-bold text-[#412a56]">
                    {patResultModal.insufficient
                      ? 'Saldo insuficiente en tu tarjeta'
                      : 'Reservación pendiente registrada'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPatResultModal(null)}
                  className="text-[#412a56] cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="rounded-2xl bg-[#fff0f3] p-4 space-y-1.5 text-sm text-[#412a56]">
                <p className="font-semibold">{patResultModal.servicesSummary}</p>
                <p className="text-xs text-[#412a56]/75 tabular-nums">
                  {patResultModal.date} · {patResultModal.hour}
                </p>
                <div className="flex justify-between pt-2 text-xs tabular-nums">
                  <span>Costo total:</span>
                  <span className="font-bold">${patResultModal.totalUsd.toFixed(2)}</span>
                </div>
                {patResultModal.insufficient && (
                  <>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span>Saldo en tu tarjeta:</span>
                      <span className="font-bold">${patResultModal.cardBalanceUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span>Puntos actuales:</span>
                      <span className="font-bold">{patResultModal.cardPoints} pts</span>
                    </div>
                    <div className="flex justify-between border-t border-[#e290a5]/50 pt-2 text-base font-bold tabular-nums">
                      <span>Valor extra para completar:</span>
                      <span>${patResultModal.extraUsd.toFixed(2)}</span>
                    </div>
                  </>
                )}
              </div>

              <p className="text-xs text-[#1d1822]/75">
                {patResultModal.insufficient
                  ? 'Tu reservación quedó en estado PENDIENTE. Con el comprobante de pago, el equipo confirma tu cita.'
                  : 'Tu reservación quedó en estado PENDIENTE hasta que el personal la confirme.'}
              </p>

              <PaymentProofNotice
                whatsapp={config.contactWhatsapp}
                waText={`Hola VESO Integral, acabo de reservar ${patResultModal.servicesSummary} para el ${patResultModal.date} a las ${patResultModal.hour}.${
                  patResultModal.insufficient
                    ? ` Mi saldo VESO no alcanza y deseo pagar el valor extra de $${patResultModal.extraUsd.toFixed(2)} para confirmar. Adjunto mi comprobante de pago.`
                    : ' Adjunto mi comprobante de pago para que confirmen mi cita.'
                }`}
              />

              <button
                type="button"
                onClick={() => setPatResultModal(null)}
                className="min-h-[44px] w-full rounded-xl border border-[#e5dce9] px-5 text-sm font-bold text-[#412a56] cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VISTA OPERATIVA: EMPLEADO / GERENTE / ADMIN / SUPERADMIN (3 PESTAÑAS)
  // =========================================================================
  return (
    <div className="space-y-5 min-w-0 veso-fade-in">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#412a56]">
          <CalendarDays className="h-6 w-6 shrink-0 text-[#e290a5]" />
          <span>Reservación y citas</span>
        </h2>
        <p className="mt-1 text-sm text-[#1d1822]/75">
          Administra reservaciones, registra servicios en local y agenda citas para pacientes en tiempo real.
        </p>
      </div>

      {/* Pestañas adaptadas al ancho completo del móvil */}
      <div
        className={`grid gap-1.5 rounded-2xl border border-[#e5dce9] bg-[#fff0f3] p-1.5 ${
          isManager ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        {(
          [
            { id: 'reservaciones', label: 'Reservaciones' },
            { id: 'servicios', label: 'Servicios' },
            { id: 'agendar', label: 'Agendar' },
            ...(isManager ? [{ id: 'bloqueos', label: 'Bloqueos' }] : []),
          ] as Array<{ id: StaffTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setStaffTab(t.id);
              setFeedback(null);
            }}
            className={`min-h-[42px] rounded-xl px-2 text-xs font-bold transition-colors cursor-pointer sm:text-sm ${
              staffTab === t.id
                ? 'bg-[#412a56] text-[#ffb5c0]'
                : 'text-[#412a56] hover:bg-white'
            }`}
          >
            <span className="block truncate">{t.label}</span>
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
          }`}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb5c0]" />
          <span className="min-w-0 break-words">{feedback.text}</span>
        </div>
      )}

      {/* ---------------- PESTAÑA 1: RESERVACIONES ---------------- */}
      {staffTab === 'reservaciones' && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#412a56]">
              <Filter className="h-3.5 w-3.5 text-[#e290a5]" />
              Filtros de reservaciones
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                value={fltCedula}
                onChange={(e) => setFltCedula(e.target.value)}
                placeholder="Buscar por cédula"
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
              />
              <input
                type="text"
                value={fltUsuario}
                onChange={(e) => setFltUsuario(e.target.value)}
                placeholder="Buscar por usuario o nombre"
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
              />
              <div className="flex gap-1.5">
                <input
                  type="date"
                  value={fltDate}
                  onChange={(e) => setFltDate(e.target.value)}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
                />
                {fltDate && (
                  <button
                    type="button"
                    onClick={() => setFltDate('')}
                    className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-[#e5dce9] text-[#412a56] cursor-pointer"
                    aria-label="Limpiar fecha"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <select
                value={fltSpecialty}
                onChange={(e) => setFltSpecialty(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56]"
              >
                <option value="todas">Todas las especialidades</option>
                {specialties.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['todas', 'pendiente', 'confirmada', 'completada', 'cancelada'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFltStatus(st)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold capitalize cursor-pointer ${
                    fltStatus === st
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredStaffBookings.length === 0 ? (
            <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-6 text-center text-sm text-[#412a56]/75">
              No hay reservaciones con los filtros actuales.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredStaffBookings.map((b) => {
                const bDate = b.scheduledDate || b.items[0]?.day || '';
                const bHour = b.scheduledTime || b.items[0]?.hour || '';
                const extra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openDetailModal(b)}
                    className="w-full min-w-0 rounded-3xl border border-[#e5dce9] bg-white p-4 text-left transition-colors hover:border-[#e290a5] cursor-pointer space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#412a56]">{b.patientName}</p>
                        <p className="truncate text-[11px] text-[#1d1822]/65">
                          {b.patientUsername ? `@${b.patientUsername}` : 'Sin usuario'}
                          {b.patientNationalId ? ` · CI ${b.patientNationalId}` : ''}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold capitalize ${statusPillClass(b.status)}`}>
                        {b.status}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-[#412a56] line-clamp-2 break-words">
                      {b.items.map((i) => i.name).join(', ')}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#e5dce9] pt-2 text-[11px]">
                      <span className="font-semibold text-[#412a56] tabular-nums">
                        {bDate} · {bHour}
                      </span>
                      <span className="rounded-lg bg-[#fff0f3] px-2 py-0.5 font-bold text-[#412a56]">
                        {sourceLabel(b.source)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs tabular-nums">
                      <span className="font-bold text-[#412a56]">
                        Total: ${Number(b.totalUsd || 0).toFixed(2)}
                      </span>
                      {b.giftCardCode && (
                        <span className="font-semibold text-[#e290a5]">
                          GC {b.giftCardCode} (-${Number(b.giftCardDiscountUsd || 0).toFixed(2)})
                        </span>
                      )}
                      {extra > 0 && b.status === 'pendiente' && b.giftCardCode && (
                        <span className="rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[11px] font-bold text-[#412a56]">
                          Extra ${extra.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------- PESTAÑA 2: SERVICIOS (WALK-IN) ---------------- */}
      {staffTab === 'servicios' && (
        <div className="space-y-4">
          {/* Disponibilidad actual */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#412a56]">Atención en el momento</h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-bold ${
                  wkHourBusy
                    ? 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                    : 'bg-[#412a56] text-[#ffb5c0]'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                {wkHourBusy ? `Hora ${wkHour} ocupada` : `Hora ${wkHour} disponible`}
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Fecha</label>
                <input
                  type="date"
                  value={wkDate}
                  onChange={(e) => setWkDate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm text-[#412a56]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Hora</label>
                <select
                  value={wkHour}
                  onChange={(e) => setWkHour(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
                >
                  {DEFAULT_HOURS.map((h) => (
                    <option key={h} value={h}>
                      {h}{' '}
                      {wkBlocked[h]
                        ? '(No disponible)'
                        : wkOccupied.has(h)
                          ? '(Ocupada)'
                          : '(Disponible)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Selección de servicios */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#412a56]">1. Selecciona uno o varios servicios</h3>
              <span className="rounded-xl bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56] tabular-nums">
                {wkSelectedIds.length} · ${wkTotalUsd.toFixed(2)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setWkSpecFilter('todas')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                  wkSpecFilter === 'todas'
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                Todas
              </button>
              {specialties.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setWkSpecFilter(sp.id)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                    wkSpecFilter === sp.id
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {sp.name}
                </button>
              ))}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {wkFilteredServices.map((srv) => {
                const selected = wkSelectedIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => toggleId(wkSelectedIds, srv.id, setWkSelectedIds)}
                    className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#412a56] bg-[#412a56] text-white'
                        : 'border-[#e5dce9] bg-white text-[#412a56]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{srv.name}</p>
                      <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                        {specNameById.get(srv.specialtyId) || 'VESO'} · +{srv.pointsAwarded} pts
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">
                      ${Number(srv.price || 0).toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Búsqueda de tarjeta VESO (bloqueada hasta seleccionar >= 1 servicio) */}
          <div
            className={`rounded-3xl border p-4 sm:p-5 space-y-3 transition-opacity ${
              wkGcUnlocked
                ? 'border-[#e290a5] bg-[#fff0f3]'
                : 'border-[#e5dce9] bg-[#f6f3f8] opacity-60'
            }`}
          >
            <div className="flex items-center gap-2">
              {wkGcUnlocked ? (
                <CreditCard className="h-5 w-5 shrink-0 text-[#412a56]" />
              ) : (
                <Lock className="h-5 w-5 shrink-0 text-[#412a56]/60" />
              )}
              <h3 className="text-base font-bold text-[#412a56]">
                2. Buscar tarjeta VESO (cédula o usuario)
              </h3>
            </div>
            {!wkGcUnlocked && (
              <p className="text-xs font-semibold text-[#412a56]/75">
                Selecciona al menos 1 servicio para activar la búsqueda de la tarjeta VESO.
              </p>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                disabled={!wkGcUnlocked}
                value={wkGcQuery}
                onChange={(e) => setWkGcQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && wkGcUnlocked) {
                    e.preventDefault();
                    handleWalkinSearchGiftCard();
                  }
                }}
                placeholder="Cédula o usuario del cliente"
                className="min-h-[42px] w-full min-w-0 rounded-xl border border-[#e5dce9] bg-white px-3 text-sm disabled:cursor-not-allowed"
              />
              <button
                type="button"
                disabled={!wkGcUnlocked}
                onClick={handleWalkinSearchGiftCard}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-bold text-[#ffb5c0] disabled:cursor-not-allowed cursor-pointer"
              >
                <Search className="h-4 w-4" />
                Buscar
              </button>
            </div>

            {wkGcUnlocked && wkSearched && (
              <div className="rounded-2xl bg-white p-3.5 space-y-2.5">
                {wkFoundCard ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#412a56]">{wkFoundCard.ownerName}</p>
                        <p className="text-xs font-semibold text-[#e290a5]">
                          {wkFoundCard.code} · {wkFoundCard.cardType === 'vip' ? 'VIP' : 'Temporal'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWkUseCard((v) => !v)}
                        className={`min-h-[36px] rounded-xl px-3.5 text-xs font-bold cursor-pointer ${
                          wkUseCard
                            ? 'bg-[#412a56] text-[#ffb5c0]'
                            : 'bg-[#ffb5c0] text-[#412a56]'
                        }`}
                      >
                        {wkUseCard ? 'Aplicando tarjeta ✓' : 'Usar tarjeta'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-[#fff0f3] p-2.5">
                        <p className="text-[#412a56]/70">Saldo disponible</p>
                        <p
                          className={`text-base font-bold tabular-nums ${
                            wkUsdShort > 0 ? 'text-[#c0243f]' : 'text-[#412a56]'
                          }`}
                        >
                          ${Number(wkFoundCard.balanceUsd || 0).toFixed(2)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#fff0f3] p-2.5">
                        <p className="text-[#412a56]/70">Puntos disponibles</p>
                        <p
                          className={`text-base font-bold tabular-nums ${
                            wkPtsShort > 0 ? 'text-[#c0243f]' : 'text-[#412a56]'
                          }`}
                        >
                          {wkFoundCard.points} pts
                        </p>
                      </div>
                    </div>
                    {wkUseCard && (
                      <div className="grid gap-2 sm:grid-cols-2 pt-1">
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">
                            Descontar USD (máx. ${Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd).toFixed(2)})
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)}
                            step="0.50"
                            value={wkApplyUsd}
                            onChange={(e) => setWkApplyUsd(e.target.value)}
                            className={`mt-1 min-h-[40px] w-full rounded-xl border px-3 text-sm tabular-nums ${
                              wkUsdShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">
                            Descontar puntos (opc.)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={wkFoundCard.points}
                            value={wkApplyPts}
                            onChange={(e) => setWkApplyPts(e.target.value)}
                            className={`mt-1 min-h-[40px] w-full rounded-xl border px-3 text-sm tabular-nums ${
                              wkPtsShort > 0 ? 'border-[#c0243f] text-[#c0243f] font-bold' : 'border-[#e5dce9]'
                            }`}
                          />
                        </div>
                      </div>
                    )}
                    {wkUseCard && (wkUsdShort > 0 || wkPtsShort > 0) && (
                      <p className="flex items-start gap-1.5 rounded-xl border border-[#c0243f] bg-white p-2.5 text-[11px] font-semibold text-[#c0243f]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {wkUsdShort > 0 && <>El saldo no alcanza: faltan ${wkUsdShort.toFixed(2)} USD. </>}
                          {wkPtsShort > 0 && <>Los puntos no alcanzan: faltan {wkPtsShort} pts. </>}
                          Se puede recargar la tarjeta o cobrar el resto en efectivo en caja.
                        </span>
                      </p>
                    )}
                  </>
                ) : wkFoundUser ? (
                  <p className="text-xs font-semibold text-[#412a56]">
                    Cliente encontrado: <strong>{wkFoundUser.fullName}</strong> (@{wkFoundUser.username}), pero no tiene una tarjeta VESO activa.
                  </p>
                ) : (
                  <p className="text-xs font-semibold text-[#412a56]/75">
                    No se encontró tarjeta VESO con esa cédula o usuario.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Cierre del servicio */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">3. Datos y cobro</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={wkClientName}
                onChange={(e) => setWkClientName(e.target.value)}
                placeholder="Nombre del cliente (opcional)"
                className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
              <input
                type="tel"
                value={wkClientPhone}
                onChange={(e) => setWkClientPhone(e.target.value)}
                placeholder="Teléfono (opcional)"
                className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
            </div>
            <input
              type="text"
              value={wkNote}
              onChange={(e) => setWkNote(e.target.value)}
              placeholder="Nota del servicio o método de pago (opcional)"
              className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm"
            />
            <p className="rounded-xl bg-[#f6f3f8] px-3 py-2 text-xs font-semibold text-[#412a56]">
              Al confirmar el servicio se acreditarán automáticamente los puntos al paciente y a su tarjeta VESO.
            </p>
            <div className="rounded-2xl bg-[#fff0f3] p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Subtotal servicios</span>
                <span className="font-semibold tabular-nums">${wkTotalUsd.toFixed(2)}</span>
              </div>
              {wkDeductUsdNum > 0 && (
                <div className="flex justify-between text-[#412a56]">
                  <span>Descuento tarjeta VESO</span>
                  <span className="font-semibold tabular-nums">-${wkDeductUsdNum.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#e290a5]/50 pt-1.5 text-base font-bold text-[#412a56]">
                <span>A cobrar</span>
                <span className="tabular-nums">${wkRemainingUsd.toFixed(2)}</span>
              </div>
            </div>
            <button
              type="button"
              disabled={wkBusy}
              onClick={handleWalkinSubmit}
              className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] disabled:opacity-60 cursor-pointer"
            >
              {wkBusy ? 'Confirmando…' : 'Confirmar servicio (+pts)'}
            </button>
          </div>
        </div>
      )}

      {/* ---------------- PESTAÑA 3: AGENDAR PARA PACIENTE ---------------- */}
      {staffTab === 'agendar' && (
        <div className="space-y-4">
          {/* 1. Seleccionar paciente */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-base font-bold text-[#412a56]">
                <UserPlus className="h-5 w-5 text-[#e290a5]" />
                1. Paciente
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAgGuestMode((v) => !v);
                  setAgSelectedPatient(null);
                  setAgUseCard(false);
                }}
                className="min-h-[34px] rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                {agGuestMode ? 'Buscar paciente registrado' : 'Ingresar datos manuales'}
              </button>
            </div>

            {agGuestMode ? (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={agGuestName}
                  onChange={(e) => setAgGuestName(e.target.value)}
                  placeholder="Nombre completo *"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                <input
                  type="text"
                  value={agGuestCedula}
                  onChange={(e) => setAgGuestCedula(e.target.value)}
                  placeholder="Cédula"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                <input
                  type="tel"
                  value={agGuestPhone}
                  onChange={(e) => setAgGuestPhone(e.target.value)}
                  placeholder="WhatsApp / teléfono"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
            ) : (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={agPatientQuery}
                  onChange={(e) => setAgPatientQuery(e.target.value)}
                  placeholder="Buscar por nombre, usuario o cédula"
                  className="min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                {agSelectedPatient ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#412a56] bg-[#fff0f3] p-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-[#412a56]">
                        <UserCheck className="h-4 w-4 text-[#e290a5]" />
                        {agSelectedPatient.fullName}
                      </p>
                      <p className="text-xs text-[#412a56]/75">
                        @{agSelectedPatient.username}
                        {agSelectedPatient.nationalId ? ` · CI ${agSelectedPatient.nationalId}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAgSelectedPatient(null);
                        setAgUseCard(false);
                      }}
                      className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#412a56] cursor-pointer"
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {agPatientsList.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setAgSelectedPatient(p);
                          setAgUseCard(false);
                        }}
                        className="rounded-xl border border-[#e5dce9] bg-white p-2.5 text-left hover:border-[#e290a5] cursor-pointer"
                      >
                        <p className="truncate text-xs font-bold text-[#412a56]">{p.fullName}</p>
                        <p className="truncate text-[11px] text-[#1d1822]/65">
                          @{p.username}
                          {p.nationalId ? ` · ${p.nationalId}` : ''}
                        </p>
                      </button>
                    ))}
                    {agPatientsList.length === 0 && (
                      <p className="text-xs text-[#412a56]/70">No se encontraron pacientes.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Servicios */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">2. Servicios</h3>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setAgSpecFilter('todas')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                  agSpecFilter === 'todas'
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                Todas
              </button>
              {specialties.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setAgSpecFilter(sp.id)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                    agSpecFilter === sp.id
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {sp.name}
                </button>
              ))}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {agFilteredServices.map((srv) => {
                const selected = agSelectedIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => toggleId(agSelectedIds, srv.id, setAgSelectedIds)}
                    className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#412a56] bg-[#412a56] text-white'
                        : 'border-[#e5dce9] bg-white text-[#412a56]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{srv.name}</p>
                      <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                        {specNameById.get(srv.specialtyId) || 'VESO'} · +{srv.pointsAwarded} pts
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">
                      ${Number(srv.price || 0).toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Fecha y hora */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">3. Día y hora disponible</h3>
            <input
              type="date"
              min={todayIsoDate()}
              value={agDate}
              onChange={(e) => {
                setAgDate(e.target.value);
                setAgHour('');
              }}
              className="min-h-[42px] w-full max-w-xs rounded-xl border border-[#e5dce9] px-3 text-sm font-semibold text-[#412a56]"
            />
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {agHours.map((h) => {
                const blocked = Boolean(agBlocked[normalizeHour(h)]);
                const busy = agOccupied.has(normalizeHour(h));
                const active = agHour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={busy}
                    onClick={() => setAgHour(h)}
                    className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                      blocked
                        ? 'border-dashed border-[#c9b8d4] bg-[#efe9f3] text-[#412a56]/70 cursor-not-allowed'
                        : busy
                          ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                          : active
                            ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                            : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                    }`}
                  >
                    <span>{h}</span>
                    <span className="text-[10px] font-medium">
                      {blocked ? 'No disponible' : busy ? 'Ocupada' : active ? 'Elegida' : 'Libre'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Tarjeta VESO opcional y confirmación */}
          <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-4 sm:p-5 space-y-3">
            {agPatientCard && (
              <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#412a56]">
                      Tarjeta: {agPatientCard.code}
                    </p>
                    <p className="text-[11px] text-[#412a56]/75 tabular-nums">
                      Saldo ${Number(agPatientCard.balanceUsd || 0).toFixed(2)} · {agPatientCard.points} pts
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAgUseCard((v) => !v);
                      setAgApplyUsd(
                        Math.min(Number(agPatientCard.balanceUsd || 0), agTotalUsd).toFixed(2)
                      );
                    }}
                    className={`min-h-[36px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                      agUseCard
                        ? 'bg-[#412a56] text-[#ffb5c0]'
                        : 'bg-[#ffb5c0] text-[#412a56]'
                    }`}
                  >
                    {agUseCard ? 'Aplicada ✓' : 'Usar tarjeta'}
                  </button>
                </div>
                {agUseCard && (
                  <div className="space-y-2">
                    <input
                      type="number"
                      min={0}
                      max={Math.min(Number(agPatientCard.balanceUsd || 0), agTotalUsd)}
                      step="0.50"
                      value={agApplyUsd}
                      onChange={(e) => setAgApplyUsd(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                    />
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#412a56]">
                      <input
                        type="checkbox"
                        checked={agDeductNow}
                        onChange={(e) => setAgDeductNow(e.target.checked)}
                      />
                      Descontar el saldo de la tarjeta ahora mismo
                    </label>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(['confirmada', 'pendiente'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAgStatus(st)}
                  className={`min-h-[36px] rounded-xl px-3.5 text-xs font-bold capitalize cursor-pointer ${
                    agStatus === st
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  Estado: {st}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={agNote}
              onChange={(e) => setAgNote(e.target.value)}
              placeholder="Nota interna o indicación (opcional)"
              className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />

            <div className="rounded-2xl bg-white p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Total servicios ({agSelectedIds.length})</span>
                <span className="font-semibold tabular-nums">${agTotalUsd.toFixed(2)}</span>
              </div>
              {agDiscountUsd > 0 && (
                <div className="flex justify-between text-[#412a56]">
                  <span>Tarjeta VESO</span>
                  <span className="font-semibold tabular-nums">-${agDiscountUsd.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#e5dce9] pt-1.5 text-base font-bold text-[#412a56]">
                <span>Restante</span>
                <span className="tabular-nums">${agFinalUsd.toFixed(2)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={agBusy}
              onClick={handleStaffBookSubmit}
              className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] disabled:opacity-60 cursor-pointer"
            >
              {agBusy ? 'Agendando…' : 'Agendar reservación'}
            </button>
          </div>
        </div>
      )}

      {/* ---------------- MODAL DETALLE RESERVACIÓN (STAFF) ---------------- */}
      {detailBooking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setDetailBooking(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl space-y-4 veso-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-[#412a56] break-words">
                  {detailBooking.patientName}
                </h3>
                <p className="text-xs text-[#1d1822]/65">
                  {detailBooking.patientUsername ? `@${detailBooking.patientUsername}` : 'Sin usuario'}
                  {detailBooking.patientNationalId ? ` · CI ${detailBooking.patientNationalId}` : ''}
                  {detailBooking.patientPhone ? ` · ${detailBooking.patientPhone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#fff0f3] text-[#412a56] cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-lg px-2.5 py-1 text-xs font-bold capitalize ${statusPillClass(detailBooking.status)}`}>
                {detailBooking.status}
              </span>
              <span className="rounded-lg bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56]">
                {sourceLabel(detailBooking.source)}
              </span>
              <span className="rounded-lg border border-[#e5dce9] px-2.5 py-1 text-xs font-semibold text-[#412a56] tabular-nums">
                {detailBooking.scheduledDate || detailBooking.items[0]?.day} ·{' '}
                {detailBooking.scheduledTime || detailBooking.items[0]?.hour}
              </span>
            </div>

            <div className="rounded-2xl bg-[#fff0f3] p-3.5 space-y-2">
              <p className="text-xs font-bold text-[#412a56]">Servicios incluidos</p>
              {detailBooking.items.map((it, idx) => (
                <div key={`${it.id}-${idx}`} className="flex justify-between gap-2 text-xs text-[#412a56]">
                  <span className="min-w-0 break-words">
                    {it.name} {it.specialtyName ? `(${it.specialtyName})` : ''}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">${Number(it.price || 0).toFixed(2)}</span>
                </div>
              ))}
              <div className="space-y-1 border-t border-[#e290a5]/50 pt-2 text-xs tabular-nums">
                <div className="flex justify-between font-bold text-[#412a56]">
                  <span>Total</span>
                  <span>${Number(detailBooking.totalUsd || 0).toFixed(2)}</span>
                </div>
                {Number(detailBooking.giftCardDiscountUsd || 0) > 0 && (
                  <div className="flex justify-between text-[#412a56]">
                    <span>
                      Tarjeta {detailBooking.giftCardCode || ''}
                      {detailBooking.giftCardDeducted ? ' (descontada)' : ' (por descontar)'}
                    </span>
                    <span>-${Number(detailBooking.giftCardDiscountUsd || 0).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-[#412a56]">
                  <span>Valor extra / restante</span>
                  <span>${Number(detailBooking.extraDueUsd ?? detailBooking.finalUsd ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[#412a56]/75">
                  <span>Puntos a otorgar</span>
                  <span>
                    +{detailBooking.pointsEarned} pts {detailBooking.pointsAwardedDone ? '✓' : ''}
                  </span>
                </div>
              </div>
            </div>

            {detailBooking.paymentNote && (
              <div className="rounded-2xl border border-[#e5dce9] p-3 text-xs text-[#1d1822]/80">
                <strong className="text-[#412a56]">Nota:</strong> {detailBooking.paymentNote}
              </div>
            )}

            {/* Administración de la tarjeta vinculada */}
            {linkedDetailCard && detailBooking.status !== 'cancelada' && (
              <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#412a56]">
                    <Sparkles className="h-4 w-4 text-[#e290a5]" />
                    <span>Tarjeta {linkedDetailCard.code}</span>
                  </div>
                  <span className="text-xs font-bold text-[#412a56] tabular-nums">
                    ${Number(linkedDetailCard.balanceUsd || 0).toFixed(2)} · {linkedDetailCard.points} pts
                  </span>
                </div>
                {(() => {
                  const usdShort = Math.max(
                    0,
                    Number((Number(modalDeductUsd || 0) - Number(linkedDetailCard.balanceUsd || 0)).toFixed(2))
                  );
                  const ptsShort = Math.max(
                    0,
                    Math.round(Number(modalDeductPts || 0)) - Number(linkedDetailCard.points || 0)
                  );
                  const short = usdShort > 0 || ptsShort > 0;
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={0}
                          max={linkedDetailCard.balanceUsd}
                          step="0.50"
                          value={modalDeductUsd}
                          onChange={(e) => setModalDeductUsd(e.target.value)}
                          placeholder="USD a descontar"
                          className={`min-h-[38px] rounded-xl border px-3 text-xs tabular-nums ${
                            usdShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                          }`}
                        />
                        <input
                          type="number"
                          min={0}
                          max={linkedDetailCard.points}
                          value={modalDeductPts}
                          onChange={(e) => setModalDeductPts(e.target.value)}
                          placeholder="Pts a descontar"
                          className={`min-h-[38px] rounded-xl border px-3 text-xs tabular-nums ${
                            ptsShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                          }`}
                        />
                      </div>
                      {short && (
                        <p className="flex items-start gap-1.5 rounded-xl border border-[#c0243f] bg-[#fff0f3] p-2 text-[11px] font-semibold text-[#c0243f]">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            {usdShort > 0 && <>El saldo no alcanza: faltan ${usdShort.toFixed(2)} USD. </>}
                            {ptsShort > 0 && <>Los puntos no alcanzan: faltan {ptsShort} pts. </>}
                            Recarga la tarjeta o cobra el resto en efectivo en caja.
                          </span>
                        </p>
                      )}
                    </>
                  );
                })()}
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={handleApplyGiftCardInModal}
                  className="w-full min-h-[38px] rounded-xl bg-[#ffb5c0] text-xs font-bold text-[#412a56] disabled:opacity-60 cursor-pointer"
                >
                  Descontar de la tarjeta
                </button>
              </div>
            )}

            {/* Acciones */}
            <div className="grid grid-cols-2 gap-2">
              {(detailBooking.status === 'pendiente' ||
                (detailBooking.status === 'confirmada' && !detailBooking.pointsAwardedDone && detailBooking.pointsEarned > 0)) && (
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={() => handleUpdateBookingStatus(detailBooking.id, 'confirmada')}
                  className="col-span-2 min-h-[44px] rounded-xl bg-[#412a56] text-xs font-bold text-[#ffb5c0] hover:bg-[#352147] cursor-pointer"
                >
                  {detailBooking.pointsEarned > 0 && !detailBooking.pointsAwardedDone
                    ? `Confirmar (+${detailBooking.pointsEarned} pts)`
                    : 'Confirmar'}
                </button>
              )}
              <a
                href={buildWhatsappUrl(
                  detailBooking.patientPhone || config.contactWhatsapp,
                  `Hola ${detailBooking.patientName}, te escribimos de VESO Integral sobre tu reservación del ${detailBooking.scheduledDate || detailBooking.items[0]?.day} a las ${detailBooking.scheduledTime || detailBooking.items[0]?.hour}.`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#e290a5] bg-[#fff0f3] text-xs font-bold text-[#412a56]"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>
              {detailBooking.status !== 'cancelada' && detailBooking.status !== 'completada' && (
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={() => handleUpdateBookingStatus(detailBooking.id, 'cancelada')}
                  className="min-h-[42px] rounded-xl border border-[#e5dce9] text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  Cancelar cita
                </button>
              )}
            </div>

            {isAdminOrSuper && (
              <div className="border-t border-[#e5dce9] pt-3">
                {confirmDeleteId === detailBooking.id ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#fff0f3] p-2.5">
                    <span className="text-xs font-bold text-[#412a56]">¿Eliminar permanentemente?</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[32px] rounded-lg bg-white px-2.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                      >
                        No
                      </button>
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => handleDeleteBooking(detailBooking.id)}
                        className="min-h-[32px] rounded-lg bg-[#412a56] px-2.5 text-xs font-bold text-[#ffb5c0] cursor-pointer"
                      >
                        Sí, eliminar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(detailBooking.id)}
                    className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar reservación
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {/* ---------------- PESTAÑA 4: BLOQUEOS DE HORAS (ADMIN / GERENTE) ---------------- */}
      {staffTab === 'bloqueos' && isManager && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#e290a5]" />
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#412a56]">Bloquear horas de servicio</h3>
                <p className="mt-1 text-xs text-[#1d1822]/75">
                  Para reuniones o viajes: la hora se sigue viendo en la agenda del paciente, más
                  transparente, y no se puede seleccionar.
                </p>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#412a56]">Fecha</label>
              <input
                type="date"
                min={todayIsoDate()}
                value={blDate}
                onChange={(e) => {
                  setBlDate(e.target.value);
                  setBlTimes([]);
                }}
                className="mt-1 min-h-[42px] w-full max-w-xs rounded-xl border border-[#e5dce9] px-3 text-sm font-semibold text-[#412a56]"
              />
            </div>

            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                <Clock className="h-4 w-4 text-[#e290a5]" />
                Elige una o varias horas
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {DEFAULT_HOURS.map((h) => {
                  const yaBloqueada = blBlocked[h] !== undefined;
                  const reservada = blOccupied.has(h) && !yaBloqueada;
                  const sel = blTimes.includes(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={reservada || blBusy}
                      onClick={() =>
                        setBlTimes((prev) =>
                          prev.includes(h) ? prev.filter((x) => x !== h) : [...prev, h]
                        )
                      }
                      className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                        yaBloqueada
                          ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                          : reservada
                            ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                            : sel
                              ? 'border-[#e290a5] bg-[#fff0f3] text-[#412a56] cursor-pointer'
                              : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                      }`}
                    >
                      <span>{h}</span>
                      <span className="text-[10px] font-medium">
                        {yaBloqueada ? 'Bloqueada' : reservada ? 'Reservada' : sel ? 'Elegida' : 'Libre'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#412a56]">Motivo (opcional)</label>
              <input
                type="text"
                value={blNote}
                maxLength={160}
                onChange={(e) => setBlNote(e.target.value)}
                placeholder="Reunión, viaje, capacitación..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm text-[#412a56]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={blBusy || blTimes.length === 0}
                onClick={() => handleBlockHours('block', blTimes)}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-sm font-bold ${
                  blBusy || blTimes.length === 0
                    ? 'cursor-not-allowed bg-[#412a56]/40 text-white'
                    : 'cursor-pointer bg-[#412a56] text-white'
                }`}
              >
                <Lock className="h-4 w-4" />
                {blBusy
                  ? 'Guardando...'
                  : blTimes.length > 0
                    ? `Bloquear ${blTimes.length} hora(s)`
                    : 'Bloquear horas'}
              </button>
              {blTimes.length > 0 && (
                <button
                  type="button"
import {
  AlertTriangle,
  Award,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Filter,
  Lock,
  MessageCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { PaymentProofNotice } from './PaymentProofNotice';
import type {
  BookingRecord,
  ComboPackage,
  GiftCardRecord,
  OccupiedSlot,
  PublicUser,
  ServiceItem,
  SiteConfig,
  SpecialtyItem,
} from '../lib/types';

interface ReservationsUnifiedViewProps {
  user: PublicUser;
  config: SiteConfig;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  bookings: BookingRecord[];
  giftCards: GiftCardRecord[];
  allUsers: PublicUser[];
  onRefreshData: () => void;
  slotTick?: number;
  /** Punto 23: abrir la vista directamente en una pestaña y con un paciente elegido. */
  initialTab?: StaffTab;
  initialPatientId?: string;
}

type StaffTab = 'reservaciones' | 'servicios' | 'agendar' | 'bloqueos';

// Marca de hora bloqueada por Admin/Gerente dentro de bookingId (ver OccupiedSlot).
const BLOCK_MARK = 'bloqueo:';

const DEFAULT_HOURS = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
];

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function currentHourSlot(): string {
  const h = new Date().getHours();
  const clamped = Math.min(19, Math.max(8, h));
  return `${String(clamped).padStart(2, '0')}:00`;
}

function normalizeHour(raw: string): string {
  const s = String(raw || '').trim();
  const match = s.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return s;
}

function buildHourOptions(selectedServices: ServiceItem[]): string[] {
  const set = new Set<string>();
  selectedServices.forEach((srv) => {
    (srv.availableHours || []).forEach((h) => {
      const norm = normalizeHour(h);
      if (norm) set.add(norm);
    });
  });
  const list = set.size > 0 ? Array.from(set) : DEFAULT_HOURS;
  return list.sort((a, b) => a.localeCompare(b));
}

function buildWhatsappUrl(phoneRaw: string | undefined, text: string): string {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  let target = digits;
  if (target.length === 10 && target.startsWith('0')) {
    target = `593${target.slice(1)}`;
  }
  const encoded = encodeURIComponent(text);
  return target ? `https://wa.me/${target}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

// Punto 19: la tarjeta que el paciente pide para si mismo se llama VESO Wallet;
// la que se regala de paciente a paciente sigue siendo Gift Card.
function cardLabel(card?: { cardType?: string } | null): string {
  return card?.cardType === 'regalo_temporal' ? 'Gift Card' : 'VESO Wallet';
}

function isGiftCardUsable(gc: GiftCardRecord): boolean {
  if (gc.status !== 'activa' || gc.deletedAt) return false;
  if (gc.expiresAt && new Date(gc.expiresAt).getTime() < Date.now()) return false;
  return true;
}

function statusPillClass(status: BookingRecord['status']): string {
  if (status === 'completada') return 'bg-[#412a56] text-white';
  if (status === 'confirmada') return 'bg-[#ffb5c0] text-[#412a56]';
  if (status === 'cancelada') return 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]/70 line-through';
  return 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]';
}

function sourceLabel(source?: BookingRecord['source']): string {
  if (source === 'walkin') return 'En local';
  if (source === 'agendado_staff') return 'Agendado por staff';
  return 'Paciente';
}

export const ReservationsUnifiedView: React.FC<ReservationsUnifiedViewProps> = ({
  user,
  config,
  specialties,
  services,
  combos,
  bookings,
  giftCards,
  allUsers,
  onRefreshData,
  slotTick,
  initialTab,
  initialPatientId,
}) => {
  const isAdminOrSuper = user.role === 'superadmin' || user.role === 'admin';
  const isOperational = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role);
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);

  const [staffTab, setStaffTab] = useState<StaffTab>('reservaciones');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // ---------- ESTADO COMÚN DE HORARIOS OCUPADOS ----------
  const [occupiedByDate, setOccupiedByDate] = useState<Record<string, Set<string>>>({});
  // Horas bloqueadas por Admin/Gerente: hora -> motivo
  const [blockedByDate, setBlockedByDate] = useState<Record<string, Record<string, string>>>({});

  const loadOccupiedForDate = useCallback(async (date: string) => {
    if (!date) return;
    try {
      const res = await apiRequest<{ slots: OccupiedSlot[] }>(
        `/api/bookings/occupied?date=${encodeURIComponent(date)}`,
        { useETag: false }
      );
      const set = new Set<string>();
      const blockedMap: Record<string, string> = {};
      (res.slots || []).forEach((s) => {
        if (!s.active) return;
        const hour = normalizeHour(s.time);
        set.add(hour);
        const mark = String(s.bookingId || '');
        if (mark.startsWith(BLOCK_MARK)) blockedMap[hour] = mark.slice(BLOCK_MARK.length);
      });
      setOccupiedByDate((prev) => ({ ...prev, [date]: set }));
      setBlockedByDate((prev) => ({ ...prev, [date]: blockedMap }));
    } catch {
      // Fallback: conservar lo cargado
    }
  }, []);

  // ---------- ESTADO PACIENTE ----------
  const [patSpecFilter, setPatSpecFilter] = useState<string>('todas');
  const [patSelectedIds, setPatSelectedIds] = useState<string[]>([]);
  const [patComboIds, setPatComboIds] = useState<string[]>([]);
  // Punto 15: banner que recomienda al paciente elegir un paquete.
  const [hidePkgBanner, setHidePkgBanner] = useState(false);
  const [patDate, setPatDate] = useState<string>(todayIsoDate());
  const [patHour, setPatHour] = useState<string>('');
  const [patUseGiftCard, setPatUseGiftCard] = useState<boolean>(false);
  const [patSelectedCardId, setPatSelectedCardId] = useState<string>('');
  const [patNote, setPatNote] = useState<string>('');
  const [patBusy, setPatBusy] = useState<boolean>(false);
  const [patResultModal, setPatResultModal] = useState<{
    insufficient: boolean;
    totalUsd: number;
    cardBalanceUsd: number;
    cardPoints: number;
    extraUsd: number;
    date: string;
    hour: string;
    servicesSummary: string;
  } | null>(null);

  // ---------- ESTADO STAFF TAB 1: RESERVACIONES ----------
  const [fltCedula, setFltCedula] = useState('');
  const [fltUsuario, setFltUsuario] = useState('');
  const [fltDate, setFltDate] = useState('');
  const [fltSpecialty, setFltSpecialty] = useState('todas');
  const [fltStatus, setFltStatus] = useState<'todas' | BookingRecord['status']>('todas');
  const [detailBooking, setDetailBooking] = useState<BookingRecord | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalDeductUsd, setModalDeductUsd] = useState('');
  const [modalDeductPts, setModalDeductPts] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // ---------- ESTADO STAFF TAB 2: SERVICIOS (WALK-IN) ----------
  const [wkSpecFilter, setWkSpecFilter] = useState('todas');
  const [wkSelectedIds, setWkSelectedIds] = useState<string[]>([]);
  const [wkDate, setWkDate] = useState(todayIsoDate());
  const [wkHour, setWkHour] = useState(currentHourSlot());
  const [wkGcQuery, setWkGcQuery] = useState('');
  const [wkSearched, setWkSearched] = useState(false);
  const [wkFoundUser, setWkFoundUser] = useState<PublicUser | null>(null);
  const [wkFoundCard, setWkFoundCard] = useState<GiftCardRecord | null>(null);
  const [wkUseCard, setWkUseCard] = useState(false);
  const [wkApplyUsd, setWkApplyUsd] = useState('');
  const [wkApplyPts, setWkApplyPts] = useState('');
  const [wkClientName, setWkClientName] = useState('');
  const [wkClientPhone, setWkClientPhone] = useState('');
  const [wkNote, setWkNote] = useState('');
  const [wkStatus] = useState<'completada' | 'confirmada'>('confirmada');
  const [wkBusy, setWkBusy] = useState(false);

  // ---------- ESTADO STAFF TAB 3: AGENDAR ----------
  const [agPatientQuery, setAgPatientQuery] = useState('');
  const [agSelectedPatient, setAgSelectedPatient] = useState<PublicUser | null>(null);

  // Punto 23: si se entra desde la ficha del paciente, abrir la pestaña y el paciente.
  useEffect(() => {
    if (initialTab) setStaffTab(initialTab);
    if (initialPatientId) {
      const found = allUsers.find((u) => u.id === initialPatientId) || null;
      if (found) {
        setAgGuestMode(false);
        setAgSelectedPatient(found);
      }
    }
    // Solo al entrar con datos desde la ficha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPatientId, initialTab]);
  const [agGuestMode, setAgGuestMode] = useState(false);
  const [agGuestName, setAgGuestName] = useState('');
  const [agGuestCedula, setAgGuestCedula] = useState('');
  const [agGuestPhone, setAgGuestPhone] = useState('');
  const [agSpecFilter, setAgSpecFilter] = useState('todas');
  const [agSelectedIds, setAgSelectedIds] = useState<string[]>([]);
  const [agDate, setAgDate] = useState(todayIsoDate());
  const [agHour, setAgHour] = useState('');
  const [agUseCard, setAgUseCard] = useState(false);
  const [agDeductNow, setAgDeductNow] = useState(false);
  const [agApplyUsd, setAgApplyUsd] = useState('');
  const [agStatus, setAgStatus] = useState<'pendiente' | 'confirmada'>('confirmada');
  const [agNote, setAgNote] = useState('');
  const [agBusy, setAgBusy] = useState(false);

  // ---------- ESTADO STAFF TAB 4: BLOQUEO DE HORAS ----------
  const [blDate, setBlDate] = useState<string>(todayIsoDate());
  const [blTimes, setBlTimes] = useState<string[]>([]);
  const [blNote, setBlNote] = useState<string>('');
  const [blBusy, setBlBusy] = useState(false);

  const blBlocked = blockedByDate[blDate] || {};
  const blOccupied = occupiedByDate[blDate] || new Set<string>();

  const handleBlockHours = async (action: 'block' | 'unblock', times: string[]) => {
    if (!isManager) return;
    if (!blDate || times.length === 0) {
      setFeedback({ ok: false, text: 'Elige la fecha y al menos una hora.' });
      return;
    }
    setBlBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        done: string[];
        skipped: Array<{ time: string; reason: string }>;
      }>('/api/bookings/blocked', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({ date: blDate, times, action, note: blNote.trim() }),
      });
      const doneCount = (res.done || []).length;
      const skipped = res.skipped || [];
      setFeedback({
        ok: skipped.length === 0,
        text:
          action === 'block'
            ? `${doneCount} hora(s) bloqueada(s) el ${blDate}.${
                skipped.length
                  ? ` No se pudo: ${skipped.map((s) => `${s.time} (${s.reason})`).join(', ')}.`
                  : ''
              }`
            : `${doneCount} bloqueo(s) quitado(s) el ${blDate}.${
                skipped.length ? ` Sin cambios: ${skipped.map((s) => s.time).join(', ')}.` : ''
              }`,
      });
      setBlTimes([]);
      await loadOccupiedForDate(blDate);
      clearETagCache();
      onRefreshData();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo guardar el bloqueo.',
      });
    } finally {
      setBlBusy(false);
    }
  };

  const activeDateForLoad = !isOperational
    ? patDate
    : staffTab === 'servicios'
      ? wkDate
      : staffTab === 'agendar'
        ? agDate
        : staffTab === 'bloqueos'
          ? blDate
          : '';

  useEffect(() => {
    if (activeDateForLoad) {
      void loadOccupiedForDate(activeDateForLoad);
    }
  }, [activeDateForLoad, bookings.length, loadOccupiedForDate]);

  // La escucha de horarios ahora es acotada (solo hoy), así que refrescamos el día
  // visible cuando llega una señal de cambio y cuando el usuario vuelve a la app.
  useEffect(() => {
    if (slotTick === undefined || !activeDateForLoad) return;
    void loadOccupiedForDate(activeDateForLoad);
  }, [slotTick, activeDateForLoad, loadOccupiedForDate]);

  useEffect(() => {
    const refreshVisibleDate = () => {
      if (activeDateForLoad && document.visibilityState !== 'hidden') {
        void loadOccupiedForDate(activeDateForLoad);
      }
    };
    window.addEventListener('focus', refreshVisibleDate);
    document.addEventListener('visibilitychange', refreshVisibleDate);
    return () => {
      window.removeEventListener('focus', refreshVisibleDate);
      document.removeEventListener('visibilitychange', refreshVisibleDate);
    };
  }, [activeDateForLoad, loadOccupiedForDate]);

  const specNameById = useMemo(() => {
    const map = new Map<string, string>();
    specialties.forEach((sp) => map.set(sp.id, sp.name));
    return map;
  }, [specialties]);

  const myActiveGiftCards = useMemo(
    () => giftCards.filter((gc) => gc.ownerUserId === user.id && isGiftCardUsable(gc)),
    [giftCards, user.id]
  );

  const patSelectedServices = useMemo(
    () => services.filter((s) => patSelectedIds.includes(s.id)),
    [services, patSelectedIds]
  );
  const patSelectedCombos = useMemo(
    () => combos.filter((c) => patComboIds.includes(c.id)),
    [combos, patComboIds]
  );
  const patHours = useMemo(() => buildHourOptions(patSelectedServices), [patSelectedServices]);
  // Paquete que más ahorra entre los vigentes: es el que se recomienda en el banner.
  const patBestPackage = useMemo(() => {
    const today = todayIsoDate();
    const valid = combos.filter((c) => {
      if (!c.isActive || c.deletedAt) return false;
      if (!c.isIndefinite && c.validUntil && c.validUntil < today) return false;
      return Number(c.promoPrice || 0) > 0;
    });
    if (valid.length === 0) return null;
    return valid
      .slice()
      .sort((a, b) => {
        const saveA = Number(a.originalPrice || 0) - Number(a.promoPrice || 0);
        const saveB = Number(b.originalPrice || 0) - Number(b.promoPrice || 0);
        return saveB - saveA;
      })[0];
  }, [combos]);
  const patOccupied = occupiedByDate[patDate] || new Set<string>();
  const patBlocked = blockedByDate[patDate] || {};
  const patTotalUsd = useMemo(
    () =>
      Number(
        (
          patSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0) +
          patSelectedCombos.reduce((s, x) => s + Number(x.promoPrice || 0), 0)
        ).toFixed(2)
      ),
    [patSelectedServices, patSelectedCombos]
  );
  const patTotalPoints = useMemo(
    () =>
      patSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0) +
      patSelectedCombos.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [patSelectedServices, patSelectedCombos]
  );
  const patActiveCard = useMemo(
    () => myActiveGiftCards.find((g) => g.id === patSelectedCardId) || myActiveGiftCards[0] || null,
    [myActiveGiftCards, patSelectedCardId]
  );
  const patCanShowGiftCard = user.isVip || myActiveGiftCards.length > 0;
  const patCardLabel = cardLabel(patActiveCard);
  const patCardBalance = patActiveCard ? Number(patActiveCard.balanceUsd || 0) : 0;
  const patCardPoints = patActiveCard ? Number(patActiveCard.points || 0) : Number(user.points || 0);
  const patGiftCardApplied =
    patUseGiftCard && patActiveCard ? Math.min(patCardBalance, patTotalUsd) : 0;
  const patExtraUsd = Math.max(0, Number((patTotalUsd - patGiftCardApplied).toFixed(2)));
  const patCardInsufficient = patUseGiftCard && patActiveCard !== null && patCardBalance < patTotalUsd;
  // Punto 27: si el saldo (o los puntos) no alcanza, los números van en rojo y se avisa corto.
  const patShortUsd = patCardInsufficient ? Math.max(0, Number((patTotalUsd - patCardBalance).toFixed(2))) : 0;

  const filteredPatientServices = useMemo(
    () => services.filter((s) => patSpecFilter === 'todas' || s.specialtyId === patSpecFilter),
    [services, patSpecFilter]
  );

  // Punto 29: la reserva del paciente sale PENDIENTE y pasa a CONFIRMADA cuando el personal
  // la confirma. El paciente no tiene tiempo real, así que refrescamos al volver a la pestaña
  // y cada minuto mientras mira sus reservaciones.
  useEffect(() => {
    if (!isPatient) return;
    const tick = () => {
      clearETagCache('/api/bookings');
      onRefreshData();
    };
    const id = window.setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', tick);
    };
  }, [isPatient, onRefreshData]);

  // ---------- HANDLER: CONFIRMAR RESERVACIÓN (PACIENTE) ----------
  const handlePatientConfirm = async () => {
    setFeedback(null);
    if (patSelectedServices.length === 0 && patSelectedCombos.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio o paquete para reservar.' });
      return;
    }
    if (!patDate) {
      setFeedback({ ok: false, text: 'Elige el día de tu reservación.' });
      return;
    }
    if (!patHour || patOccupied.has(normalizeHour(patHour))) {
      setFeedback({ ok: false, text: 'Selecciona una hora disponible.' });
      return;
    }

    setPatBusy(true);
    try {
      const items = [
        ...patSelectedServices.map((srv) => ({
          id: srv.id,
          kind: 'service' as const,
          name: srv.name,
          price: Number(srv.price || 0),
          points: Number(srv.pointsAwarded || 0),
          doctor: srv.doctors?.[0] || 'Equipo VESO',
          day: patDate,
          hour: patHour,
          specialtyId: srv.specialtyId,
          specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
        })),
        ...patSelectedCombos.map((cb) => ({
          id: cb.id,
          kind: 'combo' as const,
          name: cb.title,
          price: Number(cb.promoPrice || 0),
          points: Number(cb.pointsAwarded || 0),
          doctor: 'Equipo VESO',
          day: patDate,
          hour: patHour,
          specialtyName: 'Paquetes',
        })),
      ];
      const servicesSummary = items.map((i) => i.name).join(', ');
      const insufficient = patUseGiftCard && patActiveCard !== null && patCardBalance < patTotalUsd;
      const discountUsd = patUseGiftCard && patActiveCard ? Math.min(patCardBalance, patTotalUsd) : 0;
      const extraUsd = Math.max(0, Number((patTotalUsd - discountUsd).toFixed(2)));

      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'paciente',
          scheduledDate: patDate,
          scheduledTime: patHour,
          items,
          totalUsd: patTotalUsd,
          pointsEarned: patTotalPoints,
          giftCardId: patUseGiftCard && patActiveCard ? patActiveCard.id : null,
          giftCardCode: patUseGiftCard && patActiveCard ? patActiveCard.code : null,
          giftCardDiscountUsd: discountUsd,
          giftCardUsedUsd: discountUsd,
          giftCardPointsUsed: 0,
          finalUsd: extraUsd,
          extraDueUsd: extraUsd,
          paymentNote: patNote.trim(),
        }),
      });

      setPatResultModal({
        insufficient,
        totalUsd: patTotalUsd,
        cardBalanceUsd: patCardBalance,
        cardPoints: patCardPoints,
        extraUsd,
        date: patDate,
        hour: patHour,
        servicesSummary,
      });

      setPatSelectedIds([]);
      setPatComboIds([]);
      setPatHour('');
      setPatUseGiftCard(false);
      setPatNote('');
      clearETagCache('/api/bookings');
      await loadOccupiedForDate(patDate);
      onRefreshData();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo registrar la reservación.' });
    } finally {
      setPatBusy(false);
    }
  };

  // ---------- STAFF: FILTRAR RESERVACIONES ----------
  const filteredStaffBookings = useMemo(() => {
    const qCed = fltCedula.trim().toLowerCase();
    const qUsr = fltUsuario.trim().toLowerCase();
    return bookings.filter((b) => {
      if (fltStatus !== 'todas' && b.status !== fltStatus) return false;
      if (fltDate) {
        const bDate = b.scheduledDate || b.items[0]?.day || '';
        if (bDate !== fltDate) return false;
      }
      if (qCed) {
        const ced = String(b.patientNationalId || '').toLowerCase();
        if (!ced.includes(qCed)) return false;
      }
      if (qUsr) {
        const u = String(b.patientUsername || '').toLowerCase();
        const n = String(b.patientName || '').toLowerCase();
        if (!u.includes(qUsr) && !n.includes(qUsr)) return false;
      }
      if (fltSpecialty !== 'todas') {
        const ids = b.specialtyIds || b.items.map((i) => i.specialtyId).filter(Boolean);
        const matchesId = ids.includes(fltSpecialty);
        const targetName = specNameById.get(fltSpecialty);
        const matchesName =
          targetName &&
          ((b.specialtyNames || []).includes(targetName) ||
            b.items.some((i) => i.specialtyName === targetName));
        if (!matchesId && !matchesName) return false;
      }
      return true;
    });
  }, [bookings, fltCedula, fltUsuario, fltDate, fltSpecialty, fltStatus, specNameById]);

  const linkedDetailCard = useMemo(() => {
    if (!detailBooking) return null;
    if (detailBooking.giftCardId) {
      const byId = giftCards.find((g) => g.id === detailBooking.giftCardId);
      if (byId) return byId;
    }
    if (detailBooking.giftCardCode) {
      const byCode = giftCards.find((g) => g.code === detailBooking.giftCardCode);
      if (byCode) return byCode;
    }
    return (
      giftCards.find(
        (g) => g.ownerUserId === detailBooking.patientUserId && isGiftCardUsable(g)
      ) || null
    );
  }, [detailBooking, giftCards]);

  const handleUpdateBookingStatus = async (bookingId: string, status: BookingRecord['status']) => {
    setModalBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      clearETagCache('/api/bookings');
      clearETagCache('/api/users');
      onRefreshData();
      if (detailBooking && detailBooking.id === bookingId) {
        setDetailBooking({ ...detailBooking, status });
      }
      setFeedback({ ok: true, text: `Reservación actualizada a "${status}".` });
      if (activeDateForLoad) await loadOccupiedForDate(activeDateForLoad);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar.' });
    } finally {
      setModalBusy(false);
    }
  };

  const handleApplyGiftCardInModal = async () => {
    if (!detailBooking || !linkedDetailCard) return;
    const amountUsd = Math.max(0, Number(modalDeductUsd || 0));
    const pointsUsed = Math.max(0, Math.round(Number(modalDeductPts || 0)));
    if (amountUsd <= 0 && pointsUsed <= 0) {
      setFeedback({ ok: false, text: 'Ingresa el monto USD o puntos a descontar.' });
      return;
    }
    if (amountUsd > linkedDetailCard.balanceUsd) {
      setFeedback({ ok: false, text: 'El monto supera el saldo disponible de tu tarjeta.' });
      return;
    }
    setModalBusy(true);
    try {
      const res = await apiRequest<{ booking: BookingRecord }>(
        `/api/bookings/${detailBooking.id}/apply-giftcard`,
        {
          method: 'POST',
          body: JSON.stringify({
            giftCardId: linkedDetailCard.id,
            giftCardCode: linkedDetailCard.code,
            amountUsd,
            pointsUsed,
          }),
        }
      );
      setDetailBooking(res.booking);
      setModalDeductUsd('');
      setModalDeductPts('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({
        ok: true,
        text: `Descuento aplicado: $${amountUsd.toFixed(2)}${pointsUsed > 0 ? ` y ${pointsUsed} pts` : ''}.`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo descontar el saldo de la tarjeta.' });
    } finally {
      setModalBusy(false);
    }
  };

  const handleDeleteBooking = async (bookingId: string) => {
    setModalBusy(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setDetailBooking(null);
      clearETagCache('/api/bookings');
      onRefreshData();
      setFeedback({ ok: true, text: 'Reservación eliminada.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    } finally {
      setModalBusy(false);
    }
  };

  // ---------- STAFF TAB 2: SERVICIOS (WALK-IN) ----------
  const wkSelectedServices = useMemo(
    () => services.filter((s) => wkSelectedIds.includes(s.id)),
    [services, wkSelectedIds]
  );
  const wkFilteredServices = useMemo(
    () => services.filter((s) => wkSpecFilter === 'todas' || s.specialtyId === wkSpecFilter),
    [services, wkSpecFilter]
  );
  const wkTotalUsd = useMemo(
    () => Number(wkSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0).toFixed(2)),
    [wkSelectedServices]
  );
  const wkTotalPts = useMemo(
    () => wkSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [wkSelectedServices]
  );
  const wkOccupied = occupiedByDate[wkDate] || new Set<string>();
  const wkBlocked = blockedByDate[wkDate] || {};
  const wkHourBusy = wkOccupied.has(normalizeHour(wkHour));
  const wkGcUnlocked = wkSelectedServices.length >= 1;
  const wkDeductUsdNum =
    wkUseCard && wkFoundCard
      ? Math.min(Number(wkApplyUsd || 0), Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)
      : 0;
  const wkDeductPtsNum =
    wkUseCard && wkFoundCard
      ? Math.min(Math.max(0, Math.round(Number(wkApplyPts || 0))), Number(wkFoundCard.points || 0))
      : 0;
  const wkRemainingUsd = Math.max(0, Number((wkTotalUsd - wkDeductUsdNum).toFixed(2)));
  // Punto 27: lo mismo para los puntos y el saldo cuando el personal descuenta de la tarjeta.
  const wkUsdShort =
    wkUseCard && wkFoundCard
      ? Math.max(0, Number((Number(wkApplyUsd || 0) - Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)).toFixed(2)))
      : 0;
  const wkPtsShort =
    wkUseCard && wkFoundCard
      ? Math.max(0, Math.round(Number(wkApplyPts || 0)) - Number(wkFoundCard.points || 0))
      : 0;

  const handleWalkinSearchGiftCard = () => {
    const q = wkGcQuery.trim().toLowerCase();
    setWkSearched(true);
    setWkUseCard(false);
    setWkApplyUsd('');
    setWkApplyPts('');
    if (!q) {
      setWkFoundUser(null);
      setWkFoundCard(null);
      return;
    }
    const matchedUser =
      allUsers.find(
        (u) =>
          (u.nationalId || '').trim().toLowerCase() === q ||
          u.username.toLowerCase() === q ||
          (u.nationalId || '').toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.fullName.toLowerCase().includes(q)
      ) || null;
    const matchedCard =
      giftCards.find(
        (gc) =>
          isGiftCardUsable(gc) &&
          ((matchedUser && gc.ownerUserId === matchedUser.id) ||
            gc.code.toLowerCase() === q ||
            gc.code.toLowerCase().includes(q) ||
            gc.ownerName.toLowerCase().includes(q))
      ) || null;

    setWkFoundUser(matchedUser);
    setWkFoundCard(matchedCard);
    if (matchedUser) {
      setWkClientName(matchedUser.fullName);
      setWkClientPhone(matchedUser.phone || '');
    } else if (matchedCard) {
      setWkClientName(matchedCard.ownerName);
    }
    if (matchedCard) {
      const suggested = Math.min(Number(matchedCard.balanceUsd || 0), wkTotalUsd);
      setWkApplyUsd(suggested > 0 ? suggested.toFixed(2) : '0');
    }
  };

  const handleWalkinSubmit = async () => {
    setFeedback(null);
    if (wkSelectedServices.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio.' });
      return;
    }
    setWkBusy(true);
    try {
      const items = wkSelectedServices.map((srv) => ({
        id: srv.id,
        kind: 'service' as const,
        name: srv.name,
        price: Number(srv.price || 0),
        points: Number(srv.pointsAwarded || 0),
        doctor: srv.doctors?.[0] || 'Equipo VESO',
        day: wkDate,
        hour: wkHour,
        specialtyId: srv.specialtyId,
        specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
      }));
      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'walkin',
          status: wkStatus,
          patientUserId: wkFoundUser?.id || wkFoundCard?.ownerUserId || user.id,
          patientName: wkClientName.trim() || wkFoundUser?.fullName || wkFoundCard?.ownerName || 'Cliente en local',
          patientUsername: wkFoundUser?.username || '',
          patientNationalId: wkFoundUser?.nationalId || '',
          patientPhone: wkClientPhone.trim() || wkFoundUser?.phone || '',
          scheduledDate: wkDate,
          scheduledTime: wkHour,
          items,
          totalUsd: wkTotalUsd,
          pointsEarned: wkTotalPts,
          giftCardId: wkUseCard && wkFoundCard ? wkFoundCard.id : null,
          giftCardCode: wkUseCard && wkFoundCard ? wkFoundCard.code : null,
          giftCardDiscountUsd: wkDeductUsdNum,
          giftCardUsedUsd: wkDeductUsdNum,
          giftCardPointsUsed: wkDeductPtsNum,
          deductGiftCardNow: wkUseCard && Boolean(wkFoundCard) && (wkDeductUsdNum > 0 || wkDeductPtsNum > 0),
          finalUsd: wkRemainingUsd,
          extraDueUsd: wkRemainingUsd,
          paymentNote: wkNote.trim(),
        }),
      });
      setWkSelectedIds([]);
      setWkGcQuery('');
      setWkSearched(false);
      setWkFoundUser(null);
      setWkFoundCard(null);
      setWkUseCard(false);
      setWkApplyUsd('');
      setWkApplyPts('');
      setWkClientName('');
      setWkClientPhone('');
      setWkNote('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      clearETagCache('/api/users');
      await loadOccupiedForDate(wkDate);
      onRefreshData();
      setFeedback({ ok: true, text: 'Servicio en local registrado correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo registrar el servicio.' });
    } finally {
      setWkBusy(false);
    }
  };

  // ---------- STAFF TAB 3: AGENDAR PARA PACIENTE ----------
  const agPatientsList = useMemo(() => {
    const q = agPatientQuery.trim().toLowerCase();
    const patients = allUsers.filter((u) => u.role === 'paciente' && !u.deletedAt && u.isActive);
    if (!q) return patients.slice(0, 8);
    return patients
      .filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          (u.nationalId || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allUsers, agPatientQuery]);

  const agPatientCard = useMemo(() => {
    if (!agSelectedPatient) return null;
    return giftCards.find((g) => g.ownerUserId === agSelectedPatient.id && isGiftCardUsable(g)) || null;
  }, [agSelectedPatient, giftCards]);

  const agSelectedServices = useMemo(
    () => services.filter((s) => agSelectedIds.includes(s.id)),
    [services, agSelectedIds]
  );
  const agFilteredServices = useMemo(
    () => services.filter((s) => agSpecFilter === 'todas' || s.specialtyId === agSpecFilter),
    [services, agSpecFilter]
  );
  const agHours = useMemo(() => buildHourOptions(agSelectedServices), [agSelectedServices]);
  const agOccupied = occupiedByDate[agDate] || new Set<string>();
  const agBlocked = blockedByDate[agDate] || {};
  const agTotalUsd = useMemo(
    () => Number(agSelectedServices.reduce((s, x) => s + Number(x.price || 0), 0).toFixed(2)),
    [agSelectedServices]
  );
  const agTotalPts = useMemo(
    () => agSelectedServices.reduce((s, x) => s + Number(x.pointsAwarded || 0), 0),
    [agSelectedServices]
  );
  const agDiscountUsd =
    agUseCard && agPatientCard
      ? Math.min(Number(agApplyUsd || agPatientCard.balanceUsd), Number(agPatientCard.balanceUsd), agTotalUsd)
      : 0;
  const agFinalUsd = Math.max(0, Number((agTotalUsd - agDiscountUsd).toFixed(2)));

  const handleStaffBookSubmit = async () => {
    setFeedback(null);
    if (!agGuestMode && !agSelectedPatient) {
      setFeedback({ ok: false, text: 'Selecciona un paciente o activa datos manuales.' });
      return;
    }
    if (agGuestMode && !agGuestName.trim()) {
      setFeedback({ ok: false, text: 'Ingresa el nombre del paciente.' });
      return;
    }
    if (agSelectedServices.length === 0) {
      setFeedback({ ok: false, text: 'Selecciona al menos un servicio.' });
      return;
    }
    if (!agHour || agOccupied.has(normalizeHour(agHour))) {
      setFeedback({ ok: false, text: 'Elige una hora disponible.' });
      return;
    }

    setAgBusy(true);
    try {
      const items = agSelectedServices.map((srv) => ({
        id: srv.id,
        kind: 'service' as const,
        name: srv.name,
        price: Number(srv.price || 0),
        points: Number(srv.pointsAwarded || 0),
        doctor: srv.doctors?.[0] || 'Equipo VESO',
        day: agDate,
        hour: agHour,
        specialtyId: srv.specialtyId,
        specialtyName: specNameById.get(srv.specialtyId) || 'VESO',
      }));

      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          source: 'agendado_staff',
          status: agStatus,
          patientUserId: agGuestMode ? user.id : agSelectedPatient!.id,
          patientName: agGuestMode ? agGuestName.trim() : agSelectedPatient!.fullName,
          patientUsername: agGuestMode ? '' : agSelectedPatient!.username,
          patientNationalId: agGuestMode ? agGuestCedula.trim() : agSelectedPatient!.nationalId || '',
          patientPhone: agGuestMode ? agGuestPhone.trim() : agSelectedPatient!.phone || '',
          scheduledDate: agDate,
          scheduledTime: agHour,
          items,
          totalUsd: agTotalUsd,
          pointsEarned: agTotalPts,
          giftCardId: agUseCard && agPatientCard ? agPatientCard.id : null,
          giftCardCode: agUseCard && agPatientCard ? agPatientCard.code : null,
          giftCardDiscountUsd: agDiscountUsd,
          giftCardUsedUsd: agDiscountUsd,
          deductGiftCardNow: agUseCard && Boolean(agPatientCard) && agDeductNow && agDiscountUsd > 0,
          finalUsd: agFinalUsd,
          extraDueUsd: agFinalUsd,
          paymentNote: agNote.trim(),
        }),
      });

      setAgSelectedPatient(null);
      setAgPatientQuery('');
      setAgGuestName('');
      setAgGuestCedula('');
      setAgGuestPhone('');
      setAgSelectedIds([]);
      setAgHour('');
      setAgUseCard(false);
      setAgDeductNow(false);
      setAgApplyUsd('');
      setAgNote('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      await loadOccupiedForDate(agDate);
      onRefreshData();
      setFeedback({ ok: true, text: 'Reservación agendada y sincronizada en tiempo real.' });
      setStaffTab('reservaciones');
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo agendar.' });
    } finally {
      setAgBusy(false);
    }
  };

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const openDetailModal = (b: BookingRecord) => {
    setDetailBooking(b);
    setConfirmDeleteId(null);
    const pendingExtra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
    setModalDeductUsd(pendingExtra > 0 ? pendingExtra.toFixed(2) : '');
    // Los puntos vienen prellenados con lo que valen los servicios solicitados:
    // el del servicio si es uno, o la suma si son varios. Siguen siendo editables.
    const itemsPoints = (b.items || []).reduce((sum, it) => sum + Number(it.points || 0), 0);
    const points = itemsPoints > 0 ? itemsPoints : Number(b.pointsEarned || 0);
    setModalDeductPts(points > 0 ? String(Math.round(points)) : '');
  };

  // =========================================================================
  // VISTA PACIENTE
  // =========================================================================
  if (!isOperational) {
    return (
      <div className="space-y-5 min-w-0 veso-fade-in">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#412a56]">
            <CalendarDays className="h-6 w-6 shrink-0 text-[#e290a5]" />
            <span>Reservación y citas</span>
          </h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            Selecciona uno o varios servicios, elige el día y una hora disponible para tu reservación.
          </p>
        </div>

        {feedback && (
          <div
            className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
              feedback.ok
                ? 'bg-[#412a56] text-white'
                : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
            }`}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb5c0]" />
            <span className="min-w-0 break-words">{feedback.text}</span>
          </div>
        )}

        {/* Punto 15: recomendación de paquete al paciente */}
        {patBestPackage && !hidePkgBanner && (
          <section className="rounded-3xl border border-[#e290a5] bg-[#412a56] p-4 sm:p-5 text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#ffb5c0]">
                  <Sparkles className="h-3.5 w-3.5" /> Recomendado para ti
                </p>
                <p className="mt-1 text-base font-bold">Ahorra eligiendo un paquete</p>
                <p className="mt-1 text-xs text-white/80">
                  {patBestPackage.title} · ahorras $
                  {Math.max(
                    0,
                    Number(patBestPackage.originalPrice || 0) - Number(patBestPackage.promoPrice || 0)
                  ).toFixed(2)}{' '}
                  · +{patBestPackage.pointsAwarded} pts
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHidePkgBanner(true)}
                aria-label="Ocultar recomendación"
                className="shrink-0 rounded-lg p-1 text-white/70 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPatSpecFilter('todas');
                  document
                    .getElementById('veso-paquetes')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
                className="min-h-[40px] rounded-xl bg-[#ffb5c0] px-4 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                Ver paquetes
              </button>
              <button
                type="button"
                onClick={() => toggleId(patComboIds, patBestPackage.id, setPatComboIds)}
                className={`min-h-[40px] rounded-xl border px-4 text-xs font-bold cursor-pointer ${
                  patComboIds.includes(patBestPackage.id)
                    ? 'border-[#ffb5c0] bg-white/15 text-white'
                    : 'border-white/40 text-white hover:bg-white/10'
                }`}
              >
                {patComboIds.includes(patBestPackage.id) ? 'Paquete agregado ✓' : 'Agregar este paquete'}
              </button>
              <span className="text-xs font-bold tabular-nums text-white/85">
                ${Number(patBestPackage.promoPrice || 0).toFixed(2)}{' '}
                <s className="font-medium text-white/50">
                  ${Number(patBestPackage.originalPrice || 0).toFixed(2)}
                </s>
              </span>
            </div>
          </section>
        )}

        {/* 1. Servicios con filtro por especialidad */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">1. Elige uno o varios servicios</h3>
            <span className="rounded-xl bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56] tabular-nums">
              {patSelectedIds.length + patComboIds.length} seleccionados
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setPatSpecFilter('todas')}
              className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                patSpecFilter === 'todas'
                  ? 'bg-[#412a56] text-[#ffb5c0]'
                  : 'border border-[#e5dce9] bg-white text-[#412a56]'
              }`}
            >
              Todas
            </button>
            {specialties.map((sp) => (
              <button
                key={sp.id}
                type="button"
                onClick={() => setPatSpecFilter(sp.id)}
                className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                  patSpecFilter === sp.id
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                {sp.name}
              </button>
            ))}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {filteredPatientServices.map((srv) => {
              const selected = patSelectedIds.includes(srv.id);
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => toggleId(patSelectedIds, srv.id, setPatSelectedIds)}
                  className={`flex w-full min-w-0 items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#412a56] bg-[#412a56] text-white'
                      : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-bold break-words">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          selected
                            ? 'border-[#ffb5c0] bg-[#ffb5c0] text-[#412a56]'
                            : 'border-[#e5dce9] bg-[#fff0f3]'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="truncate">{srv.name}</span>
                    </p>
                    <p className={`mt-1 text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                      {specNameById.get(srv.specialtyId) || 'VESO'}
                      {srv.durationMinutes > 0 ? ` · ${srv.durationMinutes} min` : ''} · +{srv.pointsAwarded} pts
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold tabular-nums">
                    ${Number(srv.price || 0).toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>

          {combos.length > 0 && patSpecFilter === 'todas' && (
            <div id="veso-paquetes" className="border-t border-[#e5dce9] pt-4 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wide text-[#e290a5]">Paquetes promocionales</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {combos.map((cb) => {
                  const selected = patComboIds.includes(cb.id);
                  return (
                    <button
                      key={cb.id}
                      type="button"
                      onClick={() => toggleId(patComboIds, cb.id, setPatComboIds)}
                      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#412a56] bg-[#412a56] text-white'
                          : 'border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{cb.title}</p>
                        <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#412a56]/70'}`}>
                          Paquete · +{cb.pointsAwarded} pts
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums">
                        ${Number(cb.promoPrice || 0).toFixed(2)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 2. Día y hora */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">2. Elige día y hora</h3>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
              <Calendar className="h-4 w-4 text-[#e290a5]" />
              Día de tu reservación
            </label>
            <input
              type="date"
              min={todayIsoDate()}
              value={patDate}
              onChange={(e) => {
                setPatDate(e.target.value);
                setPatHour('');
              }}
              className="mt-1.5 w-full max-w-xs min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
            />
          </div>

          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
              <Clock className="h-4 w-4 text-[#e290a5]" />
              Horas para {patDate}
              <span className="ml-auto text-[11px] font-medium text-[#1d1822]/55">
                En gris = no disponible
              </span>
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {patHours.map((h) => {
                const blocked = Boolean(patBlocked[normalizeHour(h)]);
                const busy = patOccupied.has(normalizeHour(h));
                const active = patHour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={busy}
                    onClick={() => setPatHour(h)}
                    title={blocked && patBlocked[normalizeHour(h)] ? patBlocked[normalizeHour(h)] : undefined}
                    className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                      blocked
                        ? 'border-dashed border-[#c9b8d4] bg-[#efe9f3] text-[#412a56]/70 cursor-not-allowed'
                        : busy
                          ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                          : active
                            ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                            : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                    }`}
                  >
                    <span>{h}</span>
                    <span className="text-[10px] font-medium">
                      {blocked ? 'No disponible' : busy ? 'Ocupada' : active ? 'Elegida' : 'Libre'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. VESO Wallet y confirmación */}
        <section className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">3. Resumen y confirmación</h3>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#412a56] tabular-nums">
              <Award className="h-4 w-4 text-[#e290a5]" />+{patTotalPoints} pts
            </span>
          </div>

          {patCanShowGiftCard && (
            <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CreditCard className="h-5 w-5 shrink-0 text-[#e290a5]" />
                  <span className="text-sm font-bold text-[#412a56]">¿Deseas usar tu {patCardLabel}?</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPatUseGiftCard((v) => !v)}
                  className={`min-h-[38px] rounded-xl px-4 text-xs font-bold transition-colors cursor-pointer ${
                    patUseGiftCard
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'bg-[#ffb5c0] text-[#412a56]'
                  }`}
                >
                  {patUseGiftCard ? `Usando ${patCardLabel} ✓` : `Usar ${patCardLabel}`}
                </button>
              </div>

              {patUseGiftCard && (
                <div className="space-y-2 border-t border-[#e5dce9] pt-3">
                  {myActiveGiftCards.length === 0 ? (
                    <p className="text-xs font-semibold text-[#412a56]/75">
                      No tienes saldo disponible en tu tarjeta VESO en este momento.
                    </p>
                  ) : (
                    <>
                      {myActiveGiftCards.length > 1 && (
                        <select
                          value={patActiveCard?.id || ''}
                          onChange={(e) => setPatSelectedCardId(e.target.value)}
                          className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56]"
                        >
                          {myActiveGiftCards.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.code} · Saldo ${c.balanceUsd.toFixed(2)} · {c.points} pts
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-xl bg-[#fff0f3] p-2.5">
                          <p className="text-[#412a56]/70">Saldo disponible</p>
                          <p
                            className={`text-base font-bold tabular-nums ${
                              patCardInsufficient ? 'text-[#c0243f]' : 'text-[#412a56]'
                            }`}
                          >
                            ${patCardBalance.toFixed(2)}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#fff0f3] p-2.5">
                          <p className="text-[#412a56]/70">Puntos</p>
                          <p className="text-base font-bold text-[#412a56] tabular-nums">
                            {patCardPoints} pts
                          </p>
                        </div>
                      </div>
                      {patCardInsufficient ? (
                        <div className="flex items-start gap-2 rounded-xl border border-[#c0243f] bg-white p-3 text-xs font-semibold text-[#c0243f]">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p>
                            Tu saldo no alcanza: te faltan{' '}
                            <span className="font-bold tabular-nums">${patShortUsd.toFixed(2)} USD</span>. Recarga tu{' '}
                            {patCardLabel} o paga ese valor en efectivo en caja.
                          </p>
                        </div>
                      ) : patTotalUsd > 0 ? (
                        <p className="text-xs font-semibold text-[#412a56]">
                          Tu saldo cubre el 100% de esta reservación (${patTotalUsd.toFixed(2)}). Quedará pendiente hasta confirmación.
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <input
            type="text"
            value={patNote}
            onChange={(e) => setPatNote(e.target.value)}
            placeholder="Nota adicional para tu cita (opcional)"
            className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm"
          />

          <div className="space-y-1.5 rounded-2xl bg-white p-3.5 text-sm">
            <div className={`flex justify-between ${patCardInsufficient ? 'text-[#c0243f]' : 'text-[#1d1822]/75'}`}>
              <span>Total servicios</span>
              <span className="font-semibold tabular-nums">${patTotalUsd.toFixed(2)}</span>
            </div>
            {patUseGiftCard && patGiftCardApplied > 0 && (
              <div className="flex justify-between text-[#412a56]">
                <span>A cubrir con tu saldo</span>
                <span className="font-semibold tabular-nums">-${patGiftCardApplied.toFixed(2)}</span>
              </div>
            )}
            <div
              className={`flex justify-between border-t border-[#e5dce9] pt-2 text-base font-bold ${
                patCardInsufficient ? 'text-[#c0243f]' : 'text-[#412a56]'
              }`}
            >
              <span>{patUseGiftCard && patActiveCard ? 'Valor extra a pagar' : 'Total estimado'}</span>
              <span className="tabular-nums">${patExtraUsd.toFixed(2)}</span>
            </div>
            {patCardInsufficient && (
              <p className="text-[11px] font-bold text-[#c0243f]">
                Ese valor extra se paga en caja (efectivo) al llegar, o recarga tu {patCardLabel}.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={patBusy}
            onClick={handlePatientConfirm}
            className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
          >
            {patBusy ? 'Guardando reservación…' : 'Confirmar reservación'}
          </button>
        </section>

        {/* Mis reservaciones */}
        <section className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">Mis reservaciones</h3>
            <button
              type="button"
              onClick={() => {
                clearETagCache('/api/bookings');
                onRefreshData();
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Actualizar estado
            </button>
          </div>
          {bookings.length === 0 ? (
            <p className="rounded-2xl bg-[#fff0f3] p-4 text-center text-sm text-[#412a56]/70">
              Aún no tienes reservaciones registradas.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {bookings.map((b) => {
                const bDate = b.scheduledDate || b.items[0]?.day || '';
                const bHour = b.scheduledTime || b.items[0]?.hour || '';
                const extra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
                return (
                  <div
                    key={b.id}
                    className="rounded-2xl border border-[#e5dce9] bg-white p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-sm font-bold text-[#412a56] break-words">
                        {b.items.map((i) => i.name).join(', ')}
                      </p>
                      <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${statusPillClass(b.status)}`}>
                        {b.status === 'pendiente'
                          ? 'Pendiente de confirmación'
                          : b.status === 'confirmada'
                            ? 'Confirmada'
                            : b.status === 'completada'
                              ? 'Completada'
                              : b.status === 'cancelada'
                                ? 'Cancelada'
                                : b.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#1d1822]/70 tabular-nums">
                      {bDate} · {bHour} · Total ${Number(b.totalUsd || 0).toFixed(2)}
                    </p>
                    {b.giftCardCode && (
                      <p className="text-xs font-semibold text-[#412a56] tabular-nums">
                        Tarjeta: {b.giftCardCode} (-${Number(b.giftCardDiscountUsd || 0).toFixed(2)})
                        {extra > 0 ? ` · Extra $${extra.toFixed(2)}` : ''}
                      </p>
                    )}
                    {b.status === 'pendiente' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <a
                          href={buildWhatsappUrl(
                            config.contactWhatsapp,
                            `Hola VESO Integral, tengo una reservación pendiente el ${bDate} a las ${bHour} (${b.items.map((i) => i.name).join(', ')}).${extra > 0 ? ` Valor pendiente: $${extra.toFixed(2)}.` : ''}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => handleUpdateBookingStatus(b.id, 'cancelada')}
                          className="min-h-[34px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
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
        </section>

        {/* Modal de resultado (aviso de saldo insuficiente o confirmación pendiente) */}
        {patResultModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setPatResultModal(null)}
          >
            <div
              className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-4 veso-fade-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {patResultModal.insufficient ? (
                    <AlertTriangle className="h-6 w-6 shrink-0 text-[#e290a5]" />
                  ) : (
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-[#412a56]" />
                  )}
                  <h3 className="text-lg font-bold text-[#412a56]">
                    {patResultModal.insufficient
                      ? 'Saldo insuficiente en tu tarjeta'
                      : 'Reservación pendiente registrada'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPatResultModal(null)}
                  className="text-[#412a56] cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="rounded-2xl bg-[#fff0f3] p-4 space-y-1.5 text-sm text-[#412a56]">
                <p className="font-semibold">{patResultModal.servicesSummary}</p>
                <p className="text-xs text-[#412a56]/75 tabular-nums">
                  {patResultModal.date} · {patResultModal.hour}
                </p>
                <div className="flex justify-between pt-2 text-xs tabular-nums">
                  <span>Costo total:</span>
                  <span className="font-bold">${patResultModal.totalUsd.toFixed(2)}</span>
                </div>
                {patResultModal.insufficient && (
                  <>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span>Saldo en tu tarjeta:</span>
                      <span className="font-bold">${patResultModal.cardBalanceUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span>Puntos actuales:</span>
                      <span className="font-bold">{patResultModal.cardPoints} pts</span>
                    </div>
                    <div className="flex justify-between border-t border-[#e290a5]/50 pt-2 text-base font-bold tabular-nums">
                      <span>Valor extra para completar:</span>
                      <span>${patResultModal.extraUsd.toFixed(2)}</span>
                    </div>
                  </>
                )}
              </div>

              <p className="text-xs text-[#1d1822]/75">
                {patResultModal.insufficient
                  ? 'Tu reservación quedó en estado PENDIENTE. Con el comprobante de pago, el equipo confirma tu cita.'
                  : 'Tu reservación quedó en estado PENDIENTE hasta que el personal la confirme.'}
              </p>

              <PaymentProofNotice
                whatsapp={config.contactWhatsapp}
                waText={`Hola VESO Integral, acabo de reservar ${patResultModal.servicesSummary} para el ${patResultModal.date} a las ${patResultModal.hour}.${
                  patResultModal.insufficient
                    ? ` Mi saldo VESO no alcanza y deseo pagar el valor extra de $${patResultModal.extraUsd.toFixed(2)} para confirmar. Adjunto mi comprobante de pago.`
                    : ' Adjunto mi comprobante de pago para que confirmen mi cita.'
                }`}
              />

              <button
                type="button"
                onClick={() => setPatResultModal(null)}
                className="min-h-[44px] w-full rounded-xl border border-[#e5dce9] px-5 text-sm font-bold text-[#412a56] cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VISTA OPERATIVA: EMPLEADO / GERENTE / ADMIN / SUPERADMIN (3 PESTAÑAS)
  // =========================================================================
  return (
    <div className="space-y-5 min-w-0 veso-fade-in">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#412a56]">
          <CalendarDays className="h-6 w-6 shrink-0 text-[#e290a5]" />
          <span>Reservación y citas</span>
        </h2>
        <p className="mt-1 text-sm text-[#1d1822]/75">
          Administra reservaciones, registra servicios en local y agenda citas para pacientes en tiempo real.
        </p>
      </div>

      {/* Pestañas adaptadas al ancho completo del móvil */}
      <div
        className={`grid gap-1.5 rounded-2xl border border-[#e5dce9] bg-[#fff0f3] p-1.5 ${
          isManager ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        {(
          [
            { id: 'reservaciones', label: 'Reservaciones' },
            { id: 'servicios', label: 'Servicios' },
            { id: 'agendar', label: 'Agendar' },
            ...(isManager ? [{ id: 'bloqueos', label: 'Bloqueos' }] : []),
          ] as Array<{ id: StaffTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setStaffTab(t.id);
              setFeedback(null);
            }}
            className={`min-h-[42px] rounded-xl px-2 text-xs font-bold transition-colors cursor-pointer sm:text-sm ${
              staffTab === t.id
                ? 'bg-[#412a56] text-[#ffb5c0]'
                : 'text-[#412a56] hover:bg-white'
            }`}
          >
            <span className="block truncate">{t.label}</span>
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
          }`}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb5c0]" />
          <span className="min-w-0 break-words">{feedback.text}</span>
        </div>
      )}

      {/* ---------------- PESTAÑA 1: RESERVACIONES ---------------- */}
      {staffTab === 'reservaciones' && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#412a56]">
              <Filter className="h-3.5 w-3.5 text-[#e290a5]" />
              Filtros de reservaciones
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                value={fltCedula}
                onChange={(e) => setFltCedula(e.target.value)}
                placeholder="Buscar por cédula"
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
              />
              <input
                type="text"
                value={fltUsuario}
                onChange={(e) => setFltUsuario(e.target.value)}
                placeholder="Buscar por usuario o nombre"
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
              />
              <div className="flex gap-1.5">
                <input
                  type="date"
                  value={fltDate}
                  onChange={(e) => setFltDate(e.target.value)}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-[#e5dce9] px-3 text-xs text-[#412a56]"
                />
                {fltDate && (
                  <button
                    type="button"
                    onClick={() => setFltDate('')}
                    className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-[#e5dce9] text-[#412a56] cursor-pointer"
                    aria-label="Limpiar fecha"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <select
                value={fltSpecialty}
                onChange={(e) => setFltSpecialty(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56]"
              >
                <option value="todas">Todas las especialidades</option>
                {specialties.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['todas', 'pendiente', 'confirmada', 'completada', 'cancelada'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFltStatus(st)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold capitalize cursor-pointer ${
                    fltStatus === st
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredStaffBookings.length === 0 ? (
            <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-6 text-center text-sm text-[#412a56]/75">
              No hay reservaciones con los filtros actuales.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredStaffBookings.map((b) => {
                const bDate = b.scheduledDate || b.items[0]?.day || '';
                const bHour = b.scheduledTime || b.items[0]?.hour || '';
                const extra = Number(b.extraDueUsd ?? b.finalUsd ?? 0);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openDetailModal(b)}
                    className="w-full min-w-0 rounded-3xl border border-[#e5dce9] bg-white p-4 text-left transition-colors hover:border-[#e290a5] cursor-pointer space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#412a56]">{b.patientName}</p>
                        <p className="truncate text-[11px] text-[#1d1822]/65">
                          {b.patientUsername ? `@${b.patientUsername}` : 'Sin usuario'}
                          {b.patientNationalId ? ` · CI ${b.patientNationalId}` : ''}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold capitalize ${statusPillClass(b.status)}`}>
                        {b.status}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-[#412a56] line-clamp-2 break-words">
                      {b.items.map((i) => i.name).join(', ')}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#e5dce9] pt-2 text-[11px]">
                      <span className="font-semibold text-[#412a56] tabular-nums">
                        {bDate} · {bHour}
                      </span>
                      <span className="rounded-lg bg-[#fff0f3] px-2 py-0.5 font-bold text-[#412a56]">
                        {sourceLabel(b.source)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs tabular-nums">
                      <span className="font-bold text-[#412a56]">
                        Total: ${Number(b.totalUsd || 0).toFixed(2)}
                      </span>
                      {b.giftCardCode && (
                        <span className="font-semibold text-[#e290a5]">
                          GC {b.giftCardCode} (-${Number(b.giftCardDiscountUsd || 0).toFixed(2)})
                        </span>
                      )}
                      {extra > 0 && b.status === 'pendiente' && b.giftCardCode && (
                        <span className="rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[11px] font-bold text-[#412a56]">
                          Extra ${extra.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------- PESTAÑA 2: SERVICIOS (WALK-IN) ---------------- */}
      {staffTab === 'servicios' && (
        <div className="space-y-4">
          {/* Disponibilidad actual */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#412a56]">Atención en el momento</h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-bold ${
                  wkHourBusy
                    ? 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                    : 'bg-[#412a56] text-[#ffb5c0]'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                {wkHourBusy ? `Hora ${wkHour} ocupada` : `Hora ${wkHour} disponible`}
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Fecha</label>
                <input
                  type="date"
                  value={wkDate}
                  onChange={(e) => setWkDate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm text-[#412a56]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Hora</label>
                <select
                  value={wkHour}
                  onChange={(e) => setWkHour(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
                >
                  {DEFAULT_HOURS.map((h) => (
                    <option key={h} value={h}>
                      {h}{' '}
                      {wkBlocked[h]
                        ? '(No disponible)'
                        : wkOccupied.has(h)
                          ? '(Ocupada)'
                          : '(Disponible)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Selección de servicios */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#412a56]">1. Selecciona uno o varios servicios</h3>
              <span className="rounded-xl bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56] tabular-nums">
                {wkSelectedIds.length} · ${wkTotalUsd.toFixed(2)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setWkSpecFilter('todas')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                  wkSpecFilter === 'todas'
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                Todas
              </button>
              {specialties.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setWkSpecFilter(sp.id)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                    wkSpecFilter === sp.id
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {sp.name}
                </button>
              ))}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {wkFilteredServices.map((srv) => {
                const selected = wkSelectedIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => toggleId(wkSelectedIds, srv.id, setWkSelectedIds)}
                    className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#412a56] bg-[#412a56] text-white'
                        : 'border-[#e5dce9] bg-white text-[#412a56]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{srv.name}</p>
                      <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                        {specNameById.get(srv.specialtyId) || 'VESO'} · +{srv.pointsAwarded} pts
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">
                      ${Number(srv.price || 0).toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Búsqueda de tarjeta VESO (bloqueada hasta seleccionar >= 1 servicio) */}
          <div
            className={`rounded-3xl border p-4 sm:p-5 space-y-3 transition-opacity ${
              wkGcUnlocked
                ? 'border-[#e290a5] bg-[#fff0f3]'
                : 'border-[#e5dce9] bg-[#f6f3f8] opacity-60'
            }`}
          >
            <div className="flex items-center gap-2">
              {wkGcUnlocked ? (
                <CreditCard className="h-5 w-5 shrink-0 text-[#412a56]" />
              ) : (
                <Lock className="h-5 w-5 shrink-0 text-[#412a56]/60" />
              )}
              <h3 className="text-base font-bold text-[#412a56]">
                2. Buscar tarjeta VESO (cédula o usuario)
              </h3>
            </div>
            {!wkGcUnlocked && (
              <p className="text-xs font-semibold text-[#412a56]/75">
                Selecciona al menos 1 servicio para activar la búsqueda de la tarjeta VESO.
              </p>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                disabled={!wkGcUnlocked}
                value={wkGcQuery}
                onChange={(e) => setWkGcQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && wkGcUnlocked) {
                    e.preventDefault();
                    handleWalkinSearchGiftCard();
                  }
                }}
                placeholder="Cédula o usuario del cliente"
                className="min-h-[42px] w-full min-w-0 rounded-xl border border-[#e5dce9] bg-white px-3 text-sm disabled:cursor-not-allowed"
              />
              <button
                type="button"
                disabled={!wkGcUnlocked}
                onClick={handleWalkinSearchGiftCard}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-bold text-[#ffb5c0] disabled:cursor-not-allowed cursor-pointer"
              >
                <Search className="h-4 w-4" />
                Buscar
              </button>
            </div>

            {wkGcUnlocked && wkSearched && (
              <div className="rounded-2xl bg-white p-3.5 space-y-2.5">
                {wkFoundCard ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#412a56]">{wkFoundCard.ownerName}</p>
                        <p className="text-xs font-semibold text-[#e290a5]">
                          {wkFoundCard.code} · {wkFoundCard.cardType === 'vip' ? 'VIP' : 'Temporal'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWkUseCard((v) => !v)}
                        className={`min-h-[36px] rounded-xl px-3.5 text-xs font-bold cursor-pointer ${
                          wkUseCard
                            ? 'bg-[#412a56] text-[#ffb5c0]'
                            : 'bg-[#ffb5c0] text-[#412a56]'
                        }`}
                      >
                        {wkUseCard ? 'Aplicando tarjeta ✓' : 'Usar tarjeta'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-[#fff0f3] p-2.5">
                        <p className="text-[#412a56]/70">Saldo disponible</p>
                        <p
                          className={`text-base font-bold tabular-nums ${
                            wkUsdShort > 0 ? 'text-[#c0243f]' : 'text-[#412a56]'
                          }`}
                        >
                          ${Number(wkFoundCard.balanceUsd || 0).toFixed(2)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#fff0f3] p-2.5">
                        <p className="text-[#412a56]/70">Puntos disponibles</p>
                        <p
                          className={`text-base font-bold tabular-nums ${
                            wkPtsShort > 0 ? 'text-[#c0243f]' : 'text-[#412a56]'
                          }`}
                        >
                          {wkFoundCard.points} pts
                        </p>
                      </div>
                    </div>
                    {wkUseCard && (
                      <div className="grid gap-2 sm:grid-cols-2 pt-1">
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">
                            Descontar USD (máx. ${Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd).toFixed(2)})
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={Math.min(Number(wkFoundCard.balanceUsd || 0), wkTotalUsd)}
                            step="0.50"
                            value={wkApplyUsd}
                            onChange={(e) => setWkApplyUsd(e.target.value)}
                            className={`mt-1 min-h-[40px] w-full rounded-xl border px-3 text-sm tabular-nums ${
                              wkUsdShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">
                            Descontar puntos (opc.)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={wkFoundCard.points}
                            value={wkApplyPts}
                            onChange={(e) => setWkApplyPts(e.target.value)}
                            className={`mt-1 min-h-[40px] w-full rounded-xl border px-3 text-sm tabular-nums ${
                              wkPtsShort > 0 ? 'border-[#c0243f] text-[#c0243f] font-bold' : 'border-[#e5dce9]'
                            }`}
                          />
                        </div>
                      </div>
                    )}
                    {wkUseCard && (wkUsdShort > 0 || wkPtsShort > 0) && (
                      <p className="flex items-start gap-1.5 rounded-xl border border-[#c0243f] bg-white p-2.5 text-[11px] font-semibold text-[#c0243f]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {wkUsdShort > 0 && <>El saldo no alcanza: faltan ${wkUsdShort.toFixed(2)} USD. </>}
                          {wkPtsShort > 0 && <>Los puntos no alcanzan: faltan {wkPtsShort} pts. </>}
                          Se puede recargar la tarjeta o cobrar el resto en efectivo en caja.
                        </span>
                      </p>
                    )}
                  </>
                ) : wkFoundUser ? (
                  <p className="text-xs font-semibold text-[#412a56]">
                    Cliente encontrado: <strong>{wkFoundUser.fullName}</strong> (@{wkFoundUser.username}), pero no tiene una tarjeta VESO activa.
                  </p>
                ) : (
                  <p className="text-xs font-semibold text-[#412a56]/75">
                    No se encontró tarjeta VESO con esa cédula o usuario.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Cierre del servicio */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">3. Datos y cobro</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={wkClientName}
                onChange={(e) => setWkClientName(e.target.value)}
                placeholder="Nombre del cliente (opcional)"
                className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
              <input
                type="tel"
                value={wkClientPhone}
                onChange={(e) => setWkClientPhone(e.target.value)}
                placeholder="Teléfono (opcional)"
                className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
            </div>
            <input
              type="text"
              value={wkNote}
              onChange={(e) => setWkNote(e.target.value)}
              placeholder="Nota del servicio o método de pago (opcional)"
              className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm"
            />
            <p className="rounded-xl bg-[#f6f3f8] px-3 py-2 text-xs font-semibold text-[#412a56]">
              Al confirmar el servicio se acreditarán automáticamente los puntos al paciente y a su tarjeta VESO.
            </p>
            <div className="rounded-2xl bg-[#fff0f3] p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Subtotal servicios</span>
                <span className="font-semibold tabular-nums">${wkTotalUsd.toFixed(2)}</span>
              </div>
              {wkDeductUsdNum > 0 && (
                <div className="flex justify-between text-[#412a56]">
                  <span>Descuento tarjeta VESO</span>
                  <span className="font-semibold tabular-nums">-${wkDeductUsdNum.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#e290a5]/50 pt-1.5 text-base font-bold text-[#412a56]">
                <span>A cobrar</span>
                <span className="tabular-nums">${wkRemainingUsd.toFixed(2)}</span>
              </div>
            </div>
            <button
              type="button"
              disabled={wkBusy}
              onClick={handleWalkinSubmit}
              className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] disabled:opacity-60 cursor-pointer"
            >
              {wkBusy ? 'Confirmando…' : 'Confirmar servicio (+pts)'}
            </button>
          </div>
        </div>
      )}

      {/* ---------------- PESTAÑA 3: AGENDAR PARA PACIENTE ---------------- */}
      {staffTab === 'agendar' && (
        <div className="space-y-4">
          {/* 1. Seleccionar paciente */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-base font-bold text-[#412a56]">
                <UserPlus className="h-5 w-5 text-[#e290a5]" />
                1. Paciente
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAgGuestMode((v) => !v);
                  setAgSelectedPatient(null);
                  setAgUseCard(false);
                }}
                className="min-h-[34px] rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                {agGuestMode ? 'Buscar paciente registrado' : 'Ingresar datos manuales'}
              </button>
            </div>

            {agGuestMode ? (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={agGuestName}
                  onChange={(e) => setAgGuestName(e.target.value)}
                  placeholder="Nombre completo *"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                <input
                  type="text"
                  value={agGuestCedula}
                  onChange={(e) => setAgGuestCedula(e.target.value)}
                  placeholder="Cédula"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                <input
                  type="tel"
                  value={agGuestPhone}
                  onChange={(e) => setAgGuestPhone(e.target.value)}
                  placeholder="WhatsApp / teléfono"
                  className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
            ) : (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={agPatientQuery}
                  onChange={(e) => setAgPatientQuery(e.target.value)}
                  placeholder="Buscar por nombre, usuario o cédula"
                  className="min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
                {agSelectedPatient ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#412a56] bg-[#fff0f3] p-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-[#412a56]">
                        <UserCheck className="h-4 w-4 text-[#e290a5]" />
                        {agSelectedPatient.fullName}
                      </p>
                      <p className="text-xs text-[#412a56]/75">
                        @{agSelectedPatient.username}
                        {agSelectedPatient.nationalId ? ` · CI ${agSelectedPatient.nationalId}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAgSelectedPatient(null);
                        setAgUseCard(false);
                      }}
                      className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#412a56] cursor-pointer"
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {agPatientsList.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setAgSelectedPatient(p);
                          setAgUseCard(false);
                        }}
                        className="rounded-xl border border-[#e5dce9] bg-white p-2.5 text-left hover:border-[#e290a5] cursor-pointer"
                      >
                        <p className="truncate text-xs font-bold text-[#412a56]">{p.fullName}</p>
                        <p className="truncate text-[11px] text-[#1d1822]/65">
                          @{p.username}
                          {p.nationalId ? ` · ${p.nationalId}` : ''}
                        </p>
                      </button>
                    ))}
                    {agPatientsList.length === 0 && (
                      <p className="text-xs text-[#412a56]/70">No se encontraron pacientes.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Servicios */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">2. Servicios</h3>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setAgSpecFilter('todas')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                  agSpecFilter === 'todas'
                    ? 'bg-[#412a56] text-[#ffb5c0]'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                Todas
              </button>
              {specialties.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setAgSpecFilter(sp.id)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                    agSpecFilter === sp.id
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {sp.name}
                </button>
              ))}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {agFilteredServices.map((srv) => {
                const selected = agSelectedIds.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => toggleId(agSelectedIds, srv.id, setAgSelectedIds)}
                    className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#412a56] bg-[#412a56] text-white'
                        : 'border-[#e5dce9] bg-white text-[#412a56]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{srv.name}</p>
                      <p className={`text-xs ${selected ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                        {specNameById.get(srv.specialtyId) || 'VESO'} · +{srv.pointsAwarded} pts
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">
                      ${Number(srv.price || 0).toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Fecha y hora */}
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-[#412a56]">3. Día y hora disponible</h3>
            <input
              type="date"
              min={todayIsoDate()}
              value={agDate}
              onChange={(e) => {
                setAgDate(e.target.value);
                setAgHour('');
              }}
              className="min-h-[42px] w-full max-w-xs rounded-xl border border-[#e5dce9] px-3 text-sm font-semibold text-[#412a56]"
            />
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {agHours.map((h) => {
                const blocked = Boolean(agBlocked[normalizeHour(h)]);
                const busy = agOccupied.has(normalizeHour(h));
                const active = agHour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={busy}
                    onClick={() => setAgHour(h)}
                    className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                      blocked
                        ? 'border-dashed border-[#c9b8d4] bg-[#efe9f3] text-[#412a56]/70 cursor-not-allowed'
                        : busy
                          ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                          : active
                            ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                            : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                    }`}
                  >
                    <span>{h}</span>
                    <span className="text-[10px] font-medium">
                      {blocked ? 'No disponible' : busy ? 'Ocupada' : active ? 'Elegida' : 'Libre'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Tarjeta VESO opcional y confirmación */}
          <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-4 sm:p-5 space-y-3">
            {agPatientCard && (
              <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#412a56]">
                      Tarjeta: {agPatientCard.code}
                    </p>
                    <p className="text-[11px] text-[#412a56]/75 tabular-nums">
                      Saldo ${Number(agPatientCard.balanceUsd || 0).toFixed(2)} · {agPatientCard.points} pts
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAgUseCard((v) => !v);
                      setAgApplyUsd(
                        Math.min(Number(agPatientCard.balanceUsd || 0), agTotalUsd).toFixed(2)
                      );
                    }}
                    className={`min-h-[36px] rounded-xl px-3 text-xs font-bold cursor-pointer ${
                      agUseCard
                        ? 'bg-[#412a56] text-[#ffb5c0]'
                        : 'bg-[#ffb5c0] text-[#412a56]'
                    }`}
                  >
                    {agUseCard ? 'Aplicada ✓' : 'Usar tarjeta'}
                  </button>
                </div>
                {agUseCard && (
                  <div className="space-y-2">
                    <input
                      type="number"
                      min={0}
                      max={Math.min(Number(agPatientCard.balanceUsd || 0), agTotalUsd)}
                      step="0.50"
                      value={agApplyUsd}
                      onChange={(e) => setAgApplyUsd(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                    />
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#412a56]">
                      <input
                        type="checkbox"
                        checked={agDeductNow}
                        onChange={(e) => setAgDeductNow(e.target.checked)}
                      />
                      Descontar el saldo de la tarjeta ahora mismo
                    </label>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(['confirmada', 'pendiente'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAgStatus(st)}
                  className={`min-h-[36px] rounded-xl px-3.5 text-xs font-bold capitalize cursor-pointer ${
                    agStatus === st
                      ? 'bg-[#412a56] text-[#ffb5c0]'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  Estado: {st}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={agNote}
              onChange={(e) => setAgNote(e.target.value)}
              placeholder="Nota interna o indicación (opcional)"
              className="min-h-[40px] w-full rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />

            <div className="rounded-2xl bg-white p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Total servicios ({agSelectedIds.length})</span>
                <span className="font-semibold tabular-nums">${agTotalUsd.toFixed(2)}</span>
              </div>
              {agDiscountUsd > 0 && (
                <div className="flex justify-between text-[#412a56]">
                  <span>Tarjeta VESO</span>
                  <span className="font-semibold tabular-nums">-${agDiscountUsd.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#e5dce9] pt-1.5 text-base font-bold text-[#412a56]">
                <span>Restante</span>
                <span className="tabular-nums">${agFinalUsd.toFixed(2)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={agBusy}
              onClick={handleStaffBookSubmit}
              className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] disabled:opacity-60 cursor-pointer"
            >
              {agBusy ? 'Agendando…' : 'Agendar reservación'}
            </button>
          </div>
        </div>
      )}

      {/* ---------------- MODAL DETALLE RESERVACIÓN (STAFF) ---------------- */}
      {detailBooking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setDetailBooking(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl space-y-4 veso-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-[#412a56] break-words">
                  {detailBooking.patientName}
                </h3>
                <p className="text-xs text-[#1d1822]/65">
                  {detailBooking.patientUsername ? `@${detailBooking.patientUsername}` : 'Sin usuario'}
                  {detailBooking.patientNationalId ? ` · CI ${detailBooking.patientNationalId}` : ''}
                  {detailBooking.patientPhone ? ` · ${detailBooking.patientPhone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#fff0f3] text-[#412a56] cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-lg px-2.5 py-1 text-xs font-bold capitalize ${statusPillClass(detailBooking.status)}`}>
                {detailBooking.status}
              </span>
              <span className="rounded-lg bg-[#fff0f3] px-2.5 py-1 text-xs font-bold text-[#412a56]">
                {sourceLabel(detailBooking.source)}
              </span>
              <span className="rounded-lg border border-[#e5dce9] px-2.5 py-1 text-xs font-semibold text-[#412a56] tabular-nums">
                {detailBooking.scheduledDate || detailBooking.items[0]?.day} ·{' '}
                {detailBooking.scheduledTime || detailBooking.items[0]?.hour}
              </span>
            </div>

            <div className="rounded-2xl bg-[#fff0f3] p-3.5 space-y-2">
              <p className="text-xs font-bold text-[#412a56]">Servicios incluidos</p>
              {detailBooking.items.map((it, idx) => (
                <div key={`${it.id}-${idx}`} className="flex justify-between gap-2 text-xs text-[#412a56]">
                  <span className="min-w-0 break-words">
                    {it.name} {it.specialtyName ? `(${it.specialtyName})` : ''}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">${Number(it.price || 0).toFixed(2)}</span>
                </div>
              ))}
              <div className="space-y-1 border-t border-[#e290a5]/50 pt-2 text-xs tabular-nums">
                <div className="flex justify-between font-bold text-[#412a56]">
                  <span>Total</span>
                  <span>${Number(detailBooking.totalUsd || 0).toFixed(2)}</span>
                </div>
                {Number(detailBooking.giftCardDiscountUsd || 0) > 0 && (
                  <div className="flex justify-between text-[#412a56]">
                    <span>
                      Tarjeta {detailBooking.giftCardCode || ''}
                      {detailBooking.giftCardDeducted ? ' (descontada)' : ' (por descontar)'}
                    </span>
                    <span>-${Number(detailBooking.giftCardDiscountUsd || 0).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-[#412a56]">
                  <span>Valor extra / restante</span>
                  <span>${Number(detailBooking.extraDueUsd ?? detailBooking.finalUsd ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[#412a56]/75">
                  <span>Puntos a otorgar</span>
                  <span>
                    +{detailBooking.pointsEarned} pts {detailBooking.pointsAwardedDone ? '✓' : ''}
                  </span>
                </div>
              </div>
            </div>

            {detailBooking.paymentNote && (
              <div className="rounded-2xl border border-[#e5dce9] p-3 text-xs text-[#1d1822]/80">
                <strong className="text-[#412a56]">Nota:</strong> {detailBooking.paymentNote}
              </div>
            )}

            {/* Administración de la tarjeta vinculada */}
            {linkedDetailCard && detailBooking.status !== 'cancelada' && (
              <div className="rounded-2xl border border-[#e290a5] bg-white p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#412a56]">
                    <Sparkles className="h-4 w-4 text-[#e290a5]" />
                    <span>Tarjeta {linkedDetailCard.code}</span>
                  </div>
                  <span className="text-xs font-bold text-[#412a56] tabular-nums">
                    ${Number(linkedDetailCard.balanceUsd || 0).toFixed(2)} · {linkedDetailCard.points} pts
                  </span>
                </div>
                {(() => {
                  const usdShort = Math.max(
                    0,
                    Number((Number(modalDeductUsd || 0) - Number(linkedDetailCard.balanceUsd || 0)).toFixed(2))
                  );
                  const ptsShort = Math.max(
                    0,
                    Math.round(Number(modalDeductPts || 0)) - Number(linkedDetailCard.points || 0)
                  );
                  const short = usdShort > 0 || ptsShort > 0;
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={0}
                          max={linkedDetailCard.balanceUsd}
                          step="0.50"
                          value={modalDeductUsd}
                          onChange={(e) => setModalDeductUsd(e.target.value)}
                          placeholder="USD a descontar"
                          className={`min-h-[38px] rounded-xl border px-3 text-xs tabular-nums ${
                            usdShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                          }`}
                        />
                        <input
                          type="number"
                          min={0}
                          max={linkedDetailCard.points}
                          value={modalDeductPts}
                          onChange={(e) => setModalDeductPts(e.target.value)}
                          placeholder="Pts a descontar"
                          className={`min-h-[38px] rounded-xl border px-3 text-xs tabular-nums ${
                            ptsShort > 0 ? 'border-[#c0243f] font-bold text-[#c0243f]' : 'border-[#e5dce9]'
                          }`}
                        />
                      </div>
                      {short && (
                        <p className="flex items-start gap-1.5 rounded-xl border border-[#c0243f] bg-[#fff0f3] p-2 text-[11px] font-semibold text-[#c0243f]">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            {usdShort > 0 && <>El saldo no alcanza: faltan ${usdShort.toFixed(2)} USD. </>}
                            {ptsShort > 0 && <>Los puntos no alcanzan: faltan {ptsShort} pts. </>}
                            Recarga la tarjeta o cobra el resto en efectivo en caja.
                          </span>
                        </p>
                      )}
                    </>
                  );
                })()}
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={handleApplyGiftCardInModal}
                  className="w-full min-h-[38px] rounded-xl bg-[#ffb5c0] text-xs font-bold text-[#412a56] disabled:opacity-60 cursor-pointer"
                >
                  Descontar de la tarjeta
                </button>
              </div>
            )}

            {/* Acciones */}
            <div className="grid grid-cols-2 gap-2">
              {(detailBooking.status === 'pendiente' ||
                (detailBooking.status === 'confirmada' && !detailBooking.pointsAwardedDone && detailBooking.pointsEarned > 0)) && (
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={() => handleUpdateBookingStatus(detailBooking.id, 'confirmada')}
                  className="col-span-2 min-h-[44px] rounded-xl bg-[#412a56] text-xs font-bold text-[#ffb5c0] hover:bg-[#352147] cursor-pointer"
                >
                  {detailBooking.pointsEarned > 0 && !detailBooking.pointsAwardedDone
                    ? `Confirmar (+${detailBooking.pointsEarned} pts)`
                    : 'Confirmar'}
                </button>
              )}
              <a
                href={buildWhatsappUrl(
                  detailBooking.patientPhone || config.contactWhatsapp,
                  `Hola ${detailBooking.patientName}, te escribimos de VESO Integral sobre tu reservación del ${detailBooking.scheduledDate || detailBooking.items[0]?.day} a las ${detailBooking.scheduledTime || detailBooking.items[0]?.hour}.`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#e290a5] bg-[#fff0f3] text-xs font-bold text-[#412a56]"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>
              {detailBooking.status !== 'cancelada' && detailBooking.status !== 'completada' && (
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={() => handleUpdateBookingStatus(detailBooking.id, 'cancelada')}
                  className="min-h-[42px] rounded-xl border border-[#e5dce9] text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  Cancelar cita
                </button>
              )}
            </div>

            {isAdminOrSuper && (
              <div className="border-t border-[#e5dce9] pt-3">
                {confirmDeleteId === detailBooking.id ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#fff0f3] p-2.5">
                    <span className="text-xs font-bold text-[#412a56]">¿Eliminar permanentemente?</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[32px] rounded-lg bg-white px-2.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                      >
                        No
                      </button>
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => handleDeleteBooking(detailBooking.id)}
                        className="min-h-[32px] rounded-lg bg-[#412a56] px-2.5 text-xs font-bold text-[#ffb5c0] cursor-pointer"
                      >
                        Sí, eliminar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(detailBooking.id)}
                    className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar reservación
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {/* ---------------- PESTAÑA 4: BLOQUEOS DE HORAS (ADMIN / GERENTE) ---------------- */}
      {staffTab === 'bloqueos' && isManager && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#e290a5]" />
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#412a56]">Bloquear horas de servicio</h3>
                <p className="mt-1 text-xs text-[#1d1822]/75">
                  Para reuniones o viajes: la hora se sigue viendo en la agenda del paciente, más
                  transparente, y no se puede seleccionar.
                </p>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#412a56]">Fecha</label>
              <input
                type="date"
                min={todayIsoDate()}
                value={blDate}
                onChange={(e) => {
                  setBlDate(e.target.value);
                  setBlTimes([]);
                }}
                className="mt-1 min-h-[42px] w-full max-w-xs rounded-xl border border-[#e5dce9] px-3 text-sm font-semibold text-[#412a56]"
              />
            </div>

            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                <Clock className="h-4 w-4 text-[#e290a5]" />
                Elige una o varias horas
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {DEFAULT_HOURS.map((h) => {
                  const yaBloqueada = blBlocked[h] !== undefined;
                  const reservada = blOccupied.has(h) && !yaBloqueada;
                  const sel = blTimes.includes(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={reservada || blBusy}
                      onClick={() =>
                        setBlTimes((prev) =>
                          prev.includes(h) ? prev.filter((x) => x !== h) : [...prev, h]
                        )
                      }
                      className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                        yaBloqueada
                          ? 'border-[#412a56] bg-[#412a56] text-[#ffb5c0] cursor-pointer'
                          : reservada
                            ? 'border-dashed border-[#e2b3c0] bg-[#fdf4f6] text-[#412a56]/65 cursor-not-allowed'
                            : sel
                              ? 'border-[#e290a5] bg-[#fff0f3] text-[#412a56] cursor-pointer'
                              : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer'
                      }`}
                    >
                      <span>{h}</span>
                      <span className="text-[10px] font-medium">
                        {yaBloqueada ? 'Bloqueada' : reservada ? 'Reservada' : sel ? 'Elegida' : 'Libre'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#412a56]">Motivo (opcional)</label>
              <input
                type="text"
                value={blNote}
                maxLength={160}
                onChange={(e) => setBlNote(e.target.value)}
                placeholder="Reunión, viaje, capacitación..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[#e5dce9] px-3 text-sm text-[#412a56]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={blBusy || blTimes.length === 0}
                onClick={() => handleBlockHours('block', blTimes)}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-sm font-bold ${
                  blBusy || blTimes.length === 0
                    ? 'cursor-not-allowed bg-[#412a56]/40 text-white'
                    : 'cursor-pointer bg-[#412a56] text-white'
                }`}
              >
                <Lock className="h-4 w-4" />
                {blBusy
                  ? 'Guardando...'
                  : blTimes.length > 0
                    ? `Bloquear ${blTimes.length} hora(s)`
                    : 'Bloquear horas'}
              </button>
              {blTimes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBlTimes([])}
                  className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                >
                  Limpiar selección
                </button>
              )}
            </div>
          </div>

          <div className="rounded-3xl border border-[#e5dce9] bg-[#fff0f3] p-4 sm:p-5 space-y-2">
            <h4 className="text-sm font-bold text-[#412a56]">Bloqueadas el {blDate}</h4>
            {Object.keys(blBlocked).length === 0 ? (
              <p className="text-xs text-[#1d1822]/70">No hay horas bloqueadas este día.</p>
            ) : (
              <ul className="space-y-2">
                {Object.entries(blBlocked)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([h, note]) => (
                    <li
                      key={h}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#e5dce9] bg-white px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold tabular-nums text-[#412a56]">{h}</p>
                        {note ? (
                          <p className="truncate text-[11px] text-[#1d1822]/70">{note}</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        disabled={blBusy}
                        onClick={() => handleBlockHours('unblock', [h])}
                        className="min-h-[32px] shrink-0 rounded-lg border border-[#e5dce9] px-2.5 text-[11px] font-bold text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                      >
                        Quitar
                      </button>
                    </li>
                  ))}
              </ul>
            )}
            <p className="text-[11px] text-[#1d1822]/60">
              El bloqueo se guarda al instante; el paciente lo ve al abrir su agenda.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReservationsUnifiedView;
