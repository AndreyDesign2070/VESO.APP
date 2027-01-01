import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Sparkles, Trash2 } from 'lucide-react';
import type { PublicUser, SiteConfig } from '../lib/types';
import {
  buildGalleryItem,
  resolveGalleryMedia,
  saveGallery,
  uploadGalleryPhoto,
} from '../lib/vesoGallery';

interface Props {
  config: SiteConfig;
  user: PublicUser;
  onRefreshData: () => void;
}

// Punto 30: Galeria VESO. Admin y Gerente suben fotos de antes y despues;
// los pacientes (y cualquier visitante con sesion) ven el apartado.
const GalleryView: React.FC<Props> = ({ config, user, onRefreshData }) => {
  const canManage = ['superadmin', 'admin', 'gerente'].includes(user.role);
  const items = useMemo(() => (Array.isArray(config.gallery) ? config.gallery : []), [config.gallery]);

  const [mediaMap, setMediaMap] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [service, setService] = useState('');
  const [note, setNote] = useState('');
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    const refs = new Set<string>();
    items.forEach((it) => {
      if (it.beforeUrl) refs.add(it.beforeUrl);
      if (it.afterUrl) refs.add(it.afterUrl);
    });
    const missing = Array.from(refs).filter((r) => mediaMap[r] === undefined);
    if (missing.length === 0) return;
    (async () => {
      const resolved: Record<string, string> = {};
      for (const ref of missing) {
        resolved[ref] = await resolveGalleryMedia(ref);
      }
      if (alive) setMediaMap((prev) => ({ ...prev, ...resolved }));
    })();
    return () => {
      alive = false;
    };
  }, [items, mediaMap]);

  const handlePublish = async () => {
    if (busy) return;
    if (!title.trim() || !beforeFile || !afterFile) {
      setFeedback({ ok: false, text: 'Pon un título y elige la foto de antes y la de después.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const beforeUrl = await uploadGalleryPhoto(beforeFile);
      const afterUrl = await uploadGalleryPhoto(afterFile);
      const item = buildGalleryItem({
        title,
        service: service.trim() || 'VESO Integral',
        note,
        beforeUrl,
        afterUrl,
        userId: user.id,
        userName: user.fullName,
      });
      await saveGallery([item, ...items]);
      setTitle('');
      setService('');
      setNote('');
      setBeforeFile(null);
      setAfterFile(null);
      setFeedback({ ok: true, text: 'Foto publicada en la galería.' });
      onRefreshData();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo publicar la foto.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveGallery(items.filter((it) => it.id !== id));
      setFeedback({ ok: true, text: 'Foto quitada de la galería.' });
      onRefreshData();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo quitar la foto.' });
    } finally {
      setBusy(false);
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, typeof items>();
    items.forEach((it) => {
      const key = it.service || 'VESO Integral';
      const list = map.get(key) || [];
      list.push(it);
      map.set(key, list);
    });
    return Array.from(map.entries());
  }, [items]);

  return (
    <div className="space-y-6 veso-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#412a56]">Galería VESO</h2>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            Resultados reales de nuestros servicios, con la foto de antes y la de después. Las fotos se publican con
            autorización del paciente.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#ffb5c0] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#412a56]">
          <Sparkles className="h-3.5 w-3.5" /> Antes y después
        </span>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            feedback.ok ? 'bg-[#412a56] text-white' : 'border border-[#e290a5] bg-[#fff0f3] text-[#412a56]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#ffb5c0]" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#412a56]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {canManage && (
        <section className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 sm:p-5 space-y-3">
          <h3 className="flex items-center gap-2 text-base font-bold text-[#412a56]">
            <ImagePlus className="h-5 w-5 text-[#e290a5]" />
            Publicar una foto nueva
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título (ej. Acné · 4 sesiones)"
              className="min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />
            <input
              value={service}
              onChange={(e) => setService(e.target.value)}
              placeholder="Servicio o especialidad (ej. Dermatología)"
              className="min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="rounded-xl border border-[#e5dce9] bg-white p-3 text-xs font-semibold text-[#412a56]">
              Foto de ANTES
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setBeforeFile(e.target.files?.[0] || null)}
                className="mt-1.5 block w-full text-[11px]"
              />
            </label>
            <label className="rounded-xl border border-[#e5dce9] bg-white p-3 text-xs font-semibold text-[#412a56]">
              Foto de DESPUÉS
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setAfterFile(e.target.files?.[0] || null)}
                className="mt-1.5 block w-full text-[11px]"
              />
            </label>
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nota corta (opcional): sesiones, tiempo, zona tratada"
            className="w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
          />
          <button
            type="button"
            disabled={busy}
            onClick={handlePublish}
            className="w-full min-h-[46px] rounded-xl bg-[#412a56] text-sm font-bold text-[#ffb5c0] hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
          >
            {busy ? 'Publicando…' : 'Publicar en la galería'}
          </button>
        </section>
      )}

      {items.length === 0 ? (
        <p className="rounded-3xl bg-[#fff0f3] p-6 text-center text-sm text-[#412a56]/70">
          Todavía no hay fotos publicadas.
        </p>
      ) : (
        grouped.map(([groupName, groupItems]) => (
          <section key={groupName} className="space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#412a56]/70">{groupName}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {groupItems.map((item) => (
                <article
                  key={item.id}
                  className="overflow-hidden rounded-3xl border border-[#e5dce9] bg-white veso-bento-card"
                >
                  <div className="grid grid-cols-2 gap-px bg-[#e5dce9]">
                    {[
                      { label: 'Antes', src: mediaMap[item.beforeUrl] },
                      { label: 'Después', src: mediaMap[item.afterUrl] },
                    ].map((shot) => (
                      <div key={shot.label} className="relative bg-[#fff0f3]">
                        {shot.src ? (
                          <img
                            src={shot.src}
                            alt={`${item.title} · ${shot.label}`}
                            className="h-44 w-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="flex h-44 w-full items-center justify-center text-[11px] font-semibold text-[#412a56]/50">
                            Cargando…
                          </div>
                        )}
                        <span className="absolute left-2 top-2 rounded-lg bg-[#412a56]/85 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ffb5c0]">
                          {shot.label}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="min-w-0 text-sm font-bold text-[#412a56] break-words">{item.title}</h4>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleDelete(item.id)}
                          className="shrink-0 rounded-lg bg-[#fff0f3] p-1.5 text-[#e290a5] cursor-pointer"
                          aria-label="Quitar de la galería"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {item.note && <p className="text-xs text-[#1d1822]/70">{item.note}</p>}
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#412a56]/50">
                      {item.service}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
};

export default GalleryView;
