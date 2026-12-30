// Metas de agenda del personal.
// El POST /api/goals no enviaba "assignedName", que las reglas de Firestore exigen,
// así que la meta se rechazaba y no se guardaba. Aquí se escribe el documento
// completo y además se crea el aviso para la persona asignada.

import { doc, setDoc } from 'firebase/firestore';
import { firestoreDb } from './firebase';
import type { PublicUser } from './types';

export interface NewGoalInput {
  assignedUserId: string;
  assignedName: string;
  title: string;
  description?: string;
  dueDate?: string;
  dueTime?: string;
  dueTimeEnd?: string;
}

export interface GoalDoc extends NewGoalInput {
  id: string;
  description: string;
  dueDate: string;
  dueTime: string;
  dueTimeEnd: string;
  status: 'pendiente';
  checkedAt: null;
  confirmedByUserId: null;
  confirmedByName: null;
  confirmedAt: null;
  createdAt: string;
  deletedAt: null;
}

export function makeGoalId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `gol_${Date.now().toString(36)}${rand}`;
}

export function makeNotificationId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ntf_${Date.now().toString(36)}${rand}`;
}

export function buildGoalDoc(input: NewGoalInput, now = new Date().toISOString()): GoalDoc {
  const title = String(input.title || '').trim();
  const assignedUserId = String(input.assignedUserId || '').trim();
  const assignedName = String(input.assignedName || '').trim();
  if (!title) throw new Error('Escribe el título de la meta.');
  if (!assignedUserId) throw new Error('Elige a quién se le asigna la meta.');
  if (!assignedName) throw new Error('No se pudo identificar a la persona asignada.');
  return {
    id: makeGoalId(),
    assignedUserId,
    assignedName: assignedName.slice(0, 160),
    title: title.slice(0, 180),
    description: String(input.description || '').trim().slice(0, 1000),
    dueDate: String(input.dueDate || '').slice(0, 40),
    dueTime: String(input.dueTime || '').slice(0, 20),
    dueTimeEnd: String(input.dueTimeEnd || '').slice(0, 20),
    status: 'pendiente',
    checkedAt: null,
    confirmedByUserId: null,
    confirmedByName: null,
    confirmedAt: null,
    createdAt: now,
    deletedAt: null,
  };
}

export async function createGoal(input: NewGoalInput): Promise<GoalDoc> {
  const goal = buildGoalDoc(input);
  await setDoc(doc(firestoreDb, 'goals', goal.id), goal);
  return goal;
}

export function buildGoalNotification(goal: GoalDoc, createdBy: PublicUser, now = new Date().toISOString()) {
  const when = goal.dueDate
    ? ` para el ${goal.dueDate}${goal.dueTime ? ` a las ${goal.dueTime}` : ''}`
    : '';
  const body = `${createdBy.fullName || createdBy.username} te asignó una meta${when}: ${goal.title}${goal.description ? ` · ${goal.description}` : ''}`;
  return {
    id: makeNotificationId(),
    title: 'Nueva meta asignada',
    body: body.slice(0, 1000),
    category: 'meta' as const,
    createdByUserId: createdBy.id,
    createdByName: createdBy.fullName || createdBy.username || 'VESO',
    createdAt: now,
    recipientUserIds: [goal.assignedUserId],
    recipientRoles: [] as string[],
    readByUserIds: [] as string[],
    deletedAt: null,
  };
}

export async function notifyGoalAssigned(goal: GoalDoc, createdBy: PublicUser): Promise<void> {
  const notification = buildGoalNotification(goal, createdBy);
  await setDoc(doc(firestoreDb, 'notifications', notification.id), notification);
}
