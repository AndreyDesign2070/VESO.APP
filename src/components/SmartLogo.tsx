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

const trimmedCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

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

async function buildTrimmed(url: string): Promise<string | null> {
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
  const out = document.createElement('canvas');
  out.width = trimmedWidth + pad * 2;
  out.height = trimmedHeight + pad * 2;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(canvas, left, top, trimmedWidth, trimmedHeight, pad, pad, trimmedWidth, trimmedHeight);
  return out.toDataURL('image/png');
}

export function getTrimmedLogoUrl(url: string): Promise<string | null> {
  if (trimmedCache.has(url)) return Promise.resolve(trimmedCache.get(url) ?? null);
  const existing = inFlight.get(url);
  if (existing) return existing;
  const job = buildTrimmed(url)
    .then((result) => {
      if (result) trimmedCache.set(url, result);
      return result;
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
  onError?: () => void;
}

export const SmartLogo: React.FC<SmartLogoProps> = ({ src, alt, className, onError }) => {
  const [displaySrc, setDisplaySrc] = useState<string>(() => trimmedCache.get(src) || src);

  useEffect(() => {
    let alive = true;
    const cached = trimmedCache.get(src);
    if (cached) {
      setDisplaySrc(cached);
      return () => {
        alive = false;
      };
    }
    setDisplaySrc(src);
    void getTrimmedLogoUrl(src).then((trimmed) => {
      if (!alive || !trimmed) return;
      setDisplaySrc(trimmed);
    });
    return () => {
      alive = false;
    };
  }, [src]);

  return (
    <img
      src={displaySrc}
      alt={alt}
      className={className}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={onError}
    />
  );
};

export default SmartLogo;
