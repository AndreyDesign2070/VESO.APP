import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, type User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}

// Token de acceso cacheado únicamente en memoria (nunca en localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedGoogleUser: User | null = null;
let isSigningIn = false;

export function initGoogleWorkspaceAuth(
  onUpdate: (user: User | null, token: string | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      cachedGoogleUser = user;
      onUpdate(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedGoogleUser = user;
      cachedAccessToken = null;
      onUpdate(user, null);
    }
  });
}

export async function connectGoogleWorkspace(loginHint?: string): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    if (loginHint && loginHint.trim()) {
      provider.setCustomParameters({ login_hint: loginHint.trim() });
    }
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No se recibió permiso de Google Drive y Sheets.');
    }
    cachedAccessToken = credential.accessToken;
    cachedGoogleUser = result.user;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleWorkspace(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
  cachedGoogleUser = null;
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function getGoogleUser(): User | null {
  return cachedGoogleUser;
}

async function driveFetch(url: string, accessToken: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Error de Google Workspace (${res.status}): ${text.slice(0, 140) || 'Permiso requerido'}`);
  }
  return res.json();
}

export async function findOrCreateFolder(accessToken: string, name: string, parentId?: string): Promise<string> {
  const safeName = name.replace(/'/g, "\\'");
  const qParts = [
    `mimeType='application/vnd.google-apps.folder'`,
    `name='${safeName}'`,
    `trashed=false`,
  ];
  if (parentId) qParts.push(`'${parentId}' in parents`);
  const query = encodeURIComponent(qParts.join(' and '));
  const found = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=5`,
    accessToken
  );
  if (found.files && found.files.length > 0) {
    return found.files[0].id as string;
  }
  const metadata: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) metadata.parents = [parentId];
  const created = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  return created.id as string;
}

export async function findOrCreateSpreadsheet(
  accessToken: string,
  title: string,
  parentFolderId: string,
  headersRow: string[]
): Promise<string> {
  const safeTitle = title.replace(/'/g, "\\'");
  const query = encodeURIComponent(
    `mimeType='application/vnd.google-apps.spreadsheet' and name='${safeTitle}' and '${parentFolderId}' in parents and trashed=false`
  );
  const found = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=5`,
    accessToken
  );
  if (found.files && found.files.length > 0) {
    return found.files[0].id as string;
  }
  const created = await driveFetch('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title },
      sheets: [{ properties: { title: 'Datos' } }],
    }),
  });
  const spreadsheetId = created.spreadsheetId as string;

  // Mover dentro de la carpeta USUARIOS
  const meta = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?fields=parents`,
    accessToken
  );
  const prevParents = Array.isArray(meta.parents) ? meta.parents.join(',') : '';
  await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?addParents=${parentFolderId}${prevParents ? `&removeParents=${prevParents}` : ''}`,
    accessToken,
    { method: 'PATCH' }
  );

  // Escribir fila de encabezados
  await driveFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Datos!A1?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [headersRow] }),
    }
  );
  return spreadsheetId;
}

export async function provisionVesoDriveStructure(accessToken: string): Promise<{
  driveRootFolderId: string;
  driveUsersFolderId: string;
  drivePatientsSheetId: string;
  driveTrackingSheetId: string;
}> {
  const driveRootFolderId = await findOrCreateFolder(accessToken, 'VESO INTEGRAL');
  const driveUsersFolderId = await findOrCreateFolder(accessToken, 'USUARIOS', driveRootFolderId);
  await findOrCreateFolder(accessToken, 'TARJETAS', driveRootFolderId);
  await findOrCreateFolder(accessToken, 'GIFT_CARDS', driveRootFolderId);
  await findOrCreateFolder(accessToken, 'COLABORADORES', driveRootFolderId);
  await findOrCreateFolder(accessToken, 'MULTIMEDIA', driveRootFolderId);

  const drivePatientsSheetId = await findOrCreateSpreadsheet(
    accessToken,
    'Registro_Pacientes_VESO',
    driveUsersFolderId,
    ['Fecha', 'Usuario', 'Nombre Completo', 'Correo', 'Teléfono', 'Menor de Edad', 'Representante', 'Enfermedades', 'Políticas', 'Datos', 'Respuestas Adicionales']
  );

  const driveTrackingSheetId = await findOrCreateSpreadsheet(
    accessToken,
    'Seguimiento_Tratamientos_VESO',
    driveUsersFolderId,
    ['Fecha', 'Hora', 'Paciente', 'Enfermedad / Condición', 'Mejora (1-10)', 'Título', 'Observaciones']
  );

  return { driveRootFolderId, driveUsersFolderId, drivePatientsSheetId, driveTrackingSheetId };
}

export async function appendSheetRow(accessToken: string, spreadsheetId: string, row: Array<string | number>): Promise<void> {
  const meta = await driveFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
    accessToken
  );
  const firstSheetTitle = meta.sheets?.[0]?.properties?.title || 'Datos';
  const range = encodeURIComponent(`'${firstSheetTitle}'!A1`);
  await driveFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] }),
    }
  );
}

export async function uploadFileToDriveFolder(
  accessToken: string,
  folderId: string,
  file: File | Blob,
  fileName: string
): Promise<{ id: string; webViewLink: string }> {
  const metadata = { name: fileName, parents: [folderId] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', file);
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error('No se pudo subir el archivo a Google Drive.');
  }
  return res.json();
}
