import React, { useMemo, useState } from 'react';
import { CalendarDays, Clock, UserCheck, Plus, CheckCircle2, Award } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import type { BookingRecord, CartItem, PublicUser, ServiceItem, SpecialtyItem } from '../lib/types';

interface PatientAgendaViewProps {
  user: PublicUser;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  bookings: BookingRecord[];
  onAddSlotToBooking: (item: CartItem) => void;
  onRefreshData: () => void;
}

export const PatientAgendaView: React.FC<PatientAgendaViewProps> = ({
  user,
  specialties,
  services,
  bookings,
  onAddSlotToBooking,
  onRefreshData,
}) => {
  const isOperational = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role);
  const isStaff = isOperational || user.role === 'colaborador';

  const [selectedServiceId, setSelectedServiceId] = useState<string>(services[0]?.id || '');
  const [selectedDay, setSelectedDay] = useState<string>(services[0]?.availableDays[0] || '');
  const [selectedDoctor, setSelectedDoctor] = useState<string>(services[0]?.doctors[0] || '');
  const [statusFilter, setStatusFilter] = useState<'todas' | 'pendiente' | 'confirmada' | 'completada' | 'cancelada'>('todas');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const activeService = useMemo(
    () => services.find((s) => s.id === selectedServiceId) || services[0] || null,
    [services, selectedServiceId]
  );

  const resolvedDay = activeService
    ? activeService.availableDays.includes(selectedDay)
      ? selectedDay
      : activeService.availableDays[0] || 'Lunes'
    : '';

  const resolvedDoctor = activeService
    ? activeService.doctors.includes(selectedDoctor)
      ? selectedDoctor
      : activeService.doctors[0] || 'Equipo VESO'
    : 'Equipo VESO';

  // Horas ya ocupadas para ese servicio/día/doctor
  const occupiedSlots = useMemo(() => {
    const set = new Set<string>();
    bookings.forEach((b) => {
      if (b.status === 'cancelada') return;
      b.items.forEach((it) => {
        if (it.name === activeService?.name && it.day === resolvedDay && it.doctor === resolvedDoctor) {
          set.add(it.hour);
        }
      });
    });
    return set;
  }, [bookings, activeService, resolvedDay, resolvedDoctor]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (statusFilter !== 'todas' && b.status !== statusFilter) return false;
      return true;
    });
  }, [bookings, statusFilter]);

  const handleBookSlot = (hour: string) => {
    if (!activeService) return;
    onAddSlotToBooking({
      cartId: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      id: activeService.id,
      kind: 'service',
      name: activeService.name,
      price: activeService.price,
      points: activeService.pointsAwarded,
      doctor: resolvedDoctor,
      day: resolvedDay,
      hour,
    });
  };

  const handleStatusChange = async (bookingId: string, status: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      clearETagCache('/api/bookings');
      clearETagCache('/api/gift-cards');
      onRefreshData();
      setFeedback({ ok: true, text: `Cita marcada como ${status}.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar la cita.' });
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#412a56]">
            <CalendarDays className="h-6 w-6 text-[#e290a5]" />
            {user.role === 'paciente' ? 'Agendar' : 'Agenda de pacientes'}
          </h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            {isOperational
              ? 'Supervisa los días y horarios disponibles por servicio y gestiona las citas agendadas de pacientes.'
              : 'Consulta los días y horas disponibles para cada servicio y agenda tu próxima cita fácilmente.'}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fdf4f6] text-[#412a56]'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#e290a5]" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Disponibilidad de días y horas por servicio */}
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-5">
        <div>
          <h3 className="text-base font-bold text-[#412a56]">
            {isOperational ? 'Disponibilidad configurada por servicio' : '1. Elige un servicio y revisa horarios disponibles'}
          </h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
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
                    setSelectedDoctor(srv.doctors[0] || '');
                  }}
                  className={`rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                    selected ? 'border-[#412a56] bg-[#412a56] text-white' : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5]'
                  }`}
                >
                  <p className="text-sm font-bold">{srv.name}</p>
                  <p className={`mt-0.5 text-xs ${selected ? 'text-[#e290a5]' : 'text-[#1d1822]/65'}`}>
                    {spec?.name || 'VESO'} · {srv.durationMinutes} min
                  </p>
                  <div className="mt-2 flex items-center justify-between text-xs font-semibold tabular-nums">
                    <span>${srv.price.toFixed(2)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Award className="h-3.5 w-3.5 text-[#e290a5]" />
                      +{srv.pointsAwarded} pts
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {activeService && (
          <div className="space-y-4 border-t border-[#e5dce9] pt-4">
            {/* Filtro de especialista */}
            {activeService.doctors.length > 0 && (
              <div>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                  <UserCheck className="h-4 w-4 text-[#e290a5]" />
                  Especialista
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {activeService.doctors.map((doc) => (
                    <button
                      key={doc}
                      type="button"
                      onClick={() => setSelectedDoctor(doc)}
                      className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                        resolvedDoctor === doc
                          ? 'border-[#412a56] bg-[#f6f3f8] text-[#412a56]'
                          : 'border-[#e5dce9] bg-white text-[#1d1822]/75 hover:border-[#e290a5]'
                      }`}
                    >
                      {doc}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Días disponibles */}
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                <CalendarDays className="h-4 w-4 text-[#e290a5]" />
                Días disponibles
              </p>
              {activeService.availableDays.length === 0 ? (
                <p className="mt-2 rounded-xl bg-[#f6f3f8] p-3 text-xs text-[#1d1822]/70">
                  Horarios pendientes de configurar por la clínica.
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {activeService.availableDays.map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      className={`min-h-[40px] rounded-xl px-4 text-xs font-bold transition-colors cursor-pointer ${
                        resolvedDay === day
                          ? 'bg-[#412a56] text-white'
                          : 'border border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5]'
                      }`}
                    >
                      {day}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Horas disponibles */}
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#412a56]">
                <Clock className="h-4 w-4 text-[#e290a5]" />
                Horas para {resolvedDay || 'este servicio'}
              </p>
              {activeService.availableHours.length === 0 ? (
                <p className="mt-2 rounded-xl bg-[#f6f3f8] p-3 text-xs text-[#1d1822]/70">
                  Aún no hay horas configuradas para este servicio.
                </p>
              ) : (
                <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                  {activeService.availableHours.map((hour) => {
                    const busy = occupiedSlots.has(hour);
                    if (isOperational || user.role !== 'paciente') {
                      return (
                        <div
                          key={hour}
                          className={`flex min-h-[46px] flex-col items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold tabular-nums ${
                            busy
                              ? 'border-[#e290a5] bg-[#fdf4f6] text-[#412a56]'
                              : 'border-[#e5dce9] bg-[#f6f3f8] text-[#412a56]'
                          }`}
                        >
                          <span>{hour}</span>
                          <span className="text-[10px] font-semibold opacity-75">
                            {busy ? 'Reservado' : 'Disponible'}
                          </span>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={hour}
                        type="button"
                        disabled={busy}
                        onClick={() => handleBookSlot(hour)}
                        className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl border px-3 py-2 text-xs font-bold tabular-nums transition-colors ${
                          busy
                            ? 'border-[#e5dce9] bg-[#f6f3f8] text-[#1d1822]/40 cursor-not-allowed'
                            : 'border-[#412a56] bg-white text-[#412a56] hover:bg-[#412a56] hover:text-white cursor-pointer'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {!busy && <Plus className="h-3.5 w-3.5 text-[#e290a5]" />}
                          {hour}
                        </span>
                        <span className="text-[10px] font-medium opacity-75">
                          {busy ? 'Ocupado' : 'Agendar'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Listado de citas de pacientes */}
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-[#412a56]">
            {isStaff ? 'Citas agendadas por pacientes' : 'Mis citas agendadas'}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {(['todas', 'pendiente', 'confirmada', 'completada', 'cancelada'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[34px] rounded-xl px-3 text-xs font-semibold capitalize cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#412a56] text-white'
                    : 'border border-[#e5dce9] bg-white text-[#412a56]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {filteredBookings.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            No hay citas registradas en esta vista.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-[#e5dce9]">
            {filteredBookings.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <div>
                  <p className="text-sm font-bold text-[#412a56]">
                    {isStaff ? `${b.patientName} · ` : ''}
                    {b.items.map((i) => i.name).join(', ')}
                  </p>
                  <p className="mt-0.5 text-xs text-[#1d1822]/70 tabular-nums">
                    {b.items[0]?.day} · {b.items[0]?.hour} · {b.items[0]?.doctor} · ${b.finalUsd.toFixed(2)} · +{b.pointsEarned} pts
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                      b.status === 'completada'
                        ? 'bg-[#412a56] text-white'
                        : b.status === 'confirmada'
                          ? 'bg-[#e290a5] text-[#412a56]'
                          : 'bg-[#f6f3f8] text-[#412a56]'
                    }`}
                  >
                    {b.status}
                  </span>
                  {isOperational && b.status !== 'completada' && b.status !== 'cancelada' && (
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
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
export default PatientAgendaView;
