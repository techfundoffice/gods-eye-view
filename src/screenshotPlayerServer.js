/**
 * Persistent screenshot playlist and authenticated mutation routes.
 *
 * GET    /api/screenshot-player
 * POST   /api/screenshot-player/upload
 * PATCH  /api/screenshot-player
 * DELETE /api/screenshot-player/:id
 *
 * Stored image URLs are also served from /screenshot-player/:filename so
 * runtime uploads work in both Vite development and production preview.
 *
 * ADMIN slide archive (never auto-trimmed with the live window):
 *   .gev-cache/screenshot-player-archive.json
 *   public/screenshot-player-archive/  (+ /screenshot-player-archive/:filename)
 *
 * @module screenshotPlayerServer
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';

export const SCREENSHOT_PLAYER_PREFIX = '/api/screenshot-player';
export const SCREENSHOT_PLAYER_PUBLIC_PREFIX = '/screenshot-player/';
export const SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX = '/screenshot-player-archive/';
export const SCREENSHOT_PLAYER_ARCHIVE_DIR = path.join('public', 'screenshot-player-archive');
export const SCREENSHOT_PLAYER_ARCHIVE_STATE_FILE = path.join('.gev-cache', 'screenshot-player-archive.json');
export const SCREENSHOT_PLAYER_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const SCREENSHOT_PLAYER_MAX_BODY_BYTES = SCREENSHOT_PLAYER_MAX_FILE_BYTES + (256 * 1024);
export const SCREENSHOT_PLAYER_DEFAULT_SECONDS = 8;
export const SCREENSHOT_PLAYER_MIN_SECONDS = 2;
export const SCREENSHOT_PLAYER_MAX_SECONDS = 120;

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const IMAGE_URL_PATTERN = /^\/screenshot-player\/([a-f0-9-]{36})\.(png|jpe?g)$/i;
const ARCHIVE_IMAGE_URL_PATTERN = /^\/screenshot-player-archive\/([a-f0-9-]{36})\.(png|jpe?g)$/i;
const ANY_SHOT_URL_PATTERN = /^\/screenshot-player(?:-archive)?\/([a-f0-9-]{36})\.(png|jpe?g)$/i;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function boundedText(value, max = 120) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function titleFromFilename(filename) {
  const base = path.basename(String(filename || 'screenshot')).replace(/\.(png|jpe?g)$/i, '');
  return boundedText(base.replace(/[_-]+/g, ' ')) || 'Screenshot';
}

export function normalizeScreenshotSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return SCREENSHOT_PLAYER_DEFAULT_SECONDS;
  return Math.min(
    SCREENSHOT_PLAYER_MAX_SECONDS,
    Math.max(SCREENSHOT_PLAYER_MIN_SECONDS, Math.round(number)),
  );
}

function normalizeItem(raw) {
  const id = boundedText(raw?.id, 80);
  const url = boundedText(raw?.url, 240);
  const match = IMAGE_URL_PATTERN.exec(url);
  if (!UUID_PATTERN.test(id) || !match || match[1].toLowerCase() !== id.toLowerCase()) return null;
  return {
    id,
    title: boundedText(raw?.title) || 'Screenshot',
    url,
    uploadedAt: boundedText(raw?.uploadedAt, 40) || new Date(0).toISOString(),
  };
}

export function normalizeScreenshotPlayerState(raw) {
  return {
    secondsPerImage: normalizeScreenshotSeconds(raw?.secondsPerImage),
    playlist: Array.isArray(raw?.playlist)
      ? raw.playlist.map(normalizeItem).filter(Boolean)
      : [],
  };
}

function readBody(req, limit = SCREENSHOT_PLAYER_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers?.['content-length'] || 0);
    if (declared > limit) {
      reject(Object.assign(new Error('Upload exceeds the request limit'), { status: 413 }));
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(Object.assign(new Error('Upload exceeds the request limit'), { status: 413 }));
        req.destroy?.();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function parseDisposition(value) {
  return {
    name: /(?:^|;)\s*name="([^"]*)"/i.exec(value)?.[1] || '',
    filename: /(?:^|;)\s*filename="([^"]*)"/i.exec(value)?.[1] || '',
  };
}

export function parseScreenshotMultipart(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(String(contentType || ''));
  const token = boundary?.[1] || boundary?.[2] || '';
  if (!token || token.length > 200) {
    throw Object.assign(new Error('Expected multipart/form-data with a boundary'), { status: 400 });
  }

  const marker = Buffer.from(`--${token}`);
  const separator = Buffer.from('\r\n\r\n');
  const lineBreak = Buffer.from('\r\n');
  const finalMarker = Buffer.from('--');
  const fields = {};
  const files = [];
  let cursor = 0;

  while (true) {
    const markerStart = body.indexOf(marker, cursor);
    if (markerStart < 0) break;
    let partStart = markerStart + marker.length;
    if (body.subarray(partStart, partStart + 2).equals(finalMarker)) break;
    if (body.subarray(partStart, partStart + 2).equals(lineBreak)) partStart += 2;
    const headersEnd = body.indexOf(separator, partStart);
    if (headersEnd < 0) break;
    const nextMarker = body.indexOf(marker, headersEnd + separator.length);
    if (nextMarker < 0) break;

    let dataEnd = nextMarker;
    if (body.subarray(dataEnd - 2, dataEnd).equals(lineBreak)) dataEnd -= 2;
    const headers = body.subarray(partStart, headersEnd).toString('utf8');
    const data = body.subarray(headersEnd + separator.length, dataEnd);
    const disposition = parseDisposition(/^content-disposition:\s*(.+)$/im.exec(headers)?.[1] || '');
    const declaredType = boundedText(/^content-type:\s*(.+)$/im.exec(headers)?.[1] || '', 80).toLowerCase();

    if (disposition.name === 'file' && disposition.filename) {
      files.push({
        filename: path.basename(disposition.filename),
        contentType: declaredType,
        data: Buffer.from(data),
      });
    } else if (disposition.name) {
      fields[disposition.name] = data.toString('utf8');
    }
    cursor = nextMarker;
  }

  if (files.length > 1) {
    throw Object.assign(new Error('Upload exactly one file per request'), { status: 400 });
  }
  return { fields, file: files[0] || null };
}

function detectImage(buffer) {
  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  return null;
}

function bearerToken(req) {
  return /^Bearer\s+(.+)$/i.exec(String(req.headers?.authorization || '').trim())?.[1]?.trim() || '';
}

function applyCors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('access-control-allow-headers', 'Authorization, Content-Type');
}

function tokenMatches(actual, expected) {
  const left = Buffer.from(String(actual || ''));
  const right = Buffer.from(String(expected || ''));
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}


function parseShotFilename(url) {
  const match = ANY_SHOT_URL_PATTERN.exec(boundedText(url, 240));
  if (!match) return null;
  return {
    id: match[1].toLowerCase(),
    extension: match[2].toLowerCase() === 'jpeg' ? 'jpg' : match[2].toLowerCase(),
    filename: `${match[1].toLowerCase()}.${match[2].toLowerCase() === 'jpeg' ? 'jpg' : match[2].toLowerCase()}`,
  };
}

export function normalizeArchiveItem(raw) {
  const id = boundedText(raw?.id, 80).toLowerCase();
  if (!UUID_PATTERN.test(id)) return null;
  let url = boundedText(raw?.url, 240);
  const parsed = parseShotFilename(url);
  // Prefer archive URL; rewrite on-air URL to archive path when needed.
  if (parsed && parsed.id === id) {
    url = `${SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX}${parsed.filename}`;
  } else if (UUID_PATTERN.test(id) && /\.(png|jpe?g)$/i.test(url)) {
    const ext = (/\.(png|jpe?g)$/i.exec(url)?.[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
    url = `${SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX}${id}.${ext}`;
  } else {
    return null;
  }
  const source = boundedText(raw?.source, 40).toLowerCase() || 'upload';
  const item = {
    id,
    title: boundedText(raw?.title) || 'Screenshot',
    url,
    uploadedAt: boundedText(raw?.uploadedAt, 40) || new Date(0).toISOString(),
    archivedAt: boundedText(raw?.archivedAt, 40) || new Date(0).toISOString(),
    source: source || 'upload',
  };
  const fp = boundedText(raw?.captionFingerprint, 120);
  if (fp) item.captionFingerprint = fp;
  return item;
}

export function normalizeScreenshotPlayerArchiveState(raw) {
  const items = Array.isArray(raw?.items)
    ? raw.items.map(normalizeArchiveItem).filter(Boolean)
    : Array.isArray(raw?.playlist)
      ? raw.playlist.map(normalizeArchiveItem).filter(Boolean)
      : [];
  // Newest first by archivedAt then uploadedAt.
  items.sort((a, b) => String(b.archivedAt || b.uploadedAt).localeCompare(String(a.archivedAt || a.uploadedAt)));
  return { items };
}

/**
 * Copy an on-air (or already-archived) playlist item into the ADMIN archive.
 * Copies the image file — never only moves — so the live deck can keep its copy until trim.
 *
 * @param {object} item Playlist-shaped item `{ id, title, url, uploadedAt, ... }`
 * @param {object} [options]
 * @returns {object|null} Normalized archive item, or null when skipped/invalid
 */
