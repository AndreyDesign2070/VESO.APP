/**
 * Contador de lecturas de Firestore para medir consumo real por apertura.
 *
 * Se activa solo con ?diag=1 en la URL (nadie lo ve en uso normal).
 * Suma los documentos que Firestore cobra como lectura:
 *  - getDocs / getDoc: documentos devueltos (1 si el documento existe)
 *  - onSnapshot: tamaño del primer snapshot + documentos cambiados en cada actualización
 */

let enabled = false;
let reads = 0;
let breakdown = new Map<string, number>();
let badge: HTMLElement | null = null;

export function diagEnabled(): boolean {
  return enabled;
}

export function initDiag(): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    enabled = params.get('diag') === '1';
  } catch {
    enabled = false;
  }
  if (!enabled) return;
  const el = document.createElement('div');
  el.id = 'veso-diag';
  el.style.cssText =
    'position:fixed;bottom:8px;left:8px;z-index:99999;background:#412a56;color:#fff;font:12px/1.35 monospace;padding:8px 10px;border-radius:10px;max-width:280px;white-space:pre-wrap;box-shadow:0 2px 10px rgba(0,0,0,.35)';
  el.textContent = 'lecturas: 0';
  document.body.appendChild(el);
  badge = el;
}

export function diagAddReads(n: number, label?: string): void {
  if (!enabled || !n) return;
  reads += n;
  if (label) breakdown.set(label, (breakdown.get(label) || 0) + n);
  render();
}

export function diagLabel(label: string): void {
  if (!enabled) return;
  breakdown.set(label, breakdown.get(label) || 0);
  render();
}

export function diagTotal(): number {
  return reads;
}

export function diagBreakdown(): Record<string, number> {
  return Object.fromEntries(breakdown.entries());
}

function render(): void {
  if (!badge) return;
  const lines = [`lecturas: ${reads}`];
  for (const [label, value] of breakdown.entries()) {
    if (value > 0) lines.push(`${label}: ${value}`);
  }
  badge.textContent = lines.join('\n');
  try {
    (window as unknown as { __vesoDiag?: unknown }).__vesoDiag = {
      total: reads,
      breakdown: diagBreakdown(),
    };
  } catch {
    // ignore
  }
}
