import type { SpecialtyDoctor, SpecialtyItem } from './types';

// Punto 11 del Word: hasta 3 doctores por especialidad.
export const MAX_SPECIALTY_DOCTORS = 3;

const clean = (value: unknown) => String(value ?? '').trim();

/**
 * Lista de doctores de una especialidad.
 * Los datos viejos guardaban un solo doctor en doctorName / doctorTitle / doctorWhatsapp;
 * si todavia no hay lista, se arma con esos campos para no perder nada.
 */
export function specialtyDoctors(spec?: Partial<SpecialtyItem> | null): SpecialtyDoctor[] {
  if (!spec) return [];
  const raw = Array.isArray(spec.doctors) ? spec.doctors : [];
  const list = raw
    .filter((d) => d && clean(d.name))
    .slice(0, MAX_SPECIALTY_DOCTORS)
    .map((d, index) => ({
      id: clean(d.id) || `doc_${index + 1}`,
      name: clean(d.name),
      title: clean(d.title),
      whatsapp: clean(d.whatsapp).replace(/[^\d]/g, ''),
    }));
  if (list.length > 0) return list;
  const legacy = clean(spec.doctorName);
  return legacy
    ? [
        {
          id: 'doc_1',
          name: legacy,
          title: clean(spec.doctorTitle),
          whatsapp: clean(spec.doctorWhatsapp).replace(/[^\d]/g, ''),
        },
      ]
    : [];
}

/** Deja los campos planos iguales al primer doctor, para todo lo que todavia los lee. */
export function withPrimaryDoctor(spec: SpecialtyItem): SpecialtyItem {
  const doctors = specialtyDoctors(spec);
  const first = doctors[0];
  return {
    ...spec,
    doctors,
    doctorName: first ? first.name : '',
    doctorTitle: first ? first.title : '',
    doctorWhatsapp: first ? first.whatsapp : '',
  };
}

/** "Dra. Verónica · Dr. Pérez" o "Sin médico asignado". */
export function doctorNamesLabel(spec?: Partial<SpecialtyItem> | null, empty = 'Sin médico asignado'): string {
  const names = specialtyDoctors(spec).map((d) => d.name);
  return names.length ? names.join(' · ') : empty;
}
