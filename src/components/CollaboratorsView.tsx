import React, { useState } from 'react';
import {
  Handshake,
  Plus,
  Edit3,
  Trash2,
  Share2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Award,
  X,
  Save,
  ExternalLink,
  Store,
  Utensils,
  BedDouble,
  Coffee,
  Truck,
  CupSoda,
} from 'lucide-react';
import { apiRequest, clearETagCache, compressImageToBudget } from '../lib/api';
import { trimLogoFile } from './SmartLogo';
import { driveFileToImageUrl } from '../lib/vesoDriveClient';
import type { CollaboratorPartner, PublicUser } from '../lib/types';

const categoryIcon = (category?: string) => {
  const c = (category || '').toLowerCase();
  if (c.includes('restaur')) return <Utensils className="h-3.5 w-3.5" />;
  if (c.includes('hotel')) return <BedDouble className="h-3.5 w-3.5" />;
  if (c.includes('helad') || c.includes('soda')) return <CupSoda className="h-3.5 w-3.5" />;
  if (c.includes('caf')) return <Coffee className="h-3.5 w-3.5" />;
  if (c.includes('distrib') || c.includes('proveed')) return <Truck className="h-3.5 w-3.5" />;
  return <Store className="h-3.5 w-3.5" />;
};

interface CollaboratorsViewProps {
  user: PublicUser | null;
  collaborators: CollaboratorPartner[];
  onRefresh: () => void;
}

