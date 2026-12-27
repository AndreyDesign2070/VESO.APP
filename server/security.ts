import crypto from 'crypto';
import path from 'path';
import type { Request, Response } from 'express';

const SCRYPT_KEY_LEN = 64;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEY_LEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEY_LEN);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export function generateSessionToken(): { rawToken: string; tokenHash: string; expiresAt: number } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash, expiresAt: Date.now() + SESSION_TTL_MS };
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function randomDigits(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String(bytes[i] % 10);
  }
  return out;
}

function ownerInitial(ownerName?: string): string {
  const cleaned = String(ownerName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  const match = cleaned.match(/[A-Z]/);
  return match ? match[0] : 'V';
}

export function newGiftCardCode(ownerName?: string): string {
  return `VESO-${randomDigits(3)}-${randomDigits(2)}${ownerInitial(ownerName)}`;
}

export function normalizeGiftCardCode(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

// Revalidación condicional ETag / If-None-Match (regla 16)
export function sendWithETag(req: Request, res: Response, payload: unknown, maxAgeSeconds = 0): void {
  if (res.headersSent || res.writableEnded) return;
  const json = JSON.stringify(payload);
  const etag = `"${crypto.createHash('sha1').update(json).digest('hex')}"`;
  res.setHeader('ETag', etag);
  res.setHeader(
    'Cache-Control',
    maxAgeSeconds > 0 ? `private, max-age=${maxAgeSeconds}` : 'private, no-cache'
  );
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch === etag) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).send(json);
}

// Limitador de intentos por IP + ruta (regla 7)
interface RateBucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, RateBucket>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (current.count >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
  }
  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

// Limpieza periódica de buckets viejos
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

// Prevención de inyección en CSV/Excel
export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// Validación estricta de URLs seguras (bloquea javascript:, data: no-imagen, vbscript:)
export function isSafeUrl(url: string, allowRelative = true): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// Resolución segura de archivos en disco (evita path traversal)
export function resolveInsideDir(baseDir: string, fileName: string): string | null {
  const safeBase = path.resolve(baseDir);
  const candidate = path.resolve(safeBase, path.basename(fileName));
  if (!candidate.startsWith(safeBase + path.sep)) return null;
  return candidate;
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim() || null;
  }
  // Soporte opcional para EventSource SSE autenticado con cookie HttpOnly
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      if (name === 'veso_session') {
        return decodeURIComponent(pair.slice(idx + 1).trim()) || null;
      }
    }
  }
  return null;
}

export function paginate<T>(items: T[], pageRaw: unknown, limitRaw: unknown) {
  const page = Math.max(1, Number.parseInt(String(pageRaw ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(limitRaw ?? '20'), 10) || 20));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const data = items.slice(start, start + limit);
  return {
    data,
    page: safePage,
    limit,
    total,
    totalPages,
    hasMore: safePage < totalPages,
  };
}
