import * as webpush from 'web-push';

/**
 * Función programada de Netlify: una vez al día dispara los avisos de pago de
 * planes activos como notificación push.
 *
 * El cron vive en netlify.toml
 * ([functions."plan-reminders-scheduled"] schedule = "0 13 * * *" = 08:00 en Ecuador).
 *
 * Cómo funciona:
 * 1. Llama a /api/plan-reminders/run del backend (Cloud Run) con el secreto
 *    compartido. El backend lee los planes activos en Firestore, decide a quién
 *    le toca aviso hoy (hoy / mañana / en 3 días) y devuelve los envíos.
 * 2. Si el backend tiene las llaves VAPID, él mismo envía y aquí no se hace nada.
 *    Si no las tiene, devuelve `deliveries` y el push se manda desde aquí, con
 *    las llaves que ya viven en Netlify.
 * 3. Se confirma al backend lo enviado para que el aviso no se repita ese día.
 */

interface Delivery {
  planId: string;
  kind: string;
  userId?: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  subscriptionId?: string;
  payload: string;
}

function normalizeSubject(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'mailto:notificaciones@vesointegral.com';
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  if (trimmed.includes('@')) return `mailto:${trimmed}`;
  return 'mailto:notificaciones@vesointegral.com';
}

export async function runPlanReminders(): Promise<Response> {
  const secret = (process.env.PLAN_REMINDERS_SECRET || '').trim();
  const target = (
    process.env.PLAN_REMINDERS_URL || 'https://veso-backend-1071097439720.us-east1.run.app'
  ).replace(/\/+$/, '');

  if (!secret) {
    console.error('[plan-reminders] Falta PLAN_REMINDERS_SECRET en las variables de Netlify.');
    return new Response(JSON.stringify({ ok: false, error: 'Falta PLAN_REMINDERS_SECRET.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let runRes: Response;
  let runBody: {
    ok?: boolean;
    mode?: string;
    date?: string;
    deliveries?: Delivery[];
    error?: string;
  } = {};
  try {
    runRes = await fetch(`${target}/api/plan-reminders/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-veso-cron-secret': secret },
      body: JSON.stringify({ source: 'netlify-scheduled' }),
    });
    runBody = (await runRes.json().catch(() => ({}))) as typeof runBody;
  } catch (err) {
    console.error('[plan-reminders] Error llamando al backend:', String(err));
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!runRes.ok) {
    console.error('[plan-reminders] El backend respondió', runRes.status, runBody?.error || '');
    return new Response(JSON.stringify({ ok: false, status: runRes.status, error: runBody?.error || 'backend error' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const deliveries = Array.isArray(runBody.deliveries) ? runBody.deliveries : [];
  if (deliveries.length === 0) {
    console.log('[plan-reminders] sin envíos pendientes', JSON.stringify(runBody).slice(0, 400));
    return new Response(JSON.stringify({ ok: true, mode: runBody.mode || 'backend', deliveries: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = normalizeSubject(process.env.VAPID_SUBJECT || '');
  if (!publicKey || !privateKey) {
    console.error('[plan-reminders] Faltan llaves VAPID en Netlify y el backend no envía por su cuenta.');
    return new Response(JSON.stringify({ ok: false, error: 'Faltan llaves VAPID.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
 console.log("[vapid] match", (()=>{const e=require("crypto").createECDH("prime256v1");e.setPrivateKey(Buffer.from(privateKey,"base64url"));return e.getPublicKey().toString("base64url")===publicKey})());

  const perPlan = new Map<string, { planId: string; kind: string; userId: string; sent: number; failed: number }>();
  const staleSubIds: string[] = [];

  await Promise.allSettled(
    deliveries.map(async (delivery) => {
      const key = delivery.planId;
      if (!perPlan.has(key)) {
        perPlan.set(key, { planId: delivery.planId, kind: delivery.kind, userId: delivery.userId || '', sent: 0, failed: 0 });
      }
      const counter = perPlan.get(key)!;
      try {
        await webpush.sendNotification(
          { endpoint: delivery.endpoint, keys: { p256dh: delivery.keys.p256dh, auth: delivery.keys.auth } },
          delivery.payload,
          { TTL: 86400, urgency: 'high' }
        );
        counter.sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          counter.sent += 0;
        } else {
          counter.failed += 1;
        }
        console.error('[plan-reminders] envío fallido', statusCode || String(err), (err && (err.body || err.message)) || '');
      }
    })
  );

  const results = [...perPlan.values()];
  try {
    await fetch(`${target}/api/plan-reminders/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-veso-cron-secret': secret },
      body: JSON.stringify({ date: runBody.date, results }),
    });
  } catch (err) {
    console.error('[plan-reminders] no se pudo confirmar al backend:', String(err));
  }

  const sent = results.reduce((acc, r) => acc + r.sent, 0);
  const failed = results.reduce((acc, r) => acc + r.failed, 0);
  console.log('[plan-reminders] enviados', sent, 'fallidos', failed, 'stale', staleSubIds.length);
  return new Response(JSON.stringify({ ok: true, mode: 'delegated', sent, failed, plans: results }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
