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
    <div className="relative w-full overflow-hidden border-b border-[#e5dce9] bg-[#f6f3f8] py-2 veso-glass-nav">
      <div className="veso-marquee-parallax">
        <div className="veso-marquee-track gap-2.5 px-2.5">
          {looped.map((partner, idx) => (
            <button
              key={`${partner.id}-${idx}`}
              type="button"
              onClick={() => onSelect(partner)}
              title={partner.category ? `${partner.name} · ${partner.category}` : partner.name}
              className="flex h-[90px] w-[140px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-[#e5dce9] bg-white px-2 text-center transition-colors hover:border-[#e290a5] cursor-pointer veso-bento-card"
            >
              {partner.logoUrl && !brokenLogos[partner.id] ? (
                <img
                  src={partner.logoUrl}
                  alt={partner.name}
                  className="h-9 w-9 shrink-0 rounded-full object-cover"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setBrokenLogos((prev) => ({ ...prev, [partner.id]: true }))
                  }
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#412a56] text-[11px] font-bold text-white">
                  {partner.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <p className="veso-collab-name w-full text-[11px] font-bold leading-[1.15] text-[#412a56]">
                {partner.name}
              </p>
              {partner.category ? (
                <p className="veso-collab-cat w-full truncate text-[10px] uppercase tracking-wide text-[#1d1822]/60">
                  {partner.category}
                </p>
              ) : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
