// Guardado de la vinculación de Google Drive (Configuración → Google Drive).
//
// Regla: la URL del Apps Script se guarda SIEMPRE antes de intentar vincular.
// Antes solo se persistía si el script respondía bien en ese mismo instante; si la
// llamada fallaba, la URL se perdía al recargar y la pantalla no lo decía.

import { validateDriveScriptUrl } from './vesoDriveClient';

export const DEFAULT_DRIVE_OWNER_EMAIL = 'vesodermat.app@gmail.com';

export interface DriveSettingsInput {
  ownerEmail?: string | null;
  scriptUrl?: string | null;
}

export interface DriveSettings {
  ownerEmail: string;
  scriptUrl: string;
}

export type ApiRequestFn = <T>(
  url: string,
  options?: { method?: string; body?: string; retries?: number; useETag?: boolean }
) => Promise<T>;

export function normalizeDriveSettings(input: DriveSettingsInput): DriveSettings {
  const raw = String(input.scriptUrl || '').trim();
  if (!raw) {
    throw new Error('Pega primero la URL de Google Apps Script terminada en /exec.');
  }
  const safe = validateDriveScriptUrl(raw);
  if (!safe) {
    throw new Error(
      'Esa dirección no es una URL de Google Apps Script. Debe empezar con https://script.google.com/macros/s/ y terminar en /exec.'
    );
  }
  const ownerEmail = String(input.ownerEmail || '').trim() || DEFAULT_DRIVE_OWNER_EMAIL;
  return { ownerEmail, scriptUrl: safe };
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  const asRecord = err as { message?: unknown } | null;
  if (asRecord && typeof asRecord.message === 'string' && asRecord.message) return asRecord.message;
  return fallback;
}

/** Guarda correo + URL en la configuración. No toca Drive ni necesita que el script responda. */
export async function saveDriveSettings(
  request: ApiRequestFn,
  input: DriveSettingsInput
): Promise<DriveSettings> {
  const settings = normalizeDriveSettings(input);
  await request('/api/config', {
    method: 'PUT',
    body: JSON.stringify({
      driveOwnerEmail: settings.ownerEmail,
      driveScriptUrl: settings.scriptUrl,
    }),
  });
  return settings;
}

export interface ConnectDriveOutcome {
  settings: DriveSettings;
  saved: true;
  connected: boolean;
  error?: string;
  result?: unknown;
}

/**
 * Guarda la URL y después intenta crear las carpetas en Drive.
 * Si la vinculación falla, la URL ya quedó guardada y se devuelve el motivo,
 * en lugar de perder el valor y fingir que no pasó nada.
 */
export async function connectDrive(
  request: ApiRequestFn,
  input: DriveSettingsInput
): Promise<ConnectDriveOutcome> {
  const settings = await saveDriveSettings(request, input);
  try {
    const result = await request('/api/drive/connect', {
      method: 'POST',
      retries: 0,
      body: JSON.stringify({ scriptUrl: settings.scriptUrl }),
    });
    return { settings, saved: true, connected: true, result };
  } catch (err) {
    return {
      settings,
      saved: true,
      connected: false,
      error: errorMessage(err, 'No se pudo vincular con Google Drive.'),
    };
  }
}
