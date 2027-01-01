import React, { useMemo, useState } from 'react';
import { ShoppingBag, Trash2, Calendar, Clock, UserCheck, Award, CheckCircle2, Plus } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { specialtyIcon } from '../lib/vesoSpecialtyIcons';
import type { BookingRecord, CartItem, ComboPackage, GiftCardRecord, PublicUser, ServiceItem, SpecialtyItem } from '../lib/types';

interface BookingViewProps {
  user: PublicUser | null;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  giftCards: GiftCardRecord[];
  bookings: BookingRecord[];
  cart: CartItem[];
  onAddToCart: (item: CartItem) => void;
  onRemoveFromCart: (cartId: string) => void;
  onClearCart: () => void;
  onRequireLogin: () => void;
  onRefreshData: () => void;
}

export const BookingView: React.FC<BookingViewProps> = ({
  user,
  specialties,
  services,
  combos,
  giftCards,
  bookings,
  cart,
  onAddToCart,
  onRemoveFromCart,
  onClearCart,
  onRequireLogin,
  onRefreshData,
}) => {
  const [selectedServiceId, setSelectedServiceId] = useState<string>(services[0]?.id || '');
  const [selectedDay, setSelectedDay] = useState<string>('');
  const [selectedHour, setSelectedHour] = useState<string>('');
  const [selectedDoctor, setSelectedDoctor] = useState<string>('');
  const [selectedCardCode, setSelectedCardCode] = useState<string>('');
  const [applyUsd, setApplyUsd] = useState<number>(0);
  const [paymentNote, setPaymentNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'todas' | 'pendiente' | 'confirmada' | 'completada' | 'cancelada'>('todas');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const activeService = useMemo(
    () => services.find((s) => s.id === selectedServiceId) || services[0] || null,
    [services, selectedServiceId]
  );

  const activeCards = useMemo(
    () => giftCards.filter((g) => g.status === 'activa' && g.ownerUserId === user?.id),
    [giftCards, user]
  );

  const selectedCard = activeCards.find((g) => g.code === selectedCardCode) || null;
  const subtotal = cart.reduce((s, i) => s + i.price, 0);
  const totalPoints = cart.reduce((s, i) => s + i.points, 0);
  const discount = selectedCard ? Math.min(applyUsd, selectedCard.balanceUsd, subtotal) : 0;
  const finalTotal = Math.max(0, subtotal - discount);

  const isManager = Boolean(user && ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role));

  const handleAddService = () => {
    if (!activeService) return;
    onAddToCart({
      cartId: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      id: activeService.id,
      kind: 'service',
      name: activeService.name,
      price: activeService.price,
      points: activeService.pointsAwarded,
      doctor: selectedDoctor || activeService.doctors[0] || 'Por asignar',
      day: selectedDay || activeService.availableDays[0] || 'Por confirmar',
      hour: selectedHour || activeService.availableHours[0] || 'Por confirmar',
    });
    setMessage({ ok: true, text: `"${activeService.name}" agregado a tu reserva.` });
  };

  const handleAddCombo = (combo: ComboPackage) => {
    onAddToCart({
      cartId: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      id: combo.id,
      kind: 'combo',
      name: combo.title,
      price: combo.promoPrice,
      points: combo.pointsAwarded,
      doctor: 'Equipo VESO',
      day: 'Por confirmar',
      hour: 'Por confirmar',
    });
    setMessage({ ok: true, text: `Combo "${combo.title}" agregado al carrito.` });
  };

  const handleSubmitBooking = async () => {
    if (!user) {
      onRequireLogin();
      return;
    }
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    setMessage(null);
    try {
      await apiRequest('/api/bookings', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          items: cart.map((c) => ({
            id: c.id,
            kind: c.kind,
            doctor: c.doctor,
            day: c.day,
            hour: c.hour,
          })),
          giftCardCode: selectedCard ? selectedCard.code : null,
          applyGiftCardUsd: selectedCard ? discount : 0,
          paymentNote,
        }),
      });
      onClearCart();
      setSelectedCardCode('');
      setApplyUsd(0);
      setPaymentNote('');
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setMessage({
        ok: true,
        text: `Reserva registrada correctamente. Al completarse tu atención sumarás +${totalPoints} puntos VESO.`,
      });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'No se pudo registrar la reserva.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (bookingId: string, status: string) => {
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setMessage({ ok: true, text: `Reserva marcada como ${status}.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar.' });
    }
  };

  const handleDeleteBooking = async (bookingId: string) => {
    try {
      await apiRequest(`/api/bookings/${bookingId}`, { method: 'DELETE' });
      clearETagCache('/api/bookings');
      onRefreshData();
      setMessage({ ok: true, text: 'Reserva eliminada del listado.' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    }
  };

  const filteredBookings = bookings.filter((b) => statusFilter === 'todas' || b.status === statusFilter);

  return (
    <div className="space-y-6 veso-fade-in">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">
          {isManager ? 'Gestión de reservas' : 'Reservas y combos'}
        </h2>
        <p className="mt-1 text-sm text-[#1d1822]/75">
          {isManager
            ? 'Administra las citas reservadas por pacientes: confirma, anula, elimina y acredita puntos al completar cada atención.'
            : 'Elige tu tratamiento, día, hora y especialista. Cada servicio suma puntos a tu cuenta y Gift Card VIP.'}
        </p>
      </div>

      {message && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            message.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fdf4f6] text-[#412a56]'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#e290a5]" />
          <span>{message.text}</span>
        </div>
      )}

      {!isManager && (
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Selector de servicio */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
            <h3 className="text-base font-bold text-[#412a56]">1. Selecciona tu servicio</h3>
            <div className="mt-3 space-y-2">
              {services.map((srv) => {
                const spec = specialties.find((sp) => sp.id === srv.specialtyId);
                const selected = activeService?.id === srv.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      setSelectedServiceId(srv.id);
                      setSelectedDay(srv.availableDays[0] || '');
                      setSelectedHour(srv.availableHours[0] || '');
                      setSelectedDoctor(srv.doctors[0] || '');
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                      selected ? 'border-[#412a56] bg-[#f6f3f8]' : 'border-[#e5dce9] hover:border-[#e290a5]'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-bold text-[#412a56]">{srv.name}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-[#1d1822]/70">
                        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[#e290a5]">
                          {specialtyIcon(spec?.name || 'VESO', 'h-3.5 w-3.5')}
                        </span>
                        {spec?.name || 'VESO'} · {srv.durationMinutes} min · +{srv.pointsAwarded} pts
                      </p>
                    </div>
                    <span className="text-base font-bold text-[#412a56] tabular-nums">
                      ${srv.price.toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeService && (
              <div className="mt-5 grid gap-3 border-t border-[#e5dce9] pt-4 sm:grid-cols-3">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                    <Calendar className="h-3.5 w-3.5 text-[#e290a5]" />
                    Día
                  </label>
                  <select
                    value={selectedDay || activeService.availableDays[0] || ''}
                    onChange={(e) => setSelectedDay(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                  >
                    {(activeService.availableDays.length > 0 ? activeService.availableDays : ['Por confirmar']).map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                    <Clock className="h-3.5 w-3.5 text-[#e290a5]" />
                    Hora
                  </label>
                  <select
                    value={selectedHour || activeService.availableHours[0] || ''}
                    onChange={(e) => setSelectedHour(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                  >
                    {(activeService.availableHours.length > 0 ? activeService.availableHours : ['Por confirmar']).map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                    <UserCheck className="h-3.5 w-3.5 text-[#e290a5]" />
                    Doctor(a)
                  </label>
                  <select
                    value={selectedDoctor || activeService.doctors[0] || ''}
                    onChange={(e) => setSelectedDoctor(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                  >
                    {(activeService.doctors.length > 0 ? activeService.doctors : ['Por asignar']).map((doc) => (
                      <option key={doc} value={doc}>{doc}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleAddService}
              className="mt-4 flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] cursor-pointer"
            >
              <Plus className="h-4 w-4 text-[#e290a5]" />
              Agregar a mi reserva
            </button>
          </div>

          {/* Combos promocionales */}
          {combos.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-base font-bold text-[#412a56]">Combos y paquetes promocionales</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {combos.map((combo) => (
                  <div key={combo.id} className="flex flex-col justify-between rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-4">
                    <div>
                      <p className="text-xs font-semibold text-[#412a56]">
                        Promoción · +{combo.pointsAwarded} pts
                      </p>
                      <h4 className="mt-1 text-base font-bold text-[#412a56]">{combo.title}</h4>
                      <p className="mt-1 text-xs text-[#1d1822]/75">{combo.description}</p>
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs text-[#1d1822]/55 line-through tabular-nums">
                          ${combo.originalPrice.toFixed(2)}
                        </p>
                        <p className="text-lg font-bold text-[#412a56] tabular-nums">
                          ${combo.promoPrice.toFixed(2)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddCombo(combo)}
                        className="min-h-[42px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white hover:bg-[#352147] cursor-pointer"
                      >
                        Agregar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Carrito */}
        <div className="lg:col-span-5">
          <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
                <ShoppingBag className="h-5 w-5 text-[#e290a5]" />
                Tu carrito ({cart.length})
              </h3>
              <span className="flex items-center gap-1 text-xs font-semibold text-[#412a56] tabular-nums">
                <Award className="h-4 w-4 text-[#e290a5]" />
                +{totalPoints} pts
              </span>
            </div>

            {cart.length === 0 ? (
              <p className="mt-4 rounded-2xl bg-white p-5 text-center text-sm text-[#1d1822]/65">
                Aún no has agregado servicios. Elige uno o varios para sumar precio y puntos.
              </p>
            ) : (
              <div className="mt-4 space-y-2.5">
                {cart.map((item) => (
                  <div key={item.cartId} className="flex items-start justify-between gap-3 rounded-2xl bg-white p-3.5">
                    <div>
                      <p className="text-sm font-bold text-[#412a56]">{item.name}</p>
                      <p className="text-xs text-[#1d1822]/70">
                        {item.doctor} · {item.day} {item.hour}
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-[#412a56] tabular-nums">
                        ${item.price.toFixed(2)} · +{item.points} pts
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveFromCart(item.cartId)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-[#412a56] hover:bg-[#fdf4f6]"
                      aria-label="Quitar servicio"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}

                {activeCards.length > 0 && (
                  <div className="rounded-2xl bg-white p-3.5">
                    <label className="block text-xs font-semibold text-[#412a56]">
                      Aplicar saldo de Gift Card VIP
                    </label>
                    <select
                      value={selectedCardCode}
                      onChange={(e) => {
                        setSelectedCardCode(e.target.value);
                        const card = activeCards.find((g) => g.code === e.target.value);
                        setApplyUsd(card ? Math.min(card.balanceUsd, subtotal) : 0);
                      }}
                      className="mt-1.5 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                    >
                      <option value="">No usar Gift Card</option>
                      {activeCards.map((c) => (
                        <option key={c.id} value={c.code}>
                          {c.code} · Saldo ${c.balanceUsd.toFixed(2)}
                        </option>
                      ))}
                    </select>
                    {selectedCard && (
                      <input
                        type="number"
                        min={0}
                        max={Math.min(selectedCard.balanceUsd, subtotal)}
                        step="0.50"
                        value={applyUsd}
                        onChange={(e) => setApplyUsd(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-2 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                      />
                    )}
                  </div>
                )}

                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="Nota adicional o referencia (opcional)"
                  className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm"
                />

                <div className="space-y-1.5 border-t border-[#e5dce9] pt-3 text-sm">
                  <div className="flex justify-between text-[#1d1822]/75">
                    <span>Subtotal</span>
                    <span className="tabular-nums">${subtotal.toFixed(2)}</span>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between font-semibold text-[#412a56]">
                      <span>Descuento Gift Card</span>
                      <span className="tabular-nums">-${discount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-bold text-[#412a56]">
                    <span>Total estimado</span>
                    <span className="tabular-nums">${finalTotal.toFixed(2)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitBooking}
                  className="w-full min-h-[48px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Confirmando…' : user ? 'Confirmar reserva' : 'Iniciar sesión y reservar'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Historial / Agenda de citas */}
      {user && (
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#412a56]">
              {isManager ? 'Agenda y control de reservas' : 'Mis citas y reservas'}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {(['todas', 'pendiente', 'confirmada', 'completada', 'cancelada'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[32px] rounded-xl px-3 text-xs font-semibold capitalize cursor-pointer ${
                    statusFilter === st ? 'bg-[#412a56] text-white' : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
          {filteredBookings.length === 0 ? (
            <p className="mt-3 text-sm text-[#1d1822]/65">No hay reservas en esta vista.</p>
          ) : (
            <div className="mt-4 divide-y divide-[#e5dce9]">
              {filteredBookings.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div>
                    <p className="text-sm font-bold text-[#412a56]">
                      {isManager ? `${b.patientName} · ` : ''}
                      {b.items.map((i) => i.name).join(', ')}
                    </p>
                    <p className="mt-0.5 text-xs text-[#1d1822]/70 tabular-nums">
                      {b.items[0]?.day} {b.items[0]?.hour} · {b.items[0]?.doctor} · Final ${b.finalUsd.toFixed(2)} · +{b.pointsEarned} pts
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                        b.status === 'completada'
                          ? 'bg-[#412a56] text-white'
                          : b.status === 'confirmada'
                            ? 'bg-[#ffb5c0] text-[#412a56]'
                            : 'bg-[#f6f3f8] text-[#412a56]'
                      }`}
                    >
                      {b.status}
                    </span>
                    {isManager && b.status !== 'completada' && b.status !== 'cancelada' && (
                      <>
                        {b.status === 'pendiente' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(b.id, 'confirmada')}
                            className="min-h-[34px] rounded-lg border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                          >
                            Confirmar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStatusChange(b.id, 'completada')}
                          className="min-h-[34px] rounded-lg bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          Completar (+pts)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusChange(b.id, 'cancelada')}
                          className="min-h-[34px] rounded-lg border border-[#e290a5] bg-[#fff0f3] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                        >
                          Anular
                        </button>
                      </>
                    )}
                    {isManager && (
                      <button
                        type="button"
                        onClick={() => handleDeleteBooking(b.id)}
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[#e5dce9] text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                        title="Eliminar reserva"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
export default BookingView;
