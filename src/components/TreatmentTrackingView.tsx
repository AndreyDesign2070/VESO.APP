import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Download, Plus, CheckCircle2, Lock, Search, UserCheck, Award, Phone, CreditCard, Trash2, AlertTriangle, FileText, BookmarkCheck, CalendarPlus, CalendarOff } from 'lucide-react';
import { apiRequest, clearETagCache, downloadAuthenticatedCsv } from '../lib/api';
import { PatientAchievements } from './PatientAchievements';
import { ClinicalNotesCard } from './ClinicalNotesCard';
import { ConsentSignatureCard } from './ConsentSignatureCard';
import { PatientClinicalSummary } from './PatientClinicalSummary';
import { isInFollowUp, setFollowUp } from '../lib/clinicalNotes';
import { PatientFeedback } from './PatientFeedback';
import { formatPhotoDate } from '../lib/vesoPhotos';
import {
  MAX_TRACKING_PHOTOS,
  archiveTrackingPhoto,
  attachSpecialtyToLog,
  deleteTrackingPhoto,
  fetchLegacyPairs,
  groupPhotos,
  loadPhotoUrl,
  mergeTrackingPhotos,
  uploadTrackingPhoto,
  type TrackingPhoto,
} from '../lib/vesoPhotoHistory';
import type { PublicUser, SiteConfig, SpecialtyItem, TreatmentPhotoPair, TreatmentProgressEntry } from '../lib/types';

interface TreatmentTrackingViewProps {
  user: PublicUser;
  config: SiteConfig;
  logs: TreatmentProgressEntry[];
  patients: PublicUser[];
  onRefresh: () => void;
  /** Punto 23: abrir reservas para agendar o bloquear horas desde la ficha. */
  onOpenReservations?: (patientId: string, tab: 'agendar' | 'bloqueos') => void;
}


interface PhotoTileProps {
  photo: TrackingPhoto;
  label: string;
}

