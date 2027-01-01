import React, { useCallback, useEffect, useState } from 'react';
import { Award, Plus, Trash2 } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';

// Punto 8 del Word: registro de logros de pacientes.
export interface PatientAchievement {
  id: string;
  patientUserId: string;
  patientName: string;
  title: string;
  note: string;
  date: string;
  at?: string;
  createdByName?: string;
}

interface PatientAchievementsProps {
  patientUserId: string;
  patientName?: string;
  canManage: boolean;
}

export const PatientAchievements: React.FC<PatientAchievementsProps> = ({
  patientUserId,
  patientName,
  canManage,
}) => {
  const [items, setItems] = useState<PatientAchievement[]>([]);
  const [visits, setVisits] = useState(0);
  const [milestones, setMilestones] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!patientUserId) {
      setItems([]);
      return;
    }
    try {
      const [res, auto] = await Promise.all([
        apiRequest<{ items: PatientAchievement[] }>('/api/achievements', { useETag: false }),
        apiRequest<{ visits: number; milestones: number[] }>(
          `/api/achievements-auto?patientUserId=${encodeURIComponent(patientUserId)}`,
          { useETag: false }
        ),
      ]);
      const mine = (res.items || [])
        .filter((a) => a.patientUserId === patientUserId)
        .sort((a, b) => String(b.at || b.date || '').localeCompare(String(a.at || a.date || '')));
      setItems(mine);
      setVisits(Number(auto?.visits || 0));
      setMilestones(Array.isArray(auto?.milestones) ? auto.milestones : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los logros.');
    }
  }, [patientUserId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !title.trim() || !patientUserId) return;
    setBusy(true);
    try {
      await apiRequest('/api/achievements', {
        method: 'POST',
        body: JSON.stringify({
          patientUserId,
          patientName: patientName || '',
          title: title.trim(),
          note: note.trim(),
          date: new Date().toISOString().slice(0, 10),
        }),
      });
      setTitle('');
      setNote('');
      clearETagCache('/api/achievements');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el logro.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManage) return;
    try {
      await apiRequest(`/api/achievements/${id}`, { method: 'DELETE' });
      clearETagCache('/api/achievements');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el logro.');
    }
  };

  if (!patientUserId) return null;

  return (
    <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Award className="h-4 w-4 text-[#e290a5]" />
        <h3 className="text-base font-bold text-[#412a56]">Logros</h3>
      </div>
      {error && <p className="text-xs font-semibold text-[#a3243f]">{error}</p>}
      {milestones.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {milestones.map((m) => (
            <span
              key={m}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-[#ffb5c0] bg-[#fff0f3] px-3 py-1.5 text-[11px] font-bold text-[#412a56]"
            >
              <Award className="h-3.5 w-3.5 text-[#e290a5]" />
              {m === 1 ? 'Primera visita' : `${m} visitas`}
            </span>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p className="text-xs text-[#1d1822]/65">Todavía no hay logros registrados.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-2 rounded-2xl border border-[#e5dce9] bg-[#f6f3f8] px-3 py-2"
            >
              <Award className="h-3.5 w-3.5 shrink-0 text-[#e290a5]" />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-[#412a56]">{item.title}</p>
                <p className="text-[10px] text-[#1d1822]/60 tabular-nums">{item.date}</p>
                {item.note ? <p className="text-[10px] text-[#1d1822]/70">{item.note}</p> : null}
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => void handleDelete(item.id)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#412a56] hover:bg-[#fff0f3] cursor-pointer"
                  aria-label="Eliminar logro"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {canManage && (
        <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <label className="block text-[11px] font-semibold text-[#412a56]">Logro</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Completó su tratamiento"
              className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="block text-[11px] font-semibold text-[#412a56]">Nota (opcional)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !title.trim()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar logro
          </button>
        </form>
      )}
    </div>
  );
};

export default PatientAchievements;