export function archivePlaylistItem(item, {
  sourceDir = path.join(process.cwd(), 'public', 'screenshot-player'),
  archiveDir = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_DIR),
  archiveStateFile = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_STATE_FILE),
  fsImpl = fs,
  now = () => new Date(),
  source = '',
  captionFingerprint = '',
} = {}) {
  if (!item || typeof item !== 'object') return null;
  const id = boundedText(item.id, 80).toLowerCase();
  if (!UUID_PATTERN.test(id)) return null;
  const parsed = parseShotFilename(item.url) || {
    id,
    extension: 'jpg',
    filename: `${id}.jpg`,
  };
  if (parsed.id !== id) return null;

  const srcName = path.basename(String(item.url || parsed.filename));
  const srcCandidates = [
    path.join(sourceDir, srcName),
    path.join(archiveDir, srcName),
    path.join(sourceDir, parsed.filename),
    path.join(archiveDir, parsed.filename),
  ];
  let srcPath = '';
  for (const candidate of srcCandidates) {
    try {
      if (fsImpl.existsSync(candidate)) {
        srcPath = candidate;
        break;
      }
    } catch { /* ignore */ }
  }
  if (!srcPath) return null;

  const destName = parsed.filename;
  const destPath = path.join(archiveDir, destName);
  fsImpl.mkdirSync(archiveDir, { recursive: true });
  try {
    if (path.resolve(srcPath) !== path.resolve(destPath)) {
      fsImpl.copyFileSync(srcPath, destPath);
    }
  } catch {
    return null;
  }

  let state;
  try {
    state = normalizeScreenshotPlayerArchiveState(JSON.parse(fsImpl.readFileSync(archiveStateFile, 'utf8')));
  } catch {
    state = normalizeScreenshotPlayerArchiveState(null);
  }
  const existing = state.items.find((entry) => entry.id === id);
  if (existing) {
    // Already archived — keep first copy; refresh metadata lightly.
    const refreshed = normalizeArchiveItem({
      ...existing,
      title: boundedText(item.title) || existing.title,
      captionFingerprint: boundedText(captionFingerprint || item.captionFingerprint, 120) || existing.captionFingerprint,
      source: boundedText(source || item.source, 40) || existing.source,
    });
    if (refreshed) {
      state.items = [refreshed, ...state.items.filter((entry) => entry.id !== id)];
      fsImpl.mkdirSync(path.dirname(archiveStateFile), { recursive: true });
      const temp = `${archiveStateFile}.${process.pid}.tmp`;
      fsImpl.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      fsImpl.renameSync(temp, archiveStateFile);
      return refreshed;
    }
    return existing;
  }

  const archived = normalizeArchiveItem({
    id,
    title: item.title,
    url: `${SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX}${destName}`,
    uploadedAt: item.uploadedAt || now().toISOString(),
    archivedAt: now().toISOString(),
    captionFingerprint: captionFingerprint || item.captionFingerprint || '',
    source: source || item.source || 'upload',
  });
  if (!archived) return null;
  state.items = [archived, ...state.items];
  fsImpl.mkdirSync(path.dirname(archiveStateFile), { recursive: true });
  const temp = `${archiveStateFile}.${process.pid}.tmp`;
  fsImpl.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fsImpl.renameSync(temp, archiveStateFile);
  return archived;
}

