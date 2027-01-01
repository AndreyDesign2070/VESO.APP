import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, Download, Plus, CheckCircle2, Lock, Search, UserCheck, Award, Phone, CreditCard } from 'lucide-react';
import { apiRequest, clearETagCache, downloadAuthenticatedCsv } from '../lib/api';
import { PatientAchievements } from './PatientAchievements';
import { PatientFeedback } from './PatientFeedback';
import {
  fetchTreatmentPhotoBlobUrl,
  fetchTreatmentPhotoPairs,
  formatPhotoDate,
  uploadTreatmentPhoto,
} from '../lib/vesoPhotos';
import type {
  PublicUser,
  SiteConfig,
  TreatmentPhotoPair,
  TreatmentPhotoRef,
  TreatmentPhotoSlot,
  TreatmentProgressEntry,
} from '../lib/types';

interface TreatmentTrackingViewProps {
  user: PublicUser;
  config: SiteConfig;
  logs: TreatmentProgressEntry[];
  patients: PublicUser[];
  onRefresh: () => void;
}


interface PhotoThumbProps {
  pairId: string;
  slot: TreatmentPhotoSlot;
  photo: TreatmentPhotoRef | null;
  label: string;
}

/** Muestra una foto del par (antes/después) pidiéndola con la sesión del usuario. */
const PhotoThumb: React.FC<PhotoThumbProps> = ({ pairId, slot, photo, label }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!photo) {
      setUrl(null);
      return;
    }
    let alive = true;
    setFailed(false);
    fetchTreatmentPhotoBlobUrl(pairId, slot, photo.mediaId)
      .then((blobUrl) => {
        if (alive) setUrl(blobUrl);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [pairId, slot, photo]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[#e5dce9] bg-[#f6f3f8]">
      <div className="relative aspect-[4/3] w-full">
        {photo && url ? (
          <img src={url} alt={label} className="h-full w-full object-cover" />
        ) : photo && !failed ? (
          <div className="flex h-full w-full items-center justify-center text-xs text-[#412a56]/60">Cargando foto…</div>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-[#412a56]/50">
            {photo ? 'Foto no disponible' : 'Sin foto'}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[#e290a5]">{label}</span>
        <span className="text-[11px] text-[#1d1822]/65 tabular-nums">
          {photo ? formatPhotoDate(photo.uploadedAt) : '—'}
        </span>
      </div>
    </div>
  );
};

export const TreatmentTrackingView: React.FC<TreatmentTrackingViewProps> = ({
  user,
  logs,
  patients,
  onRefresh,
}) => {
  const isPatient = user.role === 'paciente';
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);
  const canViewAllPatients = isManager || user.role === 'colaborador' || user.role === 'empleado';

  const [patientSearch, setPatientSearch] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [conditionName, setConditionName] = useState(user.diseases[0] || '');
  const [score, setScore] = useState(6);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [lastPhotoDims, setLastPhotoDims] = useState<string>('');
  const [pairs, setPairs] = useState<TreatmentPhotoPair[]>([]);
  const [pairsBusy, setPairsBusy] = useState(false);
  const [pairsError, setPairsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const pairsPatientId = canViewAllPatients ? selectedPatientId : user.id;

  const loadPairs = useCallback(async (patientId: string) => {
    if (!patientId) {
      setPairs([]);
      return;
    }
    setPairsBusy(true);
    setPairsError(null);
    try {
      setPairs(await fetchTreatmentPhotoPairs(patientId));
    } catch (err) {
      setPairsError(err instanceof Error ? err.message : 'No se pudieron cargar las fotos.');
    } finally {
      setPairsBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadPairs(pairsPatientId);
  }, [pairsPatientId, loadPairs]);

  const filteredPatients = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) => {
      const cedula = (p.nationalId || p.formResponses?.cedula || '').toLowerCase();
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q) ||
        cedula.includes(q)
      );
    });
  }, [patients, patientSearch]);

  const selectedPatient = useMemo(
    () => (canViewAllPatients && selectedPatientId ? patients.find((p) => p.id === selectedPatientId) || null : null),
    [canViewAllPatients, selectedPatientId, patients]
  );

  const visibleLogs = useMemo(() => {
    // Logros y feedback tienen su propia seccion: no son avances de tratamiento.
    const base = logs.filter(
      (l) => l.kind !== 'logro' && l.kind !== 'feedback' && l.kind !== 'etiqueta_foto'
    );
    if (isPatient) return base;
    if (selectedPatientId) return base.filter((l) => l.patientUserId === selectedPatientId);
    return base;
  }, [isPatient, logs, selectedPatientId]);

  const avgScore = useMemo(() => {
    // Puntos, logros y feedback no son avances de tratamiento: no entran en el promedio.
    const progressLogs = visibleLogs.filter((l) => !l.kind || l.kind === 'avance');
    if (progressLogs.length === 0) return 0;
    return progressLogs.reduce((acc, l) => acc + l.score, 0) / progressLogs.length;
  }, [visibleLogs]);

  // Punto 22: etiquetas "mejor / peor" que el paciente pone a sus fotos.
  // Se guardan como registros de seguimiento con kind 'etiqueta_foto' y el id de la foto.
  const photoLabels = useMemo(() => {
    const map = new Map<string, 'mejor' | 'peor'>();
    logs
      .filter((l) => l.kind === 'etiqueta_foto' && l.photoMediaId)
      .slice()
      .sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')))
      .forEach((l) => {
        const mediaId = String(l.photoMediaId);
        const label: 'mejor' | 'peor' = l.title === 'Peor' ? 'peor' : 'mejor';
        map.set(mediaId, label);
      });
    return map;
  }, [logs]);

  const [labelBusy, setLabelBusy] = useState<string | null>(null);

  const handleLabelPhoto = async (
    pair: TreatmentPhotoPair,
    slot: TreatmentPhotoSlot,
    label: 'mejor' | 'peor'
  ) => {
    if (!isPatient) return;
    const photo = slot === 'before' ? pair.before : pair.after;
    if (!photo?.mediaId) return;
    const key = `${pair.id}:${slot}`;
    if (labelBusy) return;
    setLabelBusy(key);
    setFeedback(null);
    try {
      await apiRequest('/api/treatment-logs', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'etiqueta_foto',
          conditionName: pair.conditionName,
          score: label === 'mejor' ? 10 : 1,
          title: label === 'mejor' ? 'Mejor' : 'Peor',
          notes: '',
          photoMediaId: photo.mediaId,
        }),
      });
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback({
        ok: true,
        text: `Foto marcada como ${label === 'mejor' ? 'mejor' : 'peor'} resultado.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo guardar la etiqueta.',
      });
    } finally {
      setLabelBusy(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPatient || busy || !conditionName.trim() || !title.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      let photoMediaId: string | null = null;
      let dimsText = '';
      // La foto de la sesión se guarda fuera de Firestore (Cloud Storage) y rota el
      // par antes/después del tratamiento: la "después" anterior pasa a "antes".
      if (photoFile) {
        const uploaded = await uploadTreatmentPhoto(photoFile, conditionName, user.id);
        photoMediaId = uploaded.pair.after?.mediaId || null;
        const kb = Math.max(1, Math.round(uploaded.bytes / 1024));
        dimsText = `${uploaded.width}×${uploaded.height} px · ${kb} KB`;
        setLastPhotoDims(dimsText);
        await loadPairs(user.id);
      }
      await apiRequest<{ entry: TreatmentProgressEntry }>('/api/treatment-logs', {
        method: 'POST',
        body: JSON.stringify({
          conditionName,
          score,
          title,
          notes,
          photoMediaId,
        }),
      });

      setTitle('');
      setNotes('');
      setPhotoFile(null);
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback(
        dimsText
          ? `Progreso registrado. Foto privada optimizada para celular (${dimsText}).`
          : 'Progreso registrado con éxito.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo guardar el avance.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Seguimiento de tratamiento</h2>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-[#1d1822]/75">
            <Lock className="h-4 w-4 text-[#e290a5]" />
            {isPatient
              ? 'Registra tu evolución del 1 al 10. Tus fotos se guardan de forma privada solo dentro de la app.'
              : 'Consulta la ficha y evolución registrada por cada paciente (solo el paciente agrega nuevos avances).'}
          </p>
        </div>
        {isManager && (
          <button
            type="button"
            onClick={() => downloadAuthenticatedCsv('tratamientos')}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#e5dce9] bg-white px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
          >
            <Download className="h-4 w-4 text-[#e290a5]" />
            Exportar Excel (CSV)
          </button>
        )}
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-2xl bg-[#412a56] px-4 py-3 text-sm font-semibold text-white">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#ffb5c0]" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Punto 8 del Word: logros del paciente */}
      <PatientAchievements
        patientUserId={isPatient ? user.id : selectedPatientId}
        patientName={
          isPatient ? user.fullName : patients.find((p) => p.id === selectedPatientId)?.fullName
        }
        canManage={isManager}
      />

      {/* Punto 9 del Word: como se sintio el paciente */}
      <PatientFeedback
        patientUserId={isPatient ? user.id : selectedPatientId}
        isPatient={isPatient}
      />

      {/* Formulario EXCLUSIVO para el paciente */}
      {isPatient && (
        <form onSubmit={handleSave} className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">Registrar nuevo avance</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Enfermedad o condición *</label>
              <input
                type="text"
                required
                value={conditionName}
                onChange={(e) => setConditionName(e.target.value)}
                placeholder="Ej: Acné, rosácea, manchas"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#412a56]">Título del control *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej: Semana 4 de protocolo"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] px-3.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex justify-between text-xs font-semibold text-[#412a56]">
                <span>Mejora percibida (1 a 10)</span>
                <span className="font-bold tabular-nums">{score}/10</span>
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={score}
                onChange={(e) => setScore(Number(e.target.value))}
                className="mt-3 w-full accent-[#412a56]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#412a56]">Observaciones</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observaciones de tu piel o evolución"
              className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-dashed border-[#ffb5c0] bg-[#fff0f3] px-4 text-xs font-semibold text-[#412a56]">
              <Camera className="h-4 w-4 text-[#412a56]" />
              <span>
                {photoFile
                  ? `${photoFile.name} (${lastPhotoDims || '1280 px · 80 a 120 KB'})`
                  : 'Adjuntar foto de esta sesión · 1280 px · 80 a 120 KB'}
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  setPhotoFile(e.target.files?.[0] || null);
                  setLastPhotoDims('');
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
            >
              <Plus className="h-4 w-4 text-[#ffb5c0]" />
              {busy ? 'Guardando…' : 'Guardar seguimiento'}
            </button>
          </div>
        </form>
      )}

      {/* Selector de paciente y Ficha clínica de evolución (solo Gerente / Admin / SuperAdmin / Colaborador) */}
      {canViewAllPatients && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-[#412a56]">Seleccionar paciente</h3>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#412a56]/60" />
                <input
                  type="text"
                  value={patientSearch}
                  onChange={(e) => setPatientSearch(e.target.value)}
                  placeholder="Buscar por nombre o cédula…"
                  className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] bg-white pl-9 pr-3 text-xs focus:border-[#412a56] focus:outline-none"
                />
              </div>
            </div>

            {filteredPatients.length === 0 ? (
              <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-xs text-[#1d1822]/65">
                No se encontraron pacientes con ese filtro.
              </p>
            ) : (
              <div className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {filteredPatients.map((p) => {
                  const active = selectedPatientId === p.id;
                  const count = logs.filter((l) => l.patientUserId === p.id).length;
                  const cedula = p.nationalId || p.formResponses?.cedula || '';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedPatientId(active ? '' : p.id)}
                      className={`flex items-center justify-between gap-2 rounded-2xl border p-3 text-left transition-colors cursor-pointer veso-bento-card ${
                        active
                          ? 'border-[#412a56] bg-[#412a56] text-white veso-mesh-card'
                          : 'border-[#e5dce9] bg-[#fff0f3]/45 text-[#412a56] hover:border-[#ffb5c0]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{p.fullName}</p>
                        <p className={`truncate text-[11px] ${active ? 'text-[#ffb5c0]' : 'text-[#1d1822]/65'}`}>
                          @{p.username}{cedula ? ` · CI ${cedula}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums ${
                          active ? 'bg-[#ffb5c0] text-[#412a56]' : 'bg-white text-[#412a56]'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ficha del paciente seleccionado */}
          {selectedPatient && (
            <div className="relative overflow-hidden rounded-3xl border border-[#ffb5c0] bg-[#412a56] p-5 text-white veso-fade-in veso-mesh-card veso-bento-card">
              <div className="flex flex-wrap items-center gap-4">
                {selectedPatient.avatarUrl ? (
                  <img
                    src={selectedPatient.avatarUrl}
                    alt={selectedPatient.fullName}
                    className="h-16 w-16 shrink-0 rounded-2xl border-2 border-[#ffb5c0] object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#ffb5c0] text-xl font-bold text-[#412a56]">
                    {selectedPatient.fullName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl font-bold">{selectedPatient.fullName}</h3>
                    <span className="rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[11px] font-bold text-[#412a56]">
                      {selectedPatient.isVip ? 'Miembro VIP' : 'Paciente'}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/85">
                    <span className="inline-flex items-center gap-1">
                      <UserCheck className="h-3.5 w-3.5 text-[#ffb5c0]" />@{selectedPatient.username}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CreditCard className="h-3.5 w-3.5 text-[#ffb5c0]" />
                      CI: {selectedPatient.nationalId || selectedPatient.formResponses?.cedula || '—'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5 text-[#ffb5c0]" />
                      {selectedPatient.phone || '—'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Award className="h-3.5 w-3.5 text-[#ffb5c0]" />
                      {selectedPatient.points} pts
                    </span>
                  </div>
                  {(selectedPatient.diseases || []).length > 0 && (
                    <p className="mt-1.5 text-xs text-[#ffb5c0]">
                      Condición: {selectedPatient.diseases.join(', ')}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-2xl bg-white/10 px-4 py-2">
                    <p className="text-lg font-bold tabular-nums">{visibleLogs.length}</p>
                    <p className="text-[10px] text-white/75">Avances</p>
                  </div>
                  <div className="rounded-2xl bg-white/10 px-4 py-2">
                    <p className="text-lg font-bold tabular-nums">{avgScore > 0 ? avgScore.toFixed(1) : '—'}/10</p>
                    <p className="text-[10px] text-white/75">Promedio</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}


      {/* Fotos por tratamiento: antes / después (máximo dos por tratamiento) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#412a56]">Fotos por tratamiento</h3>
            <p className="mt-0.5 text-xs text-[#1d1822]/70">
              Cada tratamiento guarda su antes y su después. Al subir una foto nueva, la anterior pasa a ser el antes.
            </p>
          </div>
          {pairsBusy && <span className="text-xs text-[#412a56]/70">Cargando…</span>}
        </div>

        {pairsError && (
          <p className="rounded-2xl bg-[#fff0f3] px-4 py-3 text-xs font-semibold text-[#412a56]">{pairsError}</p>
        )}

        {!pairsPatientId ? (
          <p className="rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            Selecciona un paciente para ver sus fotos de tratamiento.
          </p>
        ) : pairs.length === 0 ? (
          <p className="rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            Todavía no hay fotos de tratamiento. Se guardan al registrar un avance con foto.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {pairs.map((pair) => (
              <div key={pair.id} className="rounded-3xl border border-[#e5dce9] bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#412a56]">{pair.conditionName}</p>
                    <p className="text-[11px] text-[#1d1822]/60">
                      Actualizado: {formatPhotoDate(pair.updatedAt)}
                    </p>
                  </div>
                  <span className="rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[11px] font-bold text-[#412a56]">
                    {pair.after ? 'Con foto' : 'Sin foto'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(['before', 'after'] as const).map((slot) => {
                    const photo = slot === 'before' ? pair.before : pair.after;
                    const current = photo?.mediaId ? photoLabels.get(photo.mediaId) : undefined;
                    const key = `${pair.id}:${slot}`;
                    return (
                      <div key={slot} className="space-y-1.5">
                        <PhotoThumb
                          pairId={pair.id}
                          slot={slot}
                          photo={photo}
                          label={slot === 'before' ? 'Antes' : 'Después'}
                        />
                        {photo && (
                          <div className="flex flex-wrap items-center gap-1">
                            {current && (
                              <span
                                className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                  current === 'mejor'
                                    ? 'bg-[#412a56] text-[#ffb5c0]'
                                    : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                                }`}
                              >
                                {current === 'mejor' ? 'Mejor' : 'Peor'}
                              </span>
                            )}
                            {isPatient && (
                              <>
                                <button
                                  type="button"
                                  disabled={labelBusy === key}
                                  onClick={() => handleLabelPhoto(pair, slot, 'mejor')}
                                  className={`min-h-[26px] rounded-lg px-2 text-[11px] font-bold cursor-pointer ${
                                    current === 'mejor'
                                      ? 'bg-[#412a56] text-[#ffb5c0]'
                                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                                  }`}
                                >
                                  Mejor
                                </button>
                                <button
                                  type="button"
                                  disabled={labelBusy === key}
                                  onClick={() => handleLabelPhoto(pair, slot, 'peor')}
                                  className={`min-h-[26px] rounded-lg px-2 text-[11px] font-bold cursor-pointer ${
                                    current === 'peor'
                                      ? 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
                                      : 'border border-[#e5dce9] bg-white text-[#412a56]'
                                  }`}
                                >
                                  Peor
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Galería privada de seguimiento */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#412a56]">
            {selectedPatient
              ? `Evolución registrada por ${selectedPatient.fullName}`
              : isPatient
                ? 'Mi galería y evolución'
                : 'Todos los registros de evolución'}
          </h3>
          {selectedPatient && (
            <button
              type="button"
              onClick={() => setSelectedPatientId('')}
              className="text-xs font-semibold text-[#412a56] underline cursor-pointer"
            >
              Ver todos los pacientes
            </button>
          )}
        </div>
        {visibleLogs.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            {selectedPatient
              ? 'Este paciente aún no ha registrado avances ni fotografías.'
              : 'Aún no hay registros en la galería de seguimiento.'}
          </p>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleLogs.map((entry) =>
              entry.kind === 'puntos' ? (
                <div key={entry.id} className="flex items-center gap-2.5 rounded-2xl border border-[#e5dce9] bg-white px-4 py-3">
                  <Award className="h-4 w-4 shrink-0 text-[#e290a5]" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#412a56]">{entry.title}</p>
                    <p className="text-[11px] text-[#1d1822]/60 tabular-nums">
                      {entry.recordedDate} · {entry.recordedTime}
                    </p>
                  </div>
                </div>
              ) : (
              <div key={entry.id} className="overflow-hidden rounded-3xl border border-[#e5dce9] bg-white veso-bento-card">
                {entry.photoUrl ? (
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#f6f3f8]">
                    <img
                      src={entry.photoUrl}
                      alt={entry.title}
                      loading="lazy"
                      className="h-full w-full object-cover veso-gallery-parallax"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-[#fff0f3] text-[#412a56]">
                    <span className="text-3xl font-bold tabular-nums">{entry.score}/10</span>
                  </div>
                )}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[#e290a5]">{entry.conditionName}</p>
                      <h4 className="text-sm font-bold text-[#412a56]">{entry.title}</h4>
                    </div>
                    <span className="rounded-lg bg-[#412a56] px-2.5 py-1 text-xs font-bold text-white tabular-nums">
                      {entry.score}/10
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#f6f3f8]">
                    <div className="h-full rounded-full bg-[#ffb5c0]" style={{ width: `${entry.score * 10}%` }} />
                  </div>
                  {entry.notes && <p className="mt-2 text-xs text-[#1d1822]/75">{entry.notes}</p>}
                  <p className="mt-2 text-[11px] text-[#1d1822]/60 tabular-nums">
                    {entry.patientName} · {entry.recordedDate} · {entry.recordedTime}
                  </p>
                </div>
              </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
};
export default TreatmentTrackingView;
