import path from 'path';
import type { TreatmentProgressEntry, UserRecord, VesoDatabase } from './types.js';
import { getDb, persistDb } from './store.js';

export type DriveUploadTarget =
  | 'pacientes'
  | 'giftcard'
  | 'presentacion'
  | 'colaboradores'
  | 'multimedia_fotos'
  | 'multimedia_videos'
  | 'multimedia_documentos';

const ALLOWED_SCRIPT_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
]);

export function validateDriveScriptUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_SCRIPT_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!parsed.pathname.startsWith('/macros/s/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeDriveFilename(raw: string, fallbackExt = ''): string {
  const base = path.basename(String(raw || 'archivo')).trim();
  const clean = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 100)
    .trim();
  if (!clean) return `archivo${fallbackExt}`;
  if (fallbackExt && !clean.toLowerCase().endsWith(fallbackExt.toLowerCase())) {
    return `${clean}${fallbackExt}`;
  }
  return clean;
}

export const VESO_APPS_SCRIPT_CODE = `/**
 * VESO INTEGRAL — Conector Oficial de Google Drive y Google Sheets
 * Cuenta recomendada: vesodermat.app@gmail.com
 *
 * Pasos para vincular:
 * 1. Ve a https://script.google.com y crea un "Nuevo proyecto".
 * 2. Borra el código de ejemplo y pega TODO este archivo.
 * 3. Haz clic en "Implementar" -> "Nueva implementación".
 * 4. En tipo (engrane) elige "Aplicación web".
 * 5. Ejecutar como: "Yo" | Quién tiene acceso: "Cualquier usuario".
 * 6. Haz clic en "Implementar", autoriza los permisos y copia el URL terminado en /exec.
 * 7. Pégalo en VESO Integral -> Configuración -> Drive y pulsa "Vincular y crear carpetas".
 */

var ROOT_NAME = 'VESO INTEGRAL';

function getOrCreateFolder_(name, parent) {
  var search = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
  if (search.hasNext()) return search.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}

function getOrCreateSheet_(name, folder, headers) {
  var files = folder.getFilesByName(name);
  var ss;
  if (files.hasNext()) {
    ss = SpreadsheetApp.open(files.next());
  } else {
    ss = SpreadsheetApp.create(name);
    var file = DriveApp.getFileById(ss.getId());
    file.moveTo(folder);
  }
  var sheet = ss.getSheets()[0];
  sheet.setName('Datos');
  if (sheet.getLastRow() === 0 && headers && headers.length > 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return { ss: ss, sheet: sheet };
}

function ensureStructure_() {
  var root = getOrCreateFolder_(ROOT_NAME, null);

  var usuarios = getOrCreateFolder_('USUARIOS', root);
  var pacientesFotos = getOrCreateFolder_('PACIENTES', usuarios);

  var seguimiento = getOrCreateFolder_('SEGUIMIENTO', root);

  var tarjetas = getOrCreateFolder_('TARJETAS', root);
  var giftCard = getOrCreateFolder_('GIFT CARD', tarjetas);
  var presentacion = getOrCreateFolder_('PRESENTACION', tarjetas);

  var colaboradores = getOrCreateFolder_('COLABORADORES', root);

  var multimedia = getOrCreateFolder_('MULTIMEDIA', root);
  var mmFotos = getOrCreateFolder_('FOTOS', multimedia);
  var mmVideos = getOrCreateFolder_('VIDEOS', multimedia);
  var mmEnlaces = getOrCreateFolder_('ENLACES', multimedia);
  var mmDocumentos = getOrCreateFolder_('DOCUMENTOS', multimedia);

  var pacientesSheet = getOrCreateSheet_(
    'Registro_Pacientes_VESO',
    usuarios,
    [
      'Fecha', 'Hora', 'ID Usuario', 'Usuario', 'Nombre Completo',
      'Teléfono', 'Rol', 'VIP', 'Puntos', 'Menor de Edad',
      'Representante', 'Condición Cutánea', 'Tipo de Piel',
      'Políticas', 'Manejo de Datos', 'Respuestas Adicionales'
    ]
  );

  var seguimientoSheet = getOrCreateSheet_(
    'Seguimiento_Tratamientos_VESO',
    seguimiento,
    [
      'Fecha', 'Hora', 'Paciente', 'Usuario',
      'Enfermedad / Condición', 'Mejora (1-10)',
      'Título', 'Observaciones', 'Registrado Por'
    ]
  );

  var enlacesSheet = getOrCreateSheet_(
    'Enlaces_Multimedia_VESO',
    mmEnlaces,
    ['Fecha', 'Título', 'URL', 'Subido Por']
  );

  return {
    root: root,
    usuarios: usuarios,
    pacientesFotos: pacientesFotos,
    seguimiento: seguimiento,
    tarjetas: tarjetas,
    giftCard: giftCard,
    presentacion: presentacion,
    colaboradores: colaboradores,
    multimedia: multimedia,
    mmFotos: mmFotos,
    mmVideos: mmVideos,
    mmEnlaces: mmEnlaces,
    mmDocumentos: mmDocumentos,
    pacientesSheet: pacientesSheet,
    seguimientoSheet: seguimientoSheet,
    enlacesSheet: enlacesSheet,
  };
}

function getTargetFolder_(st, target) {
  if (target === 'pacientes') return st.pacientesFotos;
  if (target === 'giftcard') return st.giftCard;
  if (target === 'presentacion') return st.presentacion;
  if (target === 'colaboradores') return st.colaboradores;
  if (target === 'multimedia_fotos') return st.mmFotos;
  if (target === 'multimedia_videos') return st.mmVideos;
  if (target === 'multimedia_documentos') return st.mmDocumentos;
  return st.multimedia;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonOut_({ ok: true, service: 'VESO Integral Drive Bridge' });
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = payload.action || 'init';
    var st = ensureStructure_();

    if (action === 'init') {
      return jsonOut_({
        ok: true,
        folderIds: {
          driveRootFolderId: st.root.getId(),
          driveUsersFolderId: st.usuarios.getId(),
          drivePatientsPhotosFolderId: st.pacientesFotos.getId(),
          driveTrackingFolderId: st.seguimiento.getId(),
          driveGiftCardFolderId: st.giftCard.getId(),
          drivePresentationFolderId: st.presentacion.getId(),
          driveCollaboratorsFolderId: st.colaboradores.getId(),
          driveMultimediaFolderId: st.multimedia.getId(),
          drivePatientsSheetId: st.pacientesSheet.ss.getId(),
          driveTrackingSheetId: st.seguimientoSheet.ss.getId(),
        },
        urls: {
          root: st.root.getUrl(),
          usuarios: st.usuarios.getUrl(),
          pacientesFotos: st.pacientesFotos.getUrl(),
          pacientesSheet: st.pacientesSheet.ss.getUrl(),
          seguimiento: st.seguimiento.getUrl(),
          seguimientoSheet: st.seguimientoSheet.ss.getUrl(),
          tarjetas: st.tarjetas.getUrl(),
          giftCard: st.giftCard.getUrl(),
          presentacion: st.presentacion.getUrl(),
          colaboradores: st.colaboradores.getUrl(),
          multimedia: st.multimedia.getUrl(),
          mmFotos: st.mmFotos.getUrl(),
          mmVideos: st.mmVideos.getUrl(),
          mmEnlaces: st.mmEnlaces.getUrl(),
          mmDocumentos: st.mmDocumentos.getUrl(),
          enlacesSheet: st.enlacesSheet.ss.getUrl(),
        }
      });
    }

function tryMakePublic_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {}
}

function scanFolderFiles_(folder, subfolder, category, out) {
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.isTrashed()) continue;
    var mime = String(f.getMimeType() || '');
    if (mime === 'application/vnd.google-apps.spreadsheet') continue;
    tryMakePublic_(f);
    var name = String(f.getName() || 'Archivo');
    var itemUrl = f.getUrl();
    if (category === 'enlace' && (mime === 'text/plain' || name.toLowerCase().slice(-4) === '.txt')) {
      try {
        var lines = String(f.getBlob().getDataAsString() || '').split(/\\r?\\n/).filter(function(l) { return l.trim(); });
        if (lines.length >= 2 && /^https?:\\/\\//i.test(lines[1].trim())) {
          name = lines[0].trim();
          itemUrl = lines[1].trim();
        } else if (lines.length === 1 && /^https?:\\/\\//i.test(lines[0].trim())) {
          itemUrl = lines[0].trim();
        }
      } catch (readErr) {}
    }
    out.push({
      fileId: f.getId(),
      title: name,
      filename: String(f.getName() || 'Archivo'),
      mimeType: mime,
      category: category,
      subfolder: subfolder,
      url: itemUrl,
      driveUrl: f.getUrl(),
      sizeBytes: Number(f.getSize() || 0),
      updatedAt: (f.getLastUpdated ? f.getLastUpdated() : f.getDateCreated()).toISOString()
    });
  }
}

    if (action === 'list_files') {
      var out = [];
      scanFolderFiles_(st.mmFotos, 'MULTIMEDIA/FOTOS', 'foto', out);
      scanFolderFiles_(st.mmVideos, 'MULTIMEDIA/VIDEOS', 'video', out);
      scanFolderFiles_(st.mmDocumentos, 'MULTIMEDIA/DOCUMENTOS', 'documento', out);
      scanFolderFiles_(st.mmEnlaces, 'MULTIMEDIA/ENLACES', 'enlace', out);
      scanFolderFiles_(st.giftCard, 'TARJETAS/GIFT CARD', 'foto', out);
      scanFolderFiles_(st.presentacion, 'TARJETAS/PRESENTACION', 'foto', out);
      scanFolderFiles_(st.colaboradores, 'COLABORADORES', 'foto', out);
      return jsonOut_({ ok: true, files: out });
    }

    if (action === 'append_patient') {
      var sheet = st.pacientesSheet.sheet;
      var userId = String(payload.userId || '');
      var row = payload.row || [];
      if (userId) {
        var vals = sheet.getDataRange().getValues();
        for (var i = 1; i < vals.length; i++) {
          if (String(vals[i][2]) === userId) {
            sheet.getRange(i + 1, 1, 1, row.length).setValues([row]);
            return jsonOut_({ ok: true, updated: true });
          }
        }
      }
      sheet.appendRow(row);
      return jsonOut_({ ok: true, created: true });
    }

    if (action === 'append_tracking') {
      var tSheet = st.seguimientoSheet.sheet;
      tSheet.appendRow(payload.row || []);
      return jsonOut_({ ok: true });
    }

    if (action === 'save_link') {
      var lSheet = st.enlacesSheet.sheet;
      lSheet.appendRow([
        payload.date || new Date().toLocaleDateString('es-EC'),
        payload.title || 'Enlace',
        payload.url || '',
        payload.uploadedByName || 'VESO'
      ]);
      var safeTitle = String(payload.title || 'enlace').replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 60);
      st.mmEnlaces.createFile(safeTitle + '.txt', String(payload.title || '') + '\\n' + String(payload.url || ''));
      return jsonOut_({ ok: true, folderUrl: st.mmEnlaces.getUrl() });
    }

    if (action === 'upload_file') {
      var folder = getTargetFolder_(st, payload.target);
      var filename = String(payload.filename || 'archivo');
      var mimeType = String(payload.mimeType || 'application/octet-stream');
      var b64 = String(payload.base64Data || '');
      if (payload.replaceByName) {
        var existing = folder.getFilesByName(filename);
        while (existing.hasNext()) {
          existing.next().setTrashed(true);
        }
      }
      var blob = Utilities.newBlob(Utilities.base64Decode(b64), mimeType, filename);
      var file = folder.createFile(blob);
      var publicTargets = ['colaboradores', 'giftcard', 'presentacion', 'multimedia_fotos', 'multimedia_videos', 'multimedia_documentos'];
      if (publicTargets.indexOf(String(payload.target || '')) !== -1) {
        tryMakePublic_(file);
      }
      return jsonOut_({ ok: true, fileId: file.getId(), url: file.getUrl() });
    }

    return jsonOut_({ ok: false, error: 'Acción no reconocida: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
`;

