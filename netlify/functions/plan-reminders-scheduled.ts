/**
 * Función programada de Netlify: una vez al día llama al backend de Cloud Run
 * para que envíe los avisos de pago de planes activos como notificación push.
 *
 * No calcula nada aquí: solo dispara. El backend lee Firestore y envía el push
 * con las llaves VAPID. El cron vive en netlify.toml
 * ([functions."plan-reminders-scheduled"] schedule = "0 13 * * *", 08:00 en Ecuador).
 */
export default async (): Promise<Response> => {
  const secret = (process.env.PLAN_REMINDERS_SECRET || '').trim();
  const target = (
    process.env.PLAN_REMINDERS_URL || 'https://veso-backend-alzjekdg5a-ue.a.run.app/api/plan-reminders/run'
  ).trim();

  if (!secret) {
    console.error('[plan-reminders] Falta PLAN_REMINDERS_SECRET en las variables de Netlify.');
    return new Response(JSON.stringify({ ok: false, error: 'Falta PLAN_REMINDERS_SECRET.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-veso-cron-secret': secret },
      body: JSON.stringify({ source: 'netlify-scheduled' }),
    });
    const text = await res.text();
    console.log('[plan-reminders]', res.status, text.slice(0, 800));
    return new Response(JSON.stringify({ ok: res.ok, status: res.status, result: text.slice(0, 2000) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('[plan-reminders] Error llamando al backend:', String(err));
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
