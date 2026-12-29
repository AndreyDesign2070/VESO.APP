import React, { useState } from 'react';
import type { CollaboratorPartner } from '../lib/types';

interface CollaboratorMarqueeProps {
  collaborators: CollaboratorPartner[];
  onSelect: (partner: CollaboratorPartner) => void;
}

export const CollaboratorMarquee: React.FC<CollaboratorMarqueeProps> = ({ collaborators, onSelect }) => {
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});
  if (collaborators.length === 0) return null;
  // Duplicar lista para bucle continuo suave hacia la izquierda
  const looped = [...collaborators, ...collaborators];

  return (
    <div className="relative w-full overflow-hidden border-b border-[#e5dce9] bg-[#f6f3f8] py-2.5 veso-glass-nav">
      <div className="veso-marquee-parallax">
        <div className="veso-marquee-track gap-3 px-3">
          {looped.map((partner, idx) => (
            <button
              key={`${partner.id}-${idx}`}
              type="button"
              onClick={() => onSelect(partner)}
              className="flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-2xl border border-[#e5dce9] bg-white px-3.5 py-2 text-left transition-colors hover:border-[#e290a5] cursor-pointer veso-bento-card"
            >
              {partner.logoUrl && !brokenLogos[partner.id] ? (
                <img
                  src={partner.logoUrl}
                  alt={partner.name}
                  className="h-7 w-7 rounded-full object-cover"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setBrokenLogos((prev) => ({ ...prev, [partner.id]: true }))
                  }
                />
              ) : (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#412a56] text-xs font-bold text-white">
                  {partner.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <div className="leading-tight">
                <p className="whitespace-nowrap text-xs font-bold text-[#412a56]">{partner.name}</p>
                <p className="whitespace-nowrap text-[11px] text-[#1d1822]/65">{partner.category}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