export function readScreenshotPlayerArchive({
  archiveStateFile = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_STATE_FILE),
  fsImpl = fs,
} = {}) {
  try {
    return normalizeScreenshotPlayerArchiveState(JSON.parse(fsImpl.readFileSync(archiveStateFile, 'utf8')));
  } catch {
    return normalizeScreenshotPlayerArchiveState(null);
  }
}

export function deleteScreenshotPlayerArchiveItem(id, {
  archiveDir = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_DIR),
  archiveStateFile = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_STATE_FILE),
  fsImpl = fs,
} = {}) {
  const target = boundedText(id, 80).toLowerCase();
  if (!UUID_PATTERN.test(target)) return null;
  const state = readScreenshotPlayerArchive({ archiveStateFile, fsImpl });
  const found = state.items.find((entry) => entry.id === target);
  if (!found) return null;
  const next = { items: state.items.filter((entry) => entry.id !== target) };
  fsImpl.mkdirSync(path.dirname(archiveStateFile), { recursive: true });
  const temp = `${archiveStateFile}.${process.pid}.tmp`;
  fsImpl.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fsImpl.renameSync(temp, archiveStateFile);
  try {
    fsImpl.unlinkSync(path.join(archiveDir, path.basename(found.url)));
  } catch { /* ignore missing file */ }
  return found;
}