/** Muestra una foto privada del seguimiento (colección treatmentMedia). */
const PhotoTile: React.FC<PhotoTileProps> = ({ photo, label }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    setUrl(null);
    loadPhotoUrl(photo)
      .then((dataUrl) => {
        if (alive) setUrl(dataUrl);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
    // Si la foto viene del sistema anterior, la ubicación llega después del listado:
    // hay que reintentar cuando aparece.
  }, [photo.key, photo.mediaId, photo.legacy?.pairId, photo.legacy?.slot]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[#e5dce9] bg-[#f6f3f8]">
      <div className="relative aspect-[4/3] w-full">
        {url ? (
          <img src={url} alt={label} className="h-full w-full object-cover" />
        ) : !failed ? (
          <div className="flex h-full w-full items-center justify-center text-xs text-[#412a56]/60">Cargando foto…</div>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-[#412a56]/50">
            Foto no disponible
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[#e290a5]">{label}</span>
        <span className="text-[11px] text-[#1d1822]/65 tabular-nums">{formatPhotoDate(photo.date)}</span>
      </div>
    </div>
  );
};

export const TreatmentTrackingView: React.FC<TreatmentTrackingViewProps> = ({
  user,
  logs,
  patients,
  onRefresh,
  onOpenReservations,
}) => {
  const isPatient = user.role === 'paciente';
  const isManager = ['superadmin', 'admin', 'gerente'].includes(user.role);
  const canViewAllPatients = isManager || user.role === 'colaborador' || user.role === 'empleado';

  const [patientSearch, setPatientSearch] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [conditionName, setConditionName] = useState(user.diseases[0] || '');
  // Punto 25: primero se elige la especialidad; las fotos quedan dentro de ella.
  const [specialty, setSpecialty] = useState('');
  const [specialties, setSpecialties] = useState<SpecialtyItem[]>([]);
  const [score, setScore] = useState(6);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [lastPhotoDims, setLastPhotoDims] = useState<string>('');
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const photosPatientId = canViewAllPatients ? selectedPatientId : user.id;
  const [legacyPairs, setLegacyPairs] = useState<TreatmentPhotoPair[]>([]);
  // Punto 23: resumen de la consulta y filtro de pacientes en seguimiento.
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [onlyFollowUp, setOnlyFollowUp] = useState(false);
  const [followUpBusy, setFollowUpBusy] = useState(false);

  // Fotos del sistema anterior (Cloud Run): se piden con la sesión y se muestran
  // junto a las nuevas para no perder el historial que ya existía.
  useEffect(() => {
    let alive = true;
    if (!photosPatientId) {
      setLegacyPairs([]);
      return;
    }
    fetchLegacyPairs(photosPatientId).then((pairs) => {
      if (alive) setLegacyPairs(pairs);
    });
    return () => {
      alive = false;
    };
  }, [photosPatientId]);

  // Punto 21: el historial de fotos sale de los registros de seguimiento con foto,
  // más las fotos que ya existían en el sistema anterior.
  const photoGroups = useMemo(
    () =>
      groupPhotos(
        mergeTrackingPhotos(
          logs.filter((log) => log.patientUserId === photosPatientId),
          legacyPairs
        )
      ),
    [logs, photosPatientId, legacyPairs]
  );

  const handleArchivePhoto = async (photo: TrackingPhoto) => {
    if (!isManager || archiveBusy) return;
    setArchiveBusy(photo.mediaId);
    setArchiveError(null);
    setFeedback(null);
    try {
      await archiveTrackingPhoto(photo);
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback(`Foto del ${formatPhotoDate(photo.date)} archivada en Google Drive.`);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'No se pudo archivar la foto.');
    } finally {
      setArchiveBusy(null);
    }
  };

  useEffect(() => {
    let alive = true;
    apiRequest<{ data?: SpecialtyItem[] }>('/api/specialties')
      .then((res) => {
        if (!alive) return;
        const list = (res?.data || []).filter((s) => s && s.isActive !== false && !s.deletedAt);
        setSpecialties(list);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const filteredPatients = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    return patients.filter((p) => {
      if (onlyFollowUp && !isInFollowUp(logs, p.id)) return false;
      if (!q) return true;
      const cedula = (p.nationalId || p.formResponses?.cedula || '').toLowerCase();
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q) ||
        cedula.includes(q)
      );
    });
  }, [patients, patientSearch, onlyFollowUp, logs]);

  const selectedPatient = useMemo(
    () => (canViewAllPatients && selectedPatientId ? patients.find((p) => p.id === selectedPatientId) || null : null),
    [canViewAllPatients, selectedPatientId, patients]
  );

  // Punto 7: el canje del escaner del colaborador no puede escribir en treatmentLogs
  // (las reglas solo dejan crear registros a nombre propio o al personal), asi que la linea
  // "Sumaste N puntos en <aliado>" se arma desde las transacciones de las Gift Cards del paciente.
  type TimelineEntry = TreatmentProgressEntry & { recordedAt?: string };
  const [pointsFromCards, setPointsFromCards] = useState<TimelineEntry[]>([]);
  useEffect(() => {
    const targetId = canViewAllPatients ? selectedPatientId : user.id;
    if (!targetId) {
      setPointsFromCards([]);
      return;
    }
    let alive = true;
    apiRequest<{ data: Array<{ ownerUserId?: string; transactions?: Array<{ id?: string; pointsDelta?: number; note?: string; at?: string }> }> }>(
      '/api/gift-cards'
    )
      .then((res) => {
        if (!alive) return;
        const cards = (res.data || []).filter((c) => (c.ownerUserId || '') === targetId);
        const rows: TimelineEntry[] = [];
        cards.forEach((card) => {
          (card.transactions || []).forEach((tx) => {
            const txId = String(tx.id || '');
            if (!txId.startsWith('canje_')) return;
            const pts = Math.round(Number(tx.pointsDelta || 0));
            if (pts <= 0) return;
            const when = tx.at ? new Date(tx.at) : new Date();
            const partner = String(tx.note || '').replace(/^Canje en\s+/i, '').trim();
            rows.push({
              id: `canje_${txId}`,
              patientUserId: targetId,
              patientName: '',
              conditionName: 'Puntos VESO',
              score: 1,
              kind: 'puntos',
              title: `Sumaste ${pts} puntos en ${partner || 'el aliado'}`,
              notes: '',
              photoMediaId: null,
              photoUrl: null,
              recordedAt: when.toISOString(),
              recordedDate: when.toLocaleDateString('es-EC'),
              recordedTime: when.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
              recordedByUserId: '',
              recordedByName: '',
            } as TimelineEntry);
          });
        });
        setPointsFromCards(rows);
      })
      .catch(() => {
        if (alive) setPointsFromCards([]);
      });
    return () => {
      alive = false;
    };
  }, [canViewAllPatients, selectedPatientId, user.id, logs]);

  const visibleLogs = useMemo(() => {
    // Logros y feedback tienen su propia seccion: no son avances de tratamiento.
    const base = logs.filter(
      (l) =>
        l.kind !== 'logro' &&
        l.kind !== 'feedback' &&
        l.kind !== 'etiqueta_foto' &&
        l.kind !== 'nota_privada' &&
        l.kind !== 'indicacion' &&
        l.kind !== 'seguimiento_activo' &&
        l.kind !== 'seguimiento_fin' &&
        l.kind !== 'consentimiento'
    );
    if (isPatient) return base;
    if (selectedPatientId) return base.filter((l) => l.patientUserId === selectedPatientId);
    return base;
  }, [isPatient, logs, selectedPatientId]);

  const timelineLogs = useMemo(() => {
    const merged: TimelineEntry[] = [...visibleLogs, ...pointsFromCards];
    return merged.sort((a, b) =>
      String((b as TimelineEntry).recordedAt || '').localeCompare(String((a as TimelineEntry).recordedAt || ''))
    );
  }, [visibleLogs, pointsFromCards]);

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

  const handleLabelPhoto = async (photo: TrackingPhoto, label: 'mejor' | 'peor') => {
    if (!isPatient) return;
    if (!photo.mediaId) return;
    if (labelBusy) return;
    setLabelBusy(photo.mediaId);
    setFeedback(null);
    try {
      await apiRequest('/api/treatment-logs', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'etiqueta_foto',
          conditionName: photo.conditionName,
          score: label === 'mejor' ? 10 : 1,
          title: label === 'mejor' ? 'Mejor' : 'Peor',
          notes: '',
          photoMediaId: photo.mediaId,
        }),
      });
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback(`Foto marcada como ${label === 'mejor' ? 'mejor' : 'peor'} resultado.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo guardar la etiqueta.');
    } finally {
      setLabelBusy(null);
    }
  };

  // Punto 23: marcar al paciente "en seguimiento" o quitarlo.
  const selectedInFollowUp = selectedPatient ? isInFollowUp(logs, selectedPatient.id) : false;
  const handleToggleFollowUp = async () => {
    if (!selectedPatient || followUpBusy) return;
    setFollowUpBusy(true);
    try {
      await setFollowUp({
        patientUserId: selectedPatient.id,
        patientName: selectedPatient.fullName,
        on: !selectedInFollowUp,
      });
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback(
        selectedInFollowUp
          ? `${selectedPatient.fullName} salió del seguimiento.`
          : `${selectedPatient.fullName} quedó en seguimiento.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo cambiar el seguimiento.');
    } finally {
      setFollowUpBusy(false);
    }
  };

  // Punto 24: Admin y Gerente pueden borrar una foto del paciente, con confirmación.
  const [photoToDelete, setPhotoToDelete] = useState<TrackingPhoto | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDeletePhoto = async () => {
    if (!isManager || !photoToDelete || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteTrackingPhoto(photoToDelete);
      clearETagCache('/api/treatment-logs');
      onRefresh();
      setFeedback(`Foto del ${formatPhotoDate(photoToDelete.date)} eliminada.`);
      setPhotoToDelete(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'No se pudo eliminar la foto.');
    } finally {
      setDeleteBusy(false);
    }
  };

  // Archivado automático (punto 21): cuando Admin o Gerente abre el Seguimiento de un
  // paciente, las fotos que pasan de MAX_TRACKING_PHOTOS se archivan en Drive y recién
  // entonces se borran de la app. El botón queda como respaldo manual.
  const autoArchivedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isManager || !photosPatientId) return;
    const pending = [...photoGroups.values()]
      .flatMap((list) => list.slice(0, Math.max(0, list.length - MAX_TRACKING_PHOTOS)))
      .filter((photo) => photo.source === 'app' && !autoArchivedRef.current.has(photo.mediaId));
    if (pending.length === 0) {
      // Nada por archivar: apagar el aviso (la vuelta anterior pudo quedar cortada).
      setArchiveBusy(null);
      return;
    }
    let cancelled = false;
    (async () => {
      for (const photo of pending) {
        if (cancelled) return;
        autoArchivedRef.current.add(photo.mediaId);
        setArchiveBusy(photo.mediaId);
        setArchiveError(null);
        try {
          await archiveTrackingPhoto(photo);
          clearETagCache('/api/treatment-logs');
          onRefresh();
          setFeedback(`Foto del ${formatPhotoDate(photo.date)} archivada en Google Drive.`);
        } catch (err) {
          setArchiveError(err instanceof Error ? err.message : 'No se pudo archivar la foto.');
        }
      }
      if (!cancelled) setArchiveBusy(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [isManager, photosPatientId, photoGroups, onRefresh]);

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
        const uploaded = await uploadTrackingPhoto(photoFile);
        photoMediaId = uploaded.mediaId;
        const kb = Math.max(1, Math.round(uploaded.bytes / 1024));
        dimsText = `${uploaded.width}×${uploaded.height} px · ${kb} KB`;
        setLastPhotoDims(dimsText);
      }
      const created = await apiRequest<{ entry: TreatmentProgressEntry }>('/api/treatment-logs', {
        method: 'POST',
        body: JSON.stringify({
          conditionName,
          score,
          title,
          notes,
          photoMediaId,
        }),
      });
      // Punto 25: la especialidad se guarda en el registro recién creado.
      if (specialty && created?.entry?.id) {
        await attachSpecialtyToLog(created.entry.id, specialty);
      }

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

      {/* Punto 23: consentimiento firmado antes del procedimiento */}
      {!isPatient && selectedPatient && (
        <ConsentSignatureCard
          patient={selectedPatient}
          logs={logs}
          canSign={canViewAllPatients}
          canManage={isManager}
          onRefresh={onRefresh}
        />
      )}

      {/* Punto 23: indicaciones para el paciente y notas privadas de la consulta */}
      {(isPatient || selectedPatientId) && (
        <ClinicalNotesCard
          user={user}
          logs={logs}
          patientUserId={isPatient ? user.id : selectedPatientId}
          patientName={
            isPatient ? user.fullName : patients.find((p) => p.id === selectedPatientId)?.fullName || ''
          }
          isPatient={isPatient}
          canManage={isManager}
          onRefresh={onRefresh}
        />
      )}

      {/* Formulario EXCLUSIVO para el paciente */}
      {isPatient && (
        <form onSubmit={handleSave} className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-4">
          <h3 className="text-base font-bold text-[#412a56]">Registrar nuevo avance</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#412a56]">Especialidad *</label>
              <select
                required
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              >
                <option value="">Elige la especialidad de este avance</option>
                {specialties.map((spec) => (
                  <option key={spec.id} value={spec.name}>{spec.name}</option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-[#1d1822]/60">
                Las fotos de este avance quedan guardadas dentro de la especialidad que elijas.
              </p>
            </div>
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
                  ? `${photoFile.name} (${lastPhotoDims || 'se comprime sola antes de subir'})`
                  : 'Adjuntar foto de esta sesión'}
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
            <button
              type="button"
              onClick={() => setOnlyFollowUp((v) => !v)}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold cursor-pointer ${
                onlyFollowUp
                  ? 'bg-[#412a56] text-[#ffb5c0]'
                  : 'border border-[#e5dce9] bg-white text-[#412a56]'
              }`}
            >
              <BookmarkCheck className="h-3.5 w-3.5" />
              Solo en seguimiento
            </button>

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
                  {String(selectedPatient.formResponses?.alergias || '').trim() && (
                    <p className="mt-2 inline-flex items-start gap-1.5 rounded-xl bg-[#ffb5c0] px-2.5 py-1.5 text-xs font-bold text-[#412a56]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      Alergias: {selectedPatient.formResponses?.alergias}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleToggleFollowUp}
                      disabled={followUpBusy}
                      className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold disabled:opacity-60 cursor-pointer ${
                        selectedInFollowUp
                          ? 'bg-[#ffb5c0] text-[#412a56]'
                          : 'border border-white/40 text-white'
                      }`}
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      {selectedInFollowUp ? 'En seguimiento' : 'Marcar en seguimiento'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSummaryOpen(true)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border border-white/40 px-3 text-[11px] font-bold text-white cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Resumen de la consulta
                    </button>
                    {onOpenReservations && (
                      <button
                        type="button"
                        onClick={() => onOpenReservations(selectedPatient.id, 'agendar')}
                        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border border-white/40 px-3 text-[11px] font-bold text-white cursor-pointer"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" />
                        Agendar próxima cita
                      </button>
                    )}
                    {onOpenReservations && isManager && (
                      <button
                        type="button"
                        onClick={() => onOpenReservations(selectedPatient.id, 'bloqueos')}
                        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border border-white/40 px-3 text-[11px] font-bold text-white cursor-pointer"
                      >
                        <CalendarOff className="h-3.5 w-3.5" />
                        Bloquear horas
                      </button>
                    )}
                  </div>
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


      {/* Fotos por tratamiento: hasta 5 por tratamiento (punto 21) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#412a56]">Fotos por tratamiento</h3>
            <p className="mt-0.5 text-xs text-[#1d1822]/70">
              Cada tratamiento guarda hasta {MAX_TRACKING_PHOTOS} fotos: la más nueva es el después y las
              anteriores el antes. Las más viejas se archivan en Drive con su fecha.
            </p>
          </div>
          {archiveBusy && <span className="text-xs text-[#412a56]/70">Archivando…</span>}
        </div>

        {archiveError && (
          <p className="rounded-2xl bg-[#fff0f3] px-4 py-3 text-xs font-semibold text-[#412a56]">{archiveError}</p>
        )}

        {!photosPatientId ? (
          <p className="rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            Selecciona un paciente para ver sus fotos de tratamiento.
          </p>
        ) : photoGroups.size === 0 ? (
          <p className="rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            Todavía no hay fotos de tratamiento. Se guardan al registrar un avance con foto.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {[...photoGroups.entries()].map(([condition, allPhotos]) => {
              const visible = allPhotos.slice(-MAX_TRACKING_PHOTOS);
              const pending = allPhotos.slice(0, Math.max(0, allPhotos.length - MAX_TRACKING_PHOTOS));
              const newest = visible[visible.length - 1];
              return (
                <div key={condition} className="rounded-3xl border border-[#e5dce9] bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#412a56]">{condition}</p>
                      <p className="text-[11px] text-[#1d1822]/60">
                        Actualizado: {newest ? formatPhotoDate(newest.date) : '—'}
                      </p>
                    </div>
                    <span className="rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[11px] font-bold text-[#412a56]">
                      {visible.length === 1 ? '1 foto' : `${visible.length} fotos`}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {visible.map((photo, index) => {
                      const isNewest = index === visible.length - 1;
                      const current = photoLabels.get(photo.mediaId);
                      return (
                        <div key={photo.key} className="space-y-1.5">
                          <PhotoTile photo={photo} label={isNewest ? 'Después' : 'Antes'} />
                          <div className="flex flex-wrap items-center gap-1">
                            {isManager && photo.source === 'app' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setPhotoToDelete(photo);
                                }}
                                aria-label="Eliminar esta foto"
                                className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-lg border border-[#e5dce9] bg-white text-[#b3243b] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {current && !isPatient && (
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
                                  disabled={labelBusy === photo.mediaId}
                                  onClick={() => handleLabelPhoto(photo, 'mejor')}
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
                                  disabled={labelBusy === photo.mediaId}
                                  onClick={() => handleLabelPhoto(photo, 'peor')}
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
                        </div>
                      );
                    })}
                  </div>

                  {pending.length > 0 && (
                    <div className="mt-3 rounded-2xl bg-[#f6f3f8] px-3 py-2">
                      <p className="text-[11px] font-semibold text-[#412a56]">
                        {isManager
                          ? `${pending.length} ${pending.length === 1 ? 'foto antigua' : 'fotos antiguas'} por archivar en Google Drive.`
                          : 'Las fotos más antiguas quedan guardadas en el archivo de la clínica.'}
                      </p>
                      {isManager && (
                        <div className="mt-2 space-y-1">
                          {pending.map((photo) => (
                            <div key={photo.key} className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-[#1d1822]/70 tabular-nums">
                                {formatPhotoDate(photo.date)}
                              </span>
                              {photo.source === 'app' ? (
                                <button
                                  type="button"
                                  disabled={!!archiveBusy}
                                  onClick={() => handleArchivePhoto(photo)}
                                  className="min-h-[26px] rounded-lg border border-[#e5dce9] bg-white px-2 text-[11px] font-bold text-[#412a56] cursor-pointer"
                                >
                                  Archivar en Drive
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#1d1822]/55">Sistema anterior</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {photoToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5">
              <p className="text-sm font-bold text-[#412a56]">
                ¿Estás seguro que deseas eliminar esta foto permanentemente?
              </p>
              <p className="text-xs text-[#1d1822]/70">
                Se borra la foto del {formatPhotoDate(photoToDelete.date)} del tratamiento{' '}
                {photoToDelete.conditionName}. El avance y su puntaje se conservan.
              </p>
              {deleteError && <p className="text-[11px] font-semibold text-[#b3243b]">{deleteError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPhotoToDelete(null)}
                  className="min-h-[38px] rounded-xl border border-[#e5dce9] px-4 text-xs font-semibold text-[#412a56] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={handleDeletePhoto}
                  className="min-h-[38px] rounded-xl bg-[#b3243b] px-4 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  {deleteBusy ? 'Eliminando…' : 'Eliminar foto'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {summaryOpen && selectedPatient && (
        <PatientClinicalSummary
          patient={selectedPatient}
          logs={logs}
          onClose={() => setSummaryOpen(false)}
        />
      )}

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
        {timelineLogs.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-[#f6f3f8] p-5 text-center text-sm text-[#1d1822]/65">
            {selectedPatient
              ? 'Este paciente aún no ha registrado avances ni fotografías.'
              : 'Aún no hay registros en la galería de seguimiento.'}
          </p>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {timelineLogs.map((entry) =>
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
