import React, { useMemo, useState } from 'react';
import { Check, CalendarDays, Plus, Trash2, CheckCircle2, Pencil, X } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { createGoal, notifyGoalAssigned } from '../lib/vesoTeamGoals';
import type { GoalChecklistItem, PublicUser, StaffAgendaEntry } from '../lib/types';

interface TeamGoalsAgendaViewProps {
  user: PublicUser;
  goals: GoalChecklistItem[];
  agenda: StaffAgendaEntry[];
  staffUsers: PublicUser[];
  onRefresh: () => void;
}

const AGENDA_LABELS: Record<StaffAgendaEntry['type'], string> = {
  vacaciones: 'Vacaciones',
  dia_libre: 'Día libre',
  cumpleanos: 'Cumpleaños',
  capacitacion: 'Capacitación',
  turno: 'Turno',
};

export const TeamGoalsAgendaView: React.FC<TeamGoalsAgendaViewProps> = ({
  user,
  goals,
  agenda,
  staffUsers,
  onRefresh,
}) => {
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);
  // Pedido de gerencia: una meta equivocada tambien se puede borrar (solo Admin y Gerente).
  const [goalToDelete, setGoalToDelete] = useState<GoalChecklistItem | null>(null);

  // Excluir estrictamente pacientes y superadmin de los desplegables de metas y agenda personal
  const assignableStaff = useMemo(
    () => staffUsers.filter((s) => s.role !== 'paciente' && s.role !== 'superadmin' && !s.deletedAt),
    [staffUsers]
  );

  // Contador aparte de tareas no completadas (punto 33): el boton marca la tarea con su X en
  // rojo y aqui se cuenta aparte de las completadas.
  const notCompletedCount = useMemo(
    () => goals.filter((g) => Boolean(g.notCompletedAt) && g.status !== 'confirmado').length,
    [goals]
  );
  const completedCount = useMemo(
    () => goals.filter((g) => g.status === 'confirmado').length,
    [goals]
  );

  const [goalTitle, setGoalTitle] = useState('');
  const [goalDesc, setGoalDesc] = useState('');
  const [goalAssignee, setGoalAssignee] = useState(assignableStaff[0]?.id || '');
  const [goalDue, setGoalDue] = useState('');
  const [goalTime, setGoalTime] = useState('');
  const [goalTimeEnd, setGoalTimeEnd] = useState('');
  // Punto 2 del Word: una meta creada tambien se puede editar.
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);

  const [agStaff, setAgStaff] = useState(assignableStaff[0]?.id || '');
  const [agType, setAgType] = useState<StaffAgendaEntry['type']>('vacaciones');
  const [agTitle, setAgTitle] = useState('');
  const [agDate, setAgDate] = useState('');
  const [agEnd, setAgEnd] = useState('');
  const [agStartTime, setAgStartTime] = useState('');
  const [agEndTime, setAgEndTime] = useState('');
  const [agNotes, setAgNotes] = useState('');
  // Punto 2 del Word: una entrada de la agenda del personal tambien se puede editar.
  const [editingAgendaId, setEditingAgendaId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const resolvedGoalAssignee = assignableStaff.some((s) => s.id === goalAssignee)
    ? goalAssignee
    : assignableStaff[0]?.id || '';
  const resolvedAgStaff = assignableStaff.some((s) => s.id === agStaff)
    ? agStaff
    : assignableStaff[0]?.id || '';

  const resetGoalForm = () => {
    setEditingGoalId(null);
    setGoalTitle('');
    setGoalDesc('');
    setGoalDue('');
    setGoalTime('');
    setGoalTimeEnd('');
  };

  const startEditGoal = (g: GoalChecklistItem) => {
    setEditingGoalId(g.id);
    setGoalTitle(g.title || '');
    setGoalDesc(g.description || '');
    setGoalDue(g.dueDate || '');
    setGoalTime(g.dueTime || '');
    setGoalTimeEnd(g.dueTimeEnd || '');
    if (g.assignedUserId) setGoalAssignee(g.assignedUserId);
    setFeedback(null);
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !goalTitle.trim() || !resolvedGoalAssignee) return;
    setBusy(true);
    setFeedback(null);
    try {
      const assignee = assignableStaff.find((s) => s.id === resolvedGoalAssignee);
      if (editingGoalId) {
        await apiRequest(`/api/goals/${editingGoalId}`, {
          method: 'PUT',
          body: JSON.stringify({
            assignedUserId: resolvedGoalAssignee,
            assignedName: assignee?.fullName || assignee?.username || '',
            title: goalTitle,
            description: goalDesc,
            dueDate: goalDue,
            dueTime: goalTime,
            dueTimeEnd: goalTimeEnd,
          }),
        });
        resetGoalForm();
        clearETagCache('/api/goals');
        onRefresh();
        setFeedback({ ok: true, text: 'Meta actualizada.' });
        return;
      }
      const goal = await createGoal({
        assignedUserId: resolvedGoalAssignee,
        assignedName: assignee?.fullName || assignee?.username || '',
        title: goalTitle,
        description: goalDesc,
        dueDate: goalDue,
        dueTime: goalTime,
        dueTimeEnd: goalTimeEnd,
      });
      let avisoOk = true;
      try {
        await notifyGoalAssigned(goal, user);
      } catch {
        avisoOk = false;
      }
      setGoalTitle('');
      setGoalDesc('');
      setGoalDue('');
      setGoalTime('');
      setGoalTimeEnd('');
      clearETagCache('/api/goals');
      onRefresh();
      setFeedback({
        ok: true,
        text: avisoOk
          ? `Meta creada para ${goal.assignedName}. Ya le llegó el aviso a su sección de Avisos.`
          : `Meta creada para ${goal.assignedName}, pero el aviso no se pudo enviar.`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo crear la meta.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCheck = async (id: string) => {
    await apiRequest(`/api/goals/${id}/check`, { method: 'POST' });
    clearETagCache('/api/goals');
    onRefresh();
  };

  const handleConfirmGoal = async (id: string) => {
    await apiRequest(`/api/goals/${id}/confirm`, { method: 'POST' });
    clearETagCache('/api/goals');
    onRefresh();
  };

  // Punto 33 del Word: gerencia/admin pueden marcar la tarea como NO completada (X en rojo).
  const handleMarkNotCompleted = async (id: string) => {
    await apiRequest(`/api/goals/${id}/notcomplete`, { method: 'POST' });
    clearETagCache('/api/goals');
    onRefresh();
  };

  // Pedido de gerencia: borrar una meta equivocada del checklist.
  const handleDeleteGoal = async (id: string) => {
    setBusy(true);
    try {
      await apiRequest(`/api/goals/${id}`, { method: 'DELETE' });
      clearETagCache('/api/goals');
      setFeedback({ ok: true, text: 'Meta eliminada del checklist.' });
      setGoalToDelete(null);
      onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo borrar la meta.' });
    } finally {
      setBusy(false);
    }
  };

  const resetAgendaForm = () => {
    setAgTitle('');
    setAgDate('');
    setAgEnd('');
    setAgStartTime('');
    setAgEndTime('');
    setAgNotes('');
    setEditingAgendaId(null);
  };

  const startEditAgenda = (item: StaffAgendaEntry) => {
    setEditingAgendaId(item.id);
    setAgStaff(item.staffUserId);
    setAgType(item.type);
    setAgTitle(item.title);
    setAgDate(item.date || '');
    setAgEnd(item.endDate || '');
    setAgStartTime(item.startTime || '');
    setAgEndTime(item.endTime || '');
    setAgNotes(item.notes || '');
    setFeedback(null);
  };

  const handleAddAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !agTitle.trim() || !agDate || !resolvedAgStaff) return;
    setBusy(true);
    try {
      const payload = JSON.stringify({
        staffUserId: resolvedAgStaff,
        type: agType,
        title: agTitle,
        date: agDate,
        endDate: agEnd || agDate,
        startTime: agStartTime,
        endTime: agEndTime,
        notes: agNotes,
      });
      if (editingAgendaId) {
        await apiRequest(`/api/staff-agenda/${editingAgendaId}`, { method: 'PUT', body: payload });
        setFeedback({ ok: true, text: 'Registro de la agenda actualizado.' });
      } else {
        await apiRequest('/api/staff-agenda', { method: 'POST', body: payload });
      }
      resetAgendaForm();
      clearETagCache('/api/staff-agenda');
      onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo guardar el registro.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAgenda = async (id: string) => {
    await apiRequest(`/api/staff-agenda/${id}`, { method: 'DELETE' });
    clearETagCache('/api/staff-agenda');
    onRefresh();
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Empleados · Metas y agenda personal</h2>
        <p className="mt-1 text-sm text-[#1d1822]/75">
          Cuando el empleado marca una tarea, el cuadro cambia a <strong>coral</strong>. Cuando gerencia o administración la confirma, pasa a <strong>morado</strong>.
        </p>
      </div>

      {/* Checklist de metas */}
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-4">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
          <CheckCircle2 className="h-5 w-5 text-[#ffb5c0]" />
          Checklist de tareas y metas
        </h3>

        {feedback && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-semibold ${
              feedback.ok ? 'bg-[#eef7f1] text-[#235b3a] border border-[#8bbf9f]' : 'bg-[#fdeceb] text-[#8a2b26] border border-[#d9534f]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {isManager && (
          <form onSubmit={handleAddGoal} className="space-y-3 rounded-2xl bg-[#fff0f3] p-4 border border-[#ffb5c0]">
            {assignableStaff.length === 0 && (
              <p className="rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#412a56]">
                Aún no hay empleados (colaborador, gerente o admin) registrados para asignar metas.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Tarea o meta *</label>
                <input
                  type="text"
                  required
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  placeholder="Ej: Confirmar citas del viernes"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Persona asignada *</label>
                <select
                  value={resolvedGoalAssignee}
                  onChange={(e) => setGoalAssignee(e.target.value)}
                  required
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                >
                  {assignableStaff.length === 0 && <option value="">Sin empleados disponibles</option>}
                  {assignableStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.fullName} ({s.role})</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Fecha</label>
                <input
                  type="date"
                  value={goalDue}
                  onChange={(e) => setGoalDue(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Hora / Desde</label>
                <input
                  type="time"
                  value={goalTime}
                  onChange={(e) => setGoalTime(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Hasta (opcional)</label>
                <input
                  type="time"
                  value={goalTimeEnd}
                  onChange={(e) => setGoalTimeEnd(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-end">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-semibold text-[#412a56]">Detalle (opcional)</label>
                <input
                  type="text"
                  value={goalDesc}
                  onChange={(e) => setGoalDesc(e.target.value)}
                  placeholder="Indicaciones adicionales"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy || assignableStaff.length === 0}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#412a56] px-5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-4 w-4 text-[#ffb5c0]" />
                {editingGoalId ? 'Guardar cambios' : 'Crear meta'}
              </button>
              {editingGoalId && (
                <button
                  type="button"
                  onClick={resetGoalForm}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#412a56]/25 bg-white px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                  Cancelar
                </button>
              )}
            </div>
          </form>
        )}

        {goals.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#fff0f3] px-3 py-1.5 text-xs font-bold text-[#c2415b]">
              <X className="h-3.5 w-3.5" strokeWidth={3} />
              No completadas: {notCompletedCount}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#f6f3f8] px-3 py-1.5 text-xs font-bold text-[#412a56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Completadas: {completedCount}
            </span>
          </div>
        )}

        <div className="divide-y divide-[#e5dce9]">
          {goals.length === 0 ? (
            <p className="py-4 text-center text-sm text-[#1d1822]/65">No hay metas registradas todavía.</p>
          ) : (
            goals.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => handleToggleCheck(g.id)}
                    aria-label={
                      g.notCompletedAt && g.status !== 'confirmado'
                        ? 'Meta no completada, marcada con X en rojo'
                        : g.status === 'confirmado'
                          ? 'Meta confirmada en morado'
                          : g.status === 'marcado'
                            ? 'Meta marcada en coral, pendiente de confirmar'
                            : 'Marcar meta completada'
                    }
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 transition-colors cursor-pointer ${
                      g.notCompletedAt && g.status !== 'confirmado'
                        ? 'border-red-500 bg-red-50 text-red-600'
                        : g.status === 'confirmado'
                          ? 'border-[#412a56] bg-[#412a56] text-white'
                          : g.status === 'marcado'
                            ? 'border-[#ffb5c0] bg-[#ffb5c0] text-[#412a56]'
                            : 'border-[#e5dce9] bg-white text-transparent'
                    }`}
                  >
                    {g.notCompletedAt && g.status !== 'confirmado' ? <X className="h-5 w-5" strokeWidth={3} /> : <Check className="h-5 w-5" />}
                  </button>
                  <div>
                    <p className="text-base font-bold text-[#412a56] leading-tight">
                      {g.title}{' '}
                      <span className="font-semibold text-[#1d1822]/85">· {g.assignedName}</span>
                    </p>
                    <p className="mt-1 text-[11px] text-[#1d1822]/65 tabular-nums">
                      {g.dueDate ? `Fecha: ${g.dueDate}` : 'Sin fecha límite'}
                      {g.dueTime ? ` · Hora: ${g.dueTime}${g.dueTimeEnd ? ` a ${g.dueTimeEnd}` : ''}` : ''}
                      {g.description ? ` · ${g.description}` : ''}
                      {g.status === 'marcado' && ' · Marcado (Coral · por confirmar)'}
                      {g.status === 'confirmado' && ` · Confirmado por ${g.confirmedByName || 'Gerencia'} (Morado)`}
                      {g.notCompletedAt && g.status !== 'confirmado' && (
                        <span className="font-bold text-red-600">
                          {` · NO COMPLETADA${g.notCompletedByName ? ` (marcada por ${g.notCompletedByName})` : ' (marcada por gerencia)'}`}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                {isManager && (
                  <div className="flex flex-wrap items-center gap-2">
                    {g.status === 'marcado' && (
                      <button
                        type="button"
                        onClick={() => handleConfirmGoal(g.id)}
                        className="min-h-[38px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white cursor-pointer"
                      >
                        Confirmar (Morado)
                      </button>
                    )}
                    {!(g.notCompletedAt && g.status !== 'confirmado') && (
                      <button
                        type="button"
                        onClick={() => handleMarkNotCompleted(g.id)}
                        title="Marcar como no completada (X en rojo)"
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 text-xs font-semibold text-red-600 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        No completada
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditGoal(g)}
                      aria-label="Editar meta"
                      title="Editar meta"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#412a56]/25 bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setGoalToDelete(g)}
                      aria-label="Borrar meta"
                      title="Borrar meta"
                      className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-red-300 bg-white px-3 text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {goalToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/50 p-4">
          <div className="w-full max-w-sm rounded-3xl border border-[#e5dce9] bg-white p-5 veso-fade-in">
            <h3 className="text-base font-bold text-[#412a56]">¿Borrar esta meta?</h3>
            <p className="mt-1 text-sm font-semibold text-[#1d1822]/80">{goalToDelete.title}</p>
            <p className="mt-2 text-xs text-[#1d1822]/60">Se quita del checklist de {goalToDelete.assignedName}. Esta accion no se puede deshacer.</p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setGoalToDelete(null)}
                className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => goalToDelete && void handleDeleteGoal(goalToDelete.id)}
                disabled={busy}
                className="min-h-[40px] rounded-xl bg-[#c0243f] px-4 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                Borrar meta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Agenda del personal */}
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-4">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
          <CalendarDays className="h-5 w-5 text-[#ffb5c0]" />
          Agenda personal de empleados
        </h3>

        {isManager && (
          <form onSubmit={handleAddAgenda} className="space-y-3 rounded-2xl bg-[#f6f3f8] p-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Empleado asignado *</label>
                <select
                  value={resolvedAgStaff}
                  onChange={(e) => setAgStaff(e.target.value)}
                  required
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                >
                  {assignableStaff.length === 0 && <option value="">Sin empleados disponibles</option>}
                  {assignableStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.fullName} ({s.role})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Tipo de registro</label>
                <select
                  value={agType}
                  onChange={(e) => setAgType(e.target.value as StaffAgendaEntry['type'])}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                >
                  {Object.entries(AGENDA_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Evento / Título *</label>
                <input
                  type="text"
                  required
                  value={agTitle}
                  onChange={(e) => setAgTitle(e.target.value)}
                  placeholder="Ej: Vacaciones anuales"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Fecha Desde *</label>
                <input
                  type="date"
                  required
                  value={agDate}
                  onChange={(e) => setAgDate(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Fecha Hasta</label>
                <input
                  type="date"
                  value={agEnd}
                  onChange={(e) => setAgEnd(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Hora / Desde</label>
                <input
                  type="time"
                  value={agStartTime}
                  onChange={(e) => setAgStartTime(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#412a56]">Hora Hasta</label>
                <input
                  type="time"
                  value={agEndTime}
                  onChange={(e) => setAgEndTime(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-end">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-semibold text-[#412a56]">Detalle (opcional)</label>
                <input
                  type="text"
                  value={agNotes}
                  onChange={(e) => setAgNotes(e.target.value)}
                  placeholder="Observaciones adicionales"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy || assignableStaff.length === 0}
                className="min-h-[42px] rounded-xl bg-[#412a56] px-5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {editingAgendaId ? 'Guardar cambios' : 'Agregar registro'}
              </button>
              {editingAgendaId && (
                <button
                  type="button"
                  onClick={resetAgendaForm}
                  className="min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-5 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  Cancelar
                </button>
              )}
            </div>
          </form>
        )}

        <div className="divide-y divide-[#e5dce9]">
          {agenda.length === 0 ? (
            <p className="py-4 text-center text-sm text-[#1d1822]/65">No hay eventos en la agenda del personal.</p>
          ) : (
            agenda.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 py-3.5">
                <div>
                  <p className="text-base font-bold text-[#412a56] leading-tight">
                    {item.title}{' '}
                    <span className="font-semibold text-[#1d1822]/85">· {item.staffName}</span>
                  </p>
                  <p className="mt-1 text-[11px] text-[#1d1822]/65 tabular-nums">
                    {AGENDA_LABELS[item.type]}
                    {item.date ? ` · Desde: ${item.date}` : ''}
                    {item.endDate && item.endDate !== item.date ? ` hasta ${item.endDate}` : ''}
                    {item.startTime ? ` · Hora: ${item.startTime}${item.endTime ? ` a ${item.endTime}` : ''}` : ''}
                    {item.notes ? ` · ${item.notes}` : ''}
                  </p>
                </div>
                {isManager && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startEditAgenda(item)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-[#412a56] hover:bg-[#f6f3f8] cursor-pointer"
                      aria-label="Editar registro"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAgenda(item.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                      aria-label="Eliminar registro"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
export default TeamGoalsAgendaView;
