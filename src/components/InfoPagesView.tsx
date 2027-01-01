import React, { useState } from 'react';
import {
  Copy,
  Check,
  Phone,
  Mail,
  MapPin,
  MessageCircle,
  Calendar,
  Users,
  Plus,
  Pencil,
  Trash2,
  X,
  Save,
  Info,
} from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import type { EventItem, PublicUser, SiteConfig } from '../lib/types';

export const AboutContactView: React.FC<{ config: SiteConfig; mode: 'quienes' | 'contacto' }> = ({ config, mode }) => {
  if (mode === 'quienes') {
    const hasMission = Boolean(config.mission && config.mission.trim());
    const hasVision = Boolean(config.vision && config.vision.trim());
    const hasValues = Array.isArray(config.values) && config.values.length > 0;

    return (
      <div className="space-y-6 veso-fade-in">
        <div className="overflow-hidden rounded-3xl bg-[#412a56] text-white sm:flex sm:items-center">
          <div className="flex-1 p-6">
            <p className="text-xs font-semibold text-[#e290a5]">{config.tagline}</p>
            <h2 className="mt-1 text-2xl font-bold">{config.aboutTitle || 'VESO Dermatología Integral'}</h2>
            {config.aboutSummary && (
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/90">{config.aboutSummary}</p>
            )}
          </div>
          {config.mascotImageUrl ? (
            <div className="px-6 pb-6 sm:w-64 sm:shrink-0 sm:px-0 sm:pb-0 sm:pr-6">
              <img
                src={config.mascotImageUrl}
                alt="VESO Dermatología Integral"
                className="mx-auto h-48 w-full rounded-2xl border-2 border-[#ffb5c0]/40 bg-[#f7f2e8] object-cover object-top sm:h-56"
              />
            </div>
          ) : null}
        </div>

        {(hasMission || hasVision) && (
          <div className="grid gap-4 md:grid-cols-2">
            {hasMission && (
              <div className="rounded-3xl border border-[#e5dce9] bg-white p-6">
                <h3 className="text-lg font-bold text-[#412a56]">Misión</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#1d1822]/80">{config.mission}</p>
              </div>
            )}
            {hasVision && (
              <div className="rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-6">
                <h3 className="text-lg font-bold text-[#412a56]">Visión</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#1d1822]/80">{config.vision}</p>
              </div>
            )}
          </div>
        )}

        {hasValues && (
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-6">
            <h3 className="text-lg font-bold text-[#412a56]">Nuestros valores</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {config.values.map((val, i) => (
                <div key={`${val}-${i}`} className="rounded-2xl bg-[#f6f3f8] p-4">
                  <span className="text-xs font-bold text-[#e290a5] tabular-nums">0{i + 1}</span>
                  <p className="mt-1 text-sm font-bold text-[#412a56]">{val}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-3xl border border-[#e5dce9] bg-white p-6">
          <h3 className="text-lg font-bold text-[#412a56]">Canales de contacto</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {config.contactPhone && (
              <a
                href={`tel:${config.contactPhone.replace(/[^\d+]/g, '')}`}
                className="flex items-center gap-2.5 rounded-2xl bg-[#f6f3f8] p-3.5 text-sm font-semibold text-[#412a56]"
              >
                <Phone className="h-4 w-4 shrink-0 text-[#e290a5]" />
                <div>
                  <p className="text-[11px] font-medium text-[#1d1822]/60">Teléfono convencional</p>
                  <p className="tabular-nums">{config.contactPhone}</p>
                </div>
              </a>
            )}
            {config.contactWhatsapp && (
              <a
                href={`https://wa.me/${config.contactWhatsapp.replace(/[^\d]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 rounded-2xl bg-[#412a56] p-3.5 text-sm font-semibold text-white"
              >
                <MessageCircle className="h-4 w-4 shrink-0 text-[#e290a5]" />
                <div>
                  <p className="text-[11px] font-medium text-white/75">WhatsApp principal</p>
                  <p className="tabular-nums">+{config.contactWhatsapp.replace(/[^\d]/g, '')}</p>
                </div>
              </a>
            )}
            {config.contactWhatsapp2 && config.contactWhatsapp2.trim() && (
              <a
                href={`https://wa.me/${config.contactWhatsapp2.replace(/[^\d]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 rounded-2xl border border-[#e290a5] bg-[#fdf4f6] p-3.5 text-sm font-semibold text-[#412a56]"
              >
                <MessageCircle className="h-4 w-4 shrink-0 text-[#412a56]" />
                <div>
                  <p className="text-[11px] font-medium text-[#1d1822]/65">WhatsApp 2</p>
                  <p className="tabular-nums">+{config.contactWhatsapp2.replace(/[^\d]/g, '')}</p>
                </div>
              </a>
            )}
            {config.contactAddress && (
              <div className="flex items-center gap-2.5 rounded-2xl bg-[#f6f3f8] p-3.5 text-sm text-[#1d1822]/85">
                <MapPin className="h-4 w-4 shrink-0 text-[#e290a5]" />
                <span>{config.contactAddress}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 veso-fade-in">
      <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Contacto y horarios</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
          {config.contactPhone && (
            <p className="flex items-center gap-2 text-sm font-semibold text-[#412a56]">
              <Phone className="h-4 w-4 shrink-0 text-[#e290a5]" />
              <span>Convencional: <span className="tabular-nums">{config.contactPhone}</span></span>
            </p>
          )}
          {config.contactEmail && (
            <p className="flex items-center gap-2 text-sm font-semibold text-[#412a56]">
              <Mail className="h-4 w-4 shrink-0 text-[#e290a5]" /> {config.contactEmail}
            </p>
          )}
          {config.contactAddress && (
            <p className="flex items-center gap-2 text-sm text-[#1d1822]/80">
              <MapPin className="h-4 w-4 shrink-0 text-[#e290a5]" /> {config.contactAddress}
            </p>
          )}
          <div className="flex flex-col gap-2 pt-2">
            {config.contactWhatsapp && (
              <a
                href={`https://wa.me/${config.contactWhatsapp.replace(/[^\d]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white"
              >
                <MessageCircle className="h-4 w-4 text-[#e290a5]" />
                WhatsApp principal
              </a>
            )}
            {config.contactWhatsapp2 && config.contactWhatsapp2.trim() && (
              <a
                href={`https://wa.me/${config.contactWhatsapp2.replace(/[^\d]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#e290a5] bg-[#fdf4f6] text-sm font-semibold text-[#412a56]"
              >
                <MessageCircle className="h-4 w-4 text-[#412a56]" />
                WhatsApp 2
              </a>
            )}
          </div>
        </div>
        <div className="rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-5">
          <h3 className="text-base font-bold text-[#412a56]">Horarios de atención</h3>
          {config.scheduleDays || config.scheduleHours ? (
            <>
              {config.scheduleDays && (
                <p className="mt-2 text-sm font-semibold text-[#412a56]">{config.scheduleDays}</p>
              )}
              {config.scheduleHours && (
                <p className="text-lg font-bold text-[#412a56] tabular-nums">{config.scheduleHours}</p>
              )}
              {config.scheduleNotes && (
                <p className="mt-2 text-xs text-[#1d1822]/75">{config.scheduleNotes}</p>
              )}
            </>
          ) : (
            <p className="mt-2 text-sm text-[#1d1822]/70">
              {config.scheduleNotes || 'Horarios pendientes de confirmar. Escríbenos por WhatsApp para agendar.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export const PaymentsInfoView: React.FC<{ config: SiteConfig }> = ({ config }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (id: string, num: string) => {
    navigator.clipboard?.writeText(num);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Información de pagos</h2>
        {config.paymentIntro && (
          <p className="mt-1 text-sm text-[#1d1822]/75">{config.paymentIntro}</p>
        )}
      </div>
      {config.paymentAccounts.length === 0 ? (
        <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-8 text-center">
          <p className="text-sm font-semibold text-[#412a56]">Aún no se han configurado cuentas bancarias.</p>
          <p className="mt-1 text-xs text-[#1d1822]/65">
            La clínica podrá agregar los números de cuenta y códigos QR desde Configuración.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {config.paymentAccounts.map((acc) => (
            <div key={acc.id} className="rounded-3xl border border-[#e5dce9] bg-white p-5">
              <p className="text-xs font-semibold text-[#e290a5]">{acc.accountType}</p>
              <h3 className="mt-1 text-lg font-bold text-[#412a56]">{acc.bankName}</h3>
              <p className="mt-1 text-xs text-[#1d1822]/70">{acc.holderName} · {acc.holderId}</p>
              <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl bg-[#f6f3f8] px-4 py-3">
                <span className="text-base font-bold text-[#412a56] tabular-nums">{acc.accountNumber}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(acc.id, acc.accountNumber)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  {copiedId === acc.id ? <Check className="h-3.5 w-3.5 text-[#e290a5]" /> : <Copy className="h-3.5 w-3.5 text-[#e290a5]" />}
                  {copiedId === acc.id ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              {acc.qrImageUrl && (
                <div className="mt-4 flex justify-center">
                  <img src={acc.qrImageUrl} alt={`QR ${acc.bankName}`} className="h-44 w-44 rounded-2xl border border-[#e5dce9] object-contain p-2" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const EventsView: React.FC<{
  events: EventItem[];
  user: PublicUser | null;
  onRequireLogin: () => void;
  onRefresh: () => void;
}> = ({ events, user, onRequireLogin, onRefresh }) => {
  const isManager = Boolean(user && ['superadmin', 'admin', 'gerente'].includes(user.role));
  const isPatient = user?.role === 'paciente';

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Modal de crear / editar evento (gerente, admin, superadmin)
  const [showEventModal, setShowEventModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventItem | null>(null);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDescription, setEvtDescription] = useState('');
  const [evtDate, setEvtDate] = useState('');
  const [evtTime, setEvtTime] = useState('');
  const [evtLocation, setEvtLocation] = useState('');
  const [evtCapacity, setEvtCapacity] = useState(0);

  // Modal de solicitar información (paciente)
  const [infoEvent, setInfoEvent] = useState<EventItem | null>(null);
  const [infoMessage, setInfoMessage] = useState('');

  const openCreateModal = () => {
    setEditingEvent(null);
    setEvtTitle('');
    setEvtDescription('');
    setEvtDate('');
    setEvtTime('');
    setEvtLocation('');
    setEvtCapacity(0);
    setShowEventModal(true);
  };

  const openEditModal = (evt: EventItem) => {
    setEditingEvent(evt);
    setEvtTitle(evt.title);
    setEvtDescription(evt.description);
    setEvtDate(evt.date);
    setEvtTime(evt.time);
    setEvtLocation(evt.location);
    setEvtCapacity(evt.capacity);
    setShowEventModal(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evtTitle.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const payload = {
        title: evtTitle.trim(),
        description: evtDescription.trim(),
        date: evtDate.trim(),
        time: evtTime.trim(),
        location: evtLocation.trim(),
        capacity: Math.max(1, Number(evtCapacity) || 1),
        imageUrl: editingEvent?.imageUrl || '',
        isActive: true,
      };
      if (editingEvent) {
        await apiRequest(`/api/events/${editingEvent.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setShowEventModal(false);
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({ ok: true, text: editingEvent ? 'Evento actualizado correctamente.' : 'Evento creado y publicado.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo guardar el evento.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEvent = async (evt: EventItem) => {
    if (!isManager || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/events/${evt.id}`, { method: 'DELETE' });
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({ ok: true, text: `Evento "${evt.title}" eliminado.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRsvp = async (eventId: string) => {
    if (!user) return onRequireLogin();
    if (!isPatient || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ joined: boolean }>(`/api/events/${eventId}/rsvp`, { method: 'POST' });
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({
        ok: true,
        text: res.joined ? '¡Tu asistencia ha sido confirmada!' : 'Cancelaste tu asistencia al evento.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar tu asistencia.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSendInfoRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isPatient || !infoEvent || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/events/${infoEvent.id}/info-request`, {
        method: 'POST',
        body: JSON.stringify({ message: infoMessage.trim() }),
      });
      setInfoEvent(null);
      setInfoMessage('');
      setFeedback({
        ok: true,
        text: 'Solicitud de información enviada. Gerencia y administración se pondrán en contacto contigo.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la consulta.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-[#412a56] p-6 text-white">
        <div>
          <p className="text-xs font-semibold text-[#e290a5]">AGENDA VESO</p>
          <h2 className="mt-1 text-2xl font-bold">
            {isManager ? 'Gestión de eventos y talleres' : 'Eventos y talleres'}
          </h2>
          <p className="mt-1 text-sm text-white/85">
            {isManager
              ? 'Crea, edita o elimina eventos para que los pacientes confirmen asistencia o soliciten información.'
              : 'Participa en nuestras jornadas educativas, talleres de cuidado facial y sesiones VIP.'}
          </p>
        </div>
        {isManager && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#e290a5] px-4 text-sm font-bold text-[#412a56] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Crear evento
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fdf4f6] text-[#412a56]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {events.length === 0 ? (
        <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-8 text-center">
          <Calendar className="mx-auto h-8 w-8 text-[#412a56]" />
          <p className="mt-2 text-sm font-semibold text-[#412a56]">Aún no hay eventos publicados.</p>
          <p className="mt-1 text-xs text-[#1d1822]/65">
            {isManager
              ? 'Haz clic en "Crear evento" para publicar el próximo taller o jornada.'
              : 'Cuando la clínica publique nuevos eventos aparecerán aquí.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {events.map((evt) => {
            const isJoined = Boolean(user && evt.registeredUserIds?.includes(user.id));
            return (
              <div key={evt.id} className="flex flex-col justify-between rounded-3xl border border-[#e5dce9] bg-white p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-[#e290a5]">
                      <Calendar className="h-4 w-4" />
                      {evt.date || 'Fecha por confirmar'}{evt.time ? ` · ${evt.time}` : ''}
                    </p>
                    {isManager && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(evt)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5dce9] bg-white text-[#412a56] hover:border-[#412a56] cursor-pointer"
                          title="Editar evento"
                          aria-label="Editar evento"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEvent(evt)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5] cursor-pointer"
                          title="Eliminar evento"
                          aria-label="Eliminar evento"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <h3 className="mt-1 text-lg font-bold text-[#412a56]">{evt.title}</h3>
                  {evt.description && (
                    <p className="mt-1.5 text-sm text-[#1d1822]/80">{evt.description}</p>
                  )}
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-[#1d1822]/65">
                    <Users className="h-3.5 w-3.5" />
                    {evt.location || 'VESO Integral'} · {evt.registeredCount ?? 0}/{evt.capacity} inscritos
                  </p>
                </div>

                {isPatient && (
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRsvp(evt.id)}
                      className={`min-h-[44px] flex-1 rounded-xl px-4 text-sm font-semibold cursor-pointer ${
                        isJoined
                          ? 'bg-[#e290a5] text-[#412a56]'
                          : 'bg-[#412a56] text-white hover:bg-[#352147]'
                      }`}
                    >
                      {isJoined ? 'Asistencia confirmada' : 'Confirmar asistencia'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setInfoEvent(evt);
                        setInfoMessage('');
                      }}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-4 text-sm font-semibold text-[#412a56] hover:border-[#412a56] cursor-pointer"
                    >
                      <Info className="h-4 w-4 text-[#e290a5]" />
                      Solicitar información
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal crear / editar evento */}
      {showEventModal && isManager && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEvent}
            className="w-full max-w-md space-y-3 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">
                {editingEvent ? 'Editar evento' : 'Crear nuevo evento'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#412a56]"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Título del evento *</label>
              <input
                required
                value={evtTitle}
                onChange={(e) => setEvtTitle(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Descripción</label>
              <textarea
                rows={3}
                value={evtDescription}
                onChange={(e) => setEvtDescription(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Fecha</label>
                <input
                  type="date"
                  value={evtDate}
                  onChange={(e) => setEvtDate(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Hora</label>
                <input
                  type="time"
                  value={evtTime}
                  onChange={(e) => setEvtTime(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Lugar</label>
                <input
                  value={evtLocation}
                  onChange={(e) => setEvtLocation(e.target.value)}
                  placeholder="Ej: Clínica VESO"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Cupos</label>
                <input
                  type="number"
                  min={1}
                  value={evtCapacity}
                  onChange={(e) => setEvtCapacity(Number(e.target.value) || 0)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
              >
                <Save className="h-4 w-4 text-[#e290a5]" />
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal solicitar información (paciente) */}
      {infoEvent && isPatient && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSendInfoRequest}
            className="w-full max-w-md space-y-3 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#412a56]">Solicitar información</h3>
              <button
                type="button"
                onClick={() => setInfoEvent(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#412a56]"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs font-semibold text-[#e290a5]">{infoEvent.title}</p>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Consulta (opcional)</label>
              <textarea
                rows={3}
                value={infoMessage}
                onChange={(e) => setInfoMessage(e.target.value)}
                placeholder="¿Qué te gustaría saber sobre este evento?"
                className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInfoEvent(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
              >
                {busy ? 'Enviando…' : 'Enviar solicitud'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
