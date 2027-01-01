import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  Plus,
  Search,
  Download,
  Edit3,
  Trash2,
  RotateCcw,
  Save,
  X,
  Share2,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Copy,
  ShieldCheck,
  MessageCircle,
  RefreshCw,
  UserX,
} from 'lucide-react';
import { saveSkinConditions, useSkinConditions } from '../lib/skinConditions';
import { apiRequest, clearETagCache, downloadAuthenticatedCsv } from '../lib/api';
import { PasswordInput } from './PasswordInput';
import type { CollaboratorPartner, PasswordResetRequestItem, PublicUser, UserRole } from '../lib/types';


interface UsersManagerViewProps {
  currentUser: PublicUser;
  users: PublicUser[];
  collaborators: CollaboratorPartner[];
  onRefresh: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  superadmin: 'SuperAdmin',
  admin: 'Admin',
  gerente: 'Gerente',
  empleado: 'Empleado',
  colaborador: 'Colaborador',
  paciente: 'Paciente',
};

export const UsersManagerView: React.FC<UsersManagerViewProps> = ({
  currentUser,
  users,
  collaborators,
  onRefresh,
}) => {
  // Punto 20/21: lista de condiciones de la piel editable desde la app.
  const { conditions: skinConditions, setConditions: setSkinConditions } = useSkinConditions();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogDraft, setCatalogDraft] = useState('');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const handleSaveCatalog = async () => {
    setCatalogBusy(true);
    setCatalogError(null);
    try {
      const list = catalogDraft
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const saved = await saveSkinConditions(list);
      setSkinConditions(saved);
      setCatalogOpen(false);
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'No se pudo guardar la lista de condiciones.'
      );
    } finally {
      setCatalogBusy(false);
    }
  };
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'todos' | 'inactivos' | UserRole>('todos');
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [busy, setBusy] = useState(false);
  // Confirmación del borrado real de un usuario (Punto 31 no: borrado de usuarios).
  const [deleteTarget, setDeleteTarget] = useState<PublicUser | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [protectedAlert, setProtectedAlert] = useState<string | null>(null);

  const isSuperAdminAccount = (u: PublicUser) =>
    u.role === 'superadmin' || u.id === 'usr_superadmin_andrey' || (u.username || '').trim().toUpperCase() === 'ANDREY';

  // Campos de creación
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('paciente');
  const [collaboratorId, setCollaboratorId] = useState('');
  const [isVip, setIsVip] = useState(false);
  // Punto 20: hasta 3 enfermedades por paciente.
  const [diseasesText, setDiseasesText] = useState('');
  const [diseasesText2, setDiseasesText2] = useState('');
  const [diseasesText3, setDiseasesText3] = useState('');

  // Campos de edición
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNationalId, setEditNationalId] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('paciente');
  const [editVip, setEditVip] = useState(false);
  const [editCollabId, setEditCollabId] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editDiseases, setEditDiseases] = useState('');
  const [editDiseases2, setEditDiseases2] = useState('');
  const [editDiseases3, setEditDiseases3] = useState('');

  const [editError, setEditError] = useState<string | null>(null);
  const [showCleanupConfirm, setShowCleanupConfirm] = useState(false);
  // Modal de clave provisional generada una sola vez
  const [resetResult, setResetResult] = useState<{
    username: string;
    fullName: string;
    phone?: string;
    provisionalPassword: string;
    expiresAt?: string;
  } | null>(null);
  // Solicitudes de restablecimiento (Opción 1)
  const [resetRequests, setResetRequests] = useState<PasswordResetRequestItem[]>([]);
  const [resetReqError, setResetReqError] = useState<string | null>(null);
  const [resetReqLoading, setResetReqLoading] = useState(false);
  const [approveTarget, setApproveTarget] = useState<{
    requestId?: string;
    userId: string;
    username: string;
    fullName: string;
    phone?: string;
    maskedNationalId?: string;
  } | null>(null);
  const [verifyNationalId, setVerifyNationalId] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const canManageAdmins = currentUser.role === 'superadmin' || currentUser.role === 'admin';
  // La Gerente tambien puede eliminar usuarios (pacientes, empleados y colaboradores), igual
  // que el Admin. No puede tocar cuentas de Admin ni de SuperAdmin.
  const canDeleteUsers =
    canManageAdmins || currentUser.role === 'gerente';
  const canDeleteTarget = (target: PublicUser) =>
    canDeleteUsers && !isSuperAdminAccount(target) && target.id !== currentUser.id && target.role !== 'superadmin';
  const canApproveResets = ['superadmin', 'admin', 'gerente'].includes(currentUser.role);
  const isSuperAdmin = currentUser.role === 'superadmin';

  const loadResetRequests = useCallback(async () => {
    if (!['superadmin', 'admin', 'gerente', 'empleado'].includes(currentUser.role)) return;
    setResetReqLoading(true);
    setResetReqError(null);
    try {
      const res = await apiRequest<{ items: PasswordResetRequestItem[] }>('/api/password-reset/requests', {
        method: 'GET',
        useETag: false,
      });
      setResetRequests(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      setResetReqError(err instanceof Error ? err.message : null);
    } finally {
      setResetReqLoading(false);
    }
  }, [currentUser.role]);

  useEffect(() => {
    void loadResetRequests();
  }, [loadResetRequests]);

  const filtered = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter === 'inactivos') {
        if (!u.deletedAt) return false;
      } else {
        if (u.deletedAt) return false;
        if (roleFilter !== 'todos' && u.role !== roleFilter) return false;
      }
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        u.phone.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const counts = useMemo(() => {
    const active = users.filter((u) => !u.deletedAt);
    return {
      total: active.length,
      superadmin: active.filter((u) => u.role === 'superadmin').length,
      admin: active.filter((u) => u.role === 'admin').length,
      gerente: active.filter((u) => u.role === 'gerente').length,
      empleado: active.filter((u) => u.role === 'empleado').length,
      colaborador: active.filter((u) => u.role === 'colaborador').length,
      paciente: active.filter((u) => u.role === 'paciente').length,
      inactivos: users.filter((u) => Boolean(u.deletedAt)).length,
    };
  }, [users]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const diseases = Array.from(
        new Set(
          [diseasesText, diseasesText2, diseasesText3]
            .flatMap((d) => d.split(/[,;\n]/))
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, 3);
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username,
          fullName,
          email: '',
          phone,
          nationalId: nationalId.trim(),
          password,
          role,
          collaboratorId: role === 'colaborador' ? collaboratorId || null : null,
          isVip,
          diseases: role === 'paciente' ? diseases : [],
        }),
      });
      setUsername('');
      setFullName('');
      setPhone('');
      setNationalId('');
      setPassword('');
      setDiseasesText('');
      setDiseasesText2('');
      setDiseasesText3('');
      setIsVip(false);
      setCollaboratorId('');
      setShowCreate(false);
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({ ok: true, text: 'Usuario creado correctamente con contraseña cifrada.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo crear el usuario.' });
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (u: PublicUser) => {
    setEditing(u);
    setEditFullName(u.fullName);
    setEditPhone(u.phone);
    setEditNationalId(u.nationalId || u.formResponses?.cedula || '');
    setEditRole(u.role);
    setEditVip(u.isVip);
    setEditCollabId(u.collaboratorId || '');
    setEditPassword('');
    const dList = (u.diseases || []).filter(Boolean);
    setEditDiseases(dList[0] || '');
    setEditDiseases2(dList[1] || '');
    setEditDiseases3(dList[2] || '');
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || busy) return;
    setBusy(true);
    setFeedback(null);
    setEditError(null);
    try {
      const payload: Record<string, unknown> = {
        fullName: editFullName,
        phone: editPhone,
        nationalId: editNationalId.trim(),
        role: editRole,
        isVip: editVip,
        collaboratorId: editRole === 'colaborador' ? editCollabId || null : null,
        diseases: editRole === 'paciente'
          ? Array.from(
              new Set(
                [editDiseases, editDiseases2, editDiseases3]
                  .flatMap((d) => d.split(/[,;\n]/))
                  .map((s) => s.trim())
                  .filter(Boolean)
              )
            ).slice(0, 3)
          : [],
      };
      if (editPassword.trim().length >= 6) {
        payload.newPassword = editPassword.trim();
      }
      const res = await apiRequest<{ user?: PublicUser; passwordWarning?: string }>(`/api/users/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setEditing(null);
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({
        ok: true,
        text: res?.passwordWarning || `Cambios guardados para ${editFullName}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar.';
      setEditError(msg);
      setFeedback({ ok: false, text: msg });
    } finally {
      setBusy(false);
    }
  };

  // Desactivar: la cuenta deja de entrar pero se puede restaurar.
  const handleDeactivate = async (u: PublicUser) => {
    if (isSuperAdminAccount(u)) {
      const msg = 'No se puede desactivar la cuenta de SuperAdmin.';
      setFeedback({ ok: false, text: msg });
      setProtectedAlert(msg);
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/users/${u.id}?soft=1`, { method: 'DELETE' });
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({ ok: true, text: `${u.fullName} fue desactivado (puedes restaurarlo).` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo desactivar.';
      setFeedback({ ok: false, text: msg });
      if (msg.toLowerCase().includes('superadmin')) {
        setProtectedAlert(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  // Eliminar de verdad: borra la cuenta con su plan, reservas, registros y tarjetas.
  const handleDeleteUser = async (u: PublicUser) => {
    if (isSuperAdminAccount(u)) {
      const msg = 'No se puede eliminar la cuenta de SuperAdmin.';
      setFeedback({ ok: false, text: msg });
      setProtectedAlert(msg);
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ removed?: { plans: number; bookings: number; logs: number; cards: number } }>(
        `/api/users/${u.id}`,
        { method: 'DELETE' }
      );
      clearETagCache('/api/users');
      onRefresh();
      const r = res?.removed;
      const detalle = r
        ? ` Planes: ${r.plans} · Reservas: ${r.bookings} · Registros: ${r.logs} · Tarjetas: ${r.cards}.`
        : '';
      setFeedback({
        ok: true,
        text: `${u.fullName} fue eliminado y ya no puede entrar a la app.${detalle}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo eliminar.';
      setFeedback({ ok: false, text: msg });
      if (msg.toLowerCase().includes('superadmin')) {
        setProtectedAlert(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (u: PublicUser) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/users/${u.id}/restore`, { method: 'POST' });
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({ ok: true, text: `${u.fullName} fue restaurado y está activo nuevamente.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo restaurar.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePurgeUser = async (u: PublicUser) => {
    if (isSuperAdminAccount(u) || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/users/${u.id}/purge`, { method: 'POST' });
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({ ok: true, text: `Registro de @${u.username} eliminado definitivamente de la base de datos.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar el registro.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupNonSuperAdmin = async () => {
    if (!isSuperAdmin || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ deletedCount: number; keptCount: number }>('/api/users/cleanup-non-superadmin', {
        method: 'POST',
      });
      setShowCleanupConfirm(false);
      clearETagCache('/api/users');
      onRefresh();
      setFeedback({
        ok: true,
        text: `Limpieza completa: se eliminaron ${res.deletedCount} registro(s) y solo quedó tu cuenta de SuperAdmin. Si algún usuario viejo sigue saliendo como "ya registrado", bórralo también en Firebase Console → Authentication → Users.`,
      });
    } catch (err) {
      setShowCleanupConfirm(false);
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo limpiar la lista.' });
    } finally {
      setBusy(false);
    }
  };

  const openApproveModalForUser = (u: PublicUser, requestId?: string, masked?: string) => {
    if (isSuperAdminAccount(u)) {
      const msg = 'Esta cuenta de SuperAdmin no se puede eliminar ni restablecer.';
      setFeedback({ ok: false, text: msg });
      setProtectedAlert(msg);
      return;
    }
    setApproveTarget({
      requestId,
      userId: u.id,
      username: u.username,
      fullName: u.fullName,
      phone: u.phone,
      maskedNationalId: masked,
    });
    setVerifyNationalId('');
    setConsentChecked(false);
    setApproveError(null);
  };

  const handleResetPassword = (u: PublicUser) => {
    openApproveModalForUser(u);
  };

  const handleConfirmApproveReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || busy) return;
    if (!consentChecked) {
      setApproveError('Confirma primero el consentimiento expreso del paciente.');
      return;
    }
    if (verifyNationalId.trim().length < 5) {
      setApproveError('Escribe la cédula verificada del paciente.');
      return;
    }
    setBusy(true);
    setApproveError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        temporaryPassword: string;
        expiresAt: string;
        username: string;
        fullName: string;
        phone?: string;
      }>('/api/password-reset/approve', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          ...(approveTarget.requestId ? { requestId: approveTarget.requestId } : {}),
          userId: approveTarget.userId,
          nationalId: verifyNationalId.trim(),
          consentConfirmed: true,
        }),
      });
      setApproveTarget(null);
      setVerifyNationalId('');
      setConsentChecked(false);
      setResetResult({
        username: res.username,
        fullName: res.fullName,
        phone: res.phone || approveTarget.phone,
        provisionalPassword: res.temporaryPassword,
        expiresAt: res.expiresAt,
      });
      setEditing(null);
      clearETagCache('/api/users');
      void loadResetRequests();
      onRefresh();
    } catch (err) {
      setApproveError(err instanceof Error ? err.message : 'No se pudo generar la clave temporal.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectReset = async (reqItem: PasswordResetRequestItem) => {
    if (busy || !canApproveResets) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/password-reset/reject', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({ requestId: reqItem.id }),
      });
      setFeedback({ ok: true, text: `Solicitud de @${reqItem.username} rechazada y registrada en auditoría.` });
      void loadResetRequests();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo rechazar la solicitud.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#412a56] text-white">
            <Users className="h-5 w-5 text-[#e290a5]" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Usuarios</h2>
            <p className="text-xs text-[#1d1822]/70">
              Administra todos los roles, accesos, membresías VIP, contraseñas y cuentas inactivas.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadAuthenticatedCsv('pacientes')}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3.5 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Download className="h-4 w-4 text-[#e290a5]" />
            Exportar CSV
          </button>
          {isSuperAdmin && users.some((u) => !isSuperAdminAccount(u)) && (
            <button
              type="button"
              onClick={() => setShowCleanupConfirm(true)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3.5 text-xs font-bold text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
            >
              <Trash2 className="h-4 w-4 text-[#412a56]" />
              Limpiar usuarios
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCreate((p) => !p)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white hover:bg-[#352147] cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#e290a5]" />
            Nuevo usuario
          </button>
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
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#e290a5]" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#412a56]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Resumen por rol */}
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { k: 'todos', label: 'Activos', n: counts.total },
          { k: 'superadmin', label: 'SuperAdmin', n: counts.superadmin },
          { k: 'admin', label: 'Admin', n: counts.admin },
          { k: 'gerente', label: 'Gerente', n: counts.gerente },
          { k: 'empleado', label: 'Empleado', n: counts.empleado },
          { k: 'colaborador', label: 'Colaborador', n: counts.colaborador },
          { k: 'paciente', label: 'Pacientes', n: counts.paciente },
        ].map((item) => (
          <button
            key={item.k}
            type="button"
            onClick={() => setRoleFilter(item.k as typeof roleFilter)}
            className={`rounded-2xl border p-3 text-left transition-colors cursor-pointer ${
              roleFilter === item.k
                ? 'border-[#412a56] bg-[#412a56] text-white'
                : 'border-[#e5dce9] bg-white text-[#412a56] hover:border-[#e290a5]'
            }`}
          >
            <p className="text-xl font-bold tabular-nums">{item.n}</p>
            <p className={`text-[11px] font-semibold ${roleFilter === item.k ? 'text-[#e290a5]' : 'text-[#1d1822]/65'}`}>
              {item.label}
            </p>
          </button>
        ))}
      </div>

      {/* Panel de solicitudes de clave temporal (Opción 1) */}
      {['superadmin', 'admin', 'gerente', 'empleado'].includes(currentUser.role) && (
        <section className="space-y-3 rounded-3xl border border-[#ffb5c0] bg-[#fff0f3]/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#412a56] text-[#ffb5c0]">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#412a56]">
                  Solicitudes de contraseña ({resetRequests.filter((r) => r.status === 'pending').length} pendientes)
                </h3>
                <p className="text-[11px] text-[#1d1822]/70">
                  {canApproveResets
                    ? 'Verifica cédula y consentimiento con el paciente antes de generar la clave temporal (VESO-XXXX-XXXX, 24 h).'
                    : 'Puedes ver y avisar a Gerencia/Admin para aprobar las solicitudes verificadas.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadResetRequests()}
              disabled={resetReqLoading}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${resetReqLoading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
          </div>

          {resetReqError && (
            <div className="rounded-xl border border-[#e290a5] bg-white px-3 py-2 text-xs font-semibold text-[#412a56]">
              {resetReqError}
            </div>
          )}

          {resetRequests.filter((r) => r.status === 'pending').length === 0 ? (
            !resetReqError && (
              <p className="text-xs text-[#1d1822]/65">
                No hay solicitudes pendientes de cambio de contraseña por el momento.
              </p>
            )
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {resetRequests
                .filter((r) => r.status === 'pending')
                .map((reqItem) => {
                  const canAct =
                    canApproveResets &&
                    (currentUser.role !== 'gerente' || ['paciente', 'empleado', 'colaborador'].includes(reqItem.role));
                  return (
                    <div
                      key={reqItem.id}
                      className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[#e5dce9] bg-white p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-[#412a56] truncate">{reqItem.fullName}</p>
                          <span className="shrink-0 rounded-lg bg-[#fff0f3] px-2 py-0.5 text-[10px] font-bold text-[#412a56]">
                            {ROLE_LABELS[reqItem.role] || reqItem.role}
                          </span>
                        </div>
                        <p className="text-xs text-[#1d1822]/75">
                          @{reqItem.username} · Cédula {reqItem.maskedNationalId || 'registrada'}
                        </p>
                        {reqItem.phone && (
                          <p className="text-[11px] text-[#1d1822]/65">Tel: {reqItem.phone}</p>
                        )}
                        {reqItem.note && (
                          <p className="mt-1 rounded-lg bg-[#f6f3f8] px-2.5 py-1 text-[11px] text-[#412a56]">
                            “{reqItem.note}”
                          </p>
                        )}
                        <p className="mt-1 text-[10px] text-[#1d1822]/55">
                          {new Date(reqItem.requestedAt).toLocaleString('es-EC')}
                        </p>
                      </div>
                      {canAct ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setApproveTarget({
                                requestId: reqItem.id,
                                userId: reqItem.userId,
                                username: reqItem.username,
                                fullName: reqItem.fullName,
                                phone: reqItem.phone,
                                maskedNationalId: reqItem.maskedNationalId,
                              })
                            }
                            className="flex-1 min-h-[38px] rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                          >
                            Aprobar y generar clave
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRejectReset(reqItem)}
                            className="min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56] cursor-pointer disabled:opacity-60"
                          >
                            Rechazar
                          </button>
                        </div>
                      ) : (
                        <p className="text-[11px] font-semibold text-[#412a56]/70">
                          Pendiente de aprobación por Gerente o Admin.
                        </p>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {/* Buscador y filtro de inactivos */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#412a56]/60" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, usuario o teléfono…"
            className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white pl-10 pr-4 text-sm focus:border-[#412a56] focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setRoleFilter(roleFilter === 'inactivos' ? 'todos' : 'inactivos')}
          className={`min-h-[44px] rounded-xl px-4 text-xs font-semibold cursor-pointer ${
            roleFilter === 'inactivos'
              ? 'bg-[#e290a5] text-[#412a56]'
              : 'border border-[#e5dce9] bg-white text-[#412a56]'
          }`}
        >
          Inactivos ({counts.inactivos})
        </button>
      </div>

      {/* Formulario de alta */}
      {showCreate && (
        <form onSubmit={handleCreate} className="space-y-3 rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-5 veso-fade-in">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#412a56]">Crear nuevo usuario</h3>
            <button type="button" onClick={() => setShowCreate(false)} className="text-[#412a56]" aria-label="Cerrar">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">1. Nombre completo *</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ej: Ana García" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">2. Usuario único *</label>
              <input required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Sin espacios (ej: ana.garcia)" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">3. Cédula</label>
              <input value={nationalId} onChange={(e) => setNationalId(e.target.value)} placeholder="Ej: 1712345678" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">4. Teléfono</label>
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+593 99 000 0000" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">5. Contraseña (mín. 6) *</label>
              <PasswordInput required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Contraseña segura" wrapperClassName="mt-1" className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white pl-3 text-sm focus:border-[#412a56] focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">6. Rol *</label>
              <select
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setRole(nextRole);
                  if (nextRole !== 'paciente') setDiseasesText('');
                }}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none"
              >
                <option value="paciente">Paciente</option>
                <option value="empleado">Empleado</option>
                {canManageAdmins && <option value="gerente">Gerente</option>}
                {canManageAdmins && <option value="admin">Admin</option>}
              </select>
            </div>
            {role === 'paciente' && (
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">
                  6. Condiciones de la piel (hasta 3)
                </label>
                <div className="mt-1 space-y-2">
                  {[
                    { value: diseasesText, set: setDiseasesText, n: 1 },
                    { value: diseasesText2, set: setDiseasesText2, n: 2 },
                    { value: diseasesText3, set: setDiseasesText3, n: 3 },
                  ].map((slot) => (
                    <input
                      key={slot.n}
                      list="skin-conditions-nuevo"
                      value={slot.value}
                      onChange={(e) => slot.set(e.target.value)}
                      placeholder={slot.n === 1 ? 'Busca o escribe la condición' : `Condición ${slot.n} (opcional)`}
                      className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm focus:border-[#412a56] focus:outline-none"
                    />
                  ))}
                  <datalist id="skin-conditions-nuevo">
                    {skinConditions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-[#1d1822]/60">
                      Elige de la lista o escribe otra condición.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogDraft(skinConditions.join('\n'));
                        setCatalogError(null);
                        setCatalogOpen(true);
                      }}
                      className="text-[11px] font-semibold text-[#412a56] underline cursor-pointer"
                    >
                      Editar lista
                    </button>
                  </div>
                </div>

                {catalogOpen && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                    <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4">
                      <p className="text-sm font-bold text-[#412a56]">Condiciones de la piel</p>
                      <p className="text-[11px] text-[#1d1822]/65">
                        Una por línea. Esta lista se usa en el registro y en la ficha del paciente.
                      </p>
                      <textarea
                        rows={10}
                        value={catalogDraft}
                        onChange={(e) => setCatalogDraft(e.target.value)}
                        className="w-full rounded-xl border border-[#e5dce9] p-3 text-sm"
                      />
                      {catalogError && (
                        <p className="text-[11px] font-semibold text-[#b3243b]">{catalogError}</p>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setCatalogOpen(false)}
                          className="min-h-[38px] rounded-xl border border-[#e5dce9] px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={catalogBusy}
                          onClick={handleSaveCatalog}
                          className="min-h-[38px] rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                        >
                          {catalogBusy ? 'Guardando…' : 'Guardar lista'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
            <label className="flex min-h-[42px] items-center gap-2 self-end rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56]">
              <input type="checkbox" checked={isVip} onChange={(e) => setIsVip(e.target.checked)} className="h-4 w-4 accent-[#412a56]" />
              <span>Marcar como Miembro VIP</span>
            </label>
          </div>
          <button type="submit" disabled={busy} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer">
            <Plus className="h-4 w-4 text-[#e290a5]" />
            Guardar usuario
          </button>
        </form>
      )}

      {/* Lista móvil en tarjetas (sin scroll horizontal) */}
      <div className="space-y-3 md:hidden">
        {filtered.length === 0 ? (
          <div className="rounded-3xl border border-[#e5dce9] bg-white px-4 py-8 text-center text-sm text-[#1d1822]/65">
            No se encontraron usuarios con ese filtro.
          </div>
        ) : (
          filtered.map((u) => {
            const canResetPwd = canManageAdmins || (u.role !== 'admin' && u.role !== 'superadmin');
            return (
              <div
                key={u.id}
                className={`rounded-2xl border border-[#e5dce9] p-4 ${u.deletedAt ? 'bg-[#fdf4f6]/70' : 'bg-white'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-bold text-[#412a56]">{u.fullName}</p>
                    <p className="truncate text-xs text-[#1d1822]/65">@{u.username}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <span className="rounded-md bg-[#fff0f3] px-2 py-0.5 text-[10px] font-bold text-[#412a56]">
                      {ROLE_LABELS[u.role]}
                    </span>
                    {isSuperAdminAccount(u) && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-[#412a56] px-1.5 py-0.5 text-[10px] font-bold text-[#ffb5c0]">
                        <ShieldCheck className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#412a56]">
                  <span className="tabular-nums">
                    <strong>{u.points} pts</strong> · {u.isVip ? 'VIP' : 'Estándar'}
                  </span>
                  <span className="truncate text-[#1d1822]/75">
                    {u.nationalId || u.formResponses?.cedula ? `CI: ${u.nationalId || u.formResponses?.cedula} · ` : ''}
                    {u.phone || '—'}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#f0e9f2] pt-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs text-[#412a56]">
                    <span className="tracking-widest text-[#1d1822]/60">••••••</span>
                    {!u.deletedAt && canResetPwd && (
                      <button
                        type="button"
                        onClick={() => handleResetPassword(u)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#fff0f3] px-2 text-[11px] font-semibold text-[#412a56] hover:bg-[#ffb5c0] cursor-pointer"
                        title="Restablecer contraseña temporal"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Clave</span>
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {u.role === 'colaborador' && !u.deletedAt && (
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/escaner${u.collaboratorId ? `?aliado=${u.collaboratorId}` : ''}`;
                          navigator.clipboard?.writeText(url);
                          setFeedback({ ok: true, text: `Link del escáner QR copiado para ${u.fullName}.` });
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#ffb5c0] px-2 text-xs font-bold text-[#412a56] cursor-pointer"
                        title="Copiar link escáner QR"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!u.deletedAt ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#e5dce9] bg-white px-2.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Editar
                        </button>
                        {canDeleteUsers && (u.id !== currentUser.id || isSuperAdminAccount(u)) && (
                          <button
                            type="button"
                            onClick={() => handleDeactivate(u)}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                              isSuperAdminAccount(u)
                                ? 'border-[#ffb5c0] bg-[#fff0f3] text-[#412a56]'
                                : 'border-[#e5dce9] bg-white text-[#412a56]'
                            }`}
                            title={isSuperAdminAccount(u) ? 'Cuenta protegida' : 'Desactivar'}
                          >
                            {isSuperAdminAccount(u) ? <ShieldCheck className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                          </button>
                        )}
                        {canDeleteTarget(u) && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#c0243f] bg-white text-[#c0243f] cursor-pointer"
                            title="Eliminar definitivamente"
                          >
                            <UserX className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    ) : canDeleteUsers ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRestore(u)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#412a56] px-2.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-[#ffb5c0]" />
                          Restaurar
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(u)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#c0243f] bg-[#fff0f3] text-[#c0243f] cursor-pointer"
                          title="Eliminar definitivamente"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Tabla de usuarios en pantallas medianas/grandes */}
      <div className="hidden md:block overflow-hidden rounded-3xl border border-[#e5dce9] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#e5dce9] bg-[#fff0f3] text-xs font-semibold text-[#412a56]">
            <tr>
              <th className="px-4 py-3">Usuario</th>
              <th className="px-4 py-3">Rol</th>
              <th className="px-4 py-3">Contraseña</th>
              <th className="px-4 py-3">Puntos / VIP</th>
              <th className="px-4 py-3">Contacto</th>
              <th className="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e5dce9]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#1d1822]/65">
                  No se encontraron usuarios con ese filtro.
                </td>
              </tr>
            ) : (
              filtered.map((u) => {
                const canResetPwd = canManageAdmins || (u.role !== 'admin' && u.role !== 'superadmin');
                return (
                <tr key={u.id} className={u.deletedAt ? 'bg-[#fdf4f6]/60' : ''}>
                  <td className="px-4 py-3">
                    <p className="font-bold text-[#412a56]">{u.fullName}</p>
                    <p className="text-xs text-[#1d1822]/65">@{u.username}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-bold text-[#412a56]">
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <span>{ROLE_LABELS[u.role]}</span>
                      {isSuperAdminAccount(u) && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#412a56] px-1.5 py-0.5 text-[10px] font-bold text-[#ffb5c0]">
                          <ShieldCheck className="h-3 w-3" />
                          Protegida
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="inline-flex items-center gap-1.5 text-xs text-[#412a56]">
                      <span className="tracking-widest text-[#1d1822]/60">••••••••</span>
                      {!u.deletedAt && canResetPwd && (
                        <button
                          type="button"
                          onClick={() => handleResetPassword(u)}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer ${
                            isSuperAdminAccount(u)
                              ? 'border border-[#ffb5c0] bg-[#fff0f3] text-[#412a56]'
                              : 'bg-[#fff0f3] text-[#412a56] hover:bg-[#ffb5c0]'
                          }`}
                          title={
                            isSuperAdminAccount(u)
                              ? 'Cuenta SuperAdmin protegida (no se puede eliminar ni restablecer)'
                              : 'Restablecer contraseña (generar clave provisional)'
                          }
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#412a56] tabular-nums">
                    <span className="font-bold">{u.points} pts</span>
                    <span className="ml-1.5 text-[#1d1822]/65">· {u.isVip ? 'VIP' : 'Estándar'}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#1d1822]/75">
                    {u.nationalId || u.formResponses?.cedula ? <p>CI: {u.nationalId || u.formResponses?.cedula}</p> : null}
                    <p>{u.phone || '—'}</p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      {u.role === 'colaborador' && !u.deletedAt && (
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/escaner${u.collaboratorId ? `?aliado=${u.collaboratorId}` : ''}`;
                            navigator.clipboard?.writeText(url);
                            setFeedback({ ok: true, text: `Link del escáner QR copiado para ${u.fullName}.` });
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#ffb5c0] px-2.5 text-xs font-bold text-[#412a56] cursor-pointer"
                          title="Copiar link escáner QR"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!u.deletedAt ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(u)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#e5dce9] bg-white px-2.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                            title="Editar usuario"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Editar
                          </button>
                          {canDeleteUsers && (u.id !== currentUser.id || isSuperAdminAccount(u)) && (
                            <button
                              type="button"
                              onClick={() => handleDeactivate(u)}
                              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                                isSuperAdminAccount(u)
                                  ? 'border-[#ffb5c0] bg-[#fff0f3] text-[#412a56]'
                                  : 'border-[#e5dce9] bg-white text-[#412a56]'
                              }`}
                              title={isSuperAdminAccount(u) ? 'Cuenta protegida (no eliminable)' : 'Desactivar'}
                            >
                              {isSuperAdminAccount(u) ? <ShieldCheck className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          )}
                          {canDeleteTarget(u) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(u)}
                              className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-[#c0243f] bg-white px-2.5 text-xs font-semibold text-[#c0243f] cursor-pointer"
                              title="Eliminar definitivamente"
                            >
                              <UserX className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      ) : canManageAdmins ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRestore(u)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#412a56] px-3 text-xs font-semibold text-white cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-[#ffb5c0]" />
                            Restaurar
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-[#c0243f] bg-[#fff0f3] px-2.5 text-xs font-semibold text-[#c0243f] cursor-pointer"
                            title="Eliminar definitivamente"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );})
            )}
          </tbody>
        </table>
      </div>

      {/* Modal de edición */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveEdit} className="w-full max-w-md space-y-3 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar a @{editing.username}</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-[#412a56]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {editError && (
              <div className="rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 py-2 text-xs font-semibold text-[#412a56]">
                {editError}
              </div>
            )}
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre completo</label>
              <input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} required className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Cédula</label>
                <input value={editNationalId} onChange={(e) => setEditNationalId(e.target.value)} placeholder="Ej: 1712345678" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Teléfono</label>
                <input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Rol</label>
              <select
                value={editRole}
                disabled={!canManageAdmins || isSuperAdminAccount(editing)}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setEditRole(nextRole);
                  if (nextRole !== 'paciente') {
                    setEditDiseases('');
                    setEditDiseases2('');
                    setEditDiseases3('');
                  }
                }}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm disabled:opacity-60"
              >
                <option value="paciente">Paciente</option>
                <option value="empleado">Empleado</option>
                {/* Punto 3 del Word: los colaboradores no se registran como usuarios.
                    Se administran en Colaboradores, con su clave de acceso. */}
                <option value="gerente">Gerente</option>
                <option value="admin">Admin</option>
                {isSuperAdminAccount(editing) && <option value="superadmin">SuperAdmin</option>}
              </select>
              {isSuperAdminAccount(editing) && (
                <p className="mt-1 text-[11px] font-semibold text-[#412a56]/75">
                  El rol de SuperAdmin está protegido y no se puede cambiar ni eliminar.
                </p>
              )}
            </div>
            {editRole === 'colaborador' && (
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Negocio aliado</label>
                <select value={editCollabId} onChange={(e) => setEditCollabId(e.target.value)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm">
                  <option value="">Vincular a negocio aliado…</option>
                  {collaborators.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            )}
            {editRole === 'paciente' && (
              <div>
                <label className="text-xs font-semibold text-[#412a56]">
                  Condiciones de la piel (hasta 3)
                </label>
                <div className="mt-1 space-y-2">
                  {[
                    { value: editDiseases, set: setEditDiseases, n: 1 },
                    { value: editDiseases2, set: setEditDiseases2, n: 2 },
                    { value: editDiseases3, set: setEditDiseases3, n: 3 },
                  ].map((slot) => (
                    <input
                      key={slot.n}
                      list="skin-conditions-editar"
                      value={slot.value}
                      onChange={(e) => slot.set(e.target.value)}
                      placeholder={slot.n === 1 ? 'Busca o escribe la condición' : `Condición ${slot.n} (opcional)`}
                      className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                    />
                  ))}
                  <datalist id="skin-conditions-editar">
                    {skinConditions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>
            )}
            {(canManageAdmins || (currentUser.role === 'gerente' && editRole === 'paciente')) && (
              <div className="space-y-2 rounded-2xl border border-[#ffb5c0]/80 bg-[#fff0f3]/65 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#412a56]">Acceso y contraseña</span>
                  {!isSuperAdminAccount(editing) && (
                    <button
                      type="button"
                      onClick={() => openApproveModalForUser(editing)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#412a56] px-2.5 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      <KeyRound className="h-3 w-3 text-[#ffb5c0]" />
                      Generar clave temporal
                    </button>
                  )}
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#412a56]/80">
                    Para cuentas aún sin activar (opcional, mín. 6)
                  </label>
                  <PasswordInput value={editPassword} onChange={(e) => setEditPassword(e.target.value)} placeholder="Dejar vacío para no cambiar" wrapperClassName="mt-1" className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] bg-white pl-3 text-sm" />
                </div>
              </div>
            )}
            <label className="flex items-center gap-2 text-xs font-semibold text-[#412a56]">
              <input type="checkbox" checked={editVip} onChange={(e) => setEditVip(e.target.checked)} className="h-4 w-4 accent-[#412a56]" />
              <span>Miembro VIP activo</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56]">
                Cancelar
              </button>
              <button type="submit" disabled={busy} className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-sm font-semibold text-white">
                <Save className="h-4 w-4 text-[#ffb5c0]" />
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de verificación de cédula y consentimiento (Opción 1) */}
      {approveTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1d1822]/70 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmApproveReset} className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0] bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#412a56]">Generar clave temporal</h3>
                <p className="text-xs text-[#1d1822]/70">{approveTarget.fullName} (@{approveTarget.username})</p>
              </div>
              <button type="button" onClick={() => setApproveTarget(null)} className="text-[#412a56]" aria-label="Cerrar">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="rounded-xl bg-[#fff0f3] px-3 py-2 text-xs text-[#412a56]">
              Se generará una clave única tipo <strong>VESO-XXXX-XXXX</strong> válida por <strong>24 horas</strong> y de <strong>un solo uso</strong>. El paciente estará obligado a cambiarla al entrar.
            </p>
            {approveError && (
              <div className="rounded-xl border border-[#e290a5] bg-[#fdf4f6] px-3 py-2 text-xs font-semibold text-[#412a56]">
                {approveError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">
                Confirma el número de cédula del paciente *
                {approveTarget.maskedNationalId ? ` (${approveTarget.maskedNationalId})` : ''}
              </label>
              <input
                type="text"
                required
                value={verifyNationalId}
                onChange={(e) => setVerifyNationalId(e.target.value)}
                placeholder="Escribe la cédula verificada"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm focus:border-[#412a56] focus:outline-none"
              />
            </div>
            <label className="flex items-start gap-2.5 rounded-xl bg-[#f6f3f8] p-3 text-xs text-[#1d1822]">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#412a56]"
              />
              <span>Confirmo que verifiqué la identidad del paciente y cuento con su consentimiento expreso para restablecer su contraseña.</span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setApproveTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy || !consentChecked}
                className="flex-1 min-h-[44px] rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Generando…' : 'Generar clave'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de clave provisional (se muestra una sola vez) */}
      {resetResult && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-[#1d1822]/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0] bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Clave temporal generada</h3>
              <button type="button" onClick={() => setResetResult(null)} className="text-[#412a56]" aria-label="Cerrar">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#1d1822]/80">
              Comparte esta clave con <strong>{resetResult.fullName}</strong> (@{resetResult.username}). Solo se muestra <strong>esta única vez</strong>, vence en <strong>24 horas</strong> y el paciente estará <strong>obligado a cambiarla</strong> al iniciar sesión.
            </p>
            <div className="flex items-center justify-between rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] px-4 py-3">
              <span className="font-mono text-xl font-bold tracking-wider text-[#412a56]">
                {resetResult.provisionalPassword}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(resetResult.provisionalPassword);
                  setFeedback({ ok: true, text: 'Clave temporal copiada al portapapeles.' });
                }}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#412a56] text-white cursor-pointer"
                title="Copiar clave"
              >
                <Copy className="h-4 w-4 text-[#ffb5c0]" />
              </button>
            </div>
            {resetResult.phone && (
              <a
                href={`https://wa.me/${resetResult.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
                  `Hola ${resetResult.fullName}, aquí tienes tu clave temporal de VESO Integral:\nUsuario: ${resetResult.username}\nClave temporal: ${resetResult.provisionalPassword}\nEs de un solo uso y válida por 24 horas. Apenas ingreses, la app te pedirá crear tu nueva contraseña personal.`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#412a56]/25 bg-[#f6f3f8] text-xs font-bold text-[#412a56] hover:bg-[#fff0f3]"
              >
                <MessageCircle className="h-4 w-4 text-[#412a56]" />
                Enviar por WhatsApp al paciente
              </a>
            )}
            <button
              type="button"
              onClick={() => setResetResult(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
      {/* Modal de protección de cuenta SuperAdmin */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4" role="alertdialog" aria-modal="true">
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-[#c0243f] bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#fff0f3] text-[#c0243f]">
                <UserX className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#412a56]">¿Eliminar a {deleteTarget.fullName}?</h3>
                <p className="text-xs font-semibold text-[#412a56]/75">@{deleteTarget.username}</p>
              </div>
            </div>
            <div className="space-y-1.5 rounded-2xl bg-[#fff0f3] px-4 py-3 text-sm font-semibold text-[#412a56]">
              <p>Se borran también su plan, sus reservas, sus registros de tratamiento y sus tarjetas VESO.</p>
              <p className="text-xs text-[#c0243f]">La cuenta ya no podrá entrar a la app. Esta acción no se puede deshacer.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const target = deleteTarget;
                  setDeleteTarget(null);
                  await handleDeleteUser(target);
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#c0243f] text-sm font-bold text-white disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Eliminando…' : 'Eliminar definitivamente'}
              </button>
            </div>
          </div>
        </div>
      )}

      {protectedAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4" role="alertdialog" aria-modal="true">
          <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0] bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-[#ffb5c0]">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#412a56]">Acción bloqueada</h3>
                <p className="text-xs font-semibold text-[#412a56]/75">Cuenta protegida del sistema</p>
              </div>
            </div>
            <p className="rounded-2xl bg-[#fff0f3] px-4 py-3 text-sm font-semibold text-[#412a56]">
              {protectedAlert}
            </p>
            <button
              type="button"
              onClick={() => setProtectedAlert(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
      {/* Modal de confirmación de limpieza total (solo SuperAdmin) */}
      {showCleanupConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-4" role="alertdialog" aria-modal="true">
          <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0] bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-[#ffb5c0]">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#412a56]">¿Dejar solo SuperAdmin?</h3>
                <p className="text-xs text-[#1d1822]/70">Limpieza definitiva de registros</p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#1d1822]/80">
              Se eliminarán de la lista todos los demás usuarios (activos e inactivos) y se conservará únicamente tu cuenta de <strong>SuperAdmin</strong>. Esta acción no borra tu configuración ni tus servicios.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCleanupConfirm(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCleanupNonSuperAdmin}
                className="flex-1 min-h-[44px] rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Limpiando…' : 'Sí, limpiar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default UsersManagerView;
