import React, { useEffect, useState } from 'react';
import {
  Settings,
  Upload,
  Save,
  Plus,
  Trash2,
  Cloud,
  CheckCircle2,
  AlertTriangle,
  Share2,
  Pencil,
  X,
  Image as ImageIcon,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  FolderOpen,
  FileText,
  Film,
  Link2,
} from 'lucide-react';
import { apiRequest, clearETagCache, compressImageToBudget, uploadMediaFile } from '../lib/api';
import { specialtyIcon } from '../lib/vesoSpecialtyIcons';
import { saveCachedMediaConfig } from '../lib/pwa';
import { MAX_SPECIALTY_DOCTORS, doctorNamesLabel, specialtyDoctors, withPrimaryDoctor } from '../lib/specialtyDoctors';
import { connectDrive, errorMessage, saveDriveSettings } from '../lib/vesoDriveSettings';
import type {
  CollaboratorPartner,
  ComboPackage,
  DriveLinkItem,
  ServiceItem,
  SiteConfig,
  SpecialtyItem,
} from '../lib/types';

interface SettingsGearViewProps {
  config: SiteConfig;
  specialties: SpecialtyItem[];
  services: ServiceItem[];
  combos: ComboPackage[];
  collaborators: CollaboratorPartner[];
  onRefreshAll: () => void;
}

const WEEK_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

const DEFAULT_HOURS = [
  '08:00', '08:30', '09:00', '09:30', '10:00', '10:30',
  '11:00', '11:30', '12:00', '12:30', '13:00', '13:30',
  '14:00', '14:30', '15:00', '15:30', '16:00', '16:30',
  '17:00', '17:30', '18:00', '18:30', '19:00',
];

const DEFAULT_VIP_TIERS = [
  { id: 'tier_aura', name: 'AURA', monthlyPrice: 0, description: '', walletCreditUsd: 0, points: 0 },
  { id: 'tier_dermalux', name: 'DERMALUX', monthlyPrice: 0, description: '', walletCreditUsd: 0, points: 0 },
  { id: 'tier_elixir', name: 'ELIXIR', monthlyPrice: 0, description: '', walletCreditUsd: 0, points: 0 },
];

const normalizeVipTiers = (tiers?: SiteConfig['vipTiers']) => {
  if (Array.isArray(tiers) && tiers.length >= 3) {
    return tiers.slice(0, 6).map((t, i) => ({
      id: t.id || `tier_${i + 1}`,
      name: t.name || DEFAULT_VIP_TIERS[i]?.name || `Plan ${i + 1}`,
      monthlyPrice: Number(t.monthlyPrice) || 0,
      description: t.description || '',
      walletCreditUsd: Math.max(0, Number(t.walletCreditUsd) || 0),
      points: Math.max(0, Math.round(Number(t.points) || 0)),
    }));
  }
  if (Array.isArray(tiers) && tiers.length > 0) {
    return DEFAULT_VIP_TIERS.map((def, i) => ({
      id: tiers[i]?.id || def.id,
      name: tiers[i]?.name || def.name,
      monthlyPrice: Number(tiers[i]?.monthlyPrice) || 0,
      description: tiers[i]?.description || '',
      walletCreditUsd: Math.max(0, Number(tiers[i]?.walletCreditUsd) || 0),
      points: Math.max(0, Math.round(Number(tiers[i]?.points) || 0)),
    }));
  }
  return DEFAULT_VIP_TIERS.map((t) => ({ ...t }));
};

