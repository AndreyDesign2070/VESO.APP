/**
 * Controlador ligero de efectos visuales VESO (Parallax suave por scroll).
 * Solo se activa cuando <html data-veso-fx="on"> está presente y el usuario
 * no tiene activado "prefers-reduced-motion".
 */
export function initVesoFx(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }
  const root = document.documentElement;
  if (root.dataset.vesoFx !== 'on') {
    return () => undefined;
  }

  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (reducedQuery?.matches) {
    root.style.setProperty('--veso-scroll-y', '0px');
    root.style.setProperty('--veso-scroll-shift', '0');
    return () => undefined;
  }

  let rafId = 0;
  const applyScroll = () => {
    rafId = 0;
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    const clamped = Math.min(900, Math.max(0, y));
    root.style.setProperty('--veso-scroll-y', `${clamped.toFixed(1)}px`);
    root.style.setProperty('--veso-scroll-shift', (clamped / 900).toFixed(4));
  };

  const onScroll = () => {
    if (rafId) return;
    rafId = window.requestAnimationFrame(applyScroll);
  };

  applyScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  return () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    root.style.removeProperty('--veso-scroll-y');
    root.style.removeProperty('--veso-scroll-shift');
  };
}
