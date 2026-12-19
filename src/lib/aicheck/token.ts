// A signed ticket for one check. The start route issues it after its checks (valid input, under the
// daily limit); the ask route only answers questions that carry a valid, unexpired ticket, and only
// the questions and tools that ticket covers. So nobody can use the ask route as a free AI proxy.
// Web Crypto only, since the site runs on Wix's worker runtime.
import { setting, type EngineId } from './config';
import type { Business } from './prompts';

export interface Ticket {
  b: Business;
  engines: EngineId[];
  /** Expiry, ms since 1970. */
  exp: number;
  /** Random id, to group the answers of one check in the logs. */
  id: string;
}

const LIFETIME = 15 * 60 * 1000;
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(): Promise<CryptoKey> {
  const k = await setting('AI_CHECK_SECRET');
  if (!k || k.length < 16) throw new Error('AI_CHECK_SECRET is not set');
  return crypto.subtle.importKey('raw', enc.encode(k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(t: Omit<Ticket, 'exp'>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ ...t, exp: Date.now() + LIFETIME })));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}

export async function verify(token: unknown): Promise<Ticket | null> {
  if (typeof token !== 'string' || token.length > 4000) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  try {
    // crypto.subtle.verify compares in constant time.
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(), fromB64url(mac), enc.encode(body));
    if (!ok) return null;
    const t = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Ticket;
    return t.exp > Date.now() ? t : null;
  } catch {
    return null;
  }
}
