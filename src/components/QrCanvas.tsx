import React, { useEffect, useRef } from 'react';
import QRCode from 'qrcode';

interface QrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

export const QrCanvas: React.FC<QrCanvasProps> = ({ value, size = 180, className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!canvasRef.current || !value) return;
    QRCode.toCanvas(
      canvasRef.current,
      value,
      {
        width: size,
        margin: 2,
        color: {
          dark: '#412a56',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'M',
      },
      () => undefined
    );
  }, [value, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className={`rounded-2xl border border-[#e5dce9] bg-white ${className}`}
      aria-label={`Código QR para ${value}`}
    />
  );
};
