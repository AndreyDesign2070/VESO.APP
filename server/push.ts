import fs from 'fs';
import path from 'path';
import * as webpush from 'web-push';
import { getDb, persistDb } from './store.js';
import { newId } from './security.js';
import type { NotificationItem, PushSubscriptionRecord, UserRole } from './types.js';

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAPID_FILE = path.join(DATA_DIR, 'vapid-keys.json');
const rawVapidSubject = (process.env.VAPID_SUBJECT || 'mailto:notificaciones@vesointegral.com').trim();
const VAPID_SUBJECT =
  rawVapidSubject.startsWith('mailto:') || rawVapidSubject.startsWith('https://') || rawVapidSubject.startsWith('http://')
    ? rawVapidSubject
    : rawVapidSubject.includes('@')
      ? `mailto:${rawVapidSubject}`
      : 'mailto:notificaciones@vesointegral.com';

let configuredKeys: VapidKeyPair | null = null;
let webPushInitialized = false;

function ensureVapidConfigured(): VapidKeyPair | null {
  if (webPushInitialized) return configuredKeys;
  webPushInitialized = true;

  const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    configuredKeys = { publicKey: envPub, privateKey: envPriv };
  } else {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      if (fs.existsSync(VAPID_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeyPair>;
        if (parsed.publicKey && parsed.privateKey) {
          configuredKeys = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        }
      }
      if (!configuredKeys) {
        const generated = webpush.generateVAPIDKeys();
        configuredKeys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
        fs.writeFileSync(VAPID_FILE, JSON.stringify(configuredKeys, null, 2), { mode: 0o600 });
      }
    } catch (err) {
      console.error('No se pudieron inicializar las claves VAPID:', err);
      configuredKeys = null;
      return null;
    }
  }

  try {
    webpush.setVapidDetails(VAPID_SUBJECT, configuredKeys.publicKey, configuredKeys.privateKey);
  } catch (err) {
    console.error('Configuración VAPID inválida:', err);
    configuredKeys = null;
    return null;
  }
  return configuredKeys;
}

export function getVapidPublicKey(): string | null {
  return ensureVapidConfigured()?.publicKey || null;
}

export function upsertPushSubscription(
  userId: string,
  role: UserRole,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  deviceLabel: string
): PushSubscriptionRecord {
  const db = getDb();
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  const now = new Date().toISOString();
  const existing = db.pushSubscriptions.find((item) => item.endpoint === sub.endpoint);
  if (existing) {
    existing.userId = userId;
    existing.role = role;
    existing.keys = { p256dh: sub.keys.p256dh, auth: sub.keys.auth };
    existing.deviceLabel = deviceLabel.slice(0, 120);
    existing.updatedAt = now;
    persistDb(false);
    return existing;
  }
  const record: PushSubscriptionRecord = {
    id: newId('psh'),
    userId,
    role,
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    deviceLabel: deviceLabel.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  };
  db.pushSubscriptions.unshift(record);
  persistDb(false);
  return record;
}

export function removePushSubscription(userId: string, endpoint: string): boolean {
  const db = getDb();
  if (!Array.isArray(db.pushSubscriptions)) return false;
  const before = db.pushSubscriptions.length;
  db.pushSubscriptions = db.pushSubscriptions.filter(
    (item) => !(item.endpoint === endpoint && item.userId === userId)
  );
  if (db.pushSubscriptions.length !== before) {
    persistDb(false);
    return true;
  }
  return false;
}

export function getUserPushDeviceCount(userId: string): number {
  const db = getDb();
  if (!Array.isArray(db.pushSubscriptions)) return 0;
  return db.pushSubscriptions.filter((item) => item.userId === userId).length;
}

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

async function deliverToSubscriptions(
  targets: PushSubscriptionRecord[],
  payload: PushPayload
): Promise<{ sent: number; removed: number }> {
  const keys = ensureVapidConfigured();
  if (!keys || targets.length === 0) return { sent: 0, removed: 0 };

  const body = JSON.stringify({
    title: payload.title || 'VESO Integral',
    body: payload.body || 'Tienes una nueva notificación.',
    url: payload.url || '/?tab=notificaciones',
    tag: payload.tag || 'veso-notif',
  });

  const staleEndpoints = new Set<string>();
  let sent = 0;

  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          body,
          {
            TTL: 86400,
            urgency: 'high',
          }
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          staleEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (staleEndpoints.size > 0) {
    const db = getDb();
    db.pushSubscriptions = (db.pushSubscriptions || []).filter(
      (item) => !staleEndpoints.has(item.endpoint)
    );
    persistDb(false);
  }

  return { sent, removed: staleEndpoints.size };
}

export async function sendWebPushForNotification(ntf: NotificationItem): Promise<{ sent: number; removed: number }> {
  const db = getDb();
  const subs = db.pushSubscriptions || [];
  if (subs.length === 0) return { sent: 0, removed: 0 };

  const userSet = new Set(ntf.recipientUserIds || []);
  const roleSet = new Set(ntf.recipientRoles || []);
  const activeUserRoles = new Map<string, UserRole>();
  for (const u of db.users) {
    if (!u.deletedAt && u.isActive) activeUserRoles.set(u.id, u.role);
  }

  const targets = subs.filter((sub) => {
    const currentRole = activeUserRoles.get(sub.userId);
    if (!currentRole) return false;
    if (userSet.size === 0 && roleSet.size === 0) return true;
    return userSet.has(sub.userId) || roleSet.has(currentRole);
  });

  return deliverToSubscriptions(targets, {
    title: ntf.title,
    body: ntf.body,
    url: '/?tab=notificaciones',
    tag: ntf.id,
  });
}

export async function sendWebPushToUser(userId: string, payload: PushPayload): Promise<{ sent: number; removed: number }> {
  const db = getDb();
  const targets = (db.pushSubscriptions || []).filter((item) => item.userId === userId);
  return deliverToSubscriptions(targets, payload);
}

export async function sendDirectWebPush(params: {
  subscriptions: Array<{ endpoint: string; keys: { p256dh: string; auth: string } }>;
  title: string;
  body: string;
  url?: string;
  tag?: string;
}): Promise<{ sent: number; removed: number; staleEndpoints: string[] }> {
  const keys = ensureVapidConfigured();
  if (!keys || params.subscriptions.length === 0) {
    return { sent: 0, removed: 0, staleEndpoints: [] };
  }
  const payloadStr = JSON.stringify({
    title: params.title || 'VESO Integral',
    body: params.body || 'Tienes una nueva notificación.',
    url: params.url || '/?tab=notificaciones',
    tag: params.tag || 'veso-notif',
  });
  const staleEndpoints: string[] = [];
  let sent = 0;
  await Promise.allSettled(
    params.subscriptions.slice(0, 100).map(async (sub) => {
      try {
        if (!sub.endpoint.startsWith('https://')) return;
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadStr,
          { TTL: 86400, urgency: 'high' }
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          staleEndpoints.push(sub.endpoint);
        }
      }
    })
  );
  return { sent, removed: staleEndpoints.length, staleEndpoints };
}