interface ScriptCallResult {
  ok: boolean;
  error?: string;
  fileId?: string;
  url?: string;
  folderUrl?: string;
  folderIds?: Partial<VesoDatabase['config']>;
  urls?: Record<string, string>;
}

async function postToAppsScript(scriptUrl: string, body: Record<string, unknown>, timeoutMs = 20_000): Promise<ScriptCallResult> {
  const safeUrl = validateDriveScriptUrl(scriptUrl);
  if (!safeUrl) {
    throw new Error('La URL de Google Apps Script no es válida. Debe empezar con https://script.google.com/macros/s/...');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: ScriptCallResult | null = null;
    try {
      parsed = JSON.parse(text) as ScriptCallResult;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      throw new Error(parsed?.error || `Google Drive respondió con estado ${res.status}.`);
    }
    if (!parsed || !parsed.ok) {
      throw new Error(
        parsed?.error ||
          'No se recibió respuesta válida del Apps Script. Verifica que esté implementado como Aplicación web con acceso "Cualquier usuario".'
      );
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al comunicarse con Google Drive.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function recordSyncResult(ok: boolean, errorText?: string): void {
  const db = getDb();
  db.config.driveLastSyncAt = new Date().toISOString();
  db.config.driveLastSyncError = ok ? null : String(errorText || 'Error de sincronización').slice(0, 300);
  persistDb(false);
}

export async function initDriveStructure(scriptUrlOverride?: string): Promise<{
  folderIds: Record<string, string | null>;
  urls: Record<string, string>;
}> {
  const db = getDb();
  const scriptUrl = scriptUrlOverride ?? db.config.driveScriptUrl ?? '';
  const result = await postToAppsScript(scriptUrl, { action: 'init' }, 30_000);
  const f = (result.folderIds || {}) as Record<string, string | undefined>;
  const urls = result.urls || {};

  db.config.driveScriptUrl = validateDriveScriptUrl(scriptUrl) || db.config.driveScriptUrl;
  db.config.driveRootFolderId = f.driveRootFolderId || db.config.driveRootFolderId;
  db.config.driveUsersFolderId = f.driveUsersFolderId || db.config.driveUsersFolderId;
  db.config.drivePatientsPhotosFolderId = f.drivePatientsPhotosFolderId || db.config.drivePatientsPhotosFolderId;
  db.config.driveTrackingFolderId = f.driveTrackingFolderId || db.config.driveTrackingFolderId;
  db.config.driveGiftCardFolderId = f.driveGiftCardFolderId || db.config.driveGiftCardFolderId;
  db.config.drivePresentationFolderId = f.drivePresentationFolderId || db.config.drivePresentationFolderId;
  db.config.driveCollaboratorsFolderId = f.driveCollaboratorsFolderId || db.config.driveCollaboratorsFolderId;
  db.config.driveMultimediaFolderId = f.driveMultimediaFolderId || db.config.driveMultimediaFolderId;
  db.config.drivePatientsSheetId = f.drivePatientsSheetId || db.config.drivePatientsSheetId;
  db.config.driveTrackingSheetId = f.driveTrackingSheetId || db.config.driveTrackingSheetId;
  db.config.driveFolderUrls = urls;
  db.config.driveLastSyncAt = new Date().toISOString();
  db.config.driveLastSyncError = null;
  db.config.updatedAt = new Date().toISOString();
  persistDb(false);

  return {
    folderIds: {
      driveRootFolderId: db.config.driveRootFolderId,
      driveUsersFolderId: db.config.driveUsersFolderId,
      drivePatientsPhotosFolderId: db.config.drivePatientsPhotosFolderId,
      driveTrackingFolderId: db.config.driveTrackingFolderId,
      driveGiftCardFolderId: db.config.driveGiftCardFolderId,
      drivePresentationFolderId: db.config.drivePresentationFolderId,
      driveCollaboratorsFolderId: db.config.driveCollaboratorsFolderId,
      driveMultimediaFolderId: db.config.driveMultimediaFolderId,
      drivePatientsSheetId: db.config.drivePatientsSheetId,
      driveTrackingSheetId: db.config.driveTrackingSheetId,
    },
    urls,
  };
}

export async function syncPatientToDrive(user: UserRecord): Promise<boolean> {
  const db = getDb();
  const scriptUrl = db.config.driveScriptUrl;
  if (!validateDriveScriptUrl(scriptUrl)) return false;

  const created = new Date(user.createdAt || Date.now());
  const skinType = user.formResponses?.tipoPiel || '';
  const extraEntries = Object.entries(user.formResponses || {})
    .filter(([k]) => k !== 'tipoPiel' && k !== 'enfermedades')
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');

  const row = [
    created.toLocaleDateString('es-EC'),
    created.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }),
    user.id,
    user.username,
    user.fullName,
    user.phone || '-',
    user.role,
    user.isVip ? 'Sí' : 'No',
    user.points ?? 0,
    user.isMinor ? 'Sí' : 'No',
    user.guardianName || '-',
    user.diseases?.join(', ') || user.formResponses?.enfermedades || 'Ninguna',
    skinType || '-',
    user.acceptedPolicies ? 'Aceptadas' : 'No',
    user.acceptedDataHandling ? 'Autorizado' : 'No',
    extraEntries || '-',
  ];

  try {
    await postToAppsScript(scriptUrl, {
      action: 'append_patient',
      userId: user.id,
      row,
    });
    recordSyncResult(true);
    return true;
  } catch (err) {
    recordSyncResult(false, err instanceof Error ? err.message : 'No se pudo sincronizar paciente');
    return false;
  }
}

export async function syncTrackingToDrive(entry: TreatmentProgressEntry, patientUsername?: string): Promise<boolean> {
  const db = getDb();
  const scriptUrl = db.config.driveScriptUrl;
  if (!validateDriveScriptUrl(scriptUrl)) return false;

  const row = [
    entry.recordedDate,
    entry.recordedTime,
    entry.patientName,
    patientUsername || '-',
    entry.conditionName,
    entry.score,
    entry.title,
    entry.notes || '-',
    entry.recordedByName,
  ];

  try {
    await postToAppsScript(scriptUrl, {
      action: 'append_tracking',
      row,
    });
    recordSyncResult(true);
    return true;
  } catch (err) {
    recordSyncResult(false, err instanceof Error ? err.message : 'No se pudo sincronizar seguimiento');
    return false;
  }
}

export async function syncFileToDrive(params: {
  target: DriveUploadTarget;
  filename: string;
  mimeType: string;
  base64Data: string;
  replaceByName?: boolean;
}): Promise<{ fileId: string | null; url: string | null } | null> {
  const db = getDb();
  const scriptUrl = db.config.driveScriptUrl;
  if (!validateDriveScriptUrl(scriptUrl)) return null;

  try {
    const res = await postToAppsScript(
      scriptUrl,
      {
        action: 'upload_file',
        target: params.target,
        filename: sanitizeDriveFilename(params.filename),
        mimeType: params.mimeType,
        base64Data: params.base64Data,
        replaceByName: Boolean(params.replaceByName),
      },
      35_000
    );
    recordSyncResult(true);
    return { fileId: res.fileId || null, url: res.url || null };
  } catch (err) {
    recordSyncResult(false, err instanceof Error ? err.message : 'No se pudo subir el archivo a Drive');
    return null;
  }
}

export async function syncLinkToDrive(params: {
  title: string;
  url: string;
  uploadedByName: string;
}): Promise<{ folderUrl: string | null } | null> {
  const db = getDb();
  const scriptUrl = db.config.driveScriptUrl;
  if (!validateDriveScriptUrl(scriptUrl)) return null;

  try {
    const res = await postToAppsScript(scriptUrl, {
      action: 'save_link',
      date: new Date().toLocaleDateString('es-EC'),
      title: params.title,
      url: params.url,
      uploadedByName: params.uploadedByName,
    });
    recordSyncResult(true);
    return { folderUrl: res.folderUrl || null };
  } catch (err) {
    recordSyncResult(false, err instanceof Error ? err.message : 'No se pudo guardar el enlace en Drive');
    return null;
  }
}
