// Sonido único de notificación VESO Integral (Web Audio API, sin descargas extra)
let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

const VIBRATION_PREF_KEY = 'veso_notif_vibration';

export function getVibrationEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const saved = window.localStorage.getItem(VIBRATION_PREF_KEY);
  return saved === null ? true : saved === 'true';
}

export function setVibrationEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(VIBRATION_PREF_KEY, enabled ? 'true' : 'false');
}

export function playVesoNotificationSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Firma acústica elegante de VESO (ligeramente más audible sin ser estridente)
    const notes = [
      { freq: 659.25, start: 0, dur: 0.2, vol: 0.32 },
      { freq: 987.77, start: 0.12, dur: 0.22, vol: 0.27 },
      { freq: 1318.5, start: 0.24, dur: 0.38, vol: 0.22 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.vol, now + n.start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Silenciar si el navegador bloquea audio sin gesto previo
  }
}

export async function requestSystemNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export async function showSystemNotification(title: string, body: string, url = '/'): Promise<void> {
  playVesoNotificationSound();
  if (getVibrationEnabled() && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([220, 90, 220, 90, 160]);
    } catch {
      // ignore
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg && reg.active) {
      reg.active.postMessage({
        type: 'SHOW_VESO_NOTIFICATION',
        title,
        body,
        url,
        tag: `veso-${Date.now()}`,
      });
      return;
    }
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    // Fallback silencioso
  }
}
