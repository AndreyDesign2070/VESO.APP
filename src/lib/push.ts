import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  limit,
} from 'firebase/firestore';
import { firebaseAuth, firestoreDb } from './firebase';
import { dispatchWebPushViaFunction, getCachedCurrentUser } from './vesoFirebaseBackend';

export interface PushStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  needsIosInstall: boolean;
  serverDevicesCount: number;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function endpointToStableId(endpoint: string): Promise<string> {
  let hash = 0;
  for (let i = 0; i < endpoint.length; i += 1) {
    hash = (hash * 31 + endpoint.charCodeAt(i)) >>> 0;
  }
  return `psh_${hash.toString(16)}_${endpoint.length}`;
}

export function detectDeviceEnvironment(): {
  isIOS: boolean;
  isStandalone: boolean;
  needsIosInstall: boolean;
  deviceLabel: string;
} {
  if (typeof window === 'undefined') {
    return { isIOS: false, isStandalone: false, needsIosInstall: false, deviceLabel: 'Dispositivo' };
  }
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const needsIosInstall = isIOS && !isStandalone;
  const deviceLabel = isIOS
    ? isStandalone
      ? 'iPhone (App instalada)'
      : 'iPhone (Safari)'
    : isAndroid
      ? isStandalone
        ? 'Android (App instalada)'
        : 'Android (Navegador)'
      : 'Escritorio / Web';
  return { isIOS, isStandalone, needsIosInstall, deviceLabel };
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function getReadyServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    }
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

async function fetchVapidPublicKey(): Promise<string | null> {
  for (const url of ['/.netlify/functions/push-public-key', '/api/push/public-key']) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = (await res.json()) as { publicKey?: string | null };
      if (data?.publicKey) return data.publicKey;
    } catch {
      // Try next endpoint
    }
  }
  return null;
}

export async function getPushStatus(): Promise<PushStatus> {
  const { isIOS, isStandalone, needsIosInstall } = detectDeviceEnvironment();
  const supported = isWebPushSupported();
  const permission: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';

  let subscribed = false;
  if (supported && permission === 'granted') {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const existing = await reg?.pushManager?.getSubscription();
      subscribed = Boolean(existing);
    } catch {
      subscribed = false;
    }
  }

  let serverDevicesCount = 0;
  const uid = firebaseAuth.currentUser?.uid;
  if (uid) {
    try {
      const snap = await getDocs(
        query(collection(firestoreDb, 'pushSubscriptions'), where('userId', '==', uid), limit(20))
      );
      serverDevicesCount = snap.size;
    } catch {
      serverDevicesCount = 0;
    }
  }

  return {
    supported,
    permission,
    subscribed,
    isIOS,
    isStandalone,
    needsIosInstall,
    serverDevicesCount,
  };
}

async function persistSubscriptionInFirestore(sub: PushSubscription): Promise<void> {
  const fbUser = firebaseAuth.currentUser;
  if (!fbUser) return;
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('La suscripción push del dispositivo no está completa.');
  }
  const { deviceLabel } = detectDeviceEnvironment();
  const id = await endpointToStableId(json.endpoint);
  const now = new Date().toISOString();
  const profile = getCachedCurrentUser();
  await setDoc(doc(firestoreDb, 'pushSubscriptions', id), {
    id,
    userId: fbUser.uid,
    role: profile?.role || 'paciente',
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    deviceLabel: deviceLabel.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  });
}

export async function enableWebPush(): Promise<{ ok: boolean; message: string; status: PushStatus }> {
  const env = detectDeviceEnvironment();
  if (env.needsIosInstall) {
    return {
      ok: false,
      message:
        'En iPhone, primero instala la app en tu pantalla de inicio con "Crear icono", ábrela desde ese icono y luego activa las notificaciones push.',
      status: await getPushStatus(),
    };
  }
  if (!isWebPushSupported()) {
    return {
      ok: false,
      message: 'Este navegador no admite notificaciones push en segundo plano.',
      status: await getPushStatus(),
    };
  }

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        permission === 'denied'
          ? 'Permiso bloqueado. Actívalo en los ajustes de notificaciones de tu teléfono o navegador.'
          : 'Permiso no concedido todavía.',
      status: await getPushStatus(),
    };
  }

  const publicKey = await fetchVapidPublicKey();
  if (!publicKey) {
    return {
      ok: false,
      message: 'Falta configurar las claves VAPID en Netlify (o en las variables del servidor).',
      status: await getPushStatus(),
    };
  }

  const reg = await getReadyServiceWorker();
  if (!reg) {
    return {
      ok: false,
      message: 'No se pudo inicializar el servicio en segundo plano.',
      status: await getPushStatus(),
    };
  }

  let sub = await reg.pushManager.getSubscription();
  if (sub) { sub = await renewIfKeyChanged(reg, sub); }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  await persistSubscriptionInFirestore(sub);
  return {
    ok: true,
    message: `Notificaciones push activadas en ${env.deviceLabel}. También recibirás alertas con la app cerrada.`,
    status: await getPushStatus(),
  };
}

export async function syncPushSubscriptionSilently(): Promise<void> {
  if (!isWebPushSupported() || Notification.permission !== 'granted' || !firebaseAuth.currentUser) return;
  try {
    const reg = await getReadyServiceWorker();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
  if (sub) { sub = await renewIfKeyChanged(reg, sub); }
    if (!sub) {
      const publicKey = await fetchVapidPublicKey();
      if (!publicKey) return;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await persistSubscriptionInFirestore(sub);
  } catch {
    // Silent background sync
  }
}

export async function disableWebPush(): Promise<PushStatus> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => undefined);
      const id = await endpointToStableId(endpoint);
      await deleteDoc(doc(firestoreDb, 'pushSubscriptions', id)).catch(() => undefined);
    }
  } catch {
    // ignore
  }
  return getPushStatus();
}

export async function sendTestPush(): Promise<{ sent: number; removed: number }> {
  return dispatchWebPushViaFunction({
    title: 'VESO Integral — Prueba Push',
    body: '¡Listo! Tu dispositivo recibe alertas incluso con la app cerrada.',
    tag: 'veso-test',
    testOnlySelf: true,
  });
}

async function renewIfKeyChanged(reg: ServiceWorkerRegistration, sub: PushSubscription): Promise<PushSubscription | null> {
  const pk = await fetchVapidPublicKey();
  if (!pk) return sub;
  const want = urlBase64ToUint8Array(pk);
  const raw = sub.options && sub.options.applicationServerKey ? (sub.options.applicationServerKey as ArrayBuffer) : null;
  const cur = raw ? new Uint8Array(raw) : null;
  const same = !!cur && cur.length === want.length && cur.every((v, i) => v === want[i]);
  if (same) return sub;
  const oldId = await endpointToStableId(sub.endpoint);
  await sub.unsubscribe().catch(() => undefined);
  try {
    await deleteDoc(doc(firestoreDb, 'pushSubscriptions', oldId));
  } catch {
    // registro viejo: si no se puede borrar, no bloquea el alta nueva
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
}
