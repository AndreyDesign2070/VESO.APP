import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Plus } from 'lucide-react';
import { apiRequest, clearETagCache } from '../lib/api';

// Punto 9 del Word: el paciente deja como se sintio (durante / despues).
// Otros roles solo leen. Se guardan maximo 5: al sexto se reescribe el mas antiguo.
export interface PatientFeedbackEntry {
  id: string;
  patientUserId: string;
  patientName: string;
  moment: 'durante' | 'despues';
  feeling: string;
  score: number;
  createdAt: string;
  date: string;
}

interface PatientFeedbackProps {
  patientUserId: string;
  isPatient: boolean;
}

export const PatientFeedback: React.FC<PatientFeedbackProps> = ({ patientUserId, isPatient }) => {
  const [items, setItems] = useState<PatientFeedbackEntry[]>([]);
  const [moment, setMoment] = useState<'durante' | 'despues'>('durante');
  const [score, setScore] = useState(4);
  const [feeling, setFeeling] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!patientUserId) {
      setItems([]);
      return;
    }
    try {
      const res = await apiRequest<{ items: PatientFeedbackEntry[] }>(
        `/api/patient-feedback?patientUserId=${encodeURIComponent(patientUserId)}`,
        { useETag: false }
      );
      setItems(Array.isArray(res.items) ? res.items : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el feedback.');
    }
  }, [patientUserId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !feeling.trim() || !isPatient) return;
    setBusy(true);
    try {
      await apiRequest('/api/patient-feedback', {
        method: 'POST',
        body: JSON.stringify({ moment, score, feeling: feeling.trim() }),
      });
      setFeeling('');
      clearETagCache('/api/patient-feedback');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el feedback.');
    } finally {
      setBusy(false);
    }
  };

  if (!patientUserId) return null;

  return (
    <div className="rounded-3xl border border-[#e5dce9] bg-white p-5 space-y-3">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-4 w-4 text-[#e290a5]" />
        <h3 className="text-base font-bold text-[#412a56]">Cómo se sintió</h3>
      </div>
      <p className="text-[11px] text-[#1d1822]/65">
        {isPatient
          ? 'Cuenta cómo te sentiste durante y después de tu tratamiento. Se guardan las 5 últimas respuestas: cuando agregas una sexta, se reemplaza la más antigua.'
          : 'Solo el paciente registra cómo se sintió. Aquí puedes leer sus respuestas.'}
      </p>
      {error && <p className="text-xs font-semibold text-[#a3243f]">{error}</p>}
      {items.length === 0 ? (
        <p className="text-xs text-[#1d1822]/65">Todavía no hay respuestas registradas.</p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="rounded-2xl border border-[#e5dce9] bg-[#f6f3f8] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-lg bg-[#412a56] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                  {item.moment === 'despues' ? 'Después' : 'Durante'}
                </span>
                <span className="text-[11px] font-bold text-[#412a56] tabular-nums">{item.score}/5</span>
              </div>
              {item.feeling ? <p className="mt-1 text-xs text-[#1d1822]/80">{item.feeling}</p> : null}
              <p className="mt-1 text-[10px] text-[#1d1822]/55 tabular-nums">{item.date}</p>
            </div>
          ))}
        </div>
      )}
      {isPatient && (
        <form onSubmit={handleAdd} className="space-y-2 rounded-2xl border border-[#e5dce9] bg-[#f6f3f8] p-3">
          <div className="flex flex-wrap gap-2">
            <select
              value={moment}
              onChange={(e) => setMoment(e.target.value === 'despues' ? 'despues' : 'durante')}
              className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            >
              <option value="durante">Durante el tratamiento</option>
              <option value="despues">Después del tratamiento</option>
            </select>
            <select
              value={score}
              onChange={(e) => setScore(Number(e.target.value))}
              className="min-h-[40px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} de 5
                </option>
              ))}
            </select>
          </div>
          <textarea
            value={feeling}
            onChange={(e) => setFeeling(e.target.value)}
            placeholder="Ej: Sentí un poco de ardor al inicio y luego alivio."
            className="w-full min-h-[70px] rounded-xl border border-[#e5dce9] bg-white px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy || !feeling.trim()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#412a56] px-4 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Guardar respuesta
          </button>
        </form>
      )}
    </div>
  );
};

export default PatientFeedback;
