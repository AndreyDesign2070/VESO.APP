import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, getApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import * as webpush from 'web-push';

/**
 * Avisos de pago de planes VESO como notificación push real.
 *
 * Lo dispara una función programada de Netlify (una vez al día) llamando a
 * POST /api/plan-reminders/run con el secreto compartido. Este backend lee los
 * planes activos y sus dispositivos suscritos en Firestore, y envía el push con
 * las llaves VAPID de las variables de entorno.
 *
 * Reglas del aviso (las mismas que usa la app en pantalla):
 * - Solo planes activos (confirmados, no anulados, no vencidos con gracia).
 * - Solo cuando el próximo pago es hoy, mañana o dentro de 3 días.
 * - Un solo envío por plan y por día: se reclama el documento en `planReminders`.
 */

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

interface PlanDoc {
  id?: string;
  userId?: string;
  fullName?: string;
  planName?: string;
  planPrice?: number;
  nextPaymentDate?: string;
  status?: string;
  confirmedAt?: string | null;
  deletedAt?: string | null;
}

interface PushSubDoc {
  id?: string;
  userId?: string;
  endpoint?: string;
  p256dh?: string;
  auth?: string;
}

const TIME_ZONE = 'America/Guayaquil';
const PLAN_GRACE_DAYS = 3;
const REMINDERS_COLLECTION = 'planReminders';
const MAX_PLANS = 500;

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;

function readFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  if (!raw?.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase no está configurado correctamente en firebase-applet-config.json.');
  }
  return raw;
}