export const CollaboratorsView: React.FC<CollaboratorsViewProps> = ({
  user,
  collaborators,
  onRefresh,
}) => {
  const isManager = Boolean(user && ['superadmin', 'admin', 'gerente'].includes(user.role));

  const [busy, setBusy] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});

  // Formulario de creación (sin campo Descripción; Beneficios a la izquierda + Logo en Drive a la derecha)
  const [name, setName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [category, setCategory] = useState('');
  const [benefitsText, setBenefitsText] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  // Borrado con confirmacion que nombra al aliado: evita borrar la tarjeta equivocada.
  const [pendingDelete, setPendingDelete] = useState<CollaboratorPartner | null>(null);
  const [driveLogoLink, setDriveLogoLink] = useState('');
  const [logoDims, setLogoDims] = useState('');
  const [defaultPoints, setDefaultPoints] = useState(10);
  const [accessCode, setAccessCode] = useState('');

  // Modal de edición
  const [editing, setEditing] = useState<CollaboratorPartner | null>(null);
  const [editBenefitsText, setEditBenefitsText] = useState('');
  const [editLogoDims, setEditLogoDims] = useState('');
  const [uploadingEditLogo, setUploadingEditLogo] = useState(false);

  const scannerBaseUrl = `${window.location.origin}/escaner`;

  const uploadLogoToDriveOnly = async (
    file: File,
    businessName: string,
    onDone: (url: string, dims: string) => void,
    setSpinner: (v: boolean) => void
  ) => {
    const cleanName = businessName.trim() || file.name.replace(/\.[^.]+$/, '') || 'Colaborador';
    setSpinner(true);
    setFeedback(null);
    try {
      // Punto 6: al subir el logo se le quita el aire (margen transparente o blanco del borde)
      // para que despues se vea grande en la franja, sin espacio desperdiciado.
      const trimmedFile = await trimLogoFile(file);
      const compressed = await compressImageToBudget(trimmedFile, 512, 0.85, 180000);
      const commaIdx = compressed.dataUrl.indexOf(',');
      const header = commaIdx >= 0 ? compressed.dataUrl.slice(0, commaIdx) : '';
      const mimeMatch = header.match(/data:([^;]+)/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/webp';
      const base64Data = commaIdx >= 0 ? compressed.dataUrl.slice(commaIdx + 1) : compressed.dataUrl;
      const res = await apiRequest<{ url: string; driveUrl: string }>('/api/drive/collaborator-logo', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          collaboratorName: cleanName,
          filename: `${cleanName}.webp`,
          mimeType,
          base64Data,
        }),
      });
      const dims = `Ancho: ${compressed.width} px · Alto: ${compressed.height} px`;
      onDone(res.url || res.driveUrl, dims);
      setFeedback({
        ok: true,
        text: `Logotipo guardado directamente en Google Drive (COLABORADORES) · ${dims}.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo subir el logotipo a Google Drive. Verifica que Drive esté vinculado.',
      });
    } finally {
      setSpinner(false);
    }
  };

  const resetCreateForm = () => {
    setName('');
    setOwnerName('');
    setCategory('');
    setBenefitsText('');
    setLogoUrl('');
    setLogoDims('');
    setDefaultPoints(10);
    setAccessCode('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const vipBenefits = benefitsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest('/api/collaborators', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          ownerName: ownerName.trim(),
          category: category.trim(),
          description: '',
          logoUrl: logoUrl.trim(),
          vipBenefits,
          defaultPoints: Number(defaultPoints) || 0,
          accessCode: accessCode.trim(),
        }),
      });
      resetCreateForm();
      setShowCreate(false);
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({ ok: true, text: 'Colaborador agregado correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo crear el colaborador.' });
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (c: CollaboratorPartner) => {
    setEditing({ ...c });
    setEditBenefitsText((c.vipBenefits || []).join(', '));
    setEditLogoDims('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const vipBenefits = editBenefitsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest(`/api/collaborators/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editing.name.trim(),
          ownerName: (editing.ownerName || '').trim(),
          category: editing.category.trim(),
          description: '',
          logoUrl: editing.logoUrl,
          vipBenefits,
          defaultPoints: Number(editing.defaultPoints) || 0,
          accessCode: editing.accessCode || '',
        }),
      });
      setEditing(null);
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({ ok: true, text: 'Colaborador actualizado correctamente.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo actualizar.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (c: CollaboratorPartner) => {
    if (busy) return;
    setFeedback(null);
    setPendingDelete(c);
  };

  const confirmDelete = async () => {
    const c = pendingDelete;
    if (!c || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/collaborators/${c.id}`, { method: 'DELETE' });
      clearETagCache('/api/public/bootstrap');
      onRefresh();
      setFeedback({ ok: true, text: `Colaborador "${c.name}" eliminado.` });
      setPendingDelete(null);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#412a56] text-white">
            <Handshake className="h-5 w-5 text-[#ffb5c0]" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Colaboradores</h2>
            <p className="text-xs text-[#1d1822]/70">
              {isManager
                ? 'Administra los negocios aliados VIP. Los logotipos se guardan directamente en Google Drive.'
                : 'Conoce los negocios aliados y sus beneficios exclusivos para miembros VIP VESO.'}
            </p>
          </div>
        </div>
        {isManager && (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white hover:bg-[#352147] cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#ffb5c0]" />
            Nuevo colaborador
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok
              ? 'bg-[#412a56] text-white'
              : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#ffb5c0]" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#412a56]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Formulario de alta para gerentes/admins (SIN Descripción; Beneficios izquierda + Logo Drive derecha) */}
      {isManager && showCreate && (
        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-5 veso-fade-in veso-bento-card"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#412a56]">Agregar nuevo colaborador aliado</h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-[#412a56] cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Nombre del negocio *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Cafetería Lumina"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Nombre del dueño</label>
              <input
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Ej: Carlos Vega"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Categoría</label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Ej: Bienestar, Spa, Café"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
          </div>

          {/* Fila solicitada: Beneficios a la izquierda + Subir logotipo (solo Google Drive) a la derecha */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Beneficios VIP (separados por coma)</label>
              <textarea
                rows={4}
                value={benefitsText}
                onChange={(e) => setBenefitsText(e.target.value)}
                placeholder="15% de descuento en consumo, Bebida de cortesía para miembros VIP"
                className="mt-1 w-full rounded-xl border border-[#e5dce9] bg-white px-3 py-2 text-sm"
              />
              <p className="mt-1 text-[10px] text-[#412a56]/70">Si hay más de un beneficio, sepáralos con coma (,).</p>
            </div>
            <div className="flex flex-col justify-between rounded-2xl border border-dashed border-[#ffb5c0] bg-white p-4">
              <div className="flex items-center gap-3">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Vista previa logo"
                    className="h-16 w-16 shrink-0 rounded-2xl border border-[#e5dce9] object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#fff0f3] text-[#412a56]">
                    <Upload className="h-6 w-6" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#412a56]">Logotipo (solo Google Drive)</p>
                  <p className="text-[11px] text-[#1d1822]/70">
                    {logoDims || 'Ancho: 512 px · Alto: 512 px (celular)'}
                  </p>
                  <p className="text-[10px] font-semibold text-[#412a56]/70">
                    Se guarda en Drive / COLABORADORES
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white hover:bg-[#352147]">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  {uploadingLogo ? 'Subiendo a Drive…' : logoUrl ? 'Cambiar logo' : 'Subir logo'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingLogo}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) {
                        void uploadLogoToDriveOnly(
                          f,
                          name,
                          (url, dims) => {
                            setLogoUrl(url);
                            setLogoDims(dims);
                          },
                          setUploadingLogo
                        );
                      }
                    }}
                  />
                </label>
                {logoUrl && (
                  <a
                    href={logoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1 text-[11px] font-semibold text-[#412a56] underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Ver en Drive
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Puntos por defecto en cada visita</label>
              <input
                type="number"
                min={0}
                value={defaultPoints}
                onChange={(e) => setDefaultPoints(Number(e.target.value) || 0)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Clave de beneficio / acceso escáner</label>
              <input
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                placeholder="Clave para abrir su escáner QR"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || uploadingLogo}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#ffb5c0]" />
            {busy ? 'Guardando…' : 'Guardar colaborador'}
          </button>
        </form>
      )}

      {/* Listado de colaboradores */}
      {collaborators.length === 0 ? (
        <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-8 text-center">
          <Handshake className="mx-auto h-10 w-10 text-[#412a56]/60" />
          <p className="mt-2 text-sm font-bold text-[#412a56]">Aún no hay colaboradores registrados</p>
          <p className="mt-1 text-xs text-[#1d1822]/70">
            {isManager
              ? 'Usa el botón "Nuevo colaborador" para agregar tu primer negocio aliado.'
              : 'Pronto verás aquí los negocios aliados y sus beneficios VIP.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {collaborators.map((partner) => (
            <div
              key={partner.id}
              className="flex flex-col justify-between rounded-3xl border border-[#e5dce9] bg-white p-5 shadow-sm"
            >
              <div>
                <div className="flex items-start gap-3">
                  {partner.logoUrl && !brokenLogos[partner.id] ? (
                    <img
                      src={partner.logoUrl}
                      alt={partner.name}
                      className="h-14 w-14 shrink-0 rounded-2xl border border-[#e5dce9] object-cover"
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenLogos((prev) => ({ ...prev, [partner.id]: true }))
                      }
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-base font-bold text-[#ffb5c0]">
                      {partner.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-1.5 text-base font-bold text-[#412a56]"><span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[#e290a5]">{categoryIcon(partner.category)}</span>{partner.name}</h3>
                    <p className="text-xs text-[#1d1822]/65">
                      {partner.category || 'Aliado VIP'} · +{partner.defaultPoints} pts por visita
                    </p>
                    {isManager && partner.ownerName && (
                      <p className="text-[11px] text-[#412a56]/75">Dueño: {partner.ownerName}</p>
                    )}
                  </div>
                </div>

                {(partner.vipBenefits || []).length > 0 && (
                  <ul className="mt-4 space-y-1.5 rounded-2xl bg-[#fff0f3] p-3 text-xs text-[#412a56]">
                    {partner.vipBenefits.map((benefit, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Award className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e290a5]" />
                        <span>{benefit}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {isManager && (
                <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#e5dce9] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${scannerBaseUrl}?aliado=${partner.id}`);
                      setFeedback({ ok: true, text: `Enlace del escáner QR copiado para ${partner.name}.` });
                    }}
                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-xl bg-[#ffb5c0] px-2.5 text-xs font-bold text-[#412a56] cursor-pointer"
                    title="Copiar link escáner QR"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Link QR
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(partner)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#e5dce9] bg-white px-2.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(partner)}
                    className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                    title="Eliminar colaborador"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Modal edición de colaborador */}
      {editing && isManager && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveEdit} className="w-full max-w-lg space-y-3 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar colaborador</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-[#412a56] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Negocio *</label>
                <input
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Dueño</label>
                <input
                  value={editing.ownerName || ''}
                  onChange={(e) => setEditing({ ...editing, ownerName: e.target.value })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Categoría</label>
                <input
                  value={editing.category}
                  onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Beneficios VIP (separados por coma)</label>
                <textarea
                  rows={4}
                  value={editBenefitsText}
                  onChange={(e) => setEditBenefitsText(e.target.value)}
                  placeholder="15% de descuento en consumo, Bebida de cortesía VIP"
                  className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm"
                />
                <p className="mt-1 text-[10px] text-[#412a56]/70">Separa múltiples beneficios con coma (,).</p>
              </div>
              <div className="flex flex-col justify-between rounded-2xl border border-dashed border-[#ffb5c0] bg-[#fff0f3] p-3">
                <div className="flex items-center gap-2.5">
                  {editing.logoUrl ? (
                    <img
                      src={editing.logoUrl}
                      alt={editing.name}
                      className="h-12 w-12 rounded-xl border border-[#e5dce9] object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-[#412a56]">
                      <Upload className="h-5 w-5" />
                    </div>
                  )}
                  <div className="text-[11px] text-[#412a56]">
                    <p className="font-bold">Logo en Google Drive</p>
                    <p>{editLogoDims || 'Ancho: 512 px · Alto: 512 px'}</p>
                  </div>
                </div>
                <label className="mt-2 inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  {uploadingEditLogo ? 'Subiendo…' : 'Cambiar logo en Drive'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingEditLogo}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) {
                        void uploadLogoToDriveOnly(
                          f,
                          editing.name,
                          (url, dims) => {
                            setEditing((prev) => (prev ? { ...prev, logoUrl: url } : null));
                            setEditLogoDims(dims);
                          },
                          setUploadingEditLogo
                        );
                      }
                    }}
                  />
                </label>
                <div className="mt-2 flex gap-1.5">
                  <input
                    value={driveLogoLink}
                    onChange={(e) => setDriveLogoLink(e.target.value)}
                    placeholder="O pega el enlace del logo en Drive"
                    className="min-w-0 flex-1 rounded-xl border border-[#e5dce9] px-2 py-1.5 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const raw = driveLogoLink.trim();
                      const byPath = raw.match(/\/d\/([A-Za-z0-9_-]{10,})/);
                      const byQuery = raw.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
                      const fileId = byPath ? byPath[1] : byQuery ? byQuery[1] : '';
                      if (!fileId) {
                        setFeedback({ ok: false, text: 'Ese enlace no parece de un archivo de Drive.' });
                        return;
                      }
                      const url = driveFileToImageUrl(fileId);
                      setEditing((prev) => (prev ? { ...prev, logoUrl: url } : null));
                      setEditLogoDims('Logo tomado de Drive');
                      setDriveLogoLink('');
                      setFeedback({ ok: true, text: 'Logo enlazado desde Drive. Guarda para aplicarlo.' });
                    }}
                    className="shrink-0 rounded-xl bg-[#412a56] px-2.5 text-[11px] font-semibold text-white"
                  >
                    Usar
                  </button>
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Puntos por visita</label>
                <input
                  type="number"
                  min={0}
                  value={editing.defaultPoints}
                  onChange={(e) => setEditing({ ...editing, defaultPoints: Number(e.target.value) || 0 })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#412a56]">Clave de beneficio / escáner</label>
                <input
                  value={editing.accessCode || ''}
                  onChange={(e) => setEditing({ ...editing, accessCode: e.target.value })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy || uploadingEditLogo}
                className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
              >
                <Save className="h-4 w-4 text-[#ffb5c0]" />
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmacion de borrado: el nombre del aliado va dentro del aviso y del boton,
          para que nadie borre una tarjeta distinta a la que tiene en mente. */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#fff0f3] text-[#c2415b]">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#412a56]">Eliminar colaborador</h3>
                <p className="mt-1 text-sm text-[#1d1822]/80">
                  Vas a eliminar <strong>{pendingDelete.name}</strong>
                  {pendingDelete.category ? ` (${pendingDelete.category})` : ''}. Se borra tambien su clave del
                  escaner y no se puede deshacer.
                </p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={busy}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={busy}
                className="flex-1 min-h-[44px] rounded-xl bg-[#c2415b] text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Eliminando…' : `Si, eliminar ${pendingDelete.name}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CollaboratorsView;
