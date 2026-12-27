import React, { useEffect, useRef, useState } from 'react';

interface SplashScreenProps {
  imageUrl: string;
  tagline: string;
  onFinish: () => void;
}

const DURATION_MS = 5000;

export const SplashScreen: React.FC<SplashScreenProps> = ({ imageUrl, tagline, onFinish }) => {
  const [ratio, setRatio] = useState(0);
  const onFinishRef = useRef(onFinish);
  const finishedRef = useRef(false);
  const maxRatioRef = useRef(0);

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = Math.max(0, now - start);
      const rawRatio = Math.min(1, elapsed / DURATION_MS);
      // Estrictamente monótono: la barra nunca retrocede ni se reinicia
      if (rawRatio > maxRatioRef.current) {
        maxRatioRef.current = rawRatio;
        setRatio(rawRatio);
      }

      if (elapsed < DURATION_MS) {
        rafId = requestAnimationFrame(tick);
      } else if (!finishedRef.current) {
        finishedRef.current = true;
        maxRatioRef.current = 1;
        setRatio(1);
        onFinishRef.current();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const percent = Math.round(ratio * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#412a56] px-4 py-6 sm:p-8 veso-mesh-bg"
      role="status"
      aria-live="polite"
      aria-label="Cargando VESO Integral"
    >
      {/* Capas ambientales parallax */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -left-16 top-12 h-64 w-64 rounded-full bg-[#ffb5c0]/25 blur-3xl veso-parallax-orb"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 bottom-24 h-72 w-72 rounded-full bg-[#e290a5]/25 blur-3xl veso-parallax-orb-slow"
      />
      {/* Fondo ambiental difuminado */}
      <img
        src={imageUrl || '/splash-veso.jpg'}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover object-center opacity-30 blur-2xl"
        referrerPolicy="no-referrer"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#412a56]/40 via-[#412a56]/15 to-[#412a56]/88" />

      {/* Presentación unificada: imagen principal y barra de carga integradas en un mismo marco */}
      <div className="relative z-10 flex w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[#ffb5c0]/40 bg-[#412a56]/75 shadow-[0_26px_60px_-14px_rgba(29,24,34,0.62)] backdrop-blur-md">
        <div className="relative w-full overflow-hidden bg-[#412a56]">
          <img
            src={imageUrl || '/splash-veso.jpg'}
            alt="VESO Dermatología Integral"
            className="block max-h-[62dvh] w-full object-contain object-center sm:max-h-[64dvh]"
            referrerPolicy="no-referrer"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#412a56] via-[#412a56]/65 to-transparent" />
        </div>

        <div className="bg-gradient-to-b from-[#412a56] to-[#332046] px-5 pb-5 pt-2">
          <p className="text-center font-veso-script text-xl leading-snug text-white">
            {tagline || 'Tu piel en las mejores manos'}
          </p>
          <div className="mt-3 flex items-center justify-between text-xs font-semibold tracking-wide text-[#ffb5c0] tabular-nums">
            <span>Cargando…</span>
            <span>{percent}%</span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-white/20 ring-1 ring-inset ring-white/10">
            <div
              className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#ffb5c0] via-[#ffd0d8] to-[#e290a5] will-change-transform"
              style={{ transform: `scaleX(${ratio})` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