function getDb(): Firestore {
  if (cachedDb) return cachedDb;
  const config = readFirebaseConfig();
  if (!cachedApp) {
    cachedApp = getApps().length ? getApp() : initializeApp({ projectId: config.projectId });
  }
  cachedDb =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? getFirestore(cachedApp, config.firestoreDatabaseId)
      : getFirestore(cachedApp);
  return cachedDb;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Fecha de hoy (YYYY-MM-DD) en hora de Ecuador, sin importar la zona del servidor. */
function todayInQuito(base: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(base);
  return parts;
}

function normalizeDate(value: unknown): string {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [y, m, d] = raw.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return '';
  return raw;
}

function daysBetween(fromISO: string, toISO: string): number {
  const a = normalizeDate(fromISO);
  const b = normalizeDate(toISO);
  if (!a || !b) return Number.NaN;
  const da = Date.UTC(...(a.split('-').map(Number) as [number, number, number]));
  const db = Date.UTC(...(b.split('-').map(Number) as [number, number, number]));
  return Math.round((db - da) / (24 * 60 * 60 * 1000));
}

function addDays(iso: string, days: number): string {
  const clean = normalizeDate(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** "Plan Aura" a partir de "AURA". */
function planLabel(planName: string): string {
  const clean = String(planName || '').trim();
  if (!clean) return 'Plan VESO';
  const lower = clean.toLowerCase();
  const title = lower.charAt(0).toUpperCase() + lower.slice(1);
  return lower.startsWith('plan') ? clean : `Plan ${title}`;
}

/** dd/mm/yyyy a partir de YYYY-MM-DD. */
function dateLabel(iso: string): string {
  const clean = normalizeDate(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

type ReminderKind = 'hoy' | 'manana' | 'en-3-dias';

function reminderKindFor(plan: PlanDoc, todayISO: string): ReminderKind | null {
  if (!plan.confirmedAt) return null;
  if (plan.status === 'anulado' || plan.status === 'inactivo') return null;
  if (plan.deletedAt) return null;
  const due = normalizeDate(plan.nextPaymentDate);
  if (!due) return null;
  // Un plan vencido con gracia ya no avisa.
  const withGrace = addDays(due, PLAN_GRACE_DAYS);
  if (withGrace && todayISO > withGrace) return null;
  const daysLeft = daysBetween(todayISO, due);
  if (!Number.isFinite(daysLeft)) return null;
  if (daysLeft === 0) return 'hoy';
  if (daysLeft === 1) return 'manana';
  if (daysLeft === 3) return 'en-3-dias';
  return null;
}

function buildMessage(plan: PlanDoc, kind: ReminderKind, dueDate: string): { title: string; body: string } {
  const label = planLabel(String(plan.planName || ''));
  const price = Math.max(0, Number(plan.planPrice) || 0).toFixed(2);
  const when = dateLabel(dueDate);
  if (kind === 'hoy') {
    return { title: `Hoy vence tu ${label}`, body: `Tu pago es hoy el ${when} por $${price}.` };
  }
  if (kind === 'manana') {
    return { title: `Mañana vence tu ${label}`, body: `Tu pago es mañana el ${when} por $${price}.` };
  }
  return { title: `Tu ${label} se renueva en 3 días`, body: `Tu pago es el ${when} por $${price}.` };
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function configureWebPush(): { ok: boolean; error?: string } {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const rawSubject = (process.env.VAPID_SUBJECT || 'mailto:notificaciones@vesointegral.com').trim();
  const subject =
    rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://') || rawSubject.startsWith('http://')
      ? rawSubject
      : rawSubject.includes('@')
        ? `mailto:${rawSubject}`
        : 'mailto:notificaciones@vesointegral.com';
  if (!publicKey || !privateKey) {
    return { ok: false, error: 'Faltan VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY en el backend.' };
  }
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch (err) {
    return { ok: false, error: `Configuración VAPID inválida: ${String(err)}` };
  }
  return { ok: true };
}

export function registerPlanReminderRoutes(app: Express): void {
  app.post('/api/plan-reminders/run', async (req: Request, res: Response) => {
    const expected = (process.env.PLAN_REMINDERS_SECRET || '').trim();
    if (!expected) {
      res.status(503).json({ error: 'Falta configurar PLAN_REMINDERS_SECRET en el backend.' });
      return;
    }
    const provided = String(req.header('x-veso-cron-secret') || '').trim();
    if (!provided || !safeEqual(provided, expected)) {
      res.status(401).json({ error: 'Secreto inválido.' });
      return;
    }

    const vapid = configureWebPush();
    // Si el backend tiene las llaves VAPID, envía él mismo. Si no, devuelve los
    // envíos calculados para que los mande quien llama (la función de Netlify,
    // que ya tiene las llaves) con el mismo secreto compartido.
    const sendFromBackend = vapid.ok;

    const todayISO = todayInQuito();
    const deliveries: Array<{
      planId: string;
      kind: ReminderKind;
      endpoint: string;
      keys: { p256dh: string; auth: string };
      subscriptionId: string;
      payload: string;
    }> = [];
    const summary = {
      ok: true,
      mode: sendFromBackend ? 'backend' : 'delegated',
      date: todayISO,
      plansReviewed: 0,
      plansDue: 0,
      alreadySent: 0,
      notificationsSent: 0,
      devicesTargeted: 0,
      devicesFailed: 0,
      staleDevicesRemoved: 0,
      plans: [] as Array<{ id: string; kind: ReminderKind; sent: number; failed: number; skipped?: string }>,
    };

    try {
      const db = getDb();
      const snap = await db
        .collection('planRegistry')
        .where('status', '==', 'activo')
        .limit(MAX_PLANS)
        .get();

      summary.plansReviewed = snap.size;

      for (const doc of snap.docs) {
        const plan = doc.data() as PlanDoc;
        const planId = String(plan.id || doc.id);
        const kind = reminderKindFor(plan, todayISO);
        if (!kind) continue;
        summary.plansDue += 1;

        // Un solo aviso por plan y por día.
        const claimRef = db.collection(REMINDERS_COLLECTION).doc(`${planId}_${todayISO}`);
        if (sendFromBackend) {
          try {
            await claimRef.create({
              planId,
              userId: String(plan.userId || ''),
              kind,
              date: todayISO,
              mode: 'backend',
              createdAt: new Date().toISOString(),
              sent: 0,
              failed: 0,
            });
          } catch {
            summary.alreadySent += 1;
            summary.plans.push({ id: planId, kind, sent: 0, failed: 0, skipped: 'ya se envió hoy' });
            continue;
          }
        } else {
          const existingClaim = await claimRef.get();
          if (existingClaim.exists && (Number((existingClaim.data() || {}).sent) || 0) > 0) {
            summary.alreadySent += 1;
            summary.plans.push({ id: planId, kind, sent: 0, failed: 0, skipped: 'ya se envió hoy' });
            continue;
          }
        }

        const subsSnap = await db
          .collection('pushSubscriptions')
          .where('userId', '==', String(plan.userId || ''))
          .limit(20)
          .get();

        const dueDate = normalizeDate(plan.nextPaymentDate);
        const message = buildMessage(plan, kind, dueDate);
        const payload = JSON.stringify({
          title: message.title,
          body: message.body,
          url: '/?tab=membresias',
          tag: `plan-${planId}-${kind}`,
        });

        let sent = 0;
        let failed = 0;
        const stale: string[] = [];

        if (!sendFromBackend) {
          for (const subDoc of subsSnap.docs) {
            const sub = subDoc.data() as PushSubDoc;
            if (!sub.endpoint || !sub.p256dh || !sub.auth) continue;
            summary.devicesTargeted += 1;
            deliveries.push({
              planId,
              kind,
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
              subscriptionId: subDoc.id,
              payload,
            });
          }
          summary.plans.push({ id: planId, kind, sent: 0, failed: 0, skipped: 'pendiente de envío por Netlify' });
          continue;
        }

        await Promise.allSettled(
          subsSnap.docs.map(async (subDoc) => {
            const sub = subDoc.data() as PushSubDoc;
            if (!sub.endpoint || !sub.p256dh || !sub.auth) return;
            summary.devicesTargeted += 1;
            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                payload,
                { TTL: 86400, urgency: 'high' }
              );
              sent += 1;
            } catch (err) {
              const statusCode = (err as { statusCode?: number })?.statusCode;
              if (statusCode === 404 || statusCode === 410) {
                stale.push(subDoc.id);
              } else {
                failed += 1;
              }
            }
          })
        );

        for (const staleId of stale) {
          await db.collection('pushSubscriptions').doc(staleId).delete().catch(() => undefined);
        }

        summary.notificationsSent += sent;
        summary.devicesFailed += failed;
        summary.staleDevicesRemoved += stale.length;
        summary.plans.push({ id: planId, kind, sent, failed });

        await claimRef
          .set({ sent, failed, staleRemoved: stale.length, finishedAt: new Date().toISOString() }, { merge: true })
          .catch(() => undefined);
      }

      res.status(200).json({ ...summary, deliveries });
    } catch (err) {
      res.status(500).json({ error: `No se pudo ejecutar el aviso de planes: ${String(err)}` });
    }
  });

  // La función de Netlify confirma aquí lo que envió, para que el aviso no se
  // repita el mismo día aunque el envío lo haya hecho ella.
  app.post('/api/plan-reminders/confirm', async (req: Request, res: Response) => {
    const expected = (process.env.PLAN_REMINDERS_SECRET || '').trim();
    if (!expected) {
      res.status(503).json({ error: 'Falta configurar PLAN_REMINDERS_SECRET en el backend.' });
      return;
    }
    const provided = String(req.header('x-veso-cron-secret') || '').trim();
    if (!provided || !safeEqual(provided, expected)) {
      res.status(401).json({ error: 'Secreto inválido.' });
      return;
    }
    const body = (req.body || {}) as {
      date?: string;
      results?: Array<{ planId?: string; kind?: string; userId?: string; sent?: number; failed?: number }>;
    };
    const date = normalizeDate(body.date) || todayInQuito();
    const results = Array.isArray(body.results) ? body.results : [];
    if (results.length === 0) {
      res.status(200).json({ ok: true, saved: 0 });
      return;
    }
    try {
      const db = getDb();
      let saved = 0;
      for (const item of results) {
        const planId = String(item.planId || '').trim();
        if (!planId) continue;
        await db.collection(REMINDERS_COLLECTION).doc(`${planId}_${date}`).set(
          {
            planId,
            userId: String(item.userId || ''),
            kind: String(item.kind || ''),
            date,
            mode: 'delegated',
            sent: Number(item.sent) || 0,
            failed: Number(item.failed) || 0,
            finishedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        saved += 1;
      }
      res.status(200).json({ ok: true, saved });
    } catch (err) {
      res.status(500).json({ error: `No se pudo guardar el registro del aviso: ${String(err)}` });
    }
  });
}
