import { runPlanReminders } from '../lib/plan-reminders-handler';

/**
 * Función programada de Netlify: una vez al día dispara los avisos de pago de
 * planes activos como notificación push.
 *
 * El cron vive en netlify.toml
 * ([functions."plan-reminders-scheduled"] schedule = "0 13 * * *" = 08:00 en Ecuador).
 *
 * Toda la lógica está en netlify/lib/plan-reminders-handler.ts, compartida con
 * la función manual (plan-reminders-run.ts) que sirve para probar el envío.
 */
export default async (): Promise<Response> => runPlanReminders();
