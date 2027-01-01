import React, { useState } from 'react';
import type { CollaboratorPartner } from '../lib/types';
import { SmartLogo } from './SmartLogo';

interface CollaboratorMarqueeProps {
  collaborators: CollaboratorPartner[];
  onSelect: (partner: CollaboratorPartner) => void;
}

// Punto 6 del Word: franja de colaboradores con mejor presentacion y logos pequenos,
// mostrando solo logo, nombre y categoria.
export const CollaboratorMarquee: React.FC<CollaboratorMarqueeProps> = ({ collaborators, onSelect }) => {
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});
  // Punto 6: la tarjeta sigue la forma del logo. Misma altura para todas, ancho segun el logo.
  const [logoRatios, setLogoRatios] = useState<Record<string, number>>({});
  const CARD_HEIGHT = 112;
  const LOGO_HEIGHT = 64;
  const cardWidth = (id: string) => {
    const ratio = logoRatios[id] || 1;
    const logoWidth = Math.min(168, Math.max(40, LOGO_HEIGHT * ratio));
    return Math.round(Math.min(200, Math.max(104, logoWidth + 28)));
  };
  if (collaborators.length === 0) return null;
  // Duplicar lista para bucle continuo suave hacia la izquierda
  const looped = [...collaborators, ...collaborators];

  return (
    <div className="relative w-full overflow-hidden border-b border-[#e5dce9] bg-[#f6f3f8] py-2.5 veso-glass-nav">
      <div className="veso-marquee-parallax">
        <div className="veso-marquee-track gap-2.5 px-3">
          {looped.map((partner, idx) => (
            <button
              key={`${partner.id}-${idx}`}
              type="button"
              onClick={() => onSelect(partner)}
              title={partner.category ? `${partner.name} · ${partner.category}` : partner.name}
              style={{ height: CARD_HEIGHT, width: cardWidth(partner.id) }}
              className="flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-[#e5dce9] bg-white px-2 py-2 text-center transition-colors hover:border-[#e290a5] cursor-pointer veso-bento-card"
            >
              {partner.logoUrl && !brokenLogos[partner.id] ? (
                <SmartLogo
                  src={partner.logoUrl}
                  alt={partner.name}
                  className="shrink-0 rounded-xl object-contain"
                  style={{
                    height: LOGO_HEIGHT,
                    width: Math.min(168, Math.max(40, LOGO_HEIGHT * (logoRatios[partner.id] || 1))),
                  }}
                  onAspect={(ratio) =>
                    setLogoRatios((prev) => (prev[partner.id] === ratio ? prev : { ...prev, [partner.id]: ratio }))
                  }
                  onError={() =>
                    setBrokenLogos((prev) => ({ ...prev, [partner.id]: true }))
                  }
                />
              ) : (
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-[#412a56] text-sm font-bold text-white">
                  {partner.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <p className="veso-collab-name w-full text-[11px] font-bold leading-[1.15] text-[#412a56]">
                {partner.name}
              </p>
              {partner.category ? (
                <p className="veso-collab-cat w-full truncate text-[9px] uppercase tracking-wide text-[#1d1822]/60">
                  {partner.category}
                </p>
              ) : null}
            </button>
          ))}
        </div>
      </div>
      {/* Difuminado en los bordes: la franja entra y sale suave, sin cortes secos */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-[#f6f3f8] to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[#f6f3f8] to-transparent" />
    </div>
  );
};
