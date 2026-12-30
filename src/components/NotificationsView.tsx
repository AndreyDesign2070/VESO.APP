import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Volume2, Send, Check, Search, Smartphone, CheckCircle2, Trash2 } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { deleteNotification, deleteNotifications } from '../lib/vesoNotifications';
import {
  getVibrationEnabled,
  playVesoNotificationSound,
  setVibrationEnabled,
} from '../lib/sound';
import {
  disableWebPush,
  enableWebPush,
  getPushStatus,
  sendTestPush,
  type PushStatus,
} from '../lib/push';
import type { NotificationItem, PublicUser, UserRole } from '../lib/types';

interface NotificationsViewProps {
  user: PublicUser;
  notifications: NotificationItem[];
  presets: Array<{ id: string; title: string; body: string; category: string }>;
  allUsers: PublicUser[];
  onRefresh: () => void;
}

const ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = [
  { value: 'paciente', label: 'Pacientes' },
  { value: 'empleado', label: 'Empleados' },
  { value: 'colaborador', label: 'Colaboradores' },
  { value: 'gerente', label: 'Gerentes' },
  { value: 'admin', label: 'Administradores' },
  { value: 'superadmin', label: 'SuperAdmin' },
];

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  user,
  notifications,
  presets,
  allUsers,
  onRefresh,
}) => {
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(['paciente']);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'todos' | UserRole>('todos');
  const [vibrationOn, setVibrationOn] = useState<boolean>(() => getVibrationEnabled());
  const [busy, setBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refreshPushStatus = useCallback(async () => {
    const st = await getPushStatus();
    setPushStatus(st);
  }, []);

  useEffect(() => {
    void refreshPushStatus();
  }, [refreshPushStatus]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return allUsers.filter((u) => {
      if (u.deletedAt) return false;
      if (userRoleFilter !== 'todos' && u.role !== userRoleFilter) return false;
      if (!q) return true;
      return u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
    });
  }, [allUsers, userSearch, userRoleFilter]);

  const toggleVibration = () => {
    const next = !vibrationOn;
    setVibrationOn(next);
    setVibrationEnabled(next);
    if (next && 'vibrate' in navigator) navigator.vibrate([120, 60, 120]);
  };

  const toggleRole = (r: UserRole) => {
    setSelectedRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  };

  const toggleUser = (id: string) => {
    setSelectedUserIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleEnablePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setFeedback(null);
    try {
      const result = await enableWebPush();
      setPushStatus(result.status);
      setFeedback(result.message);
      if (result.ok) playVesoNotificationSound();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudieron activar las notificaciones push.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setFeedback(null);
    try {
      const next = await disableWebPush();
      setPushStatus(next);
      setFeedback('Notificaciones push desactivadas en este equipo.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setFeedback(null);
    try {
      const res = await sendTestPush();
      if (res.sent > 0) {
        playVesoNotificationSound();
        setFeedback(`Prueba push enviada a ${res.sent} dispositivo${res.sent > 1 ? 's' : ''}.`);
      } else {
        setFeedback('No hay dispositivos activos suscritos todavía. Primero activa las notificaciones push.');
      }
      await refreshPushStatus();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo enviar la prueba push.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          title,
          body,
          category: 'general',
          recipientRoles: selectedRoles,
          recipientUserIds: selectedUserIds,
        }),
      });
      setTitle('');
      setBody('');
      setSelectedUserIds([]);
      playVesoNotificationSound();
      clearETagCache('/api/notifications');
      onRefresh();
      setFeedback('Notificación enviada con alerta sonora.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo enviar.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => undefined);
    clearETagCache('/api/notifications');
    onRefresh();
  };

  const handleDeleteOne = async (id: string, notifTitle: string) => {
    if (!window.confirm(`¿Eliminar la notificación "${notifTitle}"? No se puede deshacer.`)) return;
    try {
      await deleteNotification(id);
      clearETagCache('/api/notifications');
      onRefresh();
      setFeedback('Notificación eliminada.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo eliminar la notificación.');
    }
  };

  const handleDeleteAll = async () => {
    if (notifications.length === 0) return;
    if (
      !window.confirm(
        `¿Eliminar las ${notifications.length} notificaciones de la lista? Esto no se puede deshacer.`
      )
    ) {
      return;
    }
    try {
      const res = await deleteNotifications(notifications.map((n) => n.id));
      clearETagCache('/api/notifications');
      onRefresh();
      setFeedback(
        res.failed > 0
          ? `Se eliminaron ${res.deleted} notificaciones y ${res.failed} no se pudieron borrar.`
          : `Se eliminaron ${res.deleted} notificaciones.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudieron eliminar las notificaciones.');
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Notificaciones</h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            Alertas internas en tiempo real con sonido único VESO y notificaciones en tu teléfono.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => playVesoNotificationSound()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#e5dce9] bg-white px-3.5 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Volume2 className="h-4 w-4 text-[#e290a5]" />
            Probar sonido
          </button>
          <button
            type="button"
            onClick={toggleVibration}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
              vibrationOn
                ? 'border-[#ffb5c0] bg-[#ffb5c0] text-[#412a56]'
                : 'border-[#e5dce9] bg-white text-[#412a56]/70'
            }`}
          >
            <Smartphone className="h-4 w-4" />
            Vibración: {vibrationOn ? 'Activa' : 'Apagada'}
          </button>
        </div>
      </div>

      {/* Estado de Web Push en segundo plano (Android y iPhone instalada con Crear icono) */}
      <div className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 sm:p-5 veso-bento-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
              {pushStatus?.subscribed ? (
                <CheckCircle2 className="h-4 w-4 text-[#412a56]" />
              ) : (
                <Bell className="h-4 w-4 text-[#e290a5]" />
              )}
              Alertas con la app cerrada (Android y iPhone)
            </p>
            <p className="text-xs text-[#1d1822]/75">
              {pushStatus?.needsIosInstall
                ? 'En iPhone, primero toca "Crear icono" para instalar VESO en tu pantalla de inicio, ábrela desde ahí y luego activa las alertas push.'
                : pushStatus?.subscribed
                  ? `Activo en este dispositivo${pushStatus.serverDevicesCount > 0 ? ` (${pushStatus.serverDevicesCount} equipo${pushStatus.serverDevicesCount > 1 ? 's' : ''} vinculado${pushStatus.serverDevicesCount > 1 ? 's' : ''})` : ''}. Tu teléfono avisará incluso si la app está cerrada.`
                  : 'Actívalas para que tu teléfono suene, vibre y muestre el aviso en pantalla aunque VESO esté cerrada.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {pushStatus?.subscribed ? (
              <>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleTestPush}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3.5 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  <Bell className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  Probar push
                </button>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleDisablePush}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] disabled:opacity-60 cursor-pointer"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  Desactivar aquí
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={pushBusy}
                onClick={handleEnablePush}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#412a56] px-4 text-xs font-bold text-white disabled:opacity-60 cursor-pointer"
              >
                <Bell className="h-4 w-4 text-[#ffb5c0]" />
                {pushBusy ? 'Activando…' : 'Activar alertas con app cerrada'}
              </button>
            )}
          </div>
        </div>
      </div>

      {feedback && (
        <div className="rounded-2xl bg-[#412a56] px-4 py-3 text-sm font-semibold text-white">{feedback}</div>
      )}

      {isManager && (
        <form onSubmit={handleSend} className="space-y-4 rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-5">
          <h3 className="text-base font-bold text-[#412a56]">Enviar nueva notificación</h3>

          {presets.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setTitle(p.title);
                    setBody(p.body);
                  }}
                  className="min-h-[36px] rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] hover:border-[#412a56] cursor-pointer"
                >
                  {p.title}
                </button>
              ))}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#412a56]">Título *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título de la notificación"
              className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#412a56]">Mensaje *</label>
            <textarea
              rows={2}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Escribe el mensaje…"
              className="mt-1 w-full rounded-xl border border-[#e5dce9] bg-white px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <p className="text-xs font-semibold text-[#412a56]">Enviar por rol (selección múltiple):</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {ROLE_OPTIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => toggleRole(r.value)}
                  className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold cursor-pointer ${
                    selectedRoles.includes(r.value)
                      ? 'bg-[#412a56] text-white'
                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {allUsers.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-[#e5dce9] bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#412a56]">
                  Filtrar destinatarios específicos ({selectedUserIds.length} seleccionados)
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const ids = filteredUsers.map((u) => u.id);
                      setSelectedUserIds((prev) => Array.from(new Set([...prev, ...ids])));
                    }}
                    className="rounded-lg bg-[#fff0f3] px-2.5 py-1 text-[11px] font-bold text-[#412a56] cursor-pointer"
                  >
                    Seleccionar filtrados
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds([])}
                    className="rounded-lg border border-[#e5dce9] px-2.5 py-1 text-[11px] font-semibold text-[#412a56] cursor-pointer"
                  >
                    Limpiar
                  </button>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#412a56]/60" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Buscar nombre o usuario…"
                    className="w-full min-h-[38px] rounded-xl border border-[#e5dce9] pl-8 pr-3 text-xs"
                  />
                </div>
                <select
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value as 'todos' | UserRole)}
                  className="min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-xs"
                >
                  <option value="todos">Todos los roles</option>
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pt-1">
                {filteredUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => toggleUser(u.id)}
                    className={`min-h-[32px] rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
                      selectedUserIds.includes(u.id)
                        ? 'bg-[#ffb5c0] text-[#412a56] font-bold'
                        : 'border border-[#e5dce9] bg-[#f6f3f8] text-[#1d1822]'
                    }`}
                  >
                    {u.fullName} · {u.role}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
          >
            <Send className="h-4 w-4 text-[#e290a5]" />
            {busy ? 'Enviando…' : 'Enviar notificación ahora'}
          </button>
        </form>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#412a56]">
            {notifications.length > 0 ? `${notifications.length} notificación(es)` : 'Sin notificaciones'}
          </h3>
          {isManager && notifications.length > 0 && (
            <button
              type="button"
              onClick={handleDeleteAll}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#d9534f] bg-white px-3 text-xs font-semibold text-[#8a2b26] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Borrar todas
            </button>
          )}
        </div>
        {notifications.length === 0 ? (
          <p className="rounded-2xl bg-[#f6f3f8] p-6 text-center text-sm text-[#1d1822]/65">
            No tienes notificaciones pendientes.
          </p>
        ) : (
          notifications.map((n) => (
            <div
              key={n.id}
              className={`flex items-start justify-between gap-3 rounded-2xl border p-4 ${
                n.isRead ? 'border-[#e5dce9] bg-white' : 'border-[#e290a5] bg-[#fdf4f6]'
              }`}
            >
              <div>
                <p className="text-sm font-bold text-[#412a56]">{n.title}</p>
                <p className="mt-1 text-sm text-[#1d1822]/80">{n.body}</p>
                <p className="mt-2 text-xs text-[#1d1822]/60">
                  {n.createdByName} · {new Date(n.createdAt).toLocaleString('es-EC')}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => handleMarkRead(n.id)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5 text-[#e290a5]" />
                    Leída
                  </button>
                )}
                {isManager && (
                  <button
                    type="button"
                    onClick={() => handleDeleteOne(n.id, n.title)}
                    aria-label="Eliminar notificación"
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#e5dce9] bg-white px-2.5 text-[11px] font-semibold text-[#8a2b26] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
export default NotificationsView;
