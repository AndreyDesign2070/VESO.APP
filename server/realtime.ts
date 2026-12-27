import type { Response } from 'express';
import type { UserRole } from './types.js';

interface SseClient {
  id: string;
  userId: string;
  role: UserRole;
  res: Response;
}

const clients = new Map<string, SseClient>();

export function registerSseClient(client: SseClient): () => void {
  clients.set(client.id, client);
  return () => {
    clients.delete(client.id);
  };
}

export function getActiveSseCount(): number {
  return clients.size;
}

export function sendEventToUsers(
  recipientUserIds: string[],
  recipientRoles: UserRole[],
  eventName: string,
  payload: unknown
): void {
  const userSet = new Set(recipientUserIds);
  const roleSet = new Set(recipientRoles);
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const client of clients.values()) {
    const matchesUser = userSet.has(client.userId);
    const matchesRole = roleSet.has(client.role);
    if (matchesUser || matchesRole || (userSet.size === 0 && roleSet.size === 0)) {
      try {
        client.res.write(serialized);
      } catch {
        clients.delete(client.id);
      }
    }
  }
}

export function sendEventToUser(userId: string, eventName: string, payload: unknown): void {
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients.values()) {
    if (client.userId === userId) {
      try {
        client.res.write(serialized);
      } catch {
        clients.delete(client.id);
      }
    }
  }
}

export function broadcastAuthenticated(eventName: string, payload: unknown): void {
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients.values()) {
    try {
      client.res.write(serialized);
    } catch {
      clients.delete(client.id);
    }
  }
}
