import { runPlanReminders } from '../lib/plan-reminders-handler';

/**
 * Disparo manual de los avisos de pago, para probar el envío real sin esperar
 * al cron de las 08:00. Ejecuta exactamente el mismo handler que la función
 * programada (netlify/lib/plan-reminders-handler.ts).
 *
 * Protegida con el mismo secreto compartido que usa el backend:
 *   POST /.netlify/functions/plan-reminders-run
 *   header: x-veso-cron-secret: <PLAN_REMINDERS_SECRET>
 * (también acepta ?secret=... para una prueba rápida desde la terminal)
 */
export default async (req: Request): Promise<Response> => {
  const secret = (process.env.PLAN_REMINDERS_SECRET || '').trim();
  let provided = '';
  try {
    const url = new URL(req.url);
    provided = (req.headers.get('x-veso-cron-secret') || url.searchParams.get('secret') || '').trim();
  } catch {
    provided = (req.headers.get('x-veso-cron-secret') || '').trim();
  }

  if (!secret || provided !== secret) {
    return new Response(JSON.stringify({ ok: false, error: 'No autorizado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const res = await runPlanReminders();
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { 'Content-Type': 'application/json' },
  });
};