export function createScreenshotPlayerServer({
  directory = path.join(process.cwd(), 'public', 'screenshot-player'),
  stateFile = path.join(process.cwd(), '.gev-cache', 'screenshot-player.json'),
  archiveDirectory = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_DIR),
  archiveStateFile = path.join(process.cwd(), SCREENSHOT_PLAYER_ARCHIVE_STATE_FILE),
  authorizeAdmin = () => null,
  readToken = () => process.env.SCREENSHOT_PLAYER_TOKEN || '',
  now = () => new Date(),
  uuid = () => randomUUID(),
  fsImpl = fs,
} = {}) {
  let cached = null;
  let cachedMtimeMs = -1;

  /**
   * Weather Desk appendPlaylistItem writes screenshot-player.json directly.
   * Re-read when file mtime changes so /api/screenshot-player serves the live
   * on-air window (not a stale in-memory cache that blanks the home player).
   */
  function readState() {
    let mtimeMs = -1;
    try {
      mtimeMs = Number(fsImpl.statSync(stateFile).mtimeMs) || -1;
    } catch {
      mtimeMs = -1;
    }
    if (cached && mtimeMs >= 0 && mtimeMs === cachedMtimeMs) {
      return cached;
    }
    try {
      cached = normalizeScreenshotPlayerState(JSON.parse(fsImpl.readFileSync(stateFile, 'utf8')));
      cachedMtimeMs = mtimeMs;
    } catch {
      cached = normalizeScreenshotPlayerState(null);
      cachedMtimeMs = mtimeMs;
    }
    return cached;
  }

  function writeState(next) {
    cached = normalizeScreenshotPlayerState(next);
    fsImpl.mkdirSync(path.dirname(stateFile), { recursive: true });
    const temp = `${stateFile}.${process.pid}.tmp`;
    fsImpl.writeFileSync(temp, `${JSON.stringify(cached, null, 2)}
`, { mode: 0o600 });
    fsImpl.renameSync(temp, stateFile);
    try {
      cachedMtimeMs = Number(fsImpl.statSync(stateFile).mtimeMs) || Date.now();
    } catch {
      cachedMtimeMs = Date.now();
    }
    return cached;
  }

  function invalidateCache() {
    cached = null;
    cachedMtimeMs = -1;
  }


  function snapshot() {
    const state = readState();
    return {
      secondsPerImage: state.secondsPerImage,
      playlist: state.playlist.map((item) => ({ ...item })),
    };
  }

  function canMutate(req, queryToken = '') {
    const configuredToken = String(readToken() || '').trim();
    if (
      configuredToken
      && (
        tokenMatches(bearerToken(req), configuredToken)
        || tokenMatches(queryToken, configuredToken)
      )
    ) return true;
    return String(req.headers?.['x-gev-admin'] || '') === '1' && Boolean(authorizeAdmin(req));
  }

  function rejectAuth(res) {
    res.setHeader('www-authenticate', 'Bearer realm="screenshot-player"');
    sendJson(res, 401, {
      error: {
        kind: 'auth',
        message: 'Admin session or valid screenshot-player bearer token required',
      },
    });
  }

  async function upload(req) {
    const contentType = String(req.headers?.['content-type'] || '');
    if (!/^multipart\/form-data\b/i.test(contentType)) {
      throw Object.assign(new Error('Upload must use multipart/form-data'), { status: 415 });
    }
    const body = await readBody(req);
    const { fields, file } = parseScreenshotMultipart(body, contentType);
    if (!file) throw Object.assign(new Error('Multipart field "file" is required'), { status: 400 });
    if (!file.data.length) throw Object.assign(new Error('Uploaded image is empty'), { status: 400 });
    if (file.data.length > SCREENSHOT_PLAYER_MAX_FILE_BYTES) {
      throw Object.assign(new Error('Image exceeds the 10 MB limit'), { status: 413 });
    }

    const detected = detectImage(file.data);
    const declared = file.contentType === 'image/jpg' ? 'image/jpeg' : file.contentType;
    if (!detected || !['image/png', 'image/jpeg'].includes(declared) || detected.contentType !== declared) {
      throw Object.assign(new Error('Only valid PNG or JPEG images are accepted'), { status: 415 });
    }

    const id = uuid();
    if (!UUID_PATTERN.test(id)) throw new Error('Could not allocate a screenshot id');
    const filename = `${id}.${detected.extension}`;
    fsImpl.mkdirSync(directory, { recursive: true });
    fsImpl.writeFileSync(path.join(directory, filename), file.data, { mode: 0o644 });
    const item = {
      id,
      title: boundedText(fields.title) || titleFromFilename(file.filename),
      url: `${SCREENSHOT_PLAYER_PUBLIC_PREFIX}${filename}`,
      uploadedAt: now().toISOString(),
    };

    try {
      const state = readState();
      writeState({ ...state, playlist: [...state.playlist, item] });
      try {
        archivePlaylistItem(item, {
          sourceDir: directory,
          archiveDir: archiveDirectory,
          archiveStateFile,
          fsImpl,
          now,
          source: 'upload',
        });
      } catch { /* archive must not fail the live upload */ }
    } catch (error) {
      try { fsImpl.unlinkSync(path.join(directory, filename)); } catch {}
      throw error;
    }
    return item;
  }

  function serveImage(pathname, req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let root = directory;
    let filename = '';
    if (pathname.startsWith(SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX)) {
      root = archiveDirectory;
      filename = decodeURIComponent(pathname.slice(SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX.length));
    } else if (pathname.startsWith(SCREENSHOT_PLAYER_PUBLIC_PREFIX)) {
      filename = decodeURIComponent(pathname.slice(SCREENSHOT_PLAYER_PUBLIC_PREFIX.length));
    } else {
      return next();
    }
    if (!/^[a-f0-9-]{36}\.(png|jpe?g)$/i.test(filename) || path.basename(filename) !== filename) {
      return next();
    }
    let data;
    const candidates = [path.join(root, filename)];
    // Live playlist URLs must still resolve when the on-air file was trimmed/archived.
    if (root === directory) {
      candidates.push(path.join(archiveDirectory, filename));
    }
    for (const candidate of candidates) {
      try {
        data = fsImpl.readFileSync(candidate);
        break;
      } catch { /* try next */ }
    }
    if (!data) return next();
    res.statusCode = 200;
    res.setHeader('content-type', /\.png$/i.test(filename) ? 'image/png' : 'image/jpeg');
    res.setHeader('content-length', data.length);
    // Short cache so home player picks up fresh weather slides quickly.
    res.setHeader('cache-control', 'public, max-age=60, must-revalidate');
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  async function middleware(req, res, next) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (
      url.pathname.startsWith(SCREENSHOT_PLAYER_PUBLIC_PREFIX)
      || url.pathname.startsWith(SCREENSHOT_PLAYER_ARCHIVE_PUBLIC_PREFIX)
    ) {
      return serveImage(url.pathname, req, res, next);
    }
    if (!url.pathname.startsWith(SCREENSHOT_PLAYER_PREFIX)) return next();
    applyCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      return res.end();
    }
    const rest = url.pathname.slice(SCREENSHOT_PLAYER_PREFIX.length).replace(/\/+$/, '');

    try {
      if (rest === '' && req.method === 'GET') return sendJson(res, 200, snapshot());

      const isUpload = rest === '/upload' && req.method === 'POST';
      const isSettings = rest === '' && req.method === 'PATCH';
      const id = rest.startsWith('/') ? decodeURIComponent(rest.slice(1)) : '';
      const isDelete = req.method === 'DELETE' && UUID_PATTERN.test(id);
      const queryToken = (isUpload || isDelete) ? url.searchParams.get('token') || '' : '';
      if ((isUpload || isSettings || isDelete) && !canMutate(req, queryToken)) return rejectAuth(res);

      if (isUpload) {
        const item = await upload(req);
        return sendJson(res, 201, { item, ...snapshot() });
      }

      if (isSettings) {
        const raw = await readBody(req, 8_000);
        let body;
        try {
          body = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          throw Object.assign(new Error('Settings body must be JSON'), { status: 400 });
        }
        const state = readState();
        writeState({ ...state, secondsPerImage: normalizeScreenshotSeconds(body.secondsPerImage) });
        return sendJson(res, 200, snapshot());
      }

      if (req.method === 'DELETE' && rest.startsWith('/')) {
        if (!UUID_PATTERN.test(id)) {
          return sendJson(res, 404, { error: { kind: 'not-found', message: 'Screenshot not found' } });
        }
        if (!canMutate(req, url.searchParams.get('token') || '')) return rejectAuth(res);
        const state = readState();
        const found = state.playlist.find((item) => item.id === id);
        if (!found) {
          return sendJson(res, 404, { error: { kind: 'not-found', message: 'Screenshot not found' } });
        }
        try {
          archivePlaylistItem(found, {
            sourceDir: directory,
            archiveDir: archiveDirectory,
            archiveStateFile,
            fsImpl,
            now,
            source: found.source || 'upload',
          });
        } catch { /* keep delete even if archive fails */ }
        writeState({ ...state, playlist: state.playlist.filter((item) => item.id !== id) });
        try { fsImpl.unlinkSync(path.join(directory, path.basename(found.url))); } catch {}
        return sendJson(res, 200, { removed: id, ...snapshot() });
      }

      return sendJson(res, 405, { error: { kind: 'method', message: 'Method not allowed' } });
    } catch (error) {
      return sendJson(res, error?.status || 500, {
        error: {
          kind: error?.status === 413 ? 'too-large' : 'request',
          message: error?.message || 'Screenshot request failed',
        },
      });
    }
  }

  return {
    middleware,
    state: snapshot,
    readState,
    writeState,
    invalidateCache,
    archiveItem: (item, extra = {}) => archivePlaylistItem(item, {
      sourceDir: directory,
      archiveDir: archiveDirectory,
      archiveStateFile,
      fsImpl,
      now,
      ...extra,
    }),
    readArchive: () => readScreenshotPlayerArchive({ archiveStateFile, fsImpl }),
    deleteArchiveItem: (id) => deleteScreenshotPlayerArchiveItem(id, {
      archiveDir: archiveDirectory,
      archiveStateFile,
      fsImpl,
    }),
  };
}