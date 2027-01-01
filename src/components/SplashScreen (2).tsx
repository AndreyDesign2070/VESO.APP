import React, { useCallback, useEffect, useRef, useState } from 'react';

interface SplashScreenProps {
  imageUrl: string;
  /** Video de la pantalla de inicio (mp4 vertical). Si existe, se reproduce en lugar de la imagen. */
  videoUrl?: string;
  tagline?: string;
  onFinish: () => void;
}

const DURATION_MS = 5000;
export const DEFAULT_SPLASH_IMAGE_URL = '/assets/aistudio/IMAGEN_1_1f1d66ea.jpg';

const SPINNER_SPOKES: Array<{ angle: number; color: string }> = [
  { angle: 0, color: '#412a56' },
  { angle: 30, color: '#582f62' },
  { angle: 60, color: '#783c76' },
  { angle: 90, color: '#a8518c' },
  { angle: 120, color: '#ce6c9f' },
  { angle: 150, color: '#ea8ab1' },
  { angle: 180, color: '#f195bb' },
  { angle: 210, color: '#dc81a7' },
  { angle: 240, color: '#b96792' },
  { angle: 270, color: '#8f4775' },
  { angle: 300, color: '#683465' },
  { angle: 330, color: '#4c2a59' },
];

export const SplashScreen: React.FC<SplashScreenProps> = ({ imageUrl, videoUrl, onFinish }) => {
  const [ratio, setRatio] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const onFinishRef = useRef(onFinish);
  const finishedRef = useRef(false);
  const maxRatioRef = useRef(0);

  const resolvedImageUrl =
    !imageUrl || imageUrl === '/splash-veso.jpg' ? DEFAULT_SPLASH_IMAGE_URL : imageUrl;

  // Punto 1 del Word: la pantalla de inicio es el video. La imagen queda como póster y respaldo.
  const resolvedVideoUrl = videoUrl && !videoFailed ? videoUrl : '';
  // Si hay video, la barra de carga lo acompaña y solo cierra antes por seguridad.
  const durationMs = resolvedVideoUrl ? 12000 : DURATION_MS;

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    maxRatioRef.current = 1;
    setRatio(1);
    onFinishRef.current();
  }, []);

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = Math.max(0, now - start);
      const rawRatio = Math.min(1, elapsed / durationMs);
      // Estrictamente monótono: la barra nunca retrocede ni se reinicia
      if (rawRatio > maxRatioRef.current) {
        maxRatioRef.current = rawRatio;
        setRatio(rawRatio);
      }

      if (elapsed < durationMs) {
        rafId = requestAnimationFrame(tick);
      } else {
        finish();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [durationMs, finish]);

  const widthPct = `${(ratio * 100).toFixed(2)}%`;

  // Pantalla de inicio con video (punto 1 del Word): el video va tal cual, sin recortar,
  // y los bordes del propio video estirados arriba y abajo llenan la pantalla del telefono.
  // "Cargando..." va encima del video, abajo.
  if (resolvedVideoUrl) {
    return (
      <div
        className="fixed inset-0 z-50 overflow-hidden bg-[#3e2b56]"
        role="status"
        aria-live="polite"
        aria-label="Cargando VESO Integral"
      >
        <video
          src={resolvedVideoUrl}
          poster={resolvedImageUrl}
          autoPlay
          muted
          playsInline
          preload="auto"
          aria-label="VESO Dermatología Integral"
          className="absolute inset-0 h-full w-full object-cover object-center"
          onEnded={finish}
          onError={() => setVideoFailed(true)}
        />
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center bg-gradient-to-t from-[#2b1c3d]/75 via-[#2b1c3d]/30 to-transparent px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-12">
          <svg
            viewBox="0 0 64 64"
            className="h-11 w-11 animate-[spin_1.2s_linear_infinite] drop-shadow sm:h-12 sm:w-12"
            aria-hidden="true"
          >
            {SPINNER_SPOKES.map((spoke) => (
              <rect
                key={spoke.angle}
                x="29.4"
                y="4"
                width="5.2"
                height="13"
                rx="2.6"
                ry="2.6"
                fill={spoke.color === '#412a56' ? '#ffffff' : spoke.color}
                transform={`rotate(${spoke.angle} 32 32)`}
              />
            ))}
          </svg>
          <p className="mt-1 text-center text-[22px] font-semibold italic leading-tight tracking-tight text-white drop-shadow sm:text-2xl">
            Cargando...
          </p>
          <div
            className="mt-2 h-3.5 w-full max-w-[420px] overflow-hidden rounded-full border border-white/45 bg-white/25 sm:h-4"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
          >
            <div
              className="h-full rounded-full bg-white will-change-[width]"
              style={{ width: widthPct, minWidth: ratio > 0 ? '14px' : '0px' }}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-white"
      role="status"
      aria-live="polite"
      aria-label="Cargando VESO Integral"
    >
      {/* Brillo ambiental muy sutil en los bordes externos para pantallas anchas */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 top-0 hidden h-80 w-80 rounded-full bg-[#ffb5c0]/20 blur-3xl sm:block"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 bottom-0 hidden h-80 w-80 rounded-full bg-[#412a56]/10 blur-3xl sm:block"
      />

      {/* Composición integrada edge-to-edge en celular y centrada con proporción limpia en escritorio */}
      <div className="relative z-10 flex h-dvh w-full flex-col bg-white sm:max-w-[460px] sm:shadow-2xl">
        <div className="relative flex min-h-0 flex-1 w-full items-center justify-center overflow-hidden bg-white">
          {resolvedVideoUrl ? (
            <video
              src={resolvedVideoUrl}
              poster={resolvedImageUrl}
              autoPlay
              muted
              playsInline
              preload="auto"
              aria-label="VESO Dermatología Integral"
              className="h-full w-full object-cover object-center"
              onEnded={finish}
              onError={() => setVideoFailed(true)}
            />
          ) : (
            <img
              src={resolvedImageUrl}
              alt="VESO Dermatología Integral — Tu piel en las mejores manos"
              className="h-full w-full object-cover object-top"
              referrerPolicy="no-referrer"
            />
          )}
          {/* Degradado suave blanco en la parte inferior para fundir la imagen con el bloque de carga */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white via-white/80 to-transparent"
          />
        </div>

        {/* Bloque de carga: spinner radial morado-rosa, "Cargando..." cursiva y barra cápsula morada */}
        <div className="relative z-10 -mt-3 flex w-full shrink-0 flex-col items-center bg-white px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1 sm:pb-6">
          <svg
            viewBox="0 0 64 64"
            className="h-11 w-11 animate-[spin_1.2s_linear_infinite] sm:h-12 sm:w-12"
            aria-hidden="true"
          >
            {SPINNER_SPOKES.map((spoke) => (
              <rect
                key={spoke.angle}
                x="29.4"
                y="4"
                width="5.2"
                height="13"
                rx="2.6"
                ry="2.6"
                fill={spoke.color}
                transform={`rotate(${spoke.angle} 32 32)`}
              />
            ))}
          </svg>

          <p className="mt-1 text-center text-[22px] font-semibold italic leading-tight tracking-tight text-[#412a56] sm:text-2xl">
            Cargando...
          </p>

          <div
            className="mt-2 h-3.5 w-full overflow-hidden rounded-full border border-[#dfd5e6] bg-white sm:h-4"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
          >
            <div
              className="h-full rounded-full bg-[#412a56] will-change-[width]"
              style={{
                width: widthPct,
                minWidth: ratio > 0 ? '14px' : '0px',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
