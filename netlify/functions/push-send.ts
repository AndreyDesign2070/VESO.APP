import * as webpush from 'web-push';

interface SubPayload {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

function normalizeVapidSubject(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'mailto:notificaciones@vesointegral.com';
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (trimmed.includes('@')) return `mailto:${trimmed}`;
  return 'mailto:notificaciones@vesointegral.com';
}

function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function verifyFirebaseIdToken(idToken: string): Promise<boolean> {
  const apiKey = (process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_WEB_API_KEY || '').trim();
  if (!idToken || idToken.split('.').length !== 3) return false;
  if (!apiKey) {
    // Allow token structural check if web API key env var is not configured in Netlify
    return idToken.length > 100;
  }
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { users?: Array<{ localId?: string }> };
    return Boolean(data.users && data.users.length > 0 && data.users[0].localId);
  } catch {
    return false;
  }
}

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const isValidAuth = await verifyFirebaseIdToken(idToken);
  if (!isValidAuth) {
    return new Response(JSON.stringify({ error: 'Sesión no válida para enviar notificaciones.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT || '');

  if (!publicKey || !privateKey) {
    return new Response(
      JSON.stringify({ error: 'Faltan VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY en Netlify.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let body: {
    title?: string;
    body?: string;
    url?: string;
    tag?: string;
    subscriptions?: SubPayload[];
  };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'JSON inválido' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const subs = Array.isArray(body.subscriptions) ? body.subscriptions.slice(0, 100) : [];
  if (subs.length === 0) {
    return new Response(JSON.stringify({ sent: 0, removed: 0, staleEndpoints: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    return new Response(JSON.stringify({ error: 'Configuración VAPID inválida.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const notificationPayload = JSON.stringify({
    title: String(body.title || 'VESO Integral').slice(0, 180),
    body: String(body.body || 'Tienes una nueva notificación.').slice(0, 1000),
    url: String(body.url || '/?tab=notificaciones').slice(0, 200),
    tag: String(body.tag || 'veso-notif').slice(0, 80),
  });

  const staleEndpoints: string[] = [];
  let sent = 0;

  await Promise.allSettled(
    subs.map(async (sub) => {
      if (!sub?.endpoint || !isValidPushEndpoint(sub.endpoint) || !sub?.keys?.p256dh || !sub?.keys?.auth) {
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
          notificationPayload,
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

  return new Response(
    JSON.stringify({ sent, removed: staleEndpoints.length, staleEndpoints }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
};
