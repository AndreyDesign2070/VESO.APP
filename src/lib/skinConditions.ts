// Catálogo de condiciones de la piel (enfermedades) que se puede editar sin tocar código.
//
// Vive en la configuración del sitio (config/site, campo `skinConditions`) porque las
// reglas de Firestore no permiten colecciones nuevas y ese documento ya se puede leer
// desde cualquier sesión y guardar desde Configuración. Si el campo no existe, se usa
// la lista de siempre para que nada se rompa.

import { useEffect, useState } from 'react';
import { apiRequest, clearETagCache } from './api';
import type { SiteConfig } from './types';

export const DEFAULT_SKIN_CONDITIONS = [
  'Psoriasis',
  'Vitíligo',
  'Dermatitis atópica',
  'Melasma',
  'Acné',
];

export const MAX_SKIN_CONDITIONS = 40;

function clean(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const value = String(raw || '').trim().slice(0, 60);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= MAX_SKIN_CONDITIONS) break;
  }
  return out;
}

/** Lista vigente: la guardada en Configuración o la de siempre si todavía no hay. */
export function readSkinConditions(config?: Partial<SiteConfig> | null): string[] {
  const saved = clean((config as { skinConditions?: unknown } | null | undefined)?.skinConditions);
  return saved.length > 0 ? saved : DEFAULT_SKIN_CONDITIONS;
}

/** Guarda la lista en la configuración (solo Admin y Gerente pueden escribir ahí). */
export async function saveSkinConditions(conditions: string[]): Promise<string[]> {
  const next = clean(conditions);
  if (next.length === 0) {
    throw new Error('La lista necesita al menos una condición.');
  }
  await apiRequest('/api/config', {
    method: 'PUT',
    body: JSON.stringify({ skinConditions: next }),
  });
  clearETagCache('/api/config');
  return next;
}

/** Carga la lista una vez por pantalla. */
export function useSkinConditions(): {
  conditions: string[];
  setConditions: (next: string[]) => void;
  loading: boolean;
} {
  const [conditions, setConditions] = useState<string[]>(DEFAULT_SKIN_CONDITIONS);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    apiRequest<{ config?: SiteConfig }>('/api/config')
      .then((res) => {
        if (!alive) return;
        setConditions(readSkinConditions(res?.config));
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { conditions, setConditions, loading };
}

/**
 * Texto libre de una condición: si escribió algo que no está en la lista, se guarda
 * tal cual (equivale a la opción "Otra" del pedido).
 */
export function normalizeConditionInput(value: string, conditions: string[]): string {
  const typed = String(value || '').trim().slice(0, 60);
  if (!typed) return '';
  const match = conditions.find((c) => c.toLowerCase() === typed.toLowerCase());
  return match || typed;
}