export const SettingsGearView: React.FC<SettingsGearViewProps> = ({
  config,
  specialties,
  services,
  combos,
  collaborators,
  onRefreshAll,
}) => {
  type SettingsSection = 'general' | 'quienes' | 'pagos' | 'especialidades' | 'servicios' | 'combos' | 'colaboradores' | 'drive';
  const [section, setSection] = useState<SettingsSection>(() => {
    try {
      const saved = window.localStorage.getItem('veso_settings_section') as SettingsSection | null;
      const valid: SettingsSection[] = ['general', 'quienes', 'pagos', 'especialidades', 'servicios', 'combos', 'colaboradores', 'drive'];
      if (saved && valid.includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'general';
  });
  const [draft, setDraft] = useState<SiteConfig>({
    ...config,
    heroBannerImageUrl: config.heroBannerImageUrl || '',
    contactWhatsapp2: config.contactWhatsapp2 || '',
    giftCardImageUrl: config.giftCardImageUrl || '',
    vipTiers: normalizeVipTiers(config.vipTiers),
    banks: config.banks || [],
    driveOwnerEmail: config.driveOwnerEmail || 'vesodermat.app@gmail.com',
    driveScriptUrl: config.driveScriptUrl || '',
    driveFolderUrls: config.driveFolderUrls || {},
  });
  const [saving, setSaving] = useState(false);
  const [valuesText, setValuesText] = useState(() => (config.values || []).join(', '));
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackKind, setFeedbackKind] = useState<'ok' | 'error'>('ok');
  const [driveFeedback, setDriveFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [driveSavedUrl, setDriveSavedUrl] = useState<string>(() => (config.driveScriptUrl || '').trim());

  const showFeedback = (text: string, kind: 'ok' | 'error' = 'ok') => {
    setFeedbackKind(kind);
    setFeedback(text);
  };
  const [uploadDims, setUploadDims] = useState<Record<string, string>>({});
  const [driveItems, setDriveItems] = useState<DriveLinkItem[]>([]);
  const [showScriptGuide, setShowScriptGuide] = useState(false);
  const [scriptCopied, setScriptCopied] = useState(false);
  const [mmCategory, setMmCategory] = useState<'foto' | 'video' | 'documento'>('foto');
  const [mmTitle, setMmTitle] = useState('');
  const [driveFilter, setDriveFilter] = useState<'todos' | 'foto' | 'video' | 'documento' | 'enlace'>('todos');
  const [showResetDriveConfirm, setShowResetDriveConfirm] = useState(false);

  // Modales de edición con lápiz
  const [editingSpec, setEditingSpec] = useState<SpecialtyItem | null>(null);
  const [specToDelete, setSpecToDelete] = useState<SpecialtyItem | null>(null);
  const [editingSrv, setEditingSrv] = useState<ServiceItem | null>(null);
  const [customHourInput, setCustomHourInput] = useState('');
  const [srvDoctorsText, setSrvDoctorsText] = useState('');
  const [editingCombo, setEditingCombo] = useState<ComboPackage | null>(null);
  const [editingCol, setEditingCol] = useState<CollaboratorPartner | null>(null);
  const [editColBenefitsText, setEditColBenefitsText] = useState('');

  // Altas rápidas (en cero / sin inventar)
  const [newSpecName, setNewSpecName] = useState('');
  const [newSpecDoc, setNewSpecDoc] = useState('');
  const [newSpecWa, setNewSpecWa] = useState('');
  const [newSrvSpecId, setNewSrvSpecId] = useState(specialties[0]?.id || '');
  const [newSrvName, setNewSrvName] = useState('');
  const [newSrvPrice, setNewSrvPrice] = useState(0);
  const [newSrvPts, setNewSrvPts] = useState(0);
  const [newComboTitle, setNewComboTitle] = useState('');
  const [newComboDesc, setNewComboDesc] = useState('');
  const [newComboOrig, setNewComboOrig] = useState(0);
  const [newComboPromo, setNewComboPromo] = useState(0);
  const [newComboPts, setNewComboPts] = useState(0);
  const [newComboFrom, setNewComboFrom] = useState('');
  const [newComboUntil, setNewComboUntil] = useState('');
  const [newComboIndef, setNewComboIndef] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColOwner, setNewColOwner] = useState('');
  const [newColCat, setNewColCat] = useState('');
  const [newColBenefit, setNewColBenefit] = useState('');
  const [newColLogoUrl, setNewColLogoUrl] = useState('');
  const [newColLogoDims, setNewColLogoDims] = useState('');
  const [newColPts, setNewColPts] = useState(0);
  const [newColAccessCode, setNewColAccessCode] = useState('');
  const [newBankName, setNewBankName] = useState('');
  const [bankDrafts, setBankDrafts] = useState<Record<number, string>>({});
  const [driveLinkTitle, setDriveLinkTitle] = useState('');
  const [driveLinkUrl, setDriveLinkUrl] = useState('');

  useEffect(() => {
    apiRequest<{ config: SiteConfig }>('/api/config', { useETag: false })
      .then((res) => {
        if (res?.config) {
          setDraft({
            ...res.config,
            heroBannerImageUrl: res.config.heroBannerImageUrl || '',
            contactWhatsapp2: res.config.contactWhatsapp2 || '',
            giftCardImageUrl: res.config.giftCardImageUrl || '',
            vipTiers: normalizeVipTiers(res.config.vipTiers),
            banks: res.config.banks || [],
            driveOwnerEmail: res.config.driveOwnerEmail || 'vesodermat.app@gmail.com',
            driveScriptUrl: res.config.driveScriptUrl || '',
            driveFolderUrls: res.config.driveFolderUrls || {},
          });
          setDriveSavedUrl((res.config.driveScriptUrl || '').trim());
          setValuesText((res.config.values || []).join(', '));
        }
      })
      .catch(() => undefined);
    apiRequest<{ items: DriveLinkItem[] }>('/api/drive-items', { useETag: false })
      .then((res) => setDriveItems(res?.items || []))
      .catch(() => undefined);
  }, []);

  const refreshCatalog = () => {
    clearETagCache('/api/public/bootstrap');
    onRefreshAll();
  };

  const saveConfig = async (override?: Partial<SiteConfig>) => {
    setSaving(true);
    setFeedback(null);
    try {
      const parsedValues = valuesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const merged = {
        ...draft,
        values: parsedValues,
        ...(override || {}),
      };
      await apiRequest('/api/config', { method: 'PUT', body: JSON.stringify(merged) });
      setDraft(merged);
      setValuesText((merged.values || []).join(', '));
      saveCachedMediaConfig({
        splashImageUrl: merged.splashImageUrl || '',
        appIconUrl: merged.appIconUrl || '',
        collaboratorAppIconUrl: merged.collaboratorAppIconUrl || '',
        heroBannerImageUrl: merged.heroBannerImageUrl || '',
        giftCardImageUrl: merged.giftCardImageUrl || '',
      });
      refreshCatalog();
      showFeedback('Cambios guardados y aplicados en toda la aplicación.');
    } catch (err) {
      showFeedback(errorMessage(err, 'No se pudo guardar.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleImageUpload = async (
    file: File | undefined,
    purpose: 'icon' | 'splash' | 'card' | 'giftcard' | 'logo' | 'qr',
    onDone: (url: string) => void | Promise<void>,
    label?: string,
    slotKey?: string
  ) => {
    if (!file) return;
    setSaving(true);
    try {
      const uploaded = await uploadMediaFile(file, purpose, 'public', label);
      const dimsText = uploaded.width && uploaded.height ? `Ancho: ${uploaded.width} px · Alto: ${uploaded.height} px (celular)` : '';
      if (slotKey && dimsText) {
        setUploadDims((prev) => ({ ...prev, [slotKey]: dimsText }));
      }
      await onDone(uploaded.url);
      const sizeMsg = dimsText ? ` Tamaño optimizado: ${dimsText}.` : '';
      setFeedback((prev) =>
        prev && /rechaz|permiso|error|no se pudo/i.test(prev)
          ? prev
          : draft.driveScriptUrl
            ? `Imagen optimizada, guardada y sincronizada con Google Drive.${sizeMsg}`
            : `Imagen optimizada en WebP y guardada correctamente.${sizeMsg}`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error al subir imagen.');
    } finally {
      setSaving(false);
    }
  };

  const handleCollaboratorLogoDriveUpload = async (
    file: File | undefined,
    collabName: string,
    onDone: (url: string, dims: string) => void,
    slotKey?: string
  ) => {
    if (!file) return;
    setSaving(true);
    setFeedback(null);
    try {
      const compressed = await compressImageToBudget(file, 512, 0.85, 180000);
      const commaIdx = compressed.dataUrl.indexOf(',');
      const header = commaIdx >= 0 ? compressed.dataUrl.slice(0, commaIdx) : '';
      const mimeMatch = header.match(/data:([^;]+)/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/webp';
      const base64Data = commaIdx >= 0 ? compressed.dataUrl.slice(commaIdx + 1) : compressed.dataUrl;
      const cleanName = collabName.trim() || file.name.replace(/\.[^.]+$/, '') || 'Colaborador';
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
      const dimsText = `Ancho: ${compressed.width} px · Alto: ${compressed.height} px (celular)`;
      if (slotKey) {
        setUploadDims((prev) => ({ ...prev, [slotKey]: dimsText }));
      }
      onDone(res.url || res.driveUrl, dimsText);
      setFeedback(`Logotipo guardado directamente en Google Drive (COLABORADORES) · ${dimsText}.`);
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'No se pudo subir el logotipo a Google Drive. Verifica que Drive esté vinculado.'
      );
    } finally {
      setSaving(false);
    }
  };

  const refreshDriveItems = async () => {
    clearETagCache('/api/drive-items');
    const res = await apiRequest<{ items: DriveLinkItem[] }>('/api/drive-items', { useETag: false }).catch(() => ({ items: [] }));
    setDriveItems(res.items || []);
  };

  const handleSaveDriveUrl = async () => {
    setSaving(true);
    setDriveFeedback(null);
    try {
      const saved = await saveDriveSettings(apiRequest, {
        ownerEmail: draft.driveOwnerEmail,
        scriptUrl: draft.driveScriptUrl,
      });
      setDraft((prev) => ({ ...prev, driveOwnerEmail: saved.ownerEmail, driveScriptUrl: saved.scriptUrl }));
      setDriveSavedUrl(saved.scriptUrl);
      setDriveFeedback({
        kind: 'ok',
        text: 'URL guardada. Ya queda en la configuración de la app, aunque todavía no se hayan creado las carpetas en Drive.',
      });
    } catch (err) {
      setDriveFeedback({ kind: 'error', text: errorMessage(err, 'No se pudo guardar la URL.') });
    } finally {
      setSaving(false);
    }
  };

  const handleConnectDriveUrl = async () => {
    setSaving(true);
    setDriveFeedback(null);
    try {
      // Primero se guarda la URL; solo después se intenta crear las carpetas.
      const outcome = await connectDrive(apiRequest, {
        ownerEmail: draft.driveOwnerEmail,
        scriptUrl: draft.driveScriptUrl,
      });
      setDriveSavedUrl(outcome.settings.scriptUrl);
      if (!outcome.connected) {
        setDraft((prev) => ({
          ...prev,
          driveOwnerEmail: outcome.settings.ownerEmail,
          driveScriptUrl: outcome.settings.scriptUrl,
        }));
        const motivo = (outcome.error || 'el Apps Script no respondió').trim().replace(/\.+$/, '');
        const yaExplica = /Cualquier usuario|Aplicaci[oó]n web/i.test(motivo);
        setDriveFeedback({
          kind: 'error',
          text: `La URL quedó guardada, pero Google Drive no confirmó la vinculación: ${motivo}.${
            yaExplica
              ? ''
              : ' Revisa que el script esté implementado como Aplicación web con acceso "Cualquier usuario" y vuelve a pulsar "Vincular y crear carpetas".'
          }`,
        });
        return;
      }
      const res = outcome.result as {
        ok: boolean;
        config: SiteConfig;
        urls: Record<string, string>;
        importedCount?: number;
      };
      setDraft({
        ...res.config,
        heroBannerImageUrl: res.config.heroBannerImageUrl || '',
        contactWhatsapp2: res.config.contactWhatsapp2 || '',
        giftCardImageUrl: res.config.giftCardImageUrl || '',
        driveOwnerEmail: res.config.driveOwnerEmail || 'vesodermat.app@gmail.com',
        driveScriptUrl: res.config.driveScriptUrl || '',
        driveFolderUrls: res.urls || res.config.driveFolderUrls || {},
      });
      await refreshDriveItems();
      refreshCatalog();
      setDriveFeedback({
        kind: 'ok',
        text: `¡Google Drive vinculado! Carpetas y hojas listas${
          res.importedCount ? ` y ${res.importedCount} archivo(s) traídos automáticamente desde Drive.` : '.'
        }`,
      });
    } catch (err) {
      // Solo se llega aquí si la URL ni siquiera se pudo guardar (validación o escritura rechazada).
      setDriveFeedback({
        kind: 'error',
        text: errorMessage(err, 'No se pudo guardar la URL ni vincular Google Drive.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePullDriveFiles = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        importedCount: number;
        totalCount: number;
        items: DriveLinkItem[];
        driveLastSyncAt: string;
      }>('/api/drive/sync-files', { method: 'POST', retries: 0 });
      setDriveItems(res.items || []);
      setDraft((prev) => ({ ...prev, driveLastSyncAt: res.driveLastSyncAt, driveLastSyncError: null }));
      setFeedback(
        `Archivos de Drive actualizados: ${res.totalCount} archivo(s) visibles en la app (${res.importedCount} nuevo(s)).`
      );
    } catch (err) {
      setDriveFeedback({ kind: 'error', text: errorMessage(err, 'No se pudieron leer los archivos de Drive.') });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDrive = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; deletedItems: number; config: SiteConfig }>('/api/drive/reset', {
        method: 'POST',
        retries: 0,
      });
      setDraft({
        ...res.config,
        heroBannerImageUrl: res.config.heroBannerImageUrl || '',
        contactWhatsapp2: res.config.contactWhatsapp2 || '',
        giftCardImageUrl: res.config.giftCardImageUrl || '',
        vipTiers: normalizeVipTiers(res.config.vipTiers),
        banks: res.config.banks || [],
        driveOwnerEmail: res.config.driveOwnerEmail || 'vesodermat.app@gmail.com',
        driveScriptUrl: '',
        driveFolderUrls: {},
        driveLastSyncAt: null,
        driveLastSyncError: null,
      });
      setDriveItems([]);
      setShowResetDriveConfirm(false);
      setDriveSavedUrl('');
      refreshCatalog();
      setDriveFeedback({
        kind: 'ok',
        text: 'Enlaces anteriores eliminados. Todo quedó limpio y listo para volver a vincular tu Google Drive desde cero.',
      });
    } catch (err) {
      setDriveFeedback({ kind: 'error', text: errorMessage(err, 'No se pudo limpiar la vinculación de Drive.') });
    } finally {
      setSaving(false);
    }
  };

  const handleSyncDriveNow = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        patientsSynced: number;
        trackingSynced: number;
        filesSynced: number;
        driveLastSyncAt: string | null;
      }>('/api/drive/sync-now', { method: 'POST', retries: 0 });
      setDraft((prev) => ({ ...prev, driveLastSyncAt: res.driveLastSyncAt, driveLastSyncError: null }));
      await refreshDriveItems();
      setDriveFeedback({
        kind: 'ok',
        text: `Sincronización completa: ${res.patientsSynced} paciente(s), ${res.trackingSynced} seguimiento(s) y ${res.filesSynced} archivo(s) de Drive sincronizados.`,
      });
    } catch (err) {
      setDriveFeedback({ kind: 'error', text: errorMessage(err, 'No se pudo sincronizar ahora.') });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyAppsScript = async () => {
    try {
      const res = await apiRequest<{ code: string }>('/api/drive/script-template', { useETag: false });
      await navigator.clipboard?.writeText(res.code);
      setScriptCopied(true);
      setShowScriptGuide(true);
      setFeedback('Código de Google Apps Script copiado al portapapeles. Pégalo en script.google.com.');
      window.setTimeout(() => setScriptCopied(false), 3000);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo copiar el código.');
    }
  };

  const handleUploadMultimedia = async (file?: File) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setFeedback('El archivo supera el límite de 10 MB para envío directo a Drive.');
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const out = String(reader.result || '');
          const idx = out.indexOf(',');
          resolve(idx >= 0 ? out.slice(idx + 1) : out);
        };
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(file);
      });
      await apiRequest('/api/drive/multimedia', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          category: mmCategory,
          title: mmTitle.trim() || file.name,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Data,
        }),
      });
      setMmTitle('');
      await refreshDriveItems();
      setFeedback(`Archivo subido correctamente a MULTIMEDIA/${mmCategory === 'foto' ? 'FOTOS' : mmCategory === 'video' ? 'VIDEOS' : 'DOCUMENTOS'} en Google Drive.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo subir el archivo multimedia.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSpecialty = async () => {
    if (!newSpecName.trim()) return;
    await apiRequest('/api/specialties', {
      method: 'POST',
      body: JSON.stringify({
        name: newSpecName.trim(),
        doctorName: newSpecDoc.trim(),
        doctorTitle: '',
        doctorWhatsapp: newSpecWa.trim(),
        // Punto 11: hasta 3 doctores por especialidad. El del formulario es el primero.
        doctors: newSpecDoc.trim()
          ? [{ id: 'doc_1', name: newSpecDoc.trim(), title: '', whatsapp: newSpecWa.trim().replace(/[^\d]/g, '') }]
          : [],
        description: '',
        scheduleHint: '',
      }),
    });
    setNewSpecName('');
    setNewSpecDoc('');
    setNewSpecWa('');
    refreshCatalog();
    setFeedback('Especialidad agregada.');
  };

  const handleDeleteSpecialtyCard = async () => {
    if (!editingSpec) return;
    const quien = editingSpec.doctorName || editingSpec.name || 'esta especialidad';
    if (!window.confirm(`¿Quitar la tarjeta digital de ${quien}? La especialidad se queda; solo se borra la imagen.`)) {
      return;
    }
    setSaving(true);
    try {
      const next = { ...editingSpec, cardImageUrl: '' };
      await apiRequest(`/api/specialties/${editingSpec.id}`, {
        method: 'PUT',
        body: JSON.stringify(next),
      });
      setEditingSpec(next);
      refreshCatalog();
      showFeedback('Tarjeta digital eliminada. La especialidad sigue publicada en la app.');
    } catch (err) {
      showFeedback(errorMessage(err, 'No se pudo quitar la tarjeta digital.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSpecialty = async () => {
    if (!specToDelete) return;
    setSaving(true);
    try {
      await apiRequest(`/api/specialties/${specToDelete.id}`, { method: 'DELETE' });
      setFeedback(`Especialidad "${specToDelete.name}" eliminada de la base de datos.`);
      setSpecToDelete(null);
      refreshCatalog();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo eliminar la especialidad.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSpecialtyEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSpec) return;
    setSaving(true);
    try {
      await apiRequest(`/api/specialties/${editingSpec.id}`, {
        method: 'PUT',
        body: JSON.stringify(withPrimaryDoctor(editingSpec)),
      });
      setEditingSpec(null);
      refreshCatalog();
      setFeedback('Especialidad actualizada correctamente.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo guardar la especialidad.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddService = async () => {
    if (!newSrvName.trim()) return;
    await apiRequest('/api/services', {
      method: 'POST',
      body: JSON.stringify({
        specialtyId: newSrvSpecId || specialties[0]?.id || '',
        name: newSrvName.trim(),
        description: '',
        price: newSrvPrice,
        pointsAwarded: newSrvPts,
        durationMinutes: 0,
        availableDays: [],
        availableHours: [],
        doctors: [],
      }),
    });
    setNewSrvName('');
    setNewSrvPrice(0);
    setNewSrvPts(0);
    refreshCatalog();
    setFeedback('Servicio creado.');
  };

  const openServiceEdit = (srv: ServiceItem) => {
    setEditingSrv({
      ...srv,
      availableDays: [...(srv.availableDays || [])],
      availableHours: [...(srv.availableHours || [])],
    });
    setCustomHourInput('');
    setSrvDoctorsText((srv.doctors || []).join(', '));
  };

  const handleToggleServiceHour = (hour: string) => {
    if (!editingSrv) return;
    const exists = editingSrv.availableHours.includes(hour);
    const next = exists
      ? editingSrv.availableHours.filter((h) => h !== hour)
      : [...editingSrv.availableHours, hour].sort();
    setEditingSrv({ ...editingSrv, availableHours: next });
  };

  const handleAddCustomHour = () => {
    if (!editingSrv) return;
    const val = customHourInput.trim();
    if (!val) return;
    if (!editingSrv.availableHours.includes(val)) {
      setEditingSrv({
        ...editingSrv,
        availableHours: [...editingSrv.availableHours, val].sort(),
      });
    }
    setCustomHourInput('');
  };

  const handleSaveServiceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSrv) return;
    setSaving(true);
    try {
      const payload = {
        ...editingSrv,
        availableHours: [...(editingSrv.availableHours || [])].sort(),
        doctors: srvDoctorsText.split(',').map((s) => s.trim()).filter(Boolean),
      };
      await apiRequest(`/api/services/${editingSrv.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setEditingSrv(null);
      refreshCatalog();
      setFeedback('Servicio actualizado correctamente.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo guardar el servicio.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCombo = async () => {
    if (!newComboTitle.trim()) return;
    await apiRequest('/api/combos', {
      method: 'POST',
      body: JSON.stringify({
        title: newComboTitle.trim(),
        description: newComboDesc.trim(),
        originalPrice: newComboOrig,
        promoPrice: newComboPromo,
        pointsAwarded: newComboPts,
        validFrom: newComboFrom,
        validUntil: newComboIndef ? '' : newComboUntil,
        isIndefinite: newComboIndef,
      }),
    });
    setNewComboTitle('');
    setNewComboDesc('');
    setNewComboOrig(0);
    setNewComboPromo(0);
    setNewComboPts(0);
    setNewComboFrom('');
    setNewComboUntil('');
    setNewComboIndef(false);
    refreshCatalog();
    setFeedback('Paquete promocional creado.');
  };

  const handleSaveComboEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCombo) return;
    setSaving(true);
    try {
      await apiRequest(`/api/combos/${editingCombo.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...editingCombo,
          validUntil: editingCombo.isIndefinite ? '' : editingCombo.validUntil,
        }),
      });
      setEditingCombo(null);
      refreshCatalog();
      setFeedback('Paquete actualizado correctamente.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo guardar el paquete.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCollaborator = async () => {
    if (!newColName.trim()) return;
    const benefits = newColBenefit
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    await apiRequest('/api/collaborators', {
      method: 'POST',
      body: JSON.stringify({
        name: newColName.trim(),
        ownerName: newColOwner.trim(),
        category: newColCat.trim() || 'Aliado',
        description: '',
        logoUrl: newColLogoUrl.trim(),
        vipBenefits: benefits,
        defaultPoints: Math.max(0, Number(newColPts) || 0),
        accessCode: newColAccessCode.trim(),
      }),
    });
    setNewColName('');
    setNewColOwner('');
    setNewColCat('');
    setNewColBenefit('');
    setNewColLogoUrl('');
    setNewColLogoDims('');
    setNewColPts(0);
    setNewColAccessCode('');
    refreshCatalog();
    setFeedback('Colaborador agregado al carrusel y a Colaboradores.');
  };

  const openCollaboratorEdit = (col: CollaboratorPartner) => {
    setEditingCol({ ...col, vipBenefits: [...(col.vipBenefits || [])] });
    setEditColBenefitsText((col.vipBenefits || []).join(', '));
  };

  const handleSaveCollaboratorEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCol) return;
    setSaving(true);
    try {
      const benefits = editColBenefitsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest(`/api/collaborators/${editingCol.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...editingCol,
          vipBenefits: benefits,
        }),
      });
      setEditingCol(null);
      refreshCatalog();
      setFeedback('Colaborador actualizado correctamente.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo actualizar el colaborador.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPaymentAccount = () => {
    setDraft((prev) => ({
      ...prev,
      paymentAccounts: [
        ...prev.paymentAccounts,
        {
          id: `acc_${Date.now()}`,
          bankName: '',
          accountType: 'Cuenta Corriente',
          accountNumber: '',
          holderName: '',
          holderId: '',
          qrImageUrl: '',
          paymentLink: '',
        },
      ],
    }));
  };

  const tabs = [
    { id: 'general', label: 'General' },
    { id: 'quienes', label: 'Quiénes somos' },
    { id: 'pagos', label: 'Pagos' },
    { id: 'especialidades', label: 'Especialidades' },
    { id: 'servicios', label: 'Servicios' },
    { id: 'combos', label: 'Paquetes' },
    { id: 'colaboradores', label: 'Colaboradores' },
    { id: 'drive', label: 'Google Drive' },
  ] as const;

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#412a56] text-white">
          <Settings className="h-5 w-5 text-[#e290a5]" />
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Configuración</h2>
          <p className="text-xs text-[#1d1822]/70">
            Edita textos, banner principal, icono, pantalla inicial, contactos, pagos, especialidades, servicios, paquetes y Drive.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5 w-full">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setSection(t.id);
              try {
                window.localStorage.setItem('veso_settings_section', t.id);
              } catch {
                // ignore
              }
            }}
            className={`min-h-[42px] min-w-0 rounded-xl px-1 py-1.5 text-center text-[10.5px] sm:text-xs font-semibold leading-tight break-words cursor-pointer transition-colors ${
              section === t.id
                ? 'bg-[#412a56] text-[#ffb5c0] shadow-sm'
                : 'border border-[#ffb5c0]/70 bg-[#fff0f3] text-[#412a56] hover:bg-[#ffb5c0]/30'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedbackKind === 'error' ? 'border border-[#d9534f] bg-[#fdeceb] text-[#8a2b26]' : 'bg-[#412a56] text-white'
          }`}
        >
          {feedbackKind === 'error' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#d9534f]" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#e290a5]" />
          )}
          <span>{feedback}</span>
        </div>
      )}

      {section === 'general' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre de la app</label>
              <input value={draft.appName} onChange={(e) => setDraft({ ...draft, appName: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Eslogan / Hashtag</label>
              <input value={draft.tagline} onChange={(e) => setDraft({ ...draft, tagline: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Título principal</label>
              <input value={draft.heroTitle} onChange={(e) => setDraft({ ...draft, heroTitle: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Subtítulo principal</label>
              <input value={draft.heroSubtitle} onChange={(e) => setDraft({ ...draft, heroSubtitle: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div className="sm:col-span-2 grid gap-4 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3]/60 p-4 sm:grid-cols-2">
              {(() => {
                const rawDays = (draft.scheduleDays || '').trim();
                const dayRangeMatch = rawDays.match(/^(lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)\s*(?:a|-|al|hasta)\s*(lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)$/i);
                const normalizeDay = (val: string) =>
                  WEEK_DAYS.find((d) => d.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === val.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')) || 'Lunes';
                let dayFrom = 'Lunes';
                let dayTo = 'Viernes';
                if (dayRangeMatch) {
                  dayFrom = normalizeDay(dayRangeMatch[1]);
                  dayTo = normalizeDay(dayRangeMatch[2]);
                } else {
                  const tokens = rawDays.split(/[,·]/).map((s) => s.trim()).filter(Boolean);
                  const matched = WEEK_DAYS.filter((d) => tokens.some((t) => t.toLowerCase() === d.toLowerCase()));
                  if (matched.length > 0) {
                    dayFrom = matched[0];
                    dayTo = matched[matched.length - 1];
                  }
                }
                const formatDays = (from: string, to: string) => (from === to ? from : `${from} a ${to}`);

                const rawHours = (draft.scheduleHours || '').trim();
                const hourMatches = rawHours.match(/\d{1,2}:\d{2}/g) || [];
                const hourFrom = hourMatches[0] ? hourMatches[0].padStart(5, '0') : '09:00';
                const hourTo = hourMatches.length > 1 ? hourMatches[hourMatches.length - 1].padStart(5, '0') : '18:00';
                const formatHours = (from: string, to: string) => `${from} a ${to}`;

                return (
                  <>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-[#412a56]">Días de atención</label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#412a56]/70">Desde</span>
                          <select
                            value={dayFrom}
                            onChange={(e) => setDraft({ ...draft, scheduleDays: formatDays(e.target.value, dayTo) })}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
                          >
                            {WEEK_DAYS.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#412a56]/70">Hasta</span>
                          <select
                            value={dayTo}
                            onChange={(e) => setDraft({ ...draft, scheduleDays: formatDays(dayFrom, e.target.value) })}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56]"
                          >
                            {WEEK_DAYS.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <p className="text-[11px] font-semibold text-[#412a56]/75">
                        Guardado: {draft.scheduleDays || formatDays(dayFrom, dayTo)}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold text-[#412a56]">Horas de atención</label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#412a56]/70">Desde</span>
                          <input
                            type="time"
                            value={hourFrom}
                            onChange={(e) => setDraft({ ...draft, scheduleHours: formatHours(e.target.value, hourTo) })}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56] tabular-nums"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#412a56]/70">Hasta</span>
                          <input
                            type="time"
                            value={hourTo}
                            onChange={(e) => setDraft({ ...draft, scheduleHours: formatHours(hourFrom, e.target.value) })}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56] tabular-nums"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] font-semibold text-[#412a56]/75 tabular-nums">
                        Guardado: {draft.scheduleHours || formatHours(hourFrom, hourTo)}
                      </p>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>

          {/* 3 planes VIP editables: AURA, DERMALUX, ELIXIR */}
          <div className="space-y-3 border-t border-[#ffb5c0]/50 pt-4">
            <div>
              <h3 className="text-sm font-bold text-[#412a56]">Planes VIP (AURA · DERMALUX · ELIXIR)</h3>
              <p className="text-xs text-[#1d1822]/70">
                Configura el nombre, valor mensual (USD) y descripción de cada nivel de membresía VIP. El saldo y los
                puntos que definas aquí se acumulan en la VESO Wallet del paciente cada vez que se confirma el pago del
                plan.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {normalizeVipTiers(draft.vipTiers).map((tier, idx) => (
                <div key={tier.id} className="space-y-2 rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] p-3.5">
                  <div>
                    <label className="text-[11px] font-bold text-[#412a56]">Nombre del plan {idx + 1}</label>
                    <input
                      value={tier.name}
                      onChange={(e) => {
                        const next = normalizeVipTiers(draft.vipTiers);
                        next[idx] = { ...next[idx], name: e.target.value };
                        setDraft({ ...draft, vipTiers: next });
                      }}
                      className="mt-1 w-full min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-bold text-[#412a56]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#412a56]">Precio mensual (USD)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={tier.monthlyPrice}
                      onChange={(e) => {
                        const next = normalizeVipTiers(draft.vipTiers);
                        next[idx] = { ...next[idx], monthlyPrice: Number(e.target.value) || 0 };
                        setDraft({
                          ...draft,
                          vipTiers: next,
                          vipMonthlyPrice: idx === 0 ? Number(e.target.value) || 0 : draft.vipMonthlyPrice,
                        });
                      }}
                      className="mt-1 w-full min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#412a56]">Acumula en VESO Wallet (USD)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={tier.walletCreditUsd ?? 0}
                      onChange={(e) => {
                        const next = normalizeVipTiers(draft.vipTiers);
                        next[idx] = { ...next[idx], walletCreditUsd: Math.max(0, Number(e.target.value) || 0) };
                        setDraft({ ...draft, vipTiers: next });
                      }}
                      placeholder="0.00"
                      className="mt-1 w-full min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                    />
                    <p className="mt-1 text-[10px] text-[#1d1822]/60">Saldo que se suma a su VESO Wallet en cada pago confirmado.</p>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#412a56]">Puntos por pago</label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={tier.points ?? 0}
                      onChange={(e) => {
                        const next = normalizeVipTiers(draft.vipTiers);
                        next[idx] = { ...next[idx], points: Math.max(0, Math.round(Number(e.target.value) || 0)) };
                        setDraft({ ...draft, vipTiers: next });
                      }}
                      placeholder="0"
                      className="mt-1 w-full min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                    />
                    <p className="mt-1 text-[10px] text-[#1d1822]/60">Puntos que se acumulan en cada pago confirmado.</p>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#412a56]">Descripción breve</label>
                    <textarea
                      rows={2}
                      value={tier.description || ''}
                      onChange={(e) => {
                        const next = normalizeVipTiers(draft.vipTiers);
                        next[idx] = { ...next[idx], description: e.target.value };
                        setDraft({ ...draft, vipTiers: next });
                      }}
                      placeholder="Beneficios principales"
                      className="mt-1 w-full rounded-xl border border-[#e5dce9] bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Fondo del banner principal */}
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3] p-3.5">
              <div className="flex items-center gap-3">
                {draft.heroBannerImageUrl ? (
                  <img src={draft.heroBannerImageUrl} alt="Banner principal" className="h-14 w-20 rounded-xl object-cover" />
                ) : (
                  <div className="flex h-14 w-20 items-center justify-center rounded-xl bg-[#412a56] text-[#ffb5c0]">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                )}
                <div>
                  <p className="text-xs font-bold text-[#412a56]">Fondo del banner principal</p>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.banner ? uploadDims.banner : 'Ancho: 1080 px · Alto: 540 px (celular)'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#412a56] px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  Subir fondo
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleImageUpload(e.target.files?.[0], 'splash', (url) => { setDraft((prev) => ({ ...prev, heroBannerImageUrl: url })); return saveConfig({ heroBannerImageUrl: url }); }, undefined, 'banner')} />
                </label>
                {draft.heroBannerImageUrl && (
                  <button
                    type="button"
                    onClick={() => { setDraft((prev) => ({ ...prev, heroBannerImageUrl: '' })); saveConfig({ heroBannerImageUrl: '' }); }}
                    className="rounded-lg border border-[#e5dce9] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                  >
                    Usar morado
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#e5dce9] bg-[#f6f3f8] p-3.5">
              <div className="flex items-center gap-3">
                <img src={draft.appIconUrl || '/pwa-192x192.png'} alt="Icono usuarios" className="h-14 w-14 shrink-0 rounded-2xl object-cover" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#412a56]">Icono app (Usuarios)</p>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.icon ? uploadDims.icon : '512 × 512 px'}
                  </p>
                </div>
              </div>
              <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg bg-[#412a56] px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                Cambiar icono
                <input type="file" accept="image/*" className="hidden" onChange={(e) => handleImageUpload(e.target.files?.[0], 'icon', (url) => { setDraft((prev) => ({ ...prev, appIconUrl: url })); return saveConfig({ appIconUrl: url }); }, undefined, 'icon')} />
              </label>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#412a56]/25 bg-[#1d1822]/5 p-3.5">
              <div className="flex items-center gap-3">
                <img
                  src={draft.collaboratorAppIconUrl || draft.appIconUrl || '/pwa-192x192.png'}
                  alt="Icono colaboradores"
                  className="h-14 w-14 shrink-0 rounded-2xl border border-[#412a56]/30 object-cover"
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#412a56]">Icono app (Colaboradores)</p>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.collabIcon ? uploadDims.collabIcon : '512 × 512 px (escáner QR)'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg bg-[#1d1822] px-3 py-1.5 text-xs font-semibold text-[#ffb5c0]">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  Cambiar icono
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleImageUpload(e.target.files?.[0], 'icon', (url) => { setDraft((prev) => ({ ...prev, collaboratorAppIconUrl: url })); return saveConfig({ collaboratorAppIconUrl: url }); }, undefined, 'collabIcon')} />
                </label>
                {draft.collaboratorAppIconUrl && (
                  <button
                    type="button"
                    onClick={() => { setDraft((prev) => ({ ...prev, collaboratorAppIconUrl: '' })); saveConfig({ collaboratorAppIconUrl: '' }); }}
                    className="rounded-lg border border-[#e5dce9] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#412a56] cursor-pointer"
                  >
                    Restaurar
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3] p-3.5">
              <div className="flex items-center gap-3">
                <img
                  src={!draft.splashImageUrl || draft.splashImageUrl === '/splash-veso.jpg' ? '/assets/aistudio/IMAGEN_1_1f1d66ea.jpg' : draft.splashImageUrl}
                  alt="Fondo inicial"
                  className="h-14 w-10 rounded-lg object-cover"
                />
                <div>
                  <p className="text-xs font-bold text-[#412a56]">Pantalla inicial (5 seg)</p>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.splash ? uploadDims.splash : 'Ancho: 1080 px · Alto: 1920 px (celular)'}
                  </p>
                </div>
              </div>
              <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg bg-[#412a56] px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                Cambiar fondo
                <input type="file" accept="image/*" className="hidden" onChange={(e) => handleImageUpload(e.target.files?.[0], 'splash', (url) => { setDraft((prev) => ({ ...prev, splashImageUrl: url })); return saveConfig({ splashImageUrl: url }); }, undefined, 'splash')} />
              </label>
            </div>
          </div>

          <div className="space-y-2 border-t border-[#e5dce9] pt-4">
            <label className="text-xs font-semibold text-[#412a56]">Texto check 1: {draft.policyTitle}</label>
            <textarea rows={2} value={draft.policyText} onChange={(e) => setDraft({ ...draft, policyText: e.target.value })} className="w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
            <label className="text-xs font-semibold text-[#412a56]">Texto check 2: {draft.dataHandlingTitle}</label>
            <textarea rows={2} value={draft.dataHandlingText} onChange={(e) => setDraft({ ...draft, dataHandlingText: e.target.value })} className="w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
          </div>

          <button type="button" disabled={saving} onClick={() => saveConfig()} className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer">
            <Save className="h-4 w-4 text-[#e290a5]" />
            Guardar cambios
          </button>
        </div>
      )}

      {section === 'quienes' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div>
            <label className="text-xs font-semibold text-[#412a56]">Descripción general (Quiénes somos)</label>
            <textarea rows={3} value={draft.aboutSummary} onChange={(e) => setDraft({ ...draft, aboutSummary: e.target.value })} className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#412a56]">Misión</label>
            <textarea rows={2} value={draft.mission} onChange={(e) => setDraft({ ...draft, mission: e.target.value })} placeholder="Sin definir aún" className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#412a56]">Visión</label>
            <textarea rows={2} value={draft.vision} onChange={(e) => setDraft({ ...draft, vision: e.target.value })} placeholder="Sin definir aún" className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#412a56]">Valores (separados por coma, puedes ingresar 5 o más)</label>
            <input
              value={valuesText}
              onChange={(e) => setValuesText(e.target.value)}
              placeholder="Ej: Ética, Empatía, Confianza, Excelencia, Respeto"
              className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
            />
          </div>

          <div className="border-t border-[#e5dce9] pt-4">
            <h3 className="text-sm font-bold text-[#412a56]">Números de contacto (1 Convencional y hasta 2 WhatsApp)</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Teléfono convencional</label>
                <input value={draft.contactPhone} onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })} placeholder="Ej: 05 600 0040" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Correo electrónico</label>
                <input value={draft.contactEmail} onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })} placeholder="vesodermatologia@gmail.com" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">WhatsApp principal (con código país)</label>
                <input value={draft.contactWhatsapp} onChange={(e) => setDraft({ ...draft, contactWhatsapp: e.target.value })} placeholder="Ej: 593996325798" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">WhatsApp 2 (opcional, con código país)</label>
                <input value={draft.contactWhatsapp2 || ''} onChange={(e) => setDraft({ ...draft, contactWhatsapp2: e.target.value })} placeholder="Dejar vacío si no aplica" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-[#412a56]">Dirección</label>
                <input value={draft.contactAddress} onChange={(e) => setDraft({ ...draft, contactAddress: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
            </div>
          </div>

          <button type="button" disabled={saving} onClick={() => saveConfig()} className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer">
            <Save className="h-4 w-4 text-[#e290a5]" />
            Guardar Quiénes somos y Contacto
          </button>
        </div>
      )}

      {section === 'pagos' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#1d1822]/75">Solo informativo: aquí se configuran las cuentas y QR para copiar.</p>
            <button
              type="button"
              onClick={handleAddPaymentAccount}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#e290a5] px-3.5 text-xs font-bold text-[#412a56] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Agregar cuenta
            </button>
          </div>
          <textarea rows={2} value={draft.paymentIntro} onChange={(e) => setDraft({ ...draft, paymentIntro: e.target.value })} className="w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
          {draft.paymentAccounts.length === 0 ? (
            <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-xs text-[#1d1822]/65">
              Aún no hay cuentas bancarias registradas. Pulsa “Agregar cuenta” para añadir una.
            </p>
          ) : (
            draft.paymentAccounts.map((acc, idx) => (
              <div key={acc.id} className="grid gap-2 rounded-2xl bg-[#f6f3f8] p-4 sm:grid-cols-2">
                <input value={acc.bankName} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, bankName: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="Banco" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
                <input value={acc.accountType} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, accountType: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="Tipo de cuenta" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
                <input value={acc.accountNumber} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, accountNumber: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="Número de cuenta" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
                <input value={acc.holderName} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, holderName: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="Titular" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
                <input value={acc.holderId} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, holderId: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="RUC / Cédula" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
                <input value={acc.paymentLink || ''} onChange={(e) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, paymentLink: e.target.value }; setDraft({ ...draft, paymentAccounts: next }); }} placeholder="Link de pago (opcional)" className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm sm:col-span-2" />
                <div className="flex gap-2">
                  <label className="flex-1 inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-white px-3 text-xs font-semibold text-[#412a56]">
                    <Upload className="h-3.5 w-3.5 text-[#e290a5]" />
                    {acc.qrImageUrl ? 'Cambiar QR' : 'Subir QR'}
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => handleImageUpload(e.target.files?.[0], 'qr', (url) => { const next = [...draft.paymentAccounts]; next[idx] = { ...acc, qrImageUrl: url }; setDraft({ ...draft, paymentAccounts: next }); })} />
                  </label>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, paymentAccounts: draft.paymentAccounts.filter((item) => item.id !== acc.id) })}
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#412a56]"
                    aria-label="Eliminar cuenta"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
          <button type="button" disabled={saving} onClick={() => saveConfig()} className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer">
            <Save className="h-4 w-4 text-[#e290a5]" />
            Guardar datos de pago
          </button>

          {/* Bancos para solicitudes y recargas de Gift Card */}
          <div className="space-y-3 border-t border-[#e5dce9] pt-4">
            <div>
              <h4 className="text-sm font-bold text-[#412a56]">Bancos disponibles (solicitud y recarga de Gift Card)</h4>
              <p className="text-xs text-[#1d1822]/70">
                Cada banco en su propio recuadro: edita su nombre directamente, guárdalo, elimínalo o agrega uno nuevo.
              </p>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(draft.banks || []).map((bank, idx) => {
                const value = bankDrafts[idx] ?? bank;
                const isDirty = value.trim() !== bank.trim();
                return (
                  <div
                    key={`${idx}-${bank}`}
                    className="flex items-center gap-2 rounded-2xl border border-[#e5dce9] bg-[#fff0f3]/60 p-2.5"
                  >
                    <input
                      value={value}
                      onChange={(e) => setBankDrafts((prev) => ({ ...prev, [idx]: e.target.value }))}
                      placeholder="Nombre del banco"
                      aria-label={`Banco ${idx + 1}`}
                      className="min-w-0 flex-1 min-h-[38px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm font-semibold text-[#412a56] focus:border-[#412a56] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!isDirty || !value.trim()}
                      onClick={async () => {
                        const clean = value.trim();
                        if (!clean) return;
                        const next = [...(draft.banks || [])];
                        next[idx] = clean;
                        setDraft({ ...draft, banks: next });
                        setBankDrafts((prev) => {
                          const copy = { ...prev };
                          delete copy[idx];
                          return copy;
                        });
                        await saveConfig({ ...draft, banks: next });
                      }}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                        isDirty && value.trim()
                          ? 'bg-[#412a56] text-[#ffb5c0]'
                          : 'border border-[#e5dce9] bg-white text-[#412a56]/35 disabled:cursor-not-allowed'
                      }`}
                      aria-label={`Guardar ${bank}`}
                      title="Guardar cambios"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = (draft.banks || []).filter((_, i) => i !== idx);
                        setDraft({ ...draft, banks: next });
                        setBankDrafts({});
                        await saveConfig({ ...draft, banks: next });
                      }}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
                      aria-label={`Eliminar ${bank}`}
                      title="Eliminar banco"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}

              {/* Recuadro para agregar nuevo banco */}
              <div className="flex items-center gap-2 rounded-2xl border border-dashed border-[#e290a5] bg-white p-2.5">
                <input
                  value={newBankName}
                  onChange={(e) => setNewBankName(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = newBankName.trim();
                      if (!clean) return;
                      const current = draft.banks || [];
                      if (current.some((b) => b.toUpperCase() === clean.toUpperCase())) {
                        setFeedback('Ese banco ya está registrado.');
                        return;
                      }
                      const nextBanks = [...current, clean];
                      setDraft({ ...draft, banks: nextBanks });
                      setNewBankName('');
                      await saveConfig({ ...draft, banks: nextBanks });
                    }
                  }}
                  placeholder="Agregar banco…"
                  aria-label="Nuevo banco"
                  className="min-w-0 flex-1 min-h-[38px] rounded-xl border border-[#e5dce9] bg-[#fff0f3]/40 px-3 text-sm text-[#412a56] focus:border-[#412a56] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const clean = newBankName.trim();
                    if (!clean) return;
                    const current = draft.banks || [];
                    if (current.some((b) => b.toUpperCase() === clean.toUpperCase())) {
                      setFeedback('Ese banco ya está registrado.');
                      return;
                    }
                    const nextBanks = [...current, clean];
                    setDraft({ ...draft, banks: nextBanks });
                    setNewBankName('');
                    await saveConfig({ ...draft, banks: nextBanks });
                  }}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Agregar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'especialidades' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="grid gap-2 sm:grid-cols-4">
            <input value={newSpecName} onChange={(e) => setNewSpecName(e.target.value)} placeholder="Nueva especialidad" className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            <input value={newSpecDoc} onChange={(e) => setNewSpecDoc(e.target.value)} placeholder="Doctor(a) (opcional)" className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            <input value={newSpecWa} onChange={(e) => setNewSpecWa(e.target.value)} placeholder="WhatsApp Dr. (opcional)" className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            <button type="button" onClick={handleAddSpecialty} className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer">
              <Plus className="h-4 w-4 text-[#e290a5]" /> Agregar
            </button>
          </div>
          <div className="divide-y divide-[#e5dce9]">
            {specialties.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-bold text-[#412a56]">{s.name}</p>
                  <p className="text-xs text-[#1d1822]/70">{doctorNamesLabel(s)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSpec({ ...s, doctors: specialtyDoctors(s) })}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#f6f3f8] cursor-pointer"
                    aria-label={`Editar ${s.name}`}
                    title="Editar especialidad"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpecToDelete(s)}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fdf4f6] cursor-pointer"
                    aria-label={`Eliminar ${s.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {specToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="spec-delete-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSpecToDelete(null);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in">
            <h4 id="spec-delete-title" className="text-base font-bold text-[#412a56]">¿Eliminar esta especialidad?</h4>
            <p className="text-xs leading-relaxed text-[#1d1822]/80">
              Vas a borrar <span className="font-bold text-[#412a56]">{specToDelete.name}</span> de la base de datos de VESO Integral.
              Desaparece del catálogo y de la app para todos. Esta acción no se puede deshacer.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                autoFocus
                disabled={saving}
                onClick={() => setSpecToDelete(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#e5dce9] bg-white text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteSpecialty}
                className="flex-1 min-h-[42px] rounded-xl bg-[#b3123a] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Eliminando…' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {section === 'servicios' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="grid gap-3 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3] p-4 sm:grid-cols-5 items-end">
            <div>
              <label className="text-[11px] font-bold text-[#412a56]">Especialidad</label>
              <select
                value={newSrvSpecId || specialties[0]?.id || ''}
                onChange={(e) => setNewSrvSpecId(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-2.5 text-xs font-semibold text-[#412a56]"
              >
                <option value="">Sin asignar</option>
                {specialties.map((sp) => (
                  <option key={sp.id} value={sp.id}>{sp.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#412a56]">Nombre del servicio</label>
              <input value={newSrvName} onChange={(e) => setNewSrvName(e.target.value)} placeholder="Ej: Limpieza facial" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#412a56]">Precio USD</label>
              <input type="number" min={0} step="0.01" value={newSrvPrice} onChange={(e) => setNewSrvPrice(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#412a56]">Puntos</label>
              <input type="number" min={0} value={newSrvPts} onChange={(e) => setNewSrvPts(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
            </div>
            <button type="button" onClick={handleAddService} className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer">
              <Plus className="h-4 w-4 text-[#ffb5c0]" /> Agregar
            </button>
          </div>
          <div className="divide-y divide-[#e5dce9]">
            {services.map((s) => {
              const specName = specialties.find((sp) => sp.id === s.specialtyId)?.name || 'Sin especialidad';
              return (
                <div key={s.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-bold text-[#412a56]">{s.name}</p>
                    <p className="flex items-center gap-1 text-xs text-[#1d1822]/70 tabular-nums">
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[#e290a5]">
                        {specialtyIcon(specName, 'h-3.5 w-3.5')}
                      </span>
                      {specName} · ${s.price.toFixed(2)} · +{s.pointsAwarded} pts · {s.durationMinutes} min / aprox
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openServiceEdit(s)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#ffb5c0] bg-[#fff0f3] text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
                      aria-label={`Editar ${s.name}`}
                      title="Editar servicio"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/services/${s.id}`, { method: 'DELETE' });
                        refreshCatalog();
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fdf4f6] cursor-pointer"
                      aria-label={`Eliminar ${s.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {section === 'combos' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="space-y-3 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3] p-4">
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#412a56]">Crear nuevo paquete</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Nombre del paquete *</label>
                <input value={newComboTitle} onChange={(e) => setNewComboTitle(e.target.value)} placeholder="Ej: Paquete Luminosidad" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Descripción</label>
                <input value={newComboDesc} onChange={(e) => setNewComboDesc(e.target.value)} placeholder="Qué incluye el paquete" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Precio normal (Antes $)</label>
                <input type="number" min={0} step="0.01" value={newComboOrig} onChange={(e) => setNewComboOrig(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Precio promocional (Promo $)</label>
                <input type="number" min={0} step="0.01" value={newComboPromo} onChange={(e) => setNewComboPromo(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Puntos que otorga</label>
                <input type="number" min={0} value={newComboPts} onChange={(e) => setNewComboPts(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-4 items-end">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Válido desde</label>
                <input type="date" value={newComboFrom} onChange={(e) => setNewComboFrom(e.target.value)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Válido hasta</label>
                <input type="date" disabled={newComboIndef} value={newComboIndef ? '' : newComboUntil} onChange={(e) => setNewComboUntil(e.target.value)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm disabled:opacity-50" />
              </div>
              <label className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[#ffb5c0] bg-white px-3 text-xs font-bold text-[#412a56]">
                <input type="checkbox" checked={newComboIndef} onChange={(e) => setNewComboIndef(e.target.checked)} className="h-4 w-4 accent-[#412a56]" />
                Indefinido
              </label>
              <button type="button" onClick={handleAddCombo} className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer">
                <Plus className="h-4 w-4 text-[#ffb5c0]" /> Crear paquete
              </button>
            </div>
          </div>

          {combos.length === 0 ? (
            <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-xs text-[#1d1822]/65">
              Sin paquetes creados aún.
            </p>
          ) : (
            <div className="divide-y divide-[#e5dce9]">
              {combos.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-bold text-[#412a56]">{c.title}</p>
                    <p className="text-xs text-[#1d1822]/70 tabular-nums">
                      Antes ${c.originalPrice} · Promo ${c.promoPrice} · +{c.pointsAwarded} pts
                      {c.isIndefinite
                        ? ' · Vigencia: Indefinido'
                        : c.validFrom || c.validUntil
                        ? ` · Vigencia: ${c.validFrom || '—'} a ${c.validUntil || '—'}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingCombo({ ...c, validFrom: c.validFrom || '', isIndefinite: Boolean(c.isIndefinite) })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#ffb5c0] bg-[#fff0f3] text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
                      aria-label={`Editar ${c.title}`}
                      title="Editar paquete"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/combos/${c.id}`, { method: 'DELETE' });
                        refreshCatalog();
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fdf4f6] cursor-pointer"
                      aria-label={`Eliminar ${c.title}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'colaboradores' && (
        <div className="space-y-4 rounded-3xl border border-[#e5dce9] bg-white p-5">
          <div className="space-y-3 rounded-2xl border border-[#ffb5c0]/70 bg-[#fff0f3] p-4">
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#412a56]">Registrar nuevo colaborador</h4>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Nombre del negocio *</label>
                <input value={newColName} onChange={(e) => setNewColName(e.target.value)} placeholder="Ej: Óptica Central" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Nombre del dueño</label>
                <input value={newColOwner} onChange={(e) => setNewColOwner(e.target.value)} placeholder="Propietario / contacto" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Categoría</label>
                <input value={newColCat} onChange={(e) => setNewColCat(e.target.value)} placeholder="Ej: Cafetería, Spa, Gimnasio" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Beneficios VIP (separados por coma)</label>
                <textarea
                  rows={3}
                  value={newColBenefit}
                  onChange={(e) => setNewColBenefit(e.target.value)}
                  placeholder="Ej: 15% de descuento, Bebida gratis"
                  className="mt-1 w-full rounded-xl border border-[#e5dce9] bg-white px-3 py-2 text-sm"
                />
                <p className="mt-1 text-[10px] text-[#412a56]/70">Si hay más de un beneficio, sepáralos con coma (,).</p>
              </div>
              <div className="flex flex-col justify-between rounded-2xl border border-dashed border-[#ffb5c0] bg-white p-3">
                <div className="flex items-center gap-2.5">
                  {newColLogoUrl ? (
                    <img src={newColLogoUrl} alt="Logo" className="h-12 w-12 shrink-0 rounded-xl border border-[#e5dce9] object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#fff0f3] text-[#412a56]">
                      <Upload className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0 text-[11px] text-[#412a56]">
                    <p className="font-bold">Subir logo (solo Google Drive)</p>
                    <p className="text-[#1d1822]/65">{newColLogoDims || 'Ancho: 512 px · Alto: 512 px (celular)'}</p>
                  </div>
                </div>
                <label className="mt-2 inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#412a56] px-3 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  {newColLogoUrl ? 'Cambiar logo en Drive' : 'Subir logo en Drive'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleCollaboratorLogoDriveUpload(
                        f,
                        newColName,
                        (url, dims) => {
                          setNewColLogoUrl(url);
                          setNewColLogoDims(dims);
                        },
                        'newColLogo'
                      );
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 items-end">
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Puntos por defecto</label>
                <input type="number" min={0} value={newColPts} onChange={(e) => setNewColPts(Number(e.target.value) || 0)} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#412a56]">Clave de beneficio</label>
                <input value={newColAccessCode} onChange={(e) => setNewColAccessCode(e.target.value)} placeholder="Código opcional" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm" />
              </div>
              <button type="button" onClick={handleAddCollaborator} className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer">
                <Plus className="h-4 w-4 text-[#ffb5c0]" /> Agregar colaborador
              </button>
            </div>
          </div>

          {collaborators.length === 0 ? (
            <p className="rounded-2xl bg-[#f6f3f8] p-4 text-center text-xs text-[#1d1822]/65">
              Sin colaboradores registrados aún.
            </p>
          ) : (
            <div className="divide-y divide-[#e5dce9]">
              {collaborators.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    {c.logoUrl ? (
                      <img src={c.logoUrl} alt={c.name} className="h-11 w-11 shrink-0 rounded-xl border border-[#ffb5c0] object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#fff0f3] text-xs font-bold text-[#412a56]">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-[#412a56]">{c.name}</p>
                      <p className="text-xs text-[#1d1822]/70">
                        {c.category}
                        {c.ownerName ? ` · Dueño: ${c.ownerName}` : ''} · +{c.defaultPoints} pts
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56]">
                      <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                      Logo Drive
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleCollaboratorLogoDriveUpload(
                            f,
                            c.name,
                            async (url) => {
                              await apiRequest(`/api/collaborators/${c.id}`, { method: 'PUT', body: JSON.stringify({ logoUrl: url }) });
                              refreshCatalog();
                            },
                            `col_${c.id}`
                          );
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => openCollaboratorEdit(c)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#ffb5c0] bg-[#fff0f3] text-[#412a56] hover:bg-[#ffb5c0]/40 cursor-pointer"
                      aria-label={`Editar ${c.name}`}
                      title="Editar colaborador"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`${window.location.origin}/escaner?aliado=${c.id}`);
                        setFeedback(`Link del escáner de ${c.name} copiado.`);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Link escáner
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/collaborators/${c.id}`, { method: 'DELETE' });
                        refreshCatalog();
                        setFeedback(`Colaborador ${c.name} eliminado.`);
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] hover:bg-[#fdf4f6] cursor-pointer"
                      aria-label={`Eliminar ${c.name}`}
                      title="Eliminar colaborador"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'drive' && (
        <div className="space-y-5 rounded-3xl border border-[#e5dce9] bg-white p-5">
          {/* Estado de vinculación por URL */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#412a56] p-4 text-white">
            <div className="flex items-center gap-3">
              <Cloud className="h-8 w-8 shrink-0 text-[#e290a5]" />
              <div>
                <h3 className="text-base font-bold">Google Drive en tiempo real (por URL)</h3>
                <p className="text-xs text-white/80">
                  {draft.driveScriptUrl
                    ? `${
                        draft.driveRootFolderId ? 'Vinculado' : 'URL guardada, sin verificar'
                      } · Cuenta: ${draft.driveOwnerEmail || 'vesodermat.app@gmail.com'}`
                    : `Pendiente de vincular · Cuenta: ${draft.driveOwnerEmail || 'vesodermat.app@gmail.com'}`}
                </p>
                {draft.driveLastSyncAt && (
                  <p className="mt-0.5 text-[11px] text-[#e290a5]">
                    Última sincronización: {new Date(draft.driveLastSyncAt).toLocaleString('es-EC')}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyAppsScript}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-xs font-semibold text-white cursor-pointer hover:bg-white/25"
              >
                {scriptCopied ? <Check className="h-3.5 w-3.5 text-[#e290a5]" /> : <Copy className="h-3.5 w-3.5 text-[#e290a5]" />}
                {scriptCopied ? 'Código copiado' : 'Copiar código Script'}
              </button>
              <button
                type="button"
                onClick={() => setShowScriptGuide((v) => !v)}
                className="min-h-[40px] rounded-xl bg-[#e290a5] px-3.5 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                {showScriptGuide ? 'Ocultar pasos' : 'Ver pasos'}
              </button>
            </div>
          </div>

          {driveFeedback && (
            <div
              className={`flex items-start gap-2 rounded-2xl border px-4 py-2.5 text-xs font-semibold ${
                driveFeedback.kind === 'error'
                  ? 'border-[#d9534f] bg-[#fdeceb] text-[#8a2b26]'
                  : 'border-[#8bbf9f] bg-[#eef7f1] text-[#235b3a]'
              }`}
            >
              {driveFeedback.kind === 'error' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{driveFeedback.text}</span>
            </div>
          )}

          {draft.driveLastSyncError && (
            <div className="rounded-2xl border border-[#e290a5] bg-[#fdf4f6] px-4 py-2.5 text-xs font-semibold text-[#412a56]">
              Último aviso de sincronización: {draft.driveLastSyncError}
            </div>
          )}

          {showScriptGuide && (
            <div className="rounded-2xl border border-[#e5dce9] bg-[#fdf4f6] p-4 text-xs text-[#1d1822]/85 space-y-1.5">
              <p className="font-bold text-[#412a56]">Cómo obtener tu URL de Google Drive (una sola vez):</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Abre <strong>script.google.com</strong> con la cuenta <strong>{draft.driveOwnerEmail || 'vesodermat.app@gmail.com'}</strong> y pulsa <strong>Nuevo proyecto</strong>.</li>
                <li>Borra el contenido y pega el código que copiaste con el botón <strong>Copiar código Script</strong>.</li>
                <li>Pulsa <strong>Implementar → Nueva implementación</strong>.</li>
                <li>En el engrane elige <strong>Aplicación web</strong> · Ejecutar como: <strong>Yo</strong> · Quién tiene acceso: <strong>Cualquier usuario</strong>.</li>
                <li>Autoriza los permisos, copia el enlace que termina en <strong>/exec</strong> y pégalo abajo.</li>
              </ol>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Correo Gmail del Drive exclusivo</label>
              <input
                type="email"
                value={draft.driveOwnerEmail || ''}
                onChange={(e) => setDraft({ ...draft, driveOwnerEmail: e.target.value })}
                placeholder="vesodermat.app@gmail.com"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">URL de Google Apps Script (/exec)</label>
              <input
                type="url"
                value={draft.driveScriptUrl || ''}
                onChange={(e) => setDraft({ ...draft, driveScriptUrl: e.target.value })}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleConnectDriveUrl}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              <FolderOpen className="h-4 w-4 text-[#e290a5]" />
              {saving ? 'Vinculando…' : 'Vincular y crear carpetas'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveDriveUrl}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#412a56] bg-white px-4 text-xs font-semibold text-[#412a56] cursor-pointer disabled:opacity-60"
            >
              <Save className="h-4 w-4 text-[#e290a5]" />
              {saving ? 'Guardando…' : 'Guardar URL'}
            </button>
            <button
              type="button"
              disabled={saving || !draft.driveScriptUrl}
              onClick={handlePullDriveFiles}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-4 text-xs font-bold text-[#412a56] cursor-pointer disabled:opacity-50"
            >
              <Cloud className="h-4 w-4" />
              Traer archivos de Drive
            </button>
            <button
              type="button"
              disabled={saving || !draft.driveScriptUrl}
              onClick={handleSyncDriveNow}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#e5dce9] bg-white px-4 text-xs font-semibold text-[#412a56] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4 text-[#e290a5]" />
              Sincronizar todo ahora
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setShowResetDriveConfirm(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#e290a5] bg-[#fff0f3] px-4 text-xs font-semibold text-[#412a56] cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Desvincular y limpiar enlaces
            </button>
          </div>

          {/* Mapa de carpetas y enlaces directos */}
          <div className="space-y-2 border-t border-[#e5dce9] pt-4">
            <h4 className="text-sm font-bold text-[#412a56]">Estructura automática en VESO INTEGRAL</h4>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {[
                { key: 'usuarios', label: 'USUARIOS / Registro_Pacientes_VESO', url: draft.driveFolderUrls?.pacientesSheet || draft.driveFolderUrls?.usuarios },
                { key: 'pacientesFotos', label: 'USUARIOS / PACIENTES (Fotos perfil)', url: draft.driveFolderUrls?.pacientesFotos },
                { key: 'seguimiento', label: 'SEGUIMIENTO / Tratamientos (Sheet)', url: draft.driveFolderUrls?.seguimientoSheet || draft.driveFolderUrls?.seguimiento },
                { key: 'giftCard', label: 'TARJETAS / GIFT CARD (Única)', url: draft.driveFolderUrls?.giftCard },
                { key: 'presentacion', label: 'TARJETAS / PRESENTACION (Doctores)', url: draft.driveFolderUrls?.presentacion },
                { key: 'colaboradores', label: 'COLABORADORES (Logos)', url: draft.driveFolderUrls?.colaboradores },
                { key: 'mmFotos', label: 'MULTIMEDIA / FOTOS', url: draft.driveFolderUrls?.mmFotos },
                { key: 'mmVideos', label: 'MULTIMEDIA / VIDEOS', url: draft.driveFolderUrls?.mmVideos },
                { key: 'mmEnlaces', label: 'MULTIMEDIA / ENLACES', url: draft.driveFolderUrls?.enlacesSheet || draft.driveFolderUrls?.mmEnlaces },
                { key: 'mmDocumentos', label: 'MULTIMEDIA / DOCUMENTOS', url: draft.driveFolderUrls?.mmDocumentos },
              ].map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-2 rounded-xl bg-[#f6f3f8] px-3 py-2.5">
                  <span className="font-semibold text-[#412a56] truncate">{f.label}</span>
                  {f.url ? (
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-[#412a56] underline"
                    >
                      Abrir <ExternalLink className="h-3 w-3 text-[#e290a5]" />
                    </a>
                  ) : (
                    <span className="shrink-0 text-[10px] text-[#1d1822]/50">Pendiente</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Imagen única de Gift Card (TARJETAS / GIFT CARD) */}
          <div className="space-y-3 border-t border-[#e5dce9] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-[#412a56]">Imagen única de Gift Card VESO</h4>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#1d1822]/50">1150 x 435 px · 2.6:1</p>
                <p className="text-xs text-[#1d1822]/70">
                  Se aplica a todas las Gift Cards de la app y se guarda automáticamente en <strong>TARJETAS / GIFT CARD</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#412a56] px-3.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5 text-[#e290a5]" />
                  {draft.giftCardImageUrl ? 'Cambiar imagen' : 'Subir Gift Card'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) =>
                      handleImageUpload(
                        e.target.files?.[0],
                        'giftcard',
                        (url) => saveConfig({ giftCardImageUrl: url }),
                        'Gift_Card_VESO',
                        'giftcard'
                      )
                    }
                  />
                </label>
                {draft.giftCardImageUrl && (
                  <button
                    type="button"
                    onClick={() => saveConfig({ giftCardImageUrl: '' })}
                    className="min-h-[40px] rounded-xl border border-[#e5dce9] px-3 text-xs font-semibold text-[#412a56] cursor-pointer"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
            {draft.giftCardImageUrl && (
              <img
                src={draft.giftCardImageUrl}
                alt="Diseño único Gift Card VESO"
                className="h-32 w-56 rounded-2xl border border-[#e5dce9] object-cover"
              />
            )}
          </div>

          {/* Punto 42: disenos de las tarjetas y de los planes. Cada uno se sube aqui y se
              usa como fondo del componente que corresponde; si esta vacio se ve el diseno actual. */}
          <div className="space-y-3 border-t border-[#e5dce9] pt-4">
            <div>
              <h4 className="text-sm font-bold text-[#412a56]">Disenos de tarjetas y planes</h4>
              <p className="text-xs text-[#1d1822]/70">
                VESO Wallet, tarjeta de presentacion de especialidad y los planes Essential, Gold y Black. Si un diseno
                esta vacio, se sigue viendo el que trae la app.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                { key: 'walletCardImageUrl', label: 'VESO Wallet', file: 'VESO_Wallet', size: '1150 x 435 px · 2.6:1' },
                { key: 'specialtyCardImageUrl', label: 'Presentacion de especialidad', file: 'Tarjeta_Especialidad', size: '1000 x 560 px · 16:9' },
                { key: 'planEssentialImageUrl', label: 'Plan Essential', file: 'Plan_Essential', size: '620 x 195 px · 3.2:1' },
                { key: 'planGoldImageUrl', label: 'Plan Gold', file: 'Plan_Gold', size: '620 x 195 px · 3.2:1' },
                { key: 'planBlackImageUrl', label: 'Plan Black', file: 'Plan_Black', size: '620 x 195 px · 3.2:1' },
              ] as Array<{ key: 'walletCardImageUrl' | 'specialtyCardImageUrl' | 'planEssentialImageUrl' | 'planGoldImageUrl' | 'planBlackImageUrl'; label: string; file: string; size: string }>).map((slot) => {
                const current = String(draft[slot.key] || '');
                return (
                  <div key={slot.key} className="rounded-2xl border border-[#e5dce9] bg-[#f6f3f8] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#1d1822]/50">{slot.size}</p>
                    <p className="text-xs font-bold text-[#412a56]">{slot.label}</p>
                    {current ? (
                      <img
                        src={current}
                        alt={slot.label}
                        className="mt-2 h-24 w-full rounded-xl border border-[#e5dce9] object-cover"
                      />
                    ) : (
                      <div className="mt-2 flex h-24 w-full items-center justify-center rounded-xl border border-dashed border-[#cbbfd4] text-[11px] text-[#1d1822]/50">
                        Sin diseno
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-1.5">
                      <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-xl bg-[#412a56] px-2.5 text-[11px] font-semibold text-white">
                        <Upload className="h-3 w-3 text-[#e290a5]" />
                        {current ? 'Cambiar' : 'Subir'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) =>
                            handleImageUpload(
                              e.target.files?.[0],
                              'giftcard',
                              (url) => saveConfig({ [slot.key]: url } as Partial<typeof draft>),
                              slot.file,
                              'giftcard'
                            )
                          }
                        />
                      </label>
                      {current && (
                        <button
                          type="button"
                          onClick={() => saveConfig({ [slot.key]: '' } as Partial<typeof draft>)}
                          className="min-h-[34px] rounded-xl border border-[#e5dce9] px-2.5 text-[11px] font-semibold text-[#412a56] cursor-pointer"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Biblioteca MULTIMEDIA (FOTOS, VIDEOS, DOCUMENTOS, ENLACES) */}
          <div className="space-y-4 border-t border-[#e5dce9] pt-4">
            <h4 className="text-sm font-bold text-[#412a56]">Subir a carpeta MULTIMEDIA en Drive</h4>

            <div className="grid gap-2 sm:grid-cols-4">
              <select
                value={mmCategory}
                onChange={(e) => setMmCategory(e.target.value as 'foto' | 'video' | 'documento')}
                className="min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-xs font-semibold text-[#412a56]"
              >
                <option value="foto">Fotos (MULTIMEDIA/FOTOS)</option>
                <option value="video">Videos (MULTIMEDIA/VIDEOS)</option>
                <option value="documento">Documentos (MULTIMEDIA/DOCUMENTOS)</option>
              </select>
              <input
                value={mmTitle}
                onChange={(e) => setMmTitle(e.target.value)}
                placeholder="Título descriptivo"
                className="sm:col-span-2 min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
              <label className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5 text-[#e290a5]" />
                Subir archivo
                <input
                  type="file"
                  accept={mmCategory === 'foto' ? 'image/*' : mmCategory === 'video' ? 'video/*' : '*/*'}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    handleUploadMultimedia(f);
                  }}
                />
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={driveLinkTitle}
                onChange={(e) => setDriveLinkTitle(e.target.value)}
                placeholder="Título del enlace"
                className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
              <input
                value={driveLinkUrl}
                onChange={(e) => setDriveLinkUrl(e.target.value)}
                placeholder="https://..."
                className="min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (!driveLinkTitle.trim() || !driveLinkUrl.trim()) return;
                  try {
                    const res = await apiRequest<{ syncedToDrive?: boolean }>('/api/drive-items', {
                      method: 'POST',
                      body: JSON.stringify({ category: 'enlace', title: driveLinkTitle, url: driveLinkUrl }),
                    });
                    setDriveLinkTitle('');
                    setDriveLinkUrl('');
                    await refreshDriveItems();
                    setFeedback(
                      res.syncedToDrive
                        ? 'Enlace guardado en MULTIMEDIA/ENLACES en Google Drive.'
                        : 'Enlace guardado en la app (vincula Drive para enviarlo también allí).'
                    );
                  } catch (err) {
                    setFeedback(err instanceof Error ? err.message : 'Enlace inválido.');
                  }
                }}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#e290a5] px-4 text-xs font-bold text-[#412a56] cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                Guardar en ENLACES
              </button>
            </div>

            {driveItems.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'todos', label: `Todos (${driveItems.length})` },
                      { id: 'foto', label: 'Fotos' },
                      { id: 'video', label: 'Videos' },
                      { id: 'documento', label: 'Documentos' },
                      { id: 'enlace', label: 'Enlaces' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDriveFilter(f.id)}
                      className={`min-h-[34px] rounded-xl px-3 text-[11px] font-semibold cursor-pointer ${
                        driveFilter === f.id
                          ? 'bg-[#412a56] text-white'
                          : 'border border-[#e5dce9] bg-[#f6f3f8] text-[#412a56]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {driveItems
                    .filter((it) =>
                      driveFilter === 'todos'
                        ? true
                        : driveFilter === 'foto'
                          ? it.category === 'foto' || it.category === 'imagen' || it.category === 'tarjeta' || it.category === 'giftcard'
                          : it.category === driveFilter
                    )
                    .map((it) => {
                      const isPhoto =
                        it.category === 'foto' ||
                        it.category === 'imagen' ||
                        it.category === 'tarjeta' ||
                        it.category === 'giftcard';
                      return (
                        <div
                          key={it.id}
                          className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#e5dce9] bg-[#f6f3f8]/50 p-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isPhoto && it.url ? (
                              <img
                                src={it.url}
                                alt={it.title}
                                className="h-12 w-12 shrink-0 rounded-xl border border-[#e5dce9] bg-white object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white border border-[#e5dce9]">
                                {it.category === 'video' ? (
                                  <Film className="h-5 w-5 text-[#e290a5]" />
                                ) : it.category === 'documento' ? (
                                  <FileText className="h-5 w-5 text-[#e290a5]" />
                                ) : (
                                  <Link2 className="h-5 w-5 text-[#e290a5]" />
                                )}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-bold text-[#412a56]">{it.title}</p>
                              <p className="truncate text-[11px] text-[#1d1822]/60">
                                {it.subfolder || `MULTIMEDIA/${it.category.toUpperCase()}`} · {it.uploadedByName}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={it.driveUrl || it.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#e5dce9] bg-white px-2.5 text-[11px] font-semibold text-[#412a56]"
                            >
                              Abrir <ExternalLink className="h-3 w-3 text-[#e290a5]" />
                            </a>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/drive-items/${it.id}`, { method: 'DELETE' });
                                await refreshDriveItems();
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#e5dce9] bg-white text-[#412a56] cursor-pointer"
                              aria-label="Eliminar"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {draft.driveScriptUrl && driveItems.length === 0 && (
              <p className="rounded-2xl bg-[#f6f3f8] px-4 py-3 text-xs text-[#412a56]/80">
                Aún no hay archivos visibles aquí. Sube algo desde esta pantalla o directamente en tu Google Drive y pulsa <strong>“Traer archivos de Drive”</strong>.
              </p>
            )}
          </div>

          {showResetDriveConfirm && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/65 p-4"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-[#1d1822] shadow-2xl veso-fade-in">
                <h4 className="text-base font-bold text-[#412a56]">¿Desvincular y limpiar enlaces?</h4>
                <p className="text-xs leading-relaxed text-[#1d1822]/80">
                  Esto borrará la URL antigua de Google Apps Script, todos los enlaces viejos de carpetas y la lista temporal en la app para que puedas volver a vincular tu Drive desde cero. Tus archivos dentro de Google Drive no se eliminan.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowResetDriveConfirm(false)}
                    className="flex-1 min-h-[42px] rounded-xl border border-[#e5dce9] bg-white text-xs font-semibold text-[#412a56] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleResetDrive}
                    className="flex-1 min-h-[42px] rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Limpiando…' : 'Confirmar limpieza'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal edición Especialidad */}
      {editingSpec && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveSpecialtyEdit} className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar especialidad</h3>
              <button type="button" onClick={() => setEditingSpec(null)} className="text-[#412a56]" aria-label="Cerrar"><X className="h-5 w-5" /></button>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Especialidad (bloqueada)</label>
              <input
                readOnly
                value={editingSpec.name}
                className="mt-1 w-full min-h-[42px] cursor-not-allowed rounded-xl border border-[#ffb5c0] bg-[#fff0f3] px-3 text-sm font-bold text-[#412a56]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Descripción</label>
              <textarea rows={2} value={editingSpec.description} onChange={(e) => setEditingSpec({ ...editingSpec, description: e.target.value })} className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
            </div>
            <div className="space-y-2 rounded-2xl border border-[#e5dce9] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#412a56]">Doctores (hasta {MAX_SPECIALTY_DOCTORS})</span>
                <button
                  type="button"
                  disabled={(editingSpec.doctors || []).length >= MAX_SPECIALTY_DOCTORS}
                  onClick={() =>
                    setEditingSpec((prev) =>
                      prev
                        ? {
                            ...prev,
                            doctors: [
                              ...(prev.doctors || []),
                              { id: `doc_${Date.now()}`, name: '', title: '', whatsapp: '' },
                            ],
                          }
                        : prev
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#fff0f3] px-2.5 py-1 text-[11px] font-semibold text-[#412a56] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 text-[#e290a5]" /> Agregar doctor
                </button>
              </div>
              {(editingSpec.doctors || []).length === 0 && (
                <p className="text-[11px] text-[#1d1822]/60">Todavía no hay doctores en esta especialidad.</p>
              )}
              {(editingSpec.doctors || []).map((doc, index) => (
                <div key={doc.id || index} className="grid grid-cols-[1fr_auto] items-start gap-2 rounded-xl bg-[#f6f3f8] p-2">
                  <div className="space-y-2">
                    <input
                      value={doc.name}
                      onChange={(e) =>
                        setEditingSpec((prev) =>
                          prev
                            ? { ...prev, doctors: (prev.doctors || []).map((d, i) => (i === index ? { ...d, name: e.target.value } : d)) }
                            : prev
                        )
                      }
                      placeholder={index === 0 ? 'Doctor(a) principal' : 'Doctor(a)'}
                      className="w-full min-h-[40px] rounded-lg border border-[#e5dce9] bg-white px-3 text-sm"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={doc.title}
                        onChange={(e) =>
                          setEditingSpec((prev) =>
                            prev
                              ? { ...prev, doctors: (prev.doctors || []).map((d, i) => (i === index ? { ...d, title: e.target.value } : d)) }
                              : prev
                          )
                        }
                        placeholder="Cargo / Título"
                        className="w-full min-h-[40px] rounded-lg border border-[#e5dce9] bg-white px-3 text-sm"
                      />
                      <input
                        value={doc.whatsapp}
                        onChange={(e) =>
                          setEditingSpec((prev) =>
                            prev
                              ? { ...prev, doctors: (prev.doctors || []).map((d, i) => (i === index ? { ...d, whatsapp: e.target.value } : d)) }
                              : prev
                          )
                        }
                        placeholder="59399..."
                        className="w-full min-h-[40px] rounded-lg border border-[#e5dce9] bg-white px-3 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingSpec((prev) =>
                        prev ? { ...prev, doctors: (prev.doctors || []).filter((_, i) => i !== index) } : prev
                      )
                    }
                    aria-label="Quitar doctor"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5dce9] bg-white text-[#8a2b26] hover:bg-[#fff0f3] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Horario</label>
              <input value={editingSpec.scheduleHint} onChange={(e) => setEditingSpec({ ...editingSpec, scheduleHint: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#fff0f3] border border-[#ffb5c0]/70 p-3">
              <div className="flex items-center gap-3 min-w-0">
                {editingSpec.cardImageUrl && (
                  <img
                    src={editingSpec.cardImageUrl}
                    alt={editingSpec.name || 'Tarjeta digital'}
                    className="h-14 w-20 shrink-0 rounded-xl border border-[#ffb5c0] bg-white object-cover"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                )}
                <div className="min-w-0">
                  <span className="text-xs font-bold text-[#412a56]">Imagen tarjeta digital</span>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.specCard || (editingSpec.cardImageUrl ? 'Vista previa cargada' : 'Optimizada para pantalla de celular')}
                  </p>
                </div>
              </div>
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#412a56] px-3 py-1.5 text-xs font-semibold text-white">
                <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                {editingSpec.cardImageUrl ? 'Cambiar' : 'Subir'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) =>
                    handleImageUpload(
                      e.target.files?.[0],
                      'card',
                      (url) => setEditingSpec((prev) => (prev ? { ...prev, cardImageUrl: url } : null)),
                      editingSpec.doctorName || editingSpec.name,
                      'specCard'
                    )
                  }
                />
              </label>
              {editingSpec.cardImageUrl && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteSpecialtyCard}
                  aria-label="Eliminar tarjeta digital"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#d9534f] bg-white px-3 py-1.5 text-xs font-semibold text-[#8a2b26] cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Eliminar
                </button>
              )}
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditingSpec(null)} className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer">Cancelar</button>
              <button type="submit" disabled={saving} className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer">
                <Save className="h-4 w-4 text-[#ffb5c0]" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal edición Servicio */}
      {editingSrv && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveServiceEdit} className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar servicio</h3>
              <button type="button" onClick={() => setEditingSrv(null)} className="text-[#412a56]" aria-label="Cerrar"><X className="h-5 w-5" /></button>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre *</label>
              <input required value={editingSrv.name} onChange={(e) => setEditingSrv({ ...editingSrv, name: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Especialidad (bloqueada)</label>
              <select
                disabled
                value={editingSrv.specialtyId}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#ffb5c0] bg-[#fff0f3] px-3 text-sm font-semibold text-[#412a56] opacity-90 cursor-not-allowed"
              >
                <option value="">Sin asignar</option>
                {specialties.map((sp) => (
                  <option key={sp.id} value={sp.id}>{sp.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Descripción</label>
              <textarea rows={2} value={editingSrv.description} onChange={(e) => setEditingSrv({ ...editingSrv, description: e.target.value })} className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Precio $</label>
                <input type="number" min={0} step="0.01" value={editingSrv.price} onChange={(e) => setEditingSrv({ ...editingSrv, price: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Puntos</label>
                <input type="number" min={0} value={editingSrv.pointsAwarded} onChange={(e) => setEditingSrv({ ...editingSrv, pointsAwarded: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Minutos / aprox</label>
                <input type="number" min={0} value={editingSrv.durationMinutes} onChange={(e) => setEditingSrv({ ...editingSrv, durationMinutes: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Días disponibles</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {WEEK_DAYS.map((day) => {
                  const checked = editingSrv.availableDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() =>
                        setEditingSrv({
                          ...editingSrv,
                          availableDays: checked
                            ? editingSrv.availableDays.filter((d) => d !== day)
                            : [...editingSrv.availableDays, day],
                        })
                      }
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold cursor-pointer ${
                        checked ? 'bg-[#412a56] text-[#ffb5c0]' : 'border border-[#e5dce9] bg-white text-[#412a56]'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#412a56]">Horarios disponibles (selecciona varios o agrega otro)</label>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set([...DEFAULT_HOURS, ...(editingSrv.availableHours || [])])).sort().map((hr) => {
                  const selected = (editingSrv.availableHours || []).includes(hr);
                  return (
                    <button
                      key={hr}
                      type="button"
                      onClick={() => handleToggleServiceHour(hr)}
                      className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[#412a56] text-[#ffb5c0]'
                          : 'border border-[#e5dce9] bg-white text-[#412a56] hover:border-[#ffb5c0]'
                      }`}
                    >
                      {hr}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input
                  value={customHourInput}
                  onChange={(e) => setCustomHourInput(e.target.value)}
                  placeholder="Agregar hora (ej: 07:30 o 19:30)"
                  className="flex-1 min-h-[38px] rounded-xl border border-[#e5dce9] px-3 text-xs tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleAddCustomHour}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#ffb5c0] px-3 text-xs font-bold text-[#412a56] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Agregar hora
                </button>
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Doctores (separados por coma)</label>
              <input value={srvDoctorsText} onChange={(e) => setSrvDoctorsText(e.target.value)} placeholder="Ej: Dra. Verónica Solís Bowen" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditingSrv(null)} className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer">Cancelar</button>
              <button type="submit" disabled={saving} className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer">
                <Save className="h-4 w-4 text-[#ffb5c0]" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal edición de paquete */}
      {editingCombo && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveComboEdit} className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar paquete</h3>
              <button type="button" onClick={() => setEditingCombo(null)} className="text-[#412a56]" aria-label="Cerrar"><X className="h-5 w-5" /></button>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre del paquete *</label>
              <input required value={editingCombo.title} onChange={(e) => setEditingCombo({ ...editingCombo, title: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Descripción</label>
              <textarea rows={2} value={editingCombo.description} onChange={(e) => setEditingCombo({ ...editingCombo, description: e.target.value })} className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Antes $</label>
                <input type="number" min={0} step="0.01" value={editingCombo.originalPrice} onChange={(e) => setEditingCombo({ ...editingCombo, originalPrice: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Promo $</label>
                <input type="number" min={0} step="0.01" value={editingCombo.promoPrice} onChange={(e) => setEditingCombo({ ...editingCombo, promoPrice: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Puntos</label>
                <input type="number" min={0} value={editingCombo.pointsAwarded} onChange={(e) => setEditingCombo({ ...editingCombo, pointsAwarded: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Válido desde</label>
                <input type="date" value={editingCombo.validFrom || ''} onChange={(e) => setEditingCombo({ ...editingCombo, validFrom: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Válido hasta</label>
                <input type="date" disabled={Boolean(editingCombo.isIndefinite)} value={editingCombo.isIndefinite ? '' : editingCombo.validUntil} onChange={(e) => setEditingCombo({ ...editingCombo, validUntil: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm disabled:opacity-50" />
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#ffb5c0] bg-[#fff0f3] px-3 py-2.5 text-xs font-bold text-[#412a56]">
              <input
                type="checkbox"
                checked={Boolean(editingCombo.isIndefinite)}
                onChange={(e) => setEditingCombo({ ...editingCombo, isIndefinite: e.target.checked })}
                className="h-4 w-4 accent-[#412a56]"
              />
              Vigencia indefinida (sin fecha límite)
            </label>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditingCombo(null)} className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer">Cancelar</button>
              <button type="submit" disabled={saving} className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer">
                <Save className="h-4 w-4 text-[#ffb5c0]" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal edición Colaborador */}
      {editingCol && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveCollaboratorEdit} className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar colaborador</h3>
              <button type="button" onClick={() => setEditingCol(null)} className="text-[#412a56]" aria-label="Cerrar"><X className="h-5 w-5" /></button>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre del negocio *</label>
              <input required value={editingCol.name} onChange={(e) => setEditingCol({ ...editingCol, name: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Nombre del dueño</label>
                <input value={editingCol.ownerName || ''} onChange={(e) => setEditingCol({ ...editingCol, ownerName: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Categoría</label>
                <input value={editingCol.category} onChange={(e) => setEditingCol({ ...editingCol, category: e.target.value })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Beneficios VIP (separados por coma)</label>
                <textarea rows={3} value={editColBenefitsText} onChange={(e) => setEditColBenefitsText(e.target.value)} placeholder="15% de descuento, Bebida gratis" className="mt-1 w-full rounded-xl border border-[#e5dce9] px-3 py-2 text-sm" />
                <p className="mt-1 text-[10px] text-[#412a56]/70">Separa múltiples beneficios con coma (,).</p>
              </div>
              <div className="flex flex-col justify-between rounded-2xl border border-dashed border-[#ffb5c0] bg-[#fff0f3] p-3">
                <div>
                  <span className="text-xs font-bold text-[#412a56]">Logotipo (Google Drive)</span>
                  <p className="text-[11px] text-[#1d1822]/65">
                    {uploadDims.editColLogo || 'Ancho: 512 px · Alto: 512 px (celular)'}
                  </p>
                </div>
                <label className="mt-2 inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg bg-[#412a56] px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5 text-[#ffb5c0]" />
                  {editingCol.logoUrl ? 'Cambiar logo' : 'Subir logo'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleCollaboratorLogoDriveUpload(
                        f,
                        editingCol.name,
                        (url) => setEditingCol((prev) => (prev ? { ...prev, logoUrl: url } : null)),
                        'editColLogo'
                      );
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Puntos por defecto</label>
                <input type="number" min={0} value={editingCol.defaultPoints} onChange={(e) => setEditingCol({ ...editingCol, defaultPoints: Number(e.target.value) || 0 })} className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Clave de beneficio</label>
                <input value={editingCol.accessCode || ''} onChange={(e) => setEditingCol({ ...editingCol, accessCode: e.target.value })} placeholder="Opcional" className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm" />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditingCol(null)} className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer">Cancelar</button>
              <button type="submit" disabled={saving} className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer">
                <Save className="h-4 w-4 text-[#ffb5c0]" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
export default SettingsGearView;
