import React, { useEffect, useState } from 'react';
import { BarChart3, Users, Download, Database, ShieldCheck, Activity, RotateCcw, Plus, Trash2, QrCode } from 'lucide-react';
import { apiRequest, clearETagCache, downloadAuthenticatedCsv } from '../lib/api';
import { PasswordInput } from './PasswordInput';
import type { CollaboratorPartner, PublicUser, StatsResponse, UserRole } from '../lib/types';

// Punto 34 del Word: reporte de beneficio por colaborador.
interface CollabReportRow {
  collaboratorId: string;
  name: string;
  logoUrl: string;
  scans: number;
  people: number;
  points: number;
  lastScanAt: string;
}

interface StatsAdminViewProps {
  user: PublicUser;
  users: PublicUser[];
  collaborators: CollaboratorPartner[];
  onRefresh: () => void;
}

export const StatsAdminView: React.FC<StatsAdminViewProps> = ({
  user,
  users,
  collaborators,
  onRefresh,
}) => {
  const isAdmin = user.role === 'superadmin' || user.role === 'admin';
  type StatsSubTab = 'stats' | 'users' | 'system';
  const [subTab, setSubTab] = useState<StatsSubTab>(() => {
    try {
      const saved = window.localStorage.getItem('veso_stats_subtab') as StatsSubTab | null;
      if (saved === 'stats' || saved === 'users') return saved;
      if (saved === 'system' && isAdmin) return saved;
    } catch {
      // ignore
    }
    return 'stats';
  });
  const selectSubTab = (next: StatsSubTab) => {
    setSubTab(next);
    try {
      window.localStorage.setItem('veso_stats_subtab', next);
    } catch {
      // ignore
    }
  };
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actorName: string; action: string; summary: string; at: string }>>([]);
  const [backups, setBackups] = useState<Array<{ fileName: string; sizeBytes: number; createdAt: string }>>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [collabReport, setCollabReport] = useState<CollabReportRow[]>([]);

  // Crear nuevo usuario por rol
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('paciente');
  const [newCollabId, setNewCollabId] = useState('');

  const loadStats = async () => {
    const data = await apiRequest<StatsResponse>('/api/stats', { useETag: false }).catch(() => null);
    if (data) setStats(data);
    const rep = await apiRequest<{ rows: CollabReportRow[] }>('/api/reports/collaborators', { useETag: false }).catch(() => null);
    if (rep) setCollabReport(rep.rows || []);
    if (isAdmin) {
      const aud = await apiRequest<{ data: typeof auditLogs }>('/api/audit-logs?limit=25', { useETag: false }).catch(() => null);
      if (aud) setAuditLogs(aud.data || []);
      const bkp = await apiRequest<{ backups: typeof backups }>('/api/backups', { useETag: false }).catch(() => null);
      if (bkp) setBackups(bkp.backups || []);
    }
  };

  useEffect(() => {
    loadStats();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          fullName: newFullName,
          email: '',
          phone: newPhone,
          password: newPassword,
          role: newRole,
          collaboratorId: newRole === 'colaborador' ? newCollabId || null : null,
        }),
      });
      setNewUsername('');
      setNewFullName('');
      setNewPhone('');
      setNewPassword('');
      clearETagCache('/api/users');
      onRefresh();
      loadStats();
      setFeedback('Usuario creado correctamente con contraseña cifrada.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo crear el usuario.');
    }
  };

  const handleSoftDelete = async (id: string) => {
    await apiRequest(`/api/users/${id}`, { method: 'DELETE' });
    clearETagCache('/api/users');
    onRefresh();
    setFeedback('Usuario marcado como inactivo (borrado lógico recuperable).');
  };

  const handleRestoreUser = async (id: string) => {
    await apiRequest(`/api/users/${id}/restore`, { method: 'POST' });
    clearETagCache('/api/users');
    onRefresh();
    setFeedback('Usuario restaurado correctamente.');
  };

  const handleCreateBackup = async () => {
    await apiRequest('/api/backups', { method: 'POST' });
    loadStats();
    setFeedback('Copia de seguridad creada correctamente.');
  };

  const handleRestoreBackup = async (fileName: string) => {
    await apiRequest('/api/backups/restore', {
      method: 'POST',
      body: JSON.stringify({ fileName }),
    });
    onRefresh();
    loadStats();
    setFeedback(`Respaldo ${fileName} restaurado y verificado.`);
  };

  const maxSvc = Math.max(1, ...(stats?.topServices.map((s) => s.count) || [1]));

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Estadísticas y control</h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            Resumen visual del negocio, roles de equipo, exportaciones y seguridad.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadAuthenticatedCsv('pacientes')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#e290a5]" />
            Pacientes CSV
          </button>
          <button
            type="button"
            onClick={() => downloadAuthenticatedCsv('reservas')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#e290a5]" />
            Reservas CSV
          </button>
          <button
            type="button"
            onClick={() => downloadAuthenticatedCsv('giftcards')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#e290a5]" />
            Gift Cards CSV
          </button>
        </div>
      </div>

      {/* Sub-pestañas */}
      <div className="flex flex-wrap gap-1 rounded-2xl bg-[#f6f3f8] p-1">
        <button
          type="button"
          onClick={() => selectSubTab('stats')}
          className={`flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold cursor-pointer ${
            subTab === 'stats' ? 'bg-white text-[#412a56] shadow-sm' : 'text-[#1d1822]/70'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          Indicadores
        </button>
        <button
          type="button"
          onClick={() => selectSubTab('users')}
          className={`flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold cursor-pointer ${
            subTab === 'users' ? 'bg-white text-[#412a56] shadow-sm' : 'text-[#1d1822]/70'
          }`}
        >
          <Users className="h-4 w-4" />
          Usuarios y roles
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => selectSubTab('system')}
            className={`flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold cursor-pointer ${
              subTab === 'system' ? 'bg-white text-[#412a56] shadow-sm' : 'text-[#1d1822]/70'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            Consumo y respaldos
          </button>
        )}
      </div>

      {feedback && (
        <div className="rounded-2xl bg-[#412a56] px-4 py-3 text-sm font-semibold text-white">{feedback}</div>
      )}

      {subTab === 'stats' && stats && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Pacientes activos', value: stats.kpis.totalPatients },
              { label: 'Miembros VIP', value: stats.kpis.vipCount },
              { label: 'Ingresos reservas', value: `$${stats.kpis.totalRevenueUsd.toFixed(0)}` },
              { label: 'Puntos emitidos', value: stats.kpis.totalPointsIssued },
              { label: 'Gift Cards activas', value: stats.kpis.activeGiftCards },
              { label: 'Saldo en tarjetas', value: `$${stats.kpis.giftCardBalanceTotal.toFixed(0)}` },
              { label: 'Citas completadas', value: stats.kpis.completedBookings },
              { label: 'Mejora promedio', value: `${stats.kpis.avgTreatmentScore}/10` },
            ].map((kpi, idx) => (
              <div
                key={kpi.label}
                className={`rounded-3xl border p-4 veso-bento-card ${
                  idx === 0 || idx === 2
                    ? 'border-[#412a56] bg-[#412a56] text-white veso-mesh-card'
                    : 'border-[#e5dce9] bg-white'
                }`}
              >
                <p className={`text-xs font-medium ${idx === 0 || idx === 2 ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                  {kpi.label}
                </p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${idx === 0 || idx === 2 ? 'text-white' : 'text-[#412a56]'}`}>
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Barras servicios más solicitados */}
            <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
              <h3 className="text-sm font-bold text-[#412a56]">Servicios más reservados</h3>
              {stats.topServices.length === 0 ? (
                <p className="mt-4 text-xs text-[#1d1822]/60">Sin reservas aún.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  {stats.topServices.map((s) => (
                    <div key={s.name}>
                      <div className="flex justify-between text-xs font-semibold text-[#412a56]">
                        <span className="truncate">{s.name}</span>
                        <span className="tabular-nums">{s.count}</span>
                      </div>
                      <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#f6f3f8]">
                        <div
                          className="h-full rounded-full bg-[#412a56]"
                          style={{ width: `${Math.round((s.count / maxSvc) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Estado metas coral vs morado */}
            <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
              <h3 className="text-sm font-bold text-[#412a56]">Estado de metas del equipo</h3>
              <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                <div className="rounded-2xl bg-[#f6f3f8] p-4">
                  <p className="text-2xl font-bold text-[#412a56] tabular-nums">{stats.kpis.goalsPending}</p>
                  <p className="mt-1 text-xs text-[#1d1822]/70">Pendientes</p>
                </div>
                <div className="rounded-2xl bg-[#e290a5] p-4 text-[#412a56]">
                  <p className="text-2xl font-bold tabular-nums">{stats.kpis.goalsCoral}</p>
                  <p className="mt-1 text-xs font-semibold">Coral</p>
                </div>
                <div className="rounded-2xl bg-[#412a56] p-4 text-white">
                  <p className="text-2xl font-bold tabular-nums">{stats.kpis.goalsConfirmed}</p>
                  <p className="mt-1 text-xs">Morado</p>
                </div>
              </div>
            </div>
          </div>

            {/* Punto 34 del Word: beneficio por colaborador */}
            <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#412a56]">
                <QrCode className="h-4 w-4 text-[#e290a5]" />
                Beneficio por colaborador
              </h3>
              <p className="mt-1 text-xs text-[#1d1822]/70">
                Cuántas tarjetas escaneó cada colaborador y a cuántos pacientes distintos atendió. Un colaborador nuevo
                aparece aquí solo, aunque todavía no tenga escaneos.
              </p>
              {collabReport.length === 0 ? (
                <p className="py-3 text-center text-sm text-[#1d1822]/65">Todavía no hay escaneos registrados.</p>
              ) : (
                <div className="mt-3 divide-y divide-[#e5dce9]">
                  {collabReport.map((r) => (
                    <div key={r.collaboratorId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#412a56]">{r.name}</p>
                        <p className="text-[11px] text-[#1d1822]/65">
                          {r.lastScanAt
                            ? `Último escaneo: ${new Date(r.lastScanAt).toLocaleDateString('es-EC')}`
                            : 'Sin escaneos todavía'}
                          {r.points > 0 ? ` · ${r.points} puntos entregados` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 text-center">
                        <div className="rounded-xl bg-[#f6f3f8] px-3 py-1.5">
                          <p className="text-base font-bold text-[#412a56] tabular-nums">{r.people}</p>
                          <p className="text-[10px] text-[#1d1822]/70">Pacientes</p>
                        </div>
                        <div className="rounded-xl bg-[#412a56] px-3 py-1.5 text-white">
                          <p className="text-base font-bold tabular-nums">{r.scans}</p>
                          <p className="text-[10px]">Escaneos</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
        </div>
      )}

      {subTab === 'users' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateUser} className="grid gap-3 rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-5 sm:grid-cols-2 lg:grid-cols-3">
            <h3 className="sm:col-span-2 lg:col-span-3 text-base font-bold text-[#412a56]">Crear nuevo usuario</h3>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">1. Nombre completo *</label>
              <input
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Nombre completo"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">2. Usuario único *</label>
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Sin espacios"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">3. Teléfono</label>
              <input
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+593 99 000 0000"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">4. Contraseña (mín. 6) *</label>
              <PasswordInput
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Contraseña inicial"
                wrapperClassName="mt-1"
                className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white pl-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">5. Rol *</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              >
                <option value="paciente">Paciente</option>
                <option value="colaborador">Colaborador</option>
                {isAdmin && (
                  <>
                    <option value="gerente">Gerente</option>
                    <option value="admin">Admin</option>
                    <option value="superadmin">SuperAdmin</option>
                  </>
                )}
              </select>
            </div>
            {newRole === 'colaborador' && (
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Negocio aliado</label>
                <select
                  value={newCollabId}
                  onChange={(e) => setNewCollabId(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                >
                  <option value="">Vincular a negocio aliado…</option>
                  {collaborators.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="submit"
              className="inline-flex min-h-[42px] self-end items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-sm font-semibold text-white cursor-pointer"
            >
              <Plus className="h-4 w-4 text-[#e290a5]" />
              Crear usuario
            </button>
          </form>

          <div className="space-y-2.5 md:hidden">
            {users.map((u) => (
              <div key={u.id} className="rounded-2xl border border-[#e5dce9] bg-white p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-bold text-[#412a56] text-sm">{u.fullName}</p>
                    <p className="truncate text-xs text-[#1d1822]/65">@{u.username}{u.phone ? ` · ${u.phone}` : ''}</p>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#fff0f3] px-2 py-0.5 text-[10px] font-bold capitalize text-[#412a56]">
                    {u.role}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[#412a56]">
                  <span className="tabular-nums font-semibold">{u.points} pts · {u.deletedAt ? 'Inactivo' : u.isVip ? 'VIP Activo' : 'Activo'}</span>
                  {isAdmin && u.id !== user.id && (
                    u.deletedAt ? (
                      <button
                        type="button"
                        onClick={() => handleRestoreUser(u.id)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#e290a5] px-2.5 text-xs font-bold text-[#412a56]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restaurar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSoftDelete(u.id)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#e5dce9] px-2.5 text-xs font-semibold text-[#412a56]"
                      >
                        Desactivar
                      </button>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-hidden rounded-3xl border border-[#e5dce9] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#e5dce9] bg-[#f6f3f8] text-xs font-semibold text-[#412a56]">
                <tr>
                  <th className="px-4 py-3">Usuario</th>
                  <th className="px-4 py-3">Rol</th>
                  <th className="px-4 py-3">Puntos</th>
                  <th className="px-4 py-3">Estado</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Acción</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e5dce9]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-bold text-[#412a56]">{u.fullName}</p>
                      <p className="text-xs text-[#1d1822]/65">@{u.username}{u.email ? ` · ${u.email}` : ''}{u.phone ? ` · ${u.phone}` : ''}</p>
                    </td>
                    <td className="px-4 py-3 capitalize text-xs font-semibold text-[#412a56]">{u.role}</td>
                    <td className="px-4 py-3 tabular-nums text-xs font-bold text-[#412a56]">{u.points}</td>
                    <td className="px-4 py-3 text-xs">{u.deletedAt ? 'Inactivo' : u.isVip ? 'VIP Activo' : 'Activo'}</td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        {u.id !== user.id && (
                          u.deletedAt ? (
                            <button
                              type="button"
                              onClick={() => handleRestoreUser(u.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#e290a5] px-2.5 text-xs font-bold text-[#412a56]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Restaurar
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSoftDelete(u.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#e5dce9] px-2.5 text-xs font-semibold text-[#412a56]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Desactivar
                            </button>
                          )
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'system' && isAdmin && stats?.system && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-3xl border border-[#412a56] bg-[#412a56] p-4 text-white veso-mesh-card veso-bento-card">
              <p className="flex items-center gap-1 text-xs text-[#ffb5c0]"><Activity className="h-3.5 w-3.5" /> Peticiones</p>
              <p className="mt-1 text-xl font-bold tabular-nums">{stats.system.totalRequests}</p>
            </div>
            <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 veso-bento-card">
              <p className="text-xs text-[#1d1822]/65">Ancho de banda salida</p>
              <p className="mt-1 text-xl font-bold text-[#412a56] tabular-nums">{stats.system.bandwidthOutKb} KB</p>
            </div>
            <div className="rounded-3xl border border-[#e5dce9] bg-white p-4 veso-bento-card">
              <p className="text-xs text-[#1d1822]/65">Latencia promedio</p>
              <p className="mt-1 text-xl font-bold text-[#412a56] tabular-nums">{stats.system.avgLatencyMs} ms</p>
            </div>
            <div className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 veso-bento-card">
              <p className="text-xs text-[#412a56]/75">Entorno / Versión</p>
              <p className="mt-1 text-base font-bold text-[#412a56]">
                {stats.system.env === 'production' ? 'Producción' : 'Pruebas'} · v{stats.system.version}
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
                <Database className="h-5 w-5 text-[#e290a5]" />
                Copias de seguridad automáticas
              </h3>
              <button
                type="button"
                onClick={handleCreateBackup}
                className="min-h-[40px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Generar respaldo ahora
              </button>
            </div>
            <div className="mt-3 divide-y divide-[#e5dce9]">
              {backups.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#1d1822]/65">
                  Sin respaldos aún. Los contadores y copias se registrarán al abrir la app publicada.
                </p>
              ) : (
                backups.map((b) => (
                  <div key={b.fileName} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-[#412a56]">{b.fileName}</p>
                      <p className="text-[#1d1822]/65 tabular-nums">{(b.sizeBytes / 1024).toFixed(1)} KB</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreBackup(b.fileName)}
                      className="min-h-[34px] rounded-lg border border-[#e5dce9] px-3 font-semibold text-[#412a56]"
                    >
                      Restaurar
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#412a56]">Registro de auditoría</h3>
              <button
                type="button"
                onClick={() => downloadAuthenticatedCsv('auditoria')}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56]"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar
              </button>
            </div>
            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto text-xs">
              {auditLogs.map((a) => (
                <div key={a.id} className="flex justify-between gap-3 border-b border-[#e5dce9] pb-2">
                  <div>
                    <p className="font-semibold text-[#412a56]">{a.summary}</p>
                    <p className="text-[#1d1822]/65">{a.actorName} · {a.action}</p>
                  </div>
                  <span className="shrink-0 text-[#1d1822]/60 tabular-nums">
                    {new Date(a.at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default StatsAdminView;
