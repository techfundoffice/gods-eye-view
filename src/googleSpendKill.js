import { existsSync, mkdirSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CACHE_DIR = join(process.cwd(), '.gev-cache');
const KILL_FILE = join(CACHE_DIR, 'GOOGLE_SPEND_KILL');
const KILL_AT = join(CACHE_DIR, 'GOOGLE_SPEND_KILL_AT');

export function gevGoogleSpendKilled() {
  try {
    if (process.env.GEV_GOOGLE_SPEND_KILL === '1' || process.env.GEV_GOOGLE_SPEND_KILL === 'true') return true;
    return existsSync(KILL_FILE);
  } catch {
    return process.env.GEV_GOOGLE_SPEND_KILL === '1';
  }
}

export function getGoogleSpendKillStatus() {
  const killed = gevGoogleSpendKilled();
  let at = '';
  try { if (existsSync(KILL_AT)) at = readFileSync(KILL_AT, 'utf8').trim(); } catch {}
  return { killed, at, keepKeys: true, blocks: ['places', 'geocoding', 'streetview', 'map-tiles', 'gemini', 'google-library-apis'] };
}

export function setGoogleSpendKill(killed) {
  mkdirSync(CACHE_DIR, { recursive: true });
  if (killed) {
    writeFileSync(KILL_FILE, '1\n', { mode: 0o644 });
    writeFileSync(KILL_AT, new Date().toISOString() + '\n', { mode: 0o644 });
  } else {
    try { unlinkSync(KILL_FILE); } catch {}
    try { unlinkSync(KILL_AT); } catch {}
  }
  return getGoogleSpendKillStatus();
}

/** Vite middleware: GET/POST /api/google-spend-kill */
export function googleSpendKillProxy() {
  const handle = async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'GET') {
      res.statusCode = 200;
      res.end(JSON.stringify(getGoogleSpendKillStatus()));
      return;
    }
    if (req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
      const killed = body.killed === true || body.killed === 1 || body.killed === '1' || body.killed === 'true';
      const status = setGoogleSpendKill(Boolean(killed));
      res.statusCode = 200;
      res.end(JSON.stringify(status));
      return;
    }
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Use GET or POST' }));
  };
  return {
    name: 'google-spend-kill-proxy',
    configureServer(server) {
      server.middlewares.use('/api/google-spend-kill', handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/google-spend-kill', handle);
    },
  };
}
