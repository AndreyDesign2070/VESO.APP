import React, { useEffect, useState } from 'react';

/**
 * Punto 42 del Word: dibuja un diseno subido en Configuracion (VESO Wallet, presentacion
 * de especialidad, planes o gift card). El diseno vive en Google Drive y la app solo
 * guarda el enlace: nunca una copia en base64 dentro de la base.
 *
 * Si el enlace falla o la imagen no carga, este componente no pinta nada y la tarjeta
 * se ve con su diseno por defecto. Nunca se muestra una imagen rota.
 */
export const VesoDesignImage: React.FC<{
  src?: string | null;
  alt: string;
  className?: string;
}> = ({ src, alt, className }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) return null;

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
};

export default VesoDesignImage;
