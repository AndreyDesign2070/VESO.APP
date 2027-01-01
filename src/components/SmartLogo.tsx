import React, { useEffect, useState } from 'react';

/**
 * Punto 6 del Word (segunda vuelta): los logos de colaboradores venian con mucho aire
 * alrededor y quedaban encogidos dentro de la tarjeta. Aqui se recorta el margen
 * sobrante (transparente o blanco del borde, nunca el blanco interior) y se deja el
 * dibujo ocupando el area completa, con contencion en un cuadrado para no deformarlo.
 *
 * Si el navegador no deja leer los pixeles (imagen de otro dominio sin CORS) se usa
 * la imagen original tal cual: nunca se rompe la franja.
 */

export interface TrimmedLogo {
  url: string;
  width: number;
  height: number;
  ratio: number;
}

const trimmedCache = new Map<string, TrimmedLogo>();
const inFlight = new Map<string, Promise<TrimmedLogo | null>>();

const WHITE_EDGE = 244;
const MIN_ALPHA = 18;

function loadImage(url: string, crossOrigin: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar el logo.'));
    img.src = url;
  });
}

async function buildTrimmed(url: string): Promise<TrimmedLogo | null> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(url, true);
  } catch {
    return null; // sin CORS no se puede leer el lienzo: se deja el original
  }
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!width || !height) return null;

  const maxSide = 512;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const cw = Math.max(1, Math.round(width * scale));
  const ch = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, cw, ch);

  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, cw, ch).data;
  } catch {
    return null; // lienzo contaminado
  }

  const isBackground = (index: number) => {
    const alpha = pixels[index + 3];
    if (alpha < MIN_ALPHA) return true;
    return pixels[index] > WHITE_EDGE && pixels[index + 1] > WHITE_EDGE && pixels[index + 2] > WHITE_EDGE;
  };
  const rowIsBackground = (y: number) => {
    for (let x = 0; x < cw; x += 1) if (!isBackground((y * cw + x) * 4)) return false;
    return true;
  };
  const columnIsBackground = (x: number) => {
    for (let y = 0; y < ch; y += 1) if (!isBackground((y * cw + x) * 4)) return false;
    return true;
  };

  let top = 0;
  let bottom = ch - 1;
  let left = 0;
  let right = cw - 1;
  while (top < bottom && rowIsBackground(top)) top += 1;
  while (bottom > top && rowIsBackground(bottom)) bottom -= 1;
  while (left < right && columnIsBackground(left)) left += 1;
  while (right > left && columnIsBackground(right)) right -= 1;

  const trimmedWidth = right - left + 1;
  const trimmedHeight = bottom - top + 1;
  if (trimmedWidth <= 0 || trimmedHeight <= 0) return null;
  if (trimmedWidth === cw && trimmedHeight === ch) return null; // ya venia justo

  const pad = Math.max(1, Math.round(Math.max(trimmedWidth, trimmedHeight) * 0.02));
  const outWidth = trimmedWidth + pad * 2;
  const outHeight = trimmedHeight + pad * 2;
  const out = document.createElement('canvas');
  out.width = outWidth;
  out.height = outHeight;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(canvas, left, top, trimmedWidth, trimmedHeight, pad, pad, trimmedWidth, trimmedHeight);
  return { url: out.toDataURL('image/png'), width: outWidth, height: outHeight, ratio: outWidth / outHeight };
}

/** Mide la imagen ya recortada (o la original si no habia nada que recortar). */
function measure(img: HTMLImageElement, url: string): TrimmedLogo {
  const width = img.naturalWidth || 1;
  const height = img.naturalHeight || 1;
  return { url, width, height, ratio: width / height };
}

/** Recorta el logo en el momento de subirlo: se guarda ya limpio, sin aire alrededor. */
export async function trimLogoFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(file);
    });
    const trimmed = await buildTrimmed(dataUrl);
    if (!trimmed) return file;
    const blob = await (await fetch(trimmed.url)).blob();
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'logo';
    return new File([blob], `${baseName}.png`, { type: 'image/png' });
  } catch {
    return file;
  }
}

export function getTrimmedLogo(url: string): Promise<TrimmedLogo | null> {
  const cached = trimmedCache.get(url);
  if (cached) return Promise.resolve(cached);
  const existing = inFlight.get(url);
  if (existing) return existing;
  const job = buildTrimmed(url)
    .then(async (result) => {
      if (result) {
        trimmedCache.set(url, result);
        return result;
      }
      // Sin recorte: se devuelve la original con su proporcion real.
      try {
        const img = await loadImage(url, false);
        const measured = measure(img, url);
        trimmedCache.set(url, measured);
        return measured;
      } catch {
        return null;
      }
    })
    .catch(() => null)
    .finally(() => {
      inFlight.delete(url);
    });
  inFlight.set(url, job);
  return job;
}

interface SmartLogoProps {
  src: string;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  onError?: () => void;
  /** Proporcion (ancho / alto) del logo ya recortado, para que la tarjeta acompanie su forma. */
  onAspect?: (ratio: number) => void;
}

export const SmartLogo: React.FC<SmartLogoProps> = ({ src, alt, className, style, onError, onAspect }) => {
  const [displaySrc, setDisplaySrc] = useState<string>(() => trimmedCache.get(src)?.url || src);

  useEffect(() => {
    let alive = true;
    const cached = trimmedCache.get(src);
    if (cached) {
      setDisplaySrc(cached.url);
      onAspect?.(cached.ratio);
      return () => {
        alive = false;
      };
    }
    setDisplaySrc(src);
    void getTrimmedLogo(src).then((trimmed) => {
      if (!alive || !trimmed) return;
      setDisplaySrc(trimmed.url);
      onAspect?.(trimmed.ratio);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  return (
    <img
      src={displaySrc}
      alt={alt}
      className={className}
      style={style}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={onError}
    />
  );
};

export default SmartLogo;
