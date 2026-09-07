/**
 * Server-only Gemini Live API key store for Hermes Live Broadcast.
 * The key is persisted under .gev-cache with mode 0600 and is never returned
 * to browser clients; publicStatus() exposes presence and a short mask only.
 */

import fs from 'node:fs';
import path from 'node:path';

export const HERMES_LIVE_BROADCAST_SECRET_FILE = '.gev-cache/gemini-live-secret.json';
const DUMMY_KEYS = new Set(['', 'undefined', 'null', '_DUMMY_API_KEY_']);

export function isUsableGeminiLiveApiKey(value) {
  const key = String(value ?? '').trim();
  return key.length >= 20 && !DUMMY_KEYS.has(key) && !key.startsWith('_DUMMY');
}

export function normalizeHermesLiveBroadcastSecret(raw) {
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '';
  return {
    apiKey: isUsableGeminiLiveApiKey(apiKey) ? apiKey : '',
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export function maskGeminiLiveApiKey(value) {
  const key = String(value ?? '').trim();
  if (!isUsableGeminiLiveApiKey(key)) return '';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export function createHermesLiveBroadcastSecret({
  file = HERMES_LIVE_BROADCAST_SECRET_FILE,
  fsImpl = fs,
} = {}) {
  const resolved = path.isAbsolute(file) ? file : path.join(process.cwd(), file);
  let cache = null;

  function read() {
    if (cache) return cache;
    try {
      cache = normalizeHermesLiveBroadcastSecret(JSON.parse(fsImpl.readFileSync(resolved, 'utf8')));
    } catch {
      cache = normalizeHermesLiveBroadcastSecret({});
    }
    return cache;
  }

  function write(next) {
    cache = normalizeHermesLiveBroadcastSecret(next);
    const serialized = `${JSON.stringify({
      apiKey: cache.apiKey,
      updatedAt: cache.updatedAt || new Date().toISOString(),
    }, null, 2)}\n`;
    try {
      fsImpl.mkdirSync(path.dirname(resolved), { recursive: true });
      const temp = `${resolved}.${process.pid}.tmp`;
      fsImpl.writeFileSync(temp, serialized, { mode: 0o600 });
      fsImpl.chmodSync?.(temp, 0o600);
      fsImpl.renameSync(temp, resolved);
      fsImpl.chmodSync?.(resolved, 0o600);
    } catch (error) {
      console.warn('[Hermes Live Broadcast] Could not persist Gemini key:', error?.message || error);
    }
    return cache;
  }

  function setKey(apiKey) {
    const trimmed = String(apiKey ?? '').trim();
    if (!trimmed) return write({ apiKey: '', updatedAt: new Date().toISOString() });
    if (!isUsableGeminiLiveApiKey(trimmed)) {
      const error = new Error('Gemini API key is not usable');
      error.status = 400;
      error.kind = 'invalid';
      throw error;
    }
    return write({ apiKey: trimmed, updatedAt: new Date().toISOString() });
  }

  function resolvedKey() {
    const adminKey = read().apiKey;
    if (isUsableGeminiLiveApiKey(adminKey)) return adminKey;
    const envKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    return isUsableGeminiLiveApiKey(envKey) ? String(envKey).trim() : '';
  }

  function publicStatus() {
    const adminKey = read().apiKey;
    const envKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const present = Boolean(isUsableGeminiLiveApiKey(adminKey) || isUsableGeminiLiveApiKey(envKey));
    const key = isUsableGeminiLiveApiKey(adminKey) ? adminKey : envKey;
    return {
      present,
      source: isUsableGeminiLiveApiKey(adminKey) ? 'admin' : present ? 'env' : 'missing',
      maskedKey: present ? maskGeminiLiveApiKey(key) : '',
      updatedAt: read().updatedAt || '',
    };
  }

  return { file: resolved, read, write, setKey, resolvedKey, publicStatus };
}
