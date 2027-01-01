import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Send, Trash2 } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';
import { createSuggestion, SUGGESTION_CATEGORIES, type SuggestionItem } from '../lib/vesoSuggestions';
import type { PublicUser } from '../lib/types';

// Punto 36 del Word: buzon de sugerencias. El paciente elige el tema y escribe su opinion;
// el personal (empleado, gerente, admin) las ve todas y puede eliminarlas.

interface SuggestionsViewProps {
  user: PublicUser;
}

export const SuggestionsView: React.FC<SuggestionsViewProps> = ({ user }) => {
  const isStaff = ['superadmin', 'admin', 'gerente', 'empleado'].includes(user.role);
  const [category, setCategory] = useState<string>(SUGGESTION_CATEGORIES[0]);
  const [text, setText] = useState('');
  const [items, setItems] = useState<SuggestionItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<{ items: SuggestionItem[] }>('/api/suggestions', { useETag: false }).catch(() => null);
    setItems(res?.items || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await createSuggestion({ category, text }, user);
      setText('');
      clearETagCache('/api/suggestions');
      await load();
      setFeedback({ ok: true, text: '¡Gracias! Tu sugerencia ya le llegó al equipo de VESO.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo enviar la sugerencia.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/suggestions/${id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((i) => i.id !== id));
      setFeedback({ ok: true, text: 'Sugerencia eliminada.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'No se pudo eliminar la sugerencia.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-[#412a56]">
          <MessageSquare className="h-5 w-5 text-[#f29499]" />
          Buzón de sugerencias
        </h2>
        <p className="mt-1 text-xs text-[#1d1822]/70">
          Cuéntanos qué podemos mejorar. Primero elige el tema y después escribe tu sugerencia.
        </p>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="block text-[11px] font-semibold text-[#412a56]">¿Sobre qué es tu sugerencia? *</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            >
              {SUGGESTION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#412a56]">Tu sugerencia *</label>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              placeholder="Escribe aquí tu opinión"
              className="mt-1 w-full rounded-xl border border-[#e5dce9] bg-white px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#412a56] px-5 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            <Send className="h-4 w-4" />
            Enviar sugerencia
          </button>
          {feedback && (
            <p className={`text-xs font-semibold ${feedback.ok ? 'text-[#412a56]' : 'text-red-600'}`}>{feedback.text}</p>
          )}
        </form>
      </div>

      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
        <h3 className="text-base font-bold text-[#412a56]">
          {isStaff ? 'Sugerencias recibidas' : 'Mis sugerencias'}
        </h3>
        {loading ? (
          <p className="py-3 text-center text-sm text-[#1d1822]/65">Cargando…</p>
        ) : items.length === 0 ? (
          <p className="py-3 text-center text-sm text-[#1d1822]/65">Todavía no hay sugerencias.</p>
        ) : (
          <div className="mt-3 divide-y divide-[#e5dce9]">
            {items.map((s) => (
              <div key={s.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#412a56]">
                    {s.category}
                    {isStaff && s.authorName ? (
                      <span className="font-semibold text-[#1d1822]/80"> · {s.authorName}</span>
                    ) : null}
                  </p>
                  <p className="mt-1 whitespace-pre-line text-sm text-[#1d1822]/85">{s.text}</p>
                  <p className="mt-1 text-[11px] text-[#1d1822]/60">
                    {s.createdAt ? new Date(s.createdAt).toLocaleDateString('es-EC') : ''}
                  </p>
                </div>
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => handleDelete(s.id)}
                    disabled={busy}
                    title="Eliminar sugerencia"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 text-xs font-semibold text-red-600 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default SuggestionsView;
