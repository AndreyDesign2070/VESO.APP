import React, { useEffect, useState } from 'react';
import { Instagram, Facebook, Music2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { SiteConfig } from '../lib/types';

// Punto 35 del Word: iconos de redes sociales como botones, con los links
// configurables desde el panel (Admin, Gerente y Empleado).

const clean = (v?: string) => String(v || '').trim();

// Si el usuario pega "instagram.com/veso" sin https, se completa solo.
const normalizeUrl = (v: string) => {
  const t = v.trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t.replace(/^\/+/, '')}`;
};

interface SocialLinksButtonsProps {
  config?: SiteConfig | null;
  className?: string;
}

export const SocialLinksButtons: React.FC<SocialLinksButtonsProps> = ({ config, className }) => {
  const items = [
    {
      id: 'instagram',
      label: 'Instagram',
      url: normalizeUrl(clean(config?.contactInstagram)),
      icon: <Instagram className="h-4 w-4" />,
    },
    {
      id: 'facebook',
      label: 'Facebook',
      url: normalizeUrl(clean(config?.contactFacebook)),
      icon: <Facebook className="h-4 w-4" />,
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      url: normalizeUrl(clean(config?.contactTikTok)),
      icon: <Music2 className="h-4 w-4" />,
    },
  ].filter((i) => i.url);

  if (items.length === 0) return null;

  return (
    <div className={`flex items-center justify-center gap-2 ${className || ''}`}>
      {items.map((i) => (
        <a
          key={i.id}
          href={i.url}
          target="_blank"
          rel="noreferrer"
          aria-label={i.label}
          title={i.label}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[#e5dce9] bg-white text-[#412a56] transition-colors hover:bg-[#412a56] hover:text-white"
        >
          {i.icon}
        </a>
      ))}
    </div>
  );
};

interface SocialLinksEditorProps {
  config?: SiteConfig | null;
  onSaved?: () => void;
}

export const SocialLinksEditor: React.FC<SocialLinksEditorProps> = ({ config, onSaved }) => {
  const [instagram, setInstagram] = useState(clean(config?.contactInstagram));
  const [facebook, setFacebook] = useState(clean(config?.contactFacebook));
  const [tiktok, setTiktok] = useState(clean(config?.contactTikTok));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setInstagram(clean(config?.contactInstagram));
    setFacebook(clean(config?.contactFacebook));
    setTiktok(clean(config?.contactTikTok));
  }, [config?.contactInstagram, config?.contactFacebook, config?.contactTikTok]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/social-links', {
        method: 'PUT',
        body: JSON.stringify({ instagram, facebook, tiktok }),
      });
      setFeedback({ ok: true, text: 'Enlaces guardados. Los botones ya se ven en el menú lateral.' });
      onSaved?.();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudieron guardar los enlaces.' });
    } finally {
      setBusy(false);
    }
  };

  const fields = [
    { label: 'Instagram', value: instagram, set: setInstagram, ph: 'https://instagram.com/tu-cuenta' },
    { label: 'Facebook', value: facebook, set: setFacebook, ph: 'https://facebook.com/tu-pagina' },
    { label: 'TikTok', value: tiktok, set: setTiktok, ph: 'https://tiktok.com/@tu-cuenta' },
  ];

  return (
    <form onSubmit={handleSave} className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
      <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
        <Instagram className="h-5 w-5 text-[#ffb5c0]" />
        Redes sociales
      </h3>
      <p className="text-xs text-[#1d1822]/70">
        Pega el enlace de cada red. Los botones aparecen en el menú lateral y solo se muestran las redes que tengan
        enlace.
      </p>
      {fields.map((f) => (
        <div key={f.label}>
          <label className="block text-[11px] font-semibold text-[#412a56]">{f.label}</label>
          <input
            type="text"
            value={f.value}
            onChange={(e) => f.set(e.target.value)}
            placeholder={f.ph}
            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
          />
        </div>
      ))}
      <button
        type="submit"
        disabled={busy}
        className="min-h-[42px] rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
      >
        {busy ? 'Guardando…' : 'Guardar enlaces'}
      </button>
      {feedback && (
        <p className={`text-xs font-semibold ${feedback.ok ? 'text-[#412a56]' : 'text-red-600'}`}>{feedback.text}</p>
      )}
    </form>
  );
};
