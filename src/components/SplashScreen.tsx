import React, { useEffect, useState } from 'react';

interface SplashScreenProps {
  imageUrl: string;
  tagline: string;
  onFinish: () => void;
}

const DURATION_MS = 5000;

export const SplashScreen: React.FC<SplashScreenProps> = ({ imageUrl, tagline, onFinish }) => {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, Math.round((elapsed / DURATION_MS) * 100));
      setProgress(pct);
      if (elapsed < DURATION_MS) {
        rafId = requestAnimationFrame(tick);
      } else {
        window.setTimeout(onFinish, 120);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [onFinish]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#412a56] veso-mesh-bg"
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
      {/* Fondo adaptable a cualquier relación de aspecto */}
      <img
        src={imageUrl || '/splash-veso.jpg'}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full scale-110 object-cover object-center opacity-35 blur-2xl"
        referrerPolicy="no-referrer"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[#412a56]/35 via-transparent to-[#412a56]/80" />

      {/* Imagen principal adaptada proporcionalmente a cualquier dispositivo */}
      <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-3 pt-4 pb-32 sm:px-6">
        <img
          src={imageUrl || '/splash-veso.jpg'}
          alt="VESO Dermatología Integral"
          className="max-h-full max-w-full rounded-2xl object-contain object-center shadow-2xl"
          referrerPolicy="no-referrer"
        />
      </div>

      {/* Barra de carga real de 5 segundos integrada en la parte inferior */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col items-center bg-gradient-to-t from-[#412a56] via-[#412a56]/92 to-transparent px-6 pb-8 pt-12 sm:pb-10">
        <div className="w-full max-w-sm rounded-3xl px-5 py-4 veso-glass-dark">
          <p className="mb-2 text-center text-sm font-semibold tracking-wide text-white tabular-nums">
            Cargando… {progress}%
          </p>
          <div className="h-3 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full rounded-full bg-[#ffb5c0] transition-[width] duration-100 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="mt-3 text-center font-veso-script text-xl text-white">
            {tagline || 'Tu piel en las mejores manos'}
          </p>
        </div>
      </div>
    </div>
  );
};
