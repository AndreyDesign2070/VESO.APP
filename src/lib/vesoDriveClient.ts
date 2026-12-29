// Conector de Google Drive (Apps Script) desde el navegador y/o proxy Netlify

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
  const trimmed = String(rawUrl || '').trim();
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
  const parts = String(raw || 'archivo').split(/[\\/]/);
  const base = (parts[parts.length - 1] || 'archivo').trim();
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
    var detectedCat = category;
    if (category === 'auto') {
      if (mime.indexOf('image/') === 0) detectedCat = 'foto';
      else if (mime.indexOf('video/') === 0) detectedCat = 'video';
      else detectedCat = 'documento';
    }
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
      category: detectedCat,
      subfolder: subfolder,
      url: itemUrl,
      driveUrl: f.getUrl(),
      sizeBytes: Number(f.getSize() || 0),
      updatedAt: (f.getLastUpdated ? f.getLastUpdated() : f.getDateCreated()).toISOString()
    });
  }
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

    if (action === 'list_files') {
      var out = [];
      scanFolderFiles_(st.mmFotos, 'MULTIMEDIA/FOTOS', 'foto', out);
      scanFolderFiles_(st.mmVideos, 'MULTIMEDIA/VIDEOS', 'video', out);
      scanFolderFiles_(st.mmDocumentos, 'MULTIMEDIA/DOCUMENTOS', 'documento', out);
      scanFolderFiles_(st.mmEnlaces, 'MULTIMEDIA/ENLACES', 'enlace', out);
      scanFolderFiles_(st.giftCard, 'TARJETAS/GIFT CARD', 'foto', out);
      scanFolderFiles_(st.presentacion, 'TARJETAS/PRESENTACION', 'foto', out);
      scanFolderFiles_(st.colaboradores, 'COLABORADORES', 'foto', out);

      // Incluir filas escritas directamente en la hoja Enlaces_Multimedia_VESO
      try {
        var lVals = st.enlacesSheet.sheet.getDataRange().getValues();
        for (var r = 1; r < lVals.length; r++) {
          var rowTitle = String(lVals[r][1] || '').trim();
          var rowUrl = String(lVals[r][2] || '').trim();
          var rowBy = String(lVals[r][3] || 'Google Drive').trim();
          if (rowUrl && /^https?:\\/\\//i.test(rowUrl)) {
            var already = out.some(function(x) { return x.category === 'enlace' && x.url === rowUrl; });
            if (!already) {
              out.push({
                fileId: null,
                title: rowTitle || rowUrl,
                filename: rowTitle || 'Enlace',
                mimeType: 'text/uri-list',
                category: 'enlace',
                subfolder: 'MULTIMEDIA/ENLACES',
                url: rowUrl,
                driveUrl: st.enlacesSheet.ss.getUrl(),
                uploadedByName: rowBy,
                sizeBytes: 0,
                updatedAt: new Date().toISOString()
              });
            }
          }
        }
      } catch (sheetErr) {}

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

export interface DriveRemoteFile {
  fileId: string | null;
  title: string;
  filename: string;
  mimeType: string;
  category: 'foto' | 'video' | 'documento' | 'enlace';
  subfolder: string;
  url: string;
  driveUrl?: string | null;
  uploadedByName?: string;
  sizeBytes?: number;
  updatedAt?: string;
}

export interface DriveScriptResult {
  ok: boolean;
  error?: string;
  fileId?: string;
  url?: string;
  folderUrl?: string;
  folderIds?: Record<string, string | null>;
  urls?: Record<string, string>;
  files?: DriveRemoteFile[];
}

export async function callAppsScript(
  scriptUrl: string,
  payload: Record<string, unknown>,
  timeoutMs = 25000
): Promise<DriveScriptResult> {
  const safeUrl = validateDriveScriptUrl(scriptUrl);
  if (!safeUrl) {
    throw new Error(
      'La URL de Google Apps Script no es válida. Debe empezar con https://script.google.com/macros/s/...'
    );
  }

  // 1. Try authenticated Express/Cloud Run server proxy first (eliminates CORS / iframe redirect blocks)
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'VESO-App',
    };
    const { firebaseAuth } = await import('./firebase');
    const idToken = await firebaseAuth.currentUser?.getIdToken().catch(() => '');
    if (idToken) headers.Authorization = `Bearer ${idToken}`;

    const serverRes = await fetch('/api/drive/proxy', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({ scriptUrl: safeUrl, payload }),
    });
    const contentType = serverRes.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const parsed = (await serverRes.json()) as DriveScriptResult;
      if (serverRes.ok && parsed?.ok) return parsed;
      // Only stop & throw if the server explicitly rejected the Apps Script URL/response (not 404 on static hosts)
      if (serverRes.status !== 404 && serverRes.status !== 405 && parsed?.error) {
        throw new Error(parsed.error);
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      /Apps Script|Google Drive|Permiso|Cualquier usuario|No se recibió|Acción no reconocida/i.test(err.message)
    ) {
      throw err;
    }
    // Otherwise fall through cleanly to Netlify proxy or direct browser POST
  }

  // 2. Try Netlify proxy (when deployed on Netlify without Express)
  try {
    const proxyRes = await fetch('/.netlify/functions/drive-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scriptUrl: safeUrl, payload }),
    });
    if (proxyRes.ok) {
      const parsed = (await proxyRes.json()) as DriveScriptResult;
      if (parsed && parsed.ok) return parsed;
      if (parsed?.error) throw new Error(parsed.error);
    }
  } catch (err) {
    if (err instanceof Error && /Apps Script|Google Drive|Cualquier usuario/i.test(err.message)) {
      throw err;
    }
  }

  // 3. Direct Apps Script POST with text/plain (supports CORS in standard browsers)
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: DriveScriptResult | null = null;
    try {
      parsed = JSON.parse(text) as DriveScriptResult;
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
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al comunicarse con Google Drive.');
    }
    if (err instanceof TypeError) {
      throw new Error(
        'No se pudo conectar con la URL de Google Apps Script. Verifica que esté publicada como Aplicación web con acceso "Cualquier usuario" y termine en /exec.'
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export function driveFileToImageUrl(fileId: string | null | undefined, fallbackUrl?: string | null): string {
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1000`;
  }
  return fallbackUrl || '';
}
