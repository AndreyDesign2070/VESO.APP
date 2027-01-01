// Catálogo de condiciones de la piel (enfermedades) que se puede editar sin tocar código.
//
// Vive en la configuración del sitio (config/site, campo `skinConditions`) porque las
// reglas de Firestore no permiten colecciones nuevas y ese documento ya se puede leer
// desde cualquier sesión y guardar desde Configuración. Si el campo no existe, se usa
// la lista de siempre para que nada se rompa.

import { useEffect, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { apiRequest, clearETagCache } from './api';
import { firebaseAuth, firestoreDb } from './firebase';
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

/**
 * Documento propio del catálogo (config/skinCatalog).
 *
 * Sirve para que también las doctoras (rol Empleado) puedan mantener la lista: ese rol
 * no puede escribir config/site (solo Admin y Gerente), pero sí un documento pensado
 * para el catálogo. Se lee sin sesión para que el registro público también lo vea.
 * Mientras las reglas de Firebase no incluyan ese documento, la app usa config/site y
 * la lista la editan Admin y Gerente.
 */
const CATALOG_DOC = ['config', 'skinCatalog'] as const;

async function readCatalogDoc(): Promise<string[]> {
  try {
    const snap = await getDoc(doc(firestoreDb, CATALOG_DOC[0], CATALOG_DOC[1]));
    if (!snap.exists()) return [];
    return clean((snap.data() as { conditions?: unknown })?.conditions);
  } catch {
    return [];
  }
}

async function writeCatalogDoc(conditions: string[]): Promise<boolean> {
  try {
    const me = firebaseAuth.currentUser;
    await setDoc(doc(firestoreDb, CATALOG_DOC[0], CATALOG_DOC[1]), {
      conditions,
      updatedAt: new Date().toISOString(),
      updatedByUserId: me?.uid || '',
      updatedByName: me?.displayName || '',
    });
    return true;
  } catch {
    return false;
  }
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
  // 1) Documento propio del catálogo: lo pueden escribir Admin, Gerente y Doctores
  //    (en cuanto las reglas lo permitan).
  if (await writeCatalogDoc(next)) return next;
  // 2) Configuración del sitio: solo Admin y Gerente.
  try {
    await apiRequest('/api/config', {
      method: 'PUT',
      body: JSON.stringify({ skinConditions: next }),
    });
    clearETagCache('/api/config');
    return next;
  } catch {
    throw new Error(
      'Tu rol no puede cambiar la lista de condiciones. Pedile a Administración o Gerencia que la actualice.'
    );
  }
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
    (async () => {
      const fromDoc = await readCatalogDoc();
      if (fromDoc.length > 0) {
        if (alive) {
          setConditions(fromDoc);
          setLoading(false);
        }
        return;
      }
      try {
        const res = await apiRequest<{ config?: SiteConfig }>('/api/config');
        if (alive) setConditions(readSkinConditions(res?.config));
      } catch {
        // sin configuración se queda la lista de siempre
      } finally {
        if (alive) setLoading(false);
      }
    })();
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
