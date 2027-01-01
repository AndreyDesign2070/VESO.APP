import React from 'react';
import {
  Sparkles,
  Bone,
  HeartPulse,
  Activity,
  Baby,
  Stethoscope,
  Brain,
  Salad,
  Droplets,
  Droplet,
  Syringe,
} from 'lucide-react';

// Punto 44 del Word: un icono al lado del nombre, empezando por las especialidades.
// Mismo estilo de dibujo que los iconos del menu lateral y del menu de abajo (lineas, lucide).

const norm = (v: string) =>
  String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function specialtyIcon(name: string, className = 'h-4 w-4'): React.ReactElement {
  const n = norm(name);
  const cls = className;
  if (n.includes('dermatolog')) return <Sparkles className={cls} />;
  if (n.includes('reumatolog')) return <Bone className={cls} />;
  if (n.includes('cardiolog')) return <HeartPulse className={cls} />;
  if (n.includes('endocrinolog')) return <Activity className={cls} />;
  if (n.includes('ginecolog') || n.includes('obstetric')) return <Baby className={cls} />;
  if (n.includes('psicolog') || n.includes('psiquiatr')) return <Brain className={cls} />;
  if (n.includes('nutricion') || n.includes('bioquimic') || n.includes('nutriolog')) return <Salad className={cls} />;
  if (n.includes('hematolog')) return <Droplet className={cls} />;
  if (n.includes('vascular') || n.includes('flebol')) return <Droplets className={cls} />;
  if (n.includes('cirugia') || n.includes('ciruj')) return <Syringe className={cls} />;
  return <Stethoscope className={cls} />;
}

export default specialtyIcon;
