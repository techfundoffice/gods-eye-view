/**
 * CCAI Weather Desk — poll YouTube live captions (default) or Phase 1/1a/2 Watcher
 * (segment video or YouTube URI fallback + captions) → Gemini desk JSON → Screenshot Player.
 * Watcher defaults OFF; captions path unchanged when disabled.
 * Hermes Youtube Caption Reader (speakOnTick) defaults OFF on reload; Watcher still polls captions.
 *
 * @module ccaiWeatherDesk
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createHermesLiveBroadcastSecret } from './hermesLiveBroadcastSecret.js';
import {
  normalizeWatcherFlags,
  shouldUseVideoIngest,
  effectivePollMs,
  WATCHER_LATENCY_NOTE,
  YTDLP_PLAYER_CLIENT_ARGS,
  runWatcherVideoIngest,
  applyDeskChangeGate,
  deskContentFingerprint,
} from './ccaiWatcherVideo.js';
import { archivePlaylistItem } from './screenshotPlayerServer.js';
import {
  pixelRebrandToFile,
  isPixelRebrandV1Enabled,
  isUniqueSlideV1Enabled,
  BRAND_MARK as PIXEL_BRAND_MARK,
  resolveOverlayPng,
} from './ccaiPixelRebrand.js';

export const CCAI_WEATHER_DESK_STATE_FILE = '.gev-cache/ccai-weather-desk.json';
export const DEFAULT_YOUTUBE_VIDEO_ID = 'wt6SIE7BXS8';
export const DEFAULT_POLL_MS = 45_000;
export const LIVE_PLAYLIST_WINDOW = 3; // LIVE REBRAND + UNIQUE (+ spare); archive keeps full history

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function text(value, max = 240) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function extractYoutubeVideoId(raw) {
  const s = String(raw ?? '').trim();
  if (VIDEO_ID_RE.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.split('/').filter(Boolean)[0] || '';
      return VIDEO_ID_RE.test(id) ? id : '';
    }
    const v = u.searchParams.get('v') || '';
    if (VIDEO_ID_RE.test(v)) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    const liveIdx = parts.indexOf('live');
    if (liveIdx >= 0 && VIDEO_ID_RE.test(parts[liveIdx + 1] || '')) return parts[liveIdx + 1];
    const emb = parts.indexOf('embed');
    if (emb >= 0 && VIDEO_ID_RE.test(parts[emb + 1] || '')) return parts[emb + 1];
  } catch { /* ignore */ }
  return '';
}


export function extractCaptionText(parsed) {
  if (parsed == null) return '';
  if (typeof parsed === 'string') {
    const s = parsed.trim();
    if (!s) return '';
    if (/WEBVTT/i.test(s) || s.includes('-->')) return parseVttLoose(s);
    try {
      return extractCaptionText(JSON.parse(s));
    } catch {
      return text(s, 4000);
    }
  }
  if (Array.isArray(parsed)) {
    return text(parsed.map((x) => extractCaptionText(x)).filter(Boolean).join(' '), 4000);
  }
  if (typeof parsed !== 'object') return text(parsed, 4000);
  // YouTube json3 / srv3 timedtext
  if (Array.isArray(parsed.events)) {
    const bits = [];
    for (const ev of parsed.events) {
      if (!ev || typeof ev !== 'object') continue;
      if (Array.isArray(ev.segs)) {
        for (const seg of ev.segs) {
          const t = seg?.utf8 ?? seg?.text ?? '';
          if (t) bits.push(String(t));
        }
      } else if (ev.utf8 || ev.text || ev.simpleText) {
        bits.push(String(ev.utf8 || ev.text || ev.simpleText));
      }
    }
    return text(bits.join(' ').replace(/\n+/g, ' '), 4000);
  }
  if (Array.isArray(parsed.actions)) {
    return extractCaptionText(parsed.actions);
  }
  if (parsed.wireMagic && Array.isArray(parsed.events)) {
    return extractCaptionText({ events: parsed.events });
  }
  const nested = parsed.captions || parsed.transcript || parsed.body || parsed.payload;
  if (nested && nested !== parsed) {
    const nestedText = extractCaptionText(nested);
    if (nestedText) return nestedText;
  }
  if (typeof parsed.text === 'string') return text(parsed.text, 4000);
  if (typeof parsed.simpleText === 'string') return text(parsed.simpleText, 4000);
  return '';
}

function parseVttLoose(vtt) {
  return String(vtt || '')
    .split(/\n/)
    .filter((line) => {
      const l = line.trim();
      if (!l) return false;
      if (l.startsWith('WEBVTT') || l.startsWith('NOTE') || l.startsWith('STYLE') || l.startsWith('X-TIMESTAMP')) return false;
      if (/^Kind:\s*/i.test(l) || /^Language:\s*/i.test(l)) return false;
      if (/-->/.test(l)) return false;
      if (/^\d+$/.test(l)) return false;
      if (l.startsWith('#')) return false;
      if (/^https?:\/\//i.test(l)) return false;
      return true;
    })
    .map((l) => l.replace(/<[^>]+>/g, ' '))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function captionFingerprint(caption, maxEdge = 40) {
  const clean = text(caption, 4000);
  if (!clean) return 'no-caption';
  const hash = createHash('sha1').update(clean).digest('hex').slice(0, 10);
  if (clean.length <= maxEdge * 2 + 3) return `${hash} · ${clean}`;
  return `${hash} · ${clean.slice(0, maxEdge)}…${clean.slice(-maxEdge)}`;
}

export function formatSlideStamp(date = new Date(), timeZone = 'America/Los_Angeles') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    const label = get('timeZoneName') || 'PT';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')} ${label}`;
  } catch {
    return `${date.toISOString().replace(/\.\d{3}Z$/, 'Z')} UTC`;
  }
}


export function normalizeWeatherDeskState(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  const id = extractYoutubeVideoId(v.youtubeVideoId) || DEFAULT_YOUTUBE_VIDEO_ID;
  const watcher = normalizeWatcherFlags(v);
  const lastDesk = v.lastDesk && typeof v.lastDesk === 'object' ? {
    headline: text(v.lastDesk.headline, 160),
    place: text(v.lastDesk.place, 120),
    severity: text(v.lastDesk.severity, 40) || 'INFO',
    ticker: text(v.lastDesk.ticker, 280),
    hermesScript: text(v.lastDesk.hermesScript, 1200),
    bullets: Array.isArray(v.lastDesk.bullets)
      ? v.lastDesk.bullets.map((b) => text(b, 180)).filter(Boolean).slice(0, 6)
      : [],
  } : null;
  // Optional additive watcher fields — keep only if present so consumers stay stable.
  if (lastDesk) {
    if (typeof v.lastDesk.confidence === 'number' && Number.isFinite(v.lastDesk.confidence)) {
      lastDesk.confidence = Math.max(0, Math.min(1, v.lastDesk.confidence));
    }
    if (typeof v.lastDesk.changed === 'boolean') lastDesk.changed = v.lastDesk.changed;
    if (v.lastDesk.visualNotes != null) {
      const vn = text(v.lastDesk.visualNotes, 400);
      if (vn) lastDesk.visualNotes = vn;
    }
  }
  return {
    enabled: Boolean(v.enabled),
    youtubeVideoId: id,
    lastCaption: text(v.lastCaption, 4000),
    lastDesk,
    lastFrameItem: v.lastFrameItem && typeof v.lastFrameItem === 'object' ? {
      id: text(v.lastFrameItem.id, 80),
      title: text(v.lastFrameItem.title, 160),
      url: text(v.lastFrameItem.url, 240),
      uploadedAt: text(v.lastFrameItem.uploadedAt, 40),
    } : null,
    lastDeskItem: v.lastDeskItem && typeof v.lastDeskItem === 'object' ? {
      id: text(v.lastDeskItem.id, 80),
      title: text(v.lastDeskItem.title, 160),
      url: text(v.lastDeskItem.url, 240),
      uploadedAt: text(v.lastDeskItem.uploadedAt, 40),
    } : null,
    lastTickAt: text(v.lastTickAt, 40),
    lastError: text(v.lastError, 500),
    updatedAt: text(v.updatedAt, 40),
    captionTrackUrl: text(v.captionTrackUrl, 2000),
    captionTrackKind: text(v.captionTrackKind, 40),
    // Hermes Youtube Caption Reader / speak-on-tick (default OFF on reload)
    speakOnTick: v.speakOnTick === true || v.speakOnTick === 1 || v.speakOnTick === '1' || v.speakOnTick === 'true',
    // Phase 1 pixel-identical rebrand (default ON; explicit false opts out)
    pixelRebrandV1Enabled: !(v.pixelRebrandV1Enabled === false || v.pixelRebrandV1Enabled === 0 || v.pixelRebrandV1Enabled === '0' || v.pixelRebrandV1Enabled === 'false'),
    // Phase 2 UNIQUE AI slide (default OFF — enable in ADMIN when ready)
    uniqueSlideV1Enabled: v.uniqueSlideV1Enabled === true || v.uniqueSlideV1Enabled === 1 || v.uniqueSlideV1Enabled === '1' || v.uniqueSlideV1Enabled === 'true',
    // Weather Desk lower-third banner on homepage (default OFF — hide without deleting DOM)
    lowerThirdBannerEnabled: v.lowerThirdBannerEnabled === true || v.lowerThirdBannerEnabled === 1 || v.lowerThirdBannerEnabled === '1' || v.lowerThirdBannerEnabled === 'true',
    lastUniqueSlideItem: v.lastUniqueSlideItem && typeof v.lastUniqueSlideItem === 'object' ? {
      id: text(v.lastUniqueSlideItem.id, 80),
      title: text(v.lastUniqueSlideItem.title, 160),
      url: text(v.lastUniqueSlideItem.url, 240),
      uploadedAt: text(v.lastUniqueSlideItem.uploadedAt, 40),
    } : null,
    lastUniqueSlideError: text(v.lastUniqueSlideError, 500),
    lastHermesAt: text(v.lastHermesAt, 40),
    lastHermesError: text(v.lastHermesError, 500),
    hermesQueued: Boolean(v.hermesQueued),
    lastDeskFingerprint: text(v.lastDeskFingerprint, 700),
    // Phase 1/2 segment-as-video Watcher (defaults OFF / captions)
    ...watcher,
  };
}

function runCommand(cmd, args, { timeoutMs = 90_000, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    const stdout = [];
    const stderr = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve({
        code: -1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: `${Buffer.concat(stderr).toString('utf8')}\ntimeout after ${timeoutMs}ms`,
      });
    }, timeoutMs);
    child.stdout.on('data', (c) => stdout.push(Buffer.from(c)));
    child.stderr.on('data', (c) => stderr.push(Buffer.from(c)));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout: '', stderr: err.message || String(err) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
  });
}

function resolveYtDlp(cwd) {
  const candidates = [
    path.join(cwd, 'bin', 'yt-dlp'),
    path.join(cwd, '.local', 'bin', 'yt-dlp'),
    'yt-dlp',
  ];
  for (const c of candidates) {
    if (c === 'yt-dlp') return c;
    try {
      if (fs.existsSync(c)) return c;
    } catch { /* ignore */ }
  }
  return 'yt-dlp';
}

async function loadSharp() {
  try {
    const mod = await import('sharp');
    return mod.default || mod;
  } catch {
    return null;
  }
}

/** Minimal opaque PNG when sharp is unavailable. */
function minimalPngBuffer(width, height, rgba = [12, 18, 32, 255]) {
  // Use a tiny valid 1x1 PNG and rely on sharp normally; fallback is a solid color PPM converted via ffmpeg if needed.
  // Pure JS IHDR/IDAT for solid color is heavy — return null and let caller use ffmpeg ppm→png.
  void width;
  void height;
  void rgba;
  return null;
}

export function createCcaiWeatherDesk({
  stateFile = CCAI_WEATHER_DESK_STATE_FILE,
  screenshotDir = path.join(process.cwd(), 'public', 'screenshot-player'),
  screenshotStateFile = path.join(process.cwd(), '.gev-cache', 'screenshot-player.json'),
  archiveDir = path.join(process.cwd(), 'public', 'screenshot-player-archive'),
  archiveStateFile = path.join(process.cwd(), '.gev-cache', 'screenshot-player-archive.json'),
  hermesSecret = createHermesLiveBroadcastSecret(),
  /** @type {(desk: object) => Promise<{ok?: boolean, queued?: boolean, error?: string, result?: string}|void>|{ok?: boolean, queued?: boolean, error?: string, result?: string}|void} */
  speakHermes: speakHermesArg = null,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  uuid = () => randomUUID(),
  pollMs = DEFAULT_POLL_MS,
  fsImpl = fs,
  cwd = process.cwd(),
} = {}) {
  let speakHermes = speakHermesArg;
  const resolvedState = path.isAbsolute(stateFile) ? stateFile : path.join(cwd, stateFile);
  const resolvedShotDir = path.isAbsolute(screenshotDir) ? screenshotDir : path.join(cwd, screenshotDir);
  const resolvedShotState = path.isAbsolute(screenshotStateFile)
    ? screenshotStateFile
    : path.join(cwd, screenshotStateFile);
  const resolvedArchiveDir = path.isAbsolute(archiveDir) ? archiveDir : path.join(cwd, archiveDir);
  const resolvedArchiveState = path.isAbsolute(archiveStateFile)
    ? archiveStateFile
    : path.join(cwd, archiveStateFile);

  let cache = null;
  let timer = null;
  let ticking = false;

  function readState() {
    if (cache) return cache;
    try {
      cache = normalizeWeatherDeskState(JSON.parse(fsImpl.readFileSync(resolvedState, 'utf8')));
    } catch {
      cache = normalizeWeatherDeskState({
        enabled: false,
        youtubeVideoId: DEFAULT_YOUTUBE_VIDEO_ID,
      });
    }
    return cache;
  }

  function writeState(next) {
    cache = normalizeWeatherDeskState({
      ...next,
      updatedAt: now().toISOString(),
    });
    fsImpl.mkdirSync(path.dirname(resolvedState), { recursive: true });
    const temp = `${resolvedState}.${process.pid}.tmp`;
    fsImpl.writeFileSync(temp, `${JSON.stringify(cache, null, 2)}\n`, { mode: 0o600 });
    fsImpl.renameSync(temp, resolvedState);
    return cache;
  }

  function setError(message) {
    const state = readState();
    return writeState({ ...state, lastError: text(message, 500), lastTickAt: now().toISOString() });
  }

  function readPlaylistLiveCount() {
    try {
      const st = JSON.parse(fsImpl.readFileSync(resolvedShotState, 'utf8'));
      return Array.isArray(st.playlist) ? st.playlist.length : 0;
    } catch {
      return 0;
    }
  }

  function readArchiveCount() {
    try {
      const st = JSON.parse(fsImpl.readFileSync(resolvedArchiveState, 'utf8'));
      if (Array.isArray(st?.items)) return st.items.length;
      if (Array.isArray(st?.playlist)) return st.playlist.length;
      return 0;
    } catch {
      return 0;
    }
  }

  function getStatus() {
    const s = readState();
    const captionSample = text(s.lastCaption, 220);
    const lastSlideTitles = [
      s.lastFrameItem?.title,
      s.lastDeskItem?.title,
    ].filter(Boolean);
    return {
      enabled: s.enabled,
      youtubeVideoId: s.youtubeVideoId,
      youtubeUrl: `https://www.youtube.com/watch?v=${s.youtubeVideoId}`,
      lastCaption: s.lastCaption,
      lastCaptionSample: captionSample,
      lastDesk: s.lastDesk,
      lastFrameItem: s.lastFrameItem,
      lastDeskItem: s.lastDeskItem,
      lastSlideTitles,
      lastTickAt: s.lastTickAt,
      lastError: s.lastError,
      updatedAt: s.updatedAt,
      pollMs,
      ticking: Boolean(timer),
      geminiKeyPresent: Boolean(hermesSecret.resolvedKey?.() || hermesSecret.publicStatus?.().present),
      speakOnTick: Boolean(s.speakOnTick),
      lastHermesAt: s.lastHermesAt || '',
      lastHermesError: s.lastHermesError || '',
      hermesQueued: Boolean(s.hermesQueued),
      playlistLiveCount: readPlaylistLiveCount(),
      livePlaylistWindow: LIVE_PLAYLIST_WINDOW,
      archiveCount: readArchiveCount(),
      captionTrackKind: s.captionTrackKind || '',
      captionFingerprint: captionFingerprint(s.lastCaption),
      // Phase 1 Watcher / Phase 2 UNIQUE
      pixelRebrandV1Enabled: isPixelRebrandV1Enabled(s),
      uniqueSlideV1Enabled: isUniqueSlideV1Enabled(s),
      lowerThirdBannerEnabled: Boolean(s.lowerThirdBannerEnabled),
      lastUniqueSlideItem: s.lastUniqueSlideItem || null,
      lastUniqueSlideError: s.lastUniqueSlideError || '',
      watcherV1Enabled: Boolean(s.watcherV1Enabled),
      ingestMode: s.ingestMode || 'captions',
      chunkDurationSec: s.chunkDurationSec,
      chunkOverlapSec: s.chunkOverlapSec,
      deleteRemoteFilesImmediately: s.deleteRemoteFilesImmediately !== false,
      youtubeUriFallback: s.youtubeUriFallback !== false,
      watcherModelId: s.watcherModelId || '',
      watcherLastError: s.watcherLastError || '',
      watcherLastModeUsed: s.watcherLastModeUsed || '',
      watcherLastChunkAt: s.watcherLastChunkAt || '',
      watcherLastModelId: s.watcherLastModelId || '',
      watcherLatencyNote: WATCHER_LATENCY_NOTE,
      effectivePollMs: effectivePollMs(pollMs, s),
    };
  }

  function configure(patch = {}) {
    const {
      youtubeVideoId,
      enabled,
      speakOnTick,
      pixelRebrandV1Enabled,
      uniqueSlideV1Enabled,
      lowerThirdBannerEnabled,
      watcherV1Enabled,
      ingestMode,
      chunkDurationSec,
      chunkOverlapSec,
      deleteRemoteFilesImmediately,
      youtubeUriFallback,
      watcherModelId,
    } = patch || {};
    const state = readState();
    const next = { ...state };
    if (youtubeVideoId !== undefined) {
      const id = extractYoutubeVideoId(youtubeVideoId);
      if (!id) {
        const err = new Error('Invalid YouTube video id or URL');
        err.status = 400;
        err.kind = 'invalid';
        throw err;
      }
      next.youtubeVideoId = id;
      next.captionTrackUrl = '';
      next.lastCaption = '';
    }
    if (enabled !== undefined) next.enabled = Boolean(enabled);
    if (speakOnTick !== undefined) next.speakOnTick = Boolean(speakOnTick);
    if (pixelRebrandV1Enabled !== undefined) next.pixelRebrandV1Enabled = Boolean(pixelRebrandV1Enabled);
    if (uniqueSlideV1Enabled !== undefined) next.uniqueSlideV1Enabled = Boolean(uniqueSlideV1Enabled);
    if (lowerThirdBannerEnabled !== undefined) next.lowerThirdBannerEnabled = Boolean(lowerThirdBannerEnabled);
    if (watcherV1Enabled !== undefined) next.watcherV1Enabled = Boolean(watcherV1Enabled);
    if (ingestMode !== undefined) next.ingestMode = ingestMode;
    if (chunkDurationSec !== undefined) next.chunkDurationSec = chunkDurationSec;
    if (chunkOverlapSec !== undefined) next.chunkOverlapSec = chunkOverlapSec;
    if (deleteRemoteFilesImmediately !== undefined) {
      next.deleteRemoteFilesImmediately = Boolean(deleteRemoteFilesImmediately);
    }
    if (youtubeUriFallback !== undefined) next.youtubeUriFallback = Boolean(youtubeUriFallback);
    if (watcherModelId !== undefined) next.watcherModelId = String(watcherModelId || '').trim();
    next.lastError = '';
    writeState(next); // normalizeWatcherFlags applied inside normalizeWeatherDeskState
    syncTimer();
    return getStatus();
  }

  function scrubOnAirCopy(s, n = 1200) {
    let out = text(s, n)
      .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
      .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
      .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com')
      .replace(/\b(FOX(?:\s*Weather)?|Fox Brothers|CNN|Weather Channel|NBC|ABC|CBS|MSNBC|The Weather Channel)\b/gi, ' ')
      .replace(/\bYT frame\b/gi, ' ')
      .replace(/\bcity\s*[123]\b/gi, ' ')
      .replace(/\bCity\s*[123]\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return out;
  }

  function sanitizePlaylistTitle(rawTitle) {
    let title = scrubOnAirCopy(rawTitle, 160);
    title = title
      .replace(/^CCAI\s+Weather\b/i, 'Cloud Computer AI Weather')
      .replace(/^Cloud Computer AI\s+Weather\b/i, 'Cloud Computer AI Weather');
    if (!/^Cloud Computer AI Weather\b/i.test(title)) {
      title = text(`Cloud Computer AI Weather · ${title}`, 160);
    }
    return title;
  }

  function appendPlaylistItem(item) {
    if (!item || typeof item !== 'object') {
      const err = new Error('appendPlaylistItem: missing item');
      err.kind = 'playlist-reject';
      throw err;
    }
    const titleIn = String(item.title || '');
    const blob = `${titleIn}\n${item.url || ''}\n${item.content || ''}`;
    if (/^YT frame/i.test(titleIn)) {
      const err = new Error('appendPlaylistItem: rejected raw YT frame (brandLiveFrame required)');
      err.kind = 'playlist-reject';
      throw err;
    }
    if (/\b(FOX(?:\s*Weather)?|Fox Brothers)\b/i.test(blob)
      || (/\b(CNN|MSNBC|Weather Channel|The Weather Channel)\b/i.test(blob)
        && !/Cloud Computer AI Weather|CCAI Weather/i.test(titleIn))) {
      const err = new Error('appendPlaylistItem: rejected competitor / unbranded chrome');
      err.kind = 'playlist-reject';
      throw err;
    }
    const title = sanitizePlaylistTitle(titleIn);
    if (!title || /^YT frame/i.test(title) || /\bFOX\b/i.test(title)) {
      const err = new Error('appendPlaylistItem: title failed brand scrub');
      err.kind = 'playlist-reject';
      throw err;
    }
    const safeItem = {
      ...item,
      title,
      source: item.source || 'weather-desk',
    };
    // ADMIN archive BEFORE live trim so older slides survive the live-window (archive = history shelf).
    try {
      archivePlaylistItem(safeItem, {
        sourceDir: resolvedShotDir,
        archiveDir: resolvedArchiveDir,
        archiveStateFile: resolvedArchiveState,
        fsImpl,
        now,
        source: safeItem.source || 'weather-desk',
        captionFingerprint: safeItem.captionFingerprint || '',
      });
    } catch { /* archive must never block on-air append */ }
    let state;
    try {
      state = JSON.parse(fsImpl.readFileSync(resolvedShotState, 'utf8'));
    } catch {
      state = { secondsPerImage: 8, playlist: [] };
    }
    if (!Array.isArray(state.playlist)) state.playlist = [];
    state.playlist.push(safeItem);
    // Live-window trim: keep only the newest N slides and delete on-air files only
    // (archive copies in public/screenshot-player-archive/ remain).
    if (state.playlist.length > LIVE_PLAYLIST_WINDOW) {
      const drop = state.playlist.splice(0, state.playlist.length - LIVE_PLAYLIST_WINDOW);
      for (const gone of drop) {
        try {
          const m = /\/screenshot-player\/([a-f0-9-]{36})\.(png|jpe?g)$/i.exec(String(gone?.url || ''));
          if (!m) continue;
          const filePath = path.join(resolvedShotDir, `${m[1]}.${m[2].toLowerCase()}`);
          if (fsImpl.existsSync(filePath)) fsImpl.unlinkSync(filePath);
        } catch { /* ignore trim delete */ }
      }
    }
    fsImpl.mkdirSync(path.dirname(resolvedShotState), { recursive: true });
    const temp = `${resolvedShotState}.${process.pid}.tmp`;
    fsImpl.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    fsImpl.renameSync(temp, resolvedShotState);
    return safeItem;
  }

  function parseVttText(vtt) {
    return String(vtt || '')
      .split(/\n/)
      .filter((line) => {
        const l = line.trim();
        if (!l) return false;
        if (l.startsWith('WEBVTT') || l.startsWith('NOTE') || l.startsWith('STYLE') || l.startsWith('X-TIMESTAMP')) return false;
        if (/^Kind:\s*/i.test(l) || /^Language:\s*/i.test(l)) return false;
        if (/-->/.test(l)) return false;
        if (/^\d+$/.test(l)) return false;
        if (l.startsWith('#')) return false;
        if (/^https?:\/\//i.test(l)) return false;
        return true;
      })
      .map((l) => l.replace(/<[^>]+>/g, ' '))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function youtubeCaptionHeaders(extra = {}) {
    return {
      'user-agent': UA,
      'accept-language': 'en-US,en;q=0.9',
      accept: '*/*',
      origin: 'https://www.youtube.com',
      referer: 'https://www.youtube.com/',
      ...extra,
    };
  }

  async function resolveCaptionTrackUrl(videoId) {
    // Prefer innertube player for captionTracks.
    const endpoint = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
    const bodies = [
      {
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20240815.00.00',
            hl: 'en',
            gl: 'US',
          },
        },
        videoId,
      },
      {
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '19.29.37',
            hl: 'en',
            gl: 'US',
          },
        },
        videoId,
      },
    ];
    for (const body of bodies) {
      try {
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': UA,
            'accept-language': 'en-US,en;q=0.9',
            origin: 'https://www.youtube.com',
            referer: 'https://www.youtube.com/',
          },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        const tracks = json?.captions?.playerCaptionsTracklistRenderer?.captionTracks
          || json?.captions?.playerCaptionsRenderer?.captionTracks
          || [];
        if (!Array.isArray(tracks) || !tracks.length) continue;
        const prefer = tracks.find((t) => /en/i.test(t.languageCode || '') && /asr|automatic/i.test(String(t.kind || t.vssId || '')))
          || tracks.find((t) => /en/i.test(t.languageCode || ''))
          || tracks[0];
        if (prefer?.baseUrl) return { kind: 'timedtext', url: String(prefer.baseUrl) };
      } catch { /* try next */ }
    }

    // Fallback: scrape watch page for captionTracks JSON.
    try {
      const res = await fetchImpl(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
        headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
      });
      const html = await res.text();
      const m = /"captionTracks"\s*:\s*(\[[\s\S]*?\])\s*,\s*"audioTracks"/.exec(html)
        || /"captionTracks"\s*:\s*(\[[\s\S]*?\])/.exec(html);
      if (m) {
        const tracks = JSON.parse(m[1].replace(/\\u0026/g, '&'));
        const prefer = tracks.find((t) => /en/i.test(t.languageCode || '') && t.kind === 'asr')
          || tracks.find((t) => /en/i.test(t.languageCode || ''))
          || tracks[0];
        if (prefer?.baseUrl) {
          return { kind: 'timedtext', url: String(prefer.baseUrl).replace(/\\u0026/g, '&') };
        }
      }
      const urls = [...html.matchAll(/"baseUrl":"(https:[^"]+timedtext[^"]+)"/g)]
        .map((x) => x[1].replace(/\\u0026/g, '&'));
      const en = urls.find((u) => /lang=en\b/i.test(u) && /kind=asr/i.test(u))
        || urls.find((u) => /lang=en\b/i.test(u))
        || urls[0];
      if (en) return { kind: 'timedtext', url: en };
    } catch { /* ignore */ }

    // Live-friendly: yt-dlp JSON → automatic_captions.en (often HLS of VTT fragments)
    try {
      const ytdlp = resolveYtDlp(cwd);
      const info = await runCommand(ytdlp, [
        `https://www.youtube.com/watch?v=${videoId}`,
        ...YTDLP_PLAYER_CLIENT_ARGS,
        '-J',
        '--skip-download',
        '--no-warnings',
      ], { timeoutMs: 55_000, cwd });
      if (info.code === 0 && info.stdout) {
        const json = JSON.parse(info.stdout);
        const auto = json.automatic_captions || {};
        const en = auto.en || auto['en-orig'] || auto['en-US'] || [];
        const vtt = en.find((x) => x.ext === 'vtt') || en[0];
        if (vtt?.url) return { kind: 'hls-vtt', url: String(vtt.url) };
      }
    } catch { /* ignore */ }

    return null;
  }

  async function fetchHlsVttCaption(playlistUrl) {
    const res = await fetchImpl(playlistUrl, {
      headers: youtubeCaptionHeaders(),
    });
    if (!res.ok) throw new Error(`HLS caption playlist HTTP ${res.status}`);
    const body = await res.text();
    // If already VTT (non-live), parse directly.
    if (body.includes('#EXTM3U')) {
      // live HLS of VTT fragments — walk backwards past empty/ad segments
    } else if (/WEBVTT/i.test(body) || body.includes('-->')) {
      return parseVttText(body);
    }
    const lines = body.split(/\n/).map((l) => l.trim()).filter(Boolean);
    const segmentUrls = [];
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      try {
        segmentUrls.push(new URL(line, playlistUrl).toString());
      } catch { /* ignore */ }
    }
    if (!segmentUrls.length) throw new Error('HLS caption playlist has no segments');
    const chunks = [];
    for (let i = segmentUrls.length - 1; i >= 0 && chunks.length < 10; i -= 1) {
      try {
        const sr = await fetchImpl(segmentUrls[i], { headers: youtubeCaptionHeaders() });
        if (!sr.ok) continue;
        const raw = await sr.text();
        if (!raw || raw.length < 20) continue;
        const piece = parseVttText(raw);
        if (piece) chunks.push(piece);
      } catch { /* ignore segment */ }
      // Do not scan the entire live archive every tick.
      if (segmentUrls.length - i > 40 && chunks.length) break;
      if (segmentUrls.length - i > 80) break;
    }
    const caption = chunks.reverse().join(' ').replace(/\s+/g, ' ').trim();
    if (!caption || /^https?:\/\//i.test(caption)) {
      throw new Error('HLS caption segments empty or unusable');
    }
    return caption;
  }

  async function tryTimedtextFetch(trackUrl) {
    const urls = [];
    try {
      const u = new URL(trackUrl);
      u.searchParams.set('fmt', 'json3');
      urls.push(u.toString());
      const u2 = new URL(trackUrl);
      u2.searchParams.set('fmt', 'srv3');
      urls.push(u2.toString());
      const u3 = new URL(trackUrl);
      u3.searchParams.set('fmt', 'vtt');
      urls.push(u3.toString());
      urls.push(trackUrl);
    } catch {
      urls.push(trackUrl);
    }
    let lastErr = null;
    for (const url of urls) {
      try {
        const res = await fetchImpl(url, { headers: youtubeCaptionHeaders() });
        if (!res.ok) {
          lastErr = new Error(`caption fetch HTTP ${res.status}`);
          if (res.status === 403 || res.status === 401 || res.status === 404) continue;
          continue;
        }
        const ct = String(res.headers.get('content-type') || '');
        const body = await res.text();
        if (/WEBVTT/i.test(body) || ct.includes('vtt')) {
          const caption = parseVttText(body);
          if (caption) return { caption, trackUrl, trackKind: 'timedtext' };
        }
        const parsed = /json/i.test(ct) || body.trim().startsWith('{') || body.trim().startsWith('[')
          ? (() => { try { return JSON.parse(body); } catch { return body; } })()
          : body;
        const caption = extractCaptionText(parsed);
        if (caption) return { caption, trackUrl, trackKind: 'timedtext' };
      } catch (e) {
        lastErr = e;
      }
    }
    if (lastErr) throw lastErr;
    throw new Error('timedtext empty');
  }

  async function fetchLatestCaptions(videoId, knownUrl, knownKind) {
    const attempts = [];
    const errors = [];
    // Strategy rotation: do NOT forever reuse a stale HLS URL that 403s.
    if (knownUrl && knownKind !== 'hls-vtt' && !/\.m3u8(\?|$)/i.test(knownUrl) && !/manifest\/hls/i.test(knownUrl)) {
      attempts.push({ kind: knownKind || 'timedtext', url: knownUrl, source: 'cached-timedtext' });
    }
    // Always re-resolve so live ASR URLs stay fresh each tick.
    try {
      const fresh = await resolveCaptionTrackUrl(videoId);
      if (fresh?.url) attempts.push({ ...fresh, source: 'resolve' });
    } catch (e) {
      errors.push(`resolve: ${e?.message || e}`);
    }
    if (knownUrl && (knownKind === 'hls-vtt' || /\.m3u8(\?|$)/i.test(knownUrl) || /manifest\/hls/i.test(knownUrl))) {
      // Try cached HLS last — it often expires with 403.
      attempts.push({ kind: 'hls-vtt', url: knownUrl, source: 'cached-hls' });
    }

    // Deduplicate by URL
    const seen = new Set();
    const queue = [];
    for (const a of attempts) {
      const key = String(a.url || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      queue.push(a);
    }

    for (const track of queue) {
      try {
        if (track.kind === 'hls-vtt' || /\.m3u8(\?|$)/i.test(track.url) || /manifest\/hls/i.test(track.url)) {
          const caption = await fetchHlsVttCaption(track.url);
          if (caption) return { caption, trackUrl: track.url, trackKind: 'hls-vtt' };
        } else {
          const got = await tryTimedtextFetch(track.url);
          if (got?.caption) return got;
        }
      } catch (e) {
        errors.push(`${track.source || track.kind}: ${e?.message || e}`);
        // On 403/401, skip to next strategy — do not keep this URL sticky in caller when we throw.
        continue;
      }
    }

    // Last-ditch: force yt-dlp only path again (resolve may have failed earlier)
    try {
      const ytdlp = resolveYtDlp(cwd);
      const info = await runCommand(ytdlp, [
        `https://www.youtube.com/watch?v=${videoId}`,
        ...YTDLP_PLAYER_CLIENT_ARGS,
        '--skip-download',
        '--no-warnings',
        '--write-auto-sub',
        '--sub-lang', 'en',
        '--sub-format', 'vtt/best',
        '-J',
      ], { timeoutMs: 55_000, cwd });
      if (info.code === 0 && info.stdout) {
        const json = JSON.parse(info.stdout);
        const auto = json.automatic_captions || json.subtitles || {};
        const en = auto.en || auto['en-orig'] || auto['en-US'] || [];
        for (const cand of en) {
          if (!cand?.url) continue;
          try {
            if (/m3u8|hls/i.test(cand.url) || cand.ext === 'vtt' && /manifest/i.test(cand.url)) {
              const caption = await fetchHlsVttCaption(cand.url);
              if (caption) return { caption, trackUrl: cand.url, trackKind: 'hls-vtt' };
            } else {
              const got = await tryTimedtextFetch(cand.url);
              if (got?.caption) return got;
            }
          } catch (e) {
            errors.push(`ytdlp-sub: ${e?.message || e}`);
          }
        }
      }
    } catch (e) {
      errors.push(`ytdlp: ${e?.message || e}`);
    }

    const err = new Error(errors.slice(0, 4).join(' | ') || 'Failed to fetch captions');
    err.kind = 'captions';
    err.clearTrack = true; // caller should drop stale captionTrackUrl
    throw err;
  }

  function localDeskFromCaption(caption) {
    // Facts-only scrub: strip network branding / filler before CCAI phrasing.
    const clean = text(caption, 1200)
      .replace(/\b(FOX|Fox Weather|Fox Brothers|CNN|Weather Channel|NBC|ABC|CBS|welcome back into)\b/gi, ' ')
      .replace(/\b(LOL|um+|uh+)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = clean.split(/\s+/).filter(Boolean);
    const placeMatch = clean.match(/\b(Hawaii|Oahu|Maui|Kauai|Big Island|Florida|Texas|California|Louisiana|Carolinas|Gulf Coast|Southeast|Midwest|Northeast|Atlantic|Pacific|Caribbean|[A-Z][a-z]+(?:\s[A-Z][a-z]+){0,2}\s+(?:County|Parish|Coast|Valley))\b/);
    const place = placeMatch ? placeMatch[0].trim() : 'National';
    const severity = /tornado|hurricane|typhoon|warning/i.test(clean)
      ? 'WARNING'
      : /watch|advisory|flood|surge/i.test(clean)
        ? 'WATCH'
        : /breaking|urgent/i.test(clean)
          ? 'BREAKING'
          : 'INFO';
    const focus = [];
    if (/storm surge|surge/i.test(clean)) focus.push('coastal surge impacts');
    if (/hurricane|tropical/i.test(clean)) focus.push('tropical system tracking');
    if (/flood|mudslide/i.test(clean)) focus.push('flood and debris risk');
    if (/wind|debris|trees/i.test(clean)) focus.push('damaging wind and debris');
    if (/rain|downpour/i.test(clean)) focus.push('heavy rainfall');
    if (!focus.length) focus.push('evolving conditions');
    const headline = text(`${severity === 'INFO' ? 'Live desk' : severity}: ${focus[0]} near ${place}`, 120);
    const bullets = focus.slice(0, 4).map((f, i) => {
      const bit = words.slice(i * 12, i * 12 + 16).join(' ');
      return text(`${f}${bit ? ` — ${bit}` : ''}`, 160);
    });
    while (bullets.length < 3) bullets.push('Cloud Computer AI Weather continuing to monitor the pattern.');
    return {
      headline,
      place,
      severity,
      ticker: text(`CLOUD COMPUTER AI WEATHER · ${severity} · ${place} · ${focus.join(' · ')}`, 280),
      hermesScript: text(
        `Hermes with Cloud Computer AI.com. We are watching ${focus.join(' and ')} around ${place}. `
        + `Key signals in the live feed point to ${words.slice(0, 18).join(' ')}. `
        + `We will keep the desk updated as new observations arrive.`,
        1200,
      ),
      bullets,
      _fallback: true,
    };
  }

  async function produceDeskJson(caption) {
    const key = hermesSecret.resolvedKey?.() || '';
    if (!key) {
      const err = new Error('Gemini API key missing (set Hermes Live Broadcast key)');
      err.kind = 'gemini-key';
      throw err;
    }
    const system = [
      'You are Cloud Computer AI Weather Desk copywriter for an on-air meteorologist named Hermes.',
      'Rewrite facts from the source captions as ORIGINAL Cloud Computer AI Weather desk copy.',
      'Do NOT plagiarize FOX or any network wording — facts only, new phrasing.',
      'ALWAYS brand as Cloud Computer AI.com (pronounce cloud computer A I dot com). NEVER say CCAI, CCIA, or C.C.A.I.',
      'Never use placeholder cities like city 1, city 2, or city 3 — use real place names or omit.',
      'hermesScript is spoken on-air AUDIO: must say Cloud Computer AI.com — never CCAI/CCIA. Slide/ticker text may stay shorter.',
      'Return STRICT JSON only with keys:',
      'headline (string), place (string), severity (INFO|WATCH|WARNING|BREAKING|ADVISORY),',
      'ticker (string), hermesScript (string, 2-4 spoken sentences for Hermes),',
      'bullets (array of 3-5 short strings).',
    ].join(' ');
    const model = 'gemini-2.5-flash';
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [{
              text: `${system}\n\nSOURCE CAPTIONS (facts only):\n${caption.slice(0, 3500)}`,
            }],
          }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 200)}`);
      err.kind = 'gemini';
      throw err;
    }
    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const m = /\{[\s\S]*\}/.exec(rawText);
      if (!m) {
        const err = new Error('Gemini returned non-JSON desk copy');
        err.kind = 'gemini';
        throw err;
      }
      parsed = JSON.parse(m[0]);
    }
    const scrub = (s, n) => text(String(s || '')
      .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
      .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
      .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com')
      .replace(/\b(FOX(?:\s*Weather)?|Fox Brothers|CNN|Weather Channel|NBC|ABC|CBS|MSNBC|The Weather Channel)\b/gi, ' ')
      .replace(/\bYT frame\b/gi, ' ')
      .replace(/\bcity\s*[123]\b/gi, ' ')
      .replace(/\bCity\s*[123]\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(), n);
    let place = scrub(parsed.place, 120) || 'United States';
    if (/^city\s*[123]$/i.test(place)) place = 'United States';
    let hermesScript = scrub(parsed.hermesScript, 1200);
    hermesScript = hermesScript
      .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
      .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
      .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com')
      .replace(/\bcity\s*[123]\b/gi, 'the region');
    // AUDIO path must always include full brand when naming the channel
    if (hermesScript && !/Cloud Computer AI\.com/i.test(hermesScript) && /\b(weather|desk|hermes|channel)\b/i.test(hermesScript)) {
      hermesScript = text(`Hermes with Cloud Computer AI.com. ${hermesScript}`, 1200);
    }
    return {
      headline: scrub(parsed.headline, 160) || 'Weather Desk Update',
      place,
      severity: text(parsed.severity, 40).toUpperCase() || 'INFO',
      ticker: scrub(parsed.ticker, 280) || scrub(parsed.headline, 280) || 'CLOUD COMPUTER AI WEATHER · STAND BY',
      hermesScript,
      bullets: Array.isArray(parsed.bullets)
        ? parsed.bullets.map((b) => scrub(b, 180)).filter(Boolean).filter((b) => !/^city\s*[123]$/i.test(b)).slice(0, 6)
        : [],
    };
  }


  /**
   * Fallback still when yt-dlp frame grab is bot-walled: extract one JPEG from the
   * newest valid Watcher chunk in .gev-cache/ccai-watcher-tmp. Keeps Phase 1
   * pixel-rebrand on air when URI ingest still produces desk JSON.
   */
  async function captureStillFromLatestWatcherChunk() {
    const dir = path.join(cwd, '.gev-cache', 'ccai-watcher-tmp');
    if (!fsImpl.existsSync(dir)) {
      throw new Error('no watcher chunk dir');
    }
    const files = fsImpl.readdirSync(dir)
      .filter((f) => /\.mp4$/i.test(f))
      .map((f) => {
        const p = path.join(dir, f);
        let mtimeMs = 0;
        let size = 0;
        try {
          const st = fsImpl.statSync(p);
          mtimeMs = st.mtimeMs;
          size = st.size;
        } catch { /* ignore */ }
        return { f, p, mtimeMs, size };
      })
      .filter((x) => x.size > 50_000)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!files.length) throw new Error('no watcher chunks');

    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate fallback frame id');
    const outPath = path.join(resolvedShotDir, `${id}.jpg`);

    for (const file of files.slice(0, 6)) {
      const probe = await runCommand('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file.p,
      ], { timeoutMs: 12_000, cwd });
      if (probe.code !== 0) continue;
      const grab = await runCommand('ffmpeg', [
        '-y', '-loglevel', 'error', '-ss', '1',
        '-i', file.p,
        '-frames:v', '1', '-q:v', '3',
        outPath,
      ], { timeoutMs: 30_000, cwd });
      if (grab.code === 0 && fsImpl.existsSync(outPath) && fsImpl.statSync(outPath).size > 1000) {
        const iso = now().toISOString();
        return {
          id,
          path: outPath,
          url: `/screenshot-player/${id}.jpg`,
          uploadedAt: iso,
          videoId: 'watcher-chunk',
          fromChunk: file.f,
        };
      }
      try { fsImpl.unlinkSync(outPath); } catch { /* ignore */ }
    }
    throw new Error('watcher chunk still extract failed');
  }

  async function captureYoutubeFrame(videoId) {
    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate frame id');
    const outPath = path.join(resolvedShotDir, `${id}.jpg`);
    const ytdlp = resolveYtDlp(cwd);
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const tmpDir = path.join(cwd, '.gev-cache', 'ccai-weather-tmp');
    fsImpl.mkdirSync(tmpDir, { recursive: true });
    const errors = [];

    // Prefer: resolve direct stream URL with yt-dlp -g, then one ffmpeg still.
    const info = await runCommand(ytdlp, [
      url,
      ...YTDLP_PLAYER_CLIENT_ARGS,
      '-f', 'bv*[height<=720][protocol^=m3u8]/bv*[height<=720]/best[height<=720]/best',
      '-g',
      '--no-playlist',
      '--no-warnings',
    ], { timeoutMs: 60_000, cwd });
    const streamUrl = (info.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean)[0];
    if (streamUrl) {
      const grab = await runCommand('ffmpeg', [
        '-y',
        '-loglevel', 'error',
        '-rw_timeout', '15000000',
        '-i', streamUrl,
        '-frames:v', '1',
        '-q:v', '3',
        outPath,
      ], { timeoutMs: 50_000, cwd });
      if (!(grab.code === 0 && fsImpl.existsSync(outPath) && fsImpl.statSync(outPath).size > 1000)) {
        errors.push(`ffmpeg-url: ${(grab.stderr || '').slice(0, 200)}`);
      }
    } else {
      errors.push(`yt-dlp-g: ${(info.stderr || 'no url').slice(0, 200)}`);
    }

    // Fallback: record a few seconds with yt-dlp+ffmpeg downloader, then extract.
    if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 1000) {
      const tmpMp4 = path.join(tmpDir, `frame-${process.pid}-${Date.now()}.mp4`);
      try { fsImpl.unlinkSync(tmpMp4); } catch { /* ignore */ }
      const dump = await runCommand(ytdlp, [
        url,
        ...YTDLP_PLAYER_CLIENT_ARGS,
        '-f', 'bv*[height<=720]/b[height<=720]/b',
        '--no-playlist',
        '--no-warnings',
        '-o', tmpMp4,
        '--downloader', 'ffmpeg',
        '--downloader-args', 'ffmpeg_i:-t 4',
      ], { timeoutMs: 90_000, cwd });
      if (dump.code === 0 && fsImpl.existsSync(tmpMp4)) {
        const grab = await runCommand('ffmpeg', [
          '-y', '-loglevel', 'error', '-i', tmpMp4,
          '-frames:v', '1', '-q:v', '3', outPath,
        ], { timeoutMs: 30_000, cwd });
        try { fsImpl.unlinkSync(tmpMp4); } catch { /* ignore */ }
        if (grab.code !== 0 || !fsImpl.existsSync(outPath)) {
          errors.push(`ffmpeg-file: ${(grab.stderr || '').slice(0, 200)}`);
        }
      } else {
        errors.push(`yt-dlp-dump: ${(dump.stderr || '').slice(0, 200)}`);
      }
    }

    if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 1000) {
      const err = new Error(`frame grab failed: ${errors.join(' | ') || 'unknown'}`);
      err.kind = 'frame';
      throw err;
    }

    const iso = now().toISOString();
    // Return grab only — never append unbranded competitor chrome to the on-air playlist.
    return {
      id,
      path: outPath,
      url: `/screenshot-player/${id}.jpg`,
      uploadedAt: iso,
      videoId,
    };
  }

  function scrubNetworkNames(s) {
    return text(s, 500)
      .replace(/\b(FOX(?:\s*Weather)?|Fox Brothers|CNN|Weather Channel|NBC|ABC|CBS|MSNBC|The Weather Channel)\b/gi, ' ')
      .replace(/\bYT frame\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Composite a CCAI weather plate over a grabbed YT still so on-air items
   * never show competitor lower-thirds / bugs as the playlist title or chrome.
   */
  async function brandLiveFrame(framePath, desk = null) {
    if (!framePath || !fsImpl.existsSync(framePath)) {
      throw new Error('brandLiveFrame: missing frame');
    }
    const sharp = await loadSharp();
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate branded frame id');
    const outPath = path.join(resolvedShotDir, `${id}.jpg`);
    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });

    const W = 1920;
    const H = 1080;
    const headline = scrubNetworkNames(desk?.headline || 'Live conditions') || 'Live conditions';
    const place = scrubNetworkNames(desk?.place || '') || '';
    const severity = String(desk?.severity || 'INFO').toUpperCase();
    const sevColor = severity === 'BREAKING' || severity === 'WARNING'
      ? '#ff5252'
      : severity === 'WATCH' || severity === 'ADVISORY'
        ? '#ffb74d'
        : '#4fc3f7';

    const escapeXml = (s) => String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    const topBar = Math.round(H * 0.12);
    const bottomBar = Math.round(H * 0.28);
    const bugW = 320;
    const bugH = 180;
    const hl = escapeXml(headline.slice(0, 52));
    const pl = escapeXml(place.slice(0, 60));
    const sev = escapeXml(severity);
    const stampIso = formatSlideStamp(now());
    const stampFp = captionFingerprint(desk?.ticker || desk?.headline || desk?.hermesScript || '');
    const stampLine = escapeXml(`${stampIso} · ${stampFp}`.slice(0, 140));

    const overlay = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#050b14" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#050b14" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="botFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#050b14" stop-opacity="0"/>
      <stop offset="35%" stop-color="#050b14" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#050b14" stop-opacity="0.96"/>
    </linearGradient>
    <linearGradient id="sideFade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#050b14" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#050b14" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="sideFadeR" x1="1" y1="0" x2="0" y2="0">
      <stop offset="0%" stop-color="#050b14" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#050b14" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${W}" height="${topBar}" fill="url(#topFade)"/>
  <rect x="0" y="${H - bottomBar}" width="${W}" height="${bottomBar}" fill="url(#botFade)"/>
  <rect x="0" y="0" width="160" height="${H}" fill="url(#sideFade)"/>
  <rect x="${W - 160}" y="0" width="160" height="${H}" fill="url(#sideFadeR)"/>
  <rect x="${W - bugW}" y="0" width="${bugW}" height="${bugH}" fill="rgba(5,11,20,0.82)"/>
  <rect x="0" y="0" width="14" height="${H}" fill="${sevColor}"/>
  <text x="48" y="58" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="700" fill="${sevColor}" letter-spacing="5">${sev}</text>
  <text x="48" y="108" font-family="DejaVu Sans, Arial, sans-serif" font-size="42" font-weight="700" fill="#f4f7fb" letter-spacing="2">CLOUD COMPUTER AI</text>
  <text x="520" y="108" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#9ab0c8" letter-spacing="3">WEATHER</text>
  <text x="48" y="${H - bottomBar + 70}" font-family="DejaVu Sans, Arial, sans-serif" font-size="52" font-weight="700" fill="#f4f7fb">${hl}</text>
  <text x="48" y="${H - bottomBar + 120}" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" fill="#9ab0c8">${pl}</text>
  <rect x="48" y="${H - bottomBar + 140}" width="360" height="4" fill="${sevColor}"/>
  <text x="48" y="${H - 36}" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#c5d4e6" letter-spacing="2">CLOUD COMPUTER AI WEATHER · SYNTHESIZED · NOT A REBROADCAST</text>
  <text x="${W - 48}" y="${H - 36}" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" fill="#7f93aa">LIVE FRAME</text>
  <text x="48" y="148" font-family="DejaVu Sans Mono, DejaVu Sans, monospace" font-size="18" fill="#8fa3b8">${stampLine}</text>
</svg>`;

    if (sharp) {
      const overlayBuf = await sharp(Buffer.from(overlay)).png().toBuffer();
      const tmp = `${outPath}.${process.pid}.tmp.jpg`;
      await sharp(framePath)
        .resize(W, H, { fit: 'cover' })
        .composite([{ input: overlayBuf, top: 0, left: 0 }])
        .jpeg({ quality: 88 })
        .toFile(tmp);
      fsImpl.renameSync(tmp, outPath);
    } else {
      const hlSafe = headline.slice(0, 40).replace(/:/g, ' ').replace(/'/g, '');
      const vf = [
        `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`,
        `drawbox=x=0:y=0:w=${W}:h=${topBar}:color=black@0.85:t=fill`,
        `drawbox=x=0:y=${H - bottomBar}:w=${W}:h=${bottomBar}:color=black@0.92:t=fill`,
        `drawbox=x=${W - bugW}:y=0:w=${bugW}:h=${bugH}:color=black@0.85:t=fill`,
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='CLOUD COMPUTER AI':x=48:y=70:fontsize=36:fontcolor=white`,
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='${hlSafe}':x=48:y=${H - bottomBar + 50}:fontsize=44:fontcolor=white`,
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='CLOUD COMPUTER AI WEATHER · SYNTHESIZED · NOT A REBROADCAST':x=48:y=${H - 48}:fontsize=18:fontcolor=0xc5d4e6`,
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf:text='${String(stampIso).replace(/:/g, '-').replace(/'/g, '')}':x=48:y=140:fontsize=16:fontcolor=0x8fa3b8`,
      ].join(',');
      const conv = await runCommand('ffmpeg', [
        '-y', '-loglevel', 'error', '-i', framePath,
        '-vf', vf,
        '-frames:v', '1', '-q:v', '3', outPath,
      ], { timeoutMs: 30_000, cwd });
      if (conv.code !== 0 || !fsImpl.existsSync(outPath)) {
        fsImpl.copyFileSync(framePath, outPath);
      }
    }

    const label = text(headline || place || 'LIVE', 80);
    const isoBrand = now().toISOString();
    const item = {
      id,
      title: text(`Cloud Computer AI Weather · LIVE FRAME · ${label}`, 160),
      url: `/screenshot-player/${id}.jpg`,
      uploadedAt: isoBrand,
      captionFingerprint: stampFp || '',
      source: 'weather-desk',
    };
    appendPlaylistItem(item);
    return { item, path: outPath };
  }


  /**
   * Phase 1: pixel-identical rebrand of the live Watcher frame → primary on-air slide.
   * Covers FOX chrome regions; keeps weather-map pixels; title LIVE REBRAND.
   */
  async function appendPixelRebrandedFrame(framePath, desk = null) {
    void PIXEL_BRAND_MARK;
    if (!framePath || !fsImpl.existsSync(framePath)) {
      throw new Error('appendPixelRebrandedFrame: missing frame');
    }
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate pixel-rebrand id');
    const outPath = path.join(resolvedShotDir, `${id}.jpg`);
    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });

    const headline = scrubNetworkNames(desk?.headline || 'Live conditions') || 'Live conditions';
    const place = scrubNetworkNames(desk?.place || '') || '';
    const severity = String(desk?.severity || 'INFO').toUpperCase();
    const stampIso = formatSlideStamp(now());
    const stampFp = captionFingerprint(desk?.ticker || desk?.headline || desk?.hermesScript || '');
    const stampLine = `${stampIso} · ${stampFp}`.slice(0, 140);

    await pixelRebrandToFile(framePath, outPath, {
      severity,
      headline,
      place,
      stampLine,
      cwd,
      tmpDir: path.join(cwd, '.gev-cache', 'ccai-pixel-rebrand-tmp'),
    });
    if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 1000) {
      throw new Error('appendPixelRebrandedFrame: output missing');
    }

    const label = text(headline || place || 'LIVE', 80);
    const isoBrand = now().toISOString();
    const item = {
      id,
      title: text(`Cloud Computer AI Weather · LIVE REBRAND · ${label}`, 160),
      url: `/screenshot-player/${id}.jpg`,
      uploadedAt: isoBrand,
      captionFingerprint: stampFp || '',
      source: 'weather-desk-pixel-rebrand',
    };
    appendPlaylistItem(item);
    return { item, path: outPath };
  }


  /**
   * Phase 2: UNIQUE Cloud Computer AI weather slide from LIVE REBRAND frame + desk JSON.
   * Prefer Gemini image generation when the existing key/model accepts IMAGE responses;
   * otherwise sharp-compose a unique branded card from the rebranded frame + overlay pack.
   * Failure must not remove Phase 1 LIVE REBRAND from air.
   */
  async function appendUniqueAiSlide(rebrandedPath, desk = null, { deskFresh = true } = {}) {
    if (!isUniqueSlideV1Enabled(readState())) {
      return { skipped: true, reason: 'uniqueSlideV1Enabled=false' };
    }
    if (!deskFresh) {
      return { skipped: true, reason: 'desk-unchanged' };
    }
    if (!rebrandedPath || !fsImpl.existsSync(rebrandedPath)) {
      throw new Error('appendUniqueAiSlide: missing rebranded frame');
    }
    const headline = scrubNetworkNames(desk?.headline || 'Live conditions') || 'Live conditions';
    const place = scrubNetworkNames(desk?.place || '') || '';
    const severity = String(desk?.severity || 'INFO').toUpperCase();
    const bullets = Array.isArray(desk?.bullets) ? desk.bullets.slice(0, 5) : [];
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate unique-slide id');
    const outPath = path.join(resolvedShotDir, `${id}.jpg`);
    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });

    let method = 'sharp-unique-compose';
    let geminiErr = '';

    // Try Gemini image generation via existing generateContent + key (same pattern as desk JSON).
    try {
      const key = hermesSecret.resolvedKey?.() || '';
      if (key) {
        const sharp = await loadSharp();
        const frameB64 = fsImpl.readFileSync(rebrandedPath).toString('base64');
        const prompt = [
          'Create a unique broadcast weather slide for Cloud Computer AI.com Weather.',
          'Brand MUST read Cloud Computer AI.com (never CCAI).',
          'Use the attached LIVE REBRAND frame as visual reference for the weather map / scene.',
          `Headline: ${headline}`,
          `Place: ${place || 'United States'}`,
          `Severity: ${severity}`,
          `Bullets: ${bullets.join(' | ') || 'Monitoring conditions'}`,
          'Look: modern navy weather desk, clean typography, unique composition (not a FOX clone).',
          'Output a single 16:9 weather graphic.',
        ].join('\n');
        // Models that accept IMAGE responses with the same Gemini key already used on-desk.
        const models = [
          'gemini-2.0-flash-preview-image-generation',
          'gemini-2.5-flash-image-preview',
          'gemini-2.0-flash-exp',
        ];
        let imageBuf = null;
        for (const model of models) {
          try {
            const res = await fetchImpl(
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
              {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-goog-api-key': key,
                },
                body: JSON.stringify({
                  contents: [{
                    role: 'user',
                    parts: [
                      { text: prompt },
                      { inlineData: { mimeType: 'image/jpeg', data: frameB64.slice(0, 6_000_000) } },
                    ],
                  }],
                  generationConfig: {
                    responseModalities: ['TEXT', 'IMAGE'],
                    temperature: 0.8,
                  },
                }),
              },
            );
            if (!res.ok) {
              const body = await res.text().catch(() => '');
              geminiErr = `Gemini ${model} HTTP ${res.status}: ${body.slice(0, 120)}`;
              continue;
            }
            const json = await res.json();
            const parts = json?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              const inline = p.inlineData || p.inline_data;
              if (inline?.data) {
                imageBuf = Buffer.from(inline.data, 'base64');
                method = `gemini-image:${model}`;
                break;
              }
            }
            if (imageBuf) break;
            geminiErr = `Gemini ${model}: no inline image in response`;
          } catch (me) {
            geminiErr = `Gemini ${model}: ${me?.message || me}`;
          }
        }
        if (imageBuf && sharp) {
          await sharp(imageBuf, { failOn: 'none' })
            .resize(1920, 1080, { fit: 'cover' })
            .jpeg({ quality: 92, mozjpeg: true })
            .toFile(outPath);
        }
      } else {
        geminiErr = 'no-gemini-key';
      }
    } catch (ge) {
      geminiErr = String(ge?.message || ge);
    }

    // Fallback: sharp unique compose from rebranded frame + overlay pack + desk copy
    if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 1000) {
      const sharp = await loadSharp();
      if (!sharp) throw new Error('appendUniqueAiSlide: sharp required');
      const W = 1920;
      const H = 1080;
      const escapeXml = (s) => String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
      const sevColor = severity === 'BREAKING' || severity === 'WARNING'
        ? '#ff5252'
        : severity === 'WATCH' || severity === 'ADVISORY'
          ? '#ffb74d'
          : '#4fc3f7';
      const bulletSvg = bullets.map((b, i) => {
        const y = 360 + i * 56;
        return `<circle cx="96" cy="${y - 8}" r="7" fill="${sevColor}"/>
        <text x="120" y="${y}" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" fill="#e8eef7">${escapeXml(String(b).slice(0, 90))}</text>`;
      }).join('\n');
      const overlay = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="veil" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="rgba(8,14,28,0.88)"/>
      <stop offset="55%" stop-color="rgba(8,14,28,0.55)"/>
      <stop offset="100%" stop-color="rgba(8,14,28,0.18)"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#veil)"/>
  <rect x="48" y="48" width="860" height="984" rx="18" fill="rgba(10,22,40,0.82)" stroke="#2a4a6a" stroke-width="2"/>
  <text x="80" y="110" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="${sevColor}" letter-spacing="3">UNIQUE · ${escapeXml(severity)}</text>
  <text x="80" y="180" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="700" fill="#f4f7fb">${escapeXml(headline.slice(0, 48))}</text>
  <text x="80" y="230" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" fill="#9ab0c8">${escapeXml(place)}</text>
  <rect x="80" y="260" width="320" height="4" fill="${sevColor}"/>
  ${bulletSvg}
  <text x="80" y="980" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#c5d4e6">Cloud Computer AI.com Weather</text>
  <text x="80" y="1015" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#7f93aa">SYNTHESIZED UNIQUE SLIDE · NOT A REBROADCAST</text>
</svg>`;
      const layers = [
        { input: await sharp(Buffer.from(overlay)).png().toBuffer(), top: 0, left: 0 },
      ];
      // Optional brand bugs from overlay pack
      try {
        const stack = resolveOverlayPng(cwd, ['bug-bot-left-stack@2x.png', 'bug-bot-left-stack.png']);
        if (stack) {
          const bug = await sharp(stack).resize(160, 148, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
          layers.push({ input: bug, left: 1680, top: 880 });
        }
        const top = resolveOverlayPng(cwd, ['bug-top-right@2x.png', 'bug-top-right.png']);
        if (top) {
          const bug = await sharp(top).resize(280, 52, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
          layers.push({ input: bug, left: 1600, top: 36 });
        }
      } catch { /* ignore overlay miss */ }
      await sharp(rebrandedPath, { failOn: 'none' })
        .resize(W, H, { fit: 'cover' })
        .composite(layers)
        .jpeg({ quality: 92, mozjpeg: true })
        .toFile(outPath);
      method = geminiErr ? `sharp-unique-compose (gemini-fallback: ${geminiErr.slice(0, 80)})` : 'sharp-unique-compose';
    }

    if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 1000) {
      throw new Error('appendUniqueAiSlide: output missing');
    }

    const label = text(headline || place || 'LIVE', 80);
    const isoBrand = now().toISOString();
    const stampFp = captionFingerprint(desk?.ticker || desk?.headline || desk?.hermesScript || '');
    const item = {
      id,
      title: text(`Cloud Computer AI Weather · UNIQUE · ${label}`, 160),
      url: `/screenshot-player/${id}.jpg`,
      uploadedAt: isoBrand,
      captionFingerprint: stampFp || '',
      source: 'weather-desk-unique-slide',
      uniqueMethod: method,
    };
    appendPlaylistItem(item);
    return { item, path: outPath, method };
  }


  async function renderDeskSlide(desk, framePath = null) {

    const sharp = await loadSharp();
    const id = uuid();
    if (!UUID_RE.test(id)) throw new Error('Could not allocate desk slide id');
    const outPath = path.join(resolvedShotDir, `${id}.png`);
    fsImpl.mkdirSync(resolvedShotDir, { recursive: true });

    const W = 1920;
    const H = 1080;
    const headline = desk.headline || 'Cloud Computer AI Weather';
    const place = desk.place || '';
    const severity = (desk.severity || 'INFO').toUpperCase();
    const bullets = (desk.bullets || []).slice(0, 5);
    const footer = 'CLOUD COMPUTER AI WEATHER · SYNTHESIZED · NOT A REBROADCAST';
    const stampIsoDesk = formatSlideStamp(now());
    const stampFpDesk = captionFingerprint(desk?.hermesScript || desk?.ticker || desk?.headline || '');
    const stampLineDesk = (() => {
      const escape = (s) => String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
      return escape(`${stampIsoDesk} · ${stampFpDesk}`.slice(0, 140));
    })();

    const escapeXml = (s) => String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    const bulletSvg = bullets.map((b, i) => {
      const y = 420 + i * 72;
      return `<circle cx="140" cy="${y - 10}" r="8" fill="#4fc3f7"/>
        <text x="170" y="${y}" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" fill="#e8eef7">${escapeXml(b)}</text>`;
    }).join('\n');

    const sevColor = severity === 'BREAKING' || severity === 'WARNING'
      ? '#ff5252'
      : severity === 'WATCH' || severity === 'ADVISORY'
        ? '#ffb74d'
        : '#4fc3f7';

    const overlay = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b1526"/>
      <stop offset="100%" stop-color="#132238"/>
    </linearGradient>
  </defs>
  ${framePath ? '' : `<rect width="${W}" height="${H}" fill="url(#bg)"/>`}
  <rect x="0" y="0" width="${W}" height="${H}" fill="${framePath ? 'rgba(8,14,28,0.62)' : 'url(#bg)'}"/>
  <rect x="0" y="0" width="18" height="${H}" fill="${sevColor}"/>
  <text x="80" y="90" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="700" fill="${sevColor}" letter-spacing="4">${escapeXml(severity)}</text>
  <text x="80" y="180" font-family="DejaVu Sans, Arial, sans-serif" font-size="64" font-weight="700" fill="#f4f7fb">${escapeXml(headline.slice(0, 60))}</text>
  <text x="80" y="250" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" fill="#9ab0c8">${escapeXml(place)}</text>
  <rect x="80" y="290" width="400" height="4" fill="${sevColor}"/>
  ${bulletSvg}
  <rect x="0" y="${H - 90}" width="${W}" height="90" fill="rgba(0,0,0,0.55)"/>
  <text x="80" y="${H - 40}" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" fill="#c5d4e6" letter-spacing="3">${escapeXml(footer)}</text>
  <text x="${W - 80}" y="${H - 40}" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" fill="#7f93aa">${escapeXml((desk.ticker || '').slice(0, 48))}</text>
  <text x="80" y="320" font-family="DejaVu Sans Mono, DejaVu Sans, monospace" font-size="18" fill="#8fa3b8">${stampLineDesk}</text>
</svg>`;

    if (sharp) {
      let base;
      if (framePath && fsImpl.existsSync(framePath)) {
        base = sharp(framePath).resize(W, H, { fit: 'cover' });
        const overlayBuf = Buffer.from(overlay);
        await base
          .composite([{ input: await sharp(overlayBuf).png().toBuffer(), top: 0, left: 0 }])
          .png()
          .toFile(outPath);
      } else {
        await sharp(Buffer.from(overlay)).png().toFile(outPath);
      }
    } else {
      // Fallback: write SVG and convert with ffmpeg
      const svgPath = path.join(cwd, '.gev-cache', 'ccai-weather-tmp', `desk-${id}.svg`);
      fsImpl.mkdirSync(path.dirname(svgPath), { recursive: true });
      fsImpl.writeFileSync(svgPath, overlay);
      const conv = await runCommand('ffmpeg', [
        '-y', '-loglevel', 'error', '-i', svgPath, outPath,
      ], { timeoutMs: 20_000, cwd });
      if (conv.code !== 0 || !fsImpl.existsSync(outPath)) {
        // Last resort: solid PPM via ffmpeg lavfi
        const ppm = await runCommand('ffmpeg', [
          '-y', '-loglevel', 'error',
          '-f', 'lavfi', '-i', `color=c=0x0b1526:s=${W}x${H}:d=1`,
          '-frames:v', '1', outPath,
        ], { timeoutMs: 15_000, cwd });
        if (ppm.code !== 0) {
          const err = new Error('Could not render desk slide (sharp missing and ffmpeg failed)');
          err.kind = 'render';
          throw err;
        }
      }
    }

    const iso = now().toISOString();
    const title = text(`Cloud Computer AI Weather · ${severity} · ${headline} · ${place}`, 160);
    const item = {
      id,
      title,
      url: `/screenshot-player/${id}.png`,
      uploadedAt: iso,
      captionFingerprint: stampFpDesk || '',
      source: 'weather-desk',
    };
    appendPlaylistItem(item);
    return { item, path: outPath };
  }

  async function feedHermesFromDesk(deskInput) {
    let desk = deskInput;
    const state = readState();
    if (!state.speakOnTick) {
      return writeState({ ...state, hermesQueued: false, lastHermesError: '' });
    }
    let script = scrubOnAirCopy(desk?.hermesScript || desk?.ticker || desk?.headline || '', 1200);
    if (script && !/Cloud Computer AI\.com/i.test(script)) {
      script = text(`Hermes with Cloud Computer AI.com. ${script}`, 1200);
    }
    // Always pass brand-expanded script on the desk object so speakHermes/speakScript sees it.
    if (desk && typeof desk === 'object') {
      desk = { ...desk, hermesScript: script };
    }
    if (!script) {
      return writeState({
        ...readState(),
        hermesQueued: false,
        lastHermesAt: now().toISOString(),
        lastHermesError: 'empty hermesScript',
      });
    }
    if (typeof speakHermes !== 'function') {
      return writeState({
        ...readState(),
        hermesQueued: false,
        lastHermesAt: now().toISOString(),
        lastHermesError: 'Hermes speak hook not wired',
      });
    }
    writeState({ ...readState(), hermesQueued: true, lastHermesError: '' });
    try {
      const result = await speakHermes(desk);
      const ok = result == null ? true : Boolean(result.ok !== false && result.error == null);
      const queued = Boolean(result?.queued || result?.result === 'queued');
      const err = text(result?.error || '', 500);
      return writeState({
        ...readState(),
        lastHermesAt: now().toISOString(),
        lastHermesError: ok ? '' : (err || 'Hermes Live speak failed'),
        hermesQueued: queued && ok,
      });
    } catch (e) {
      return writeState({
        ...readState(),
        lastHermesAt: now().toISOString(),
        lastHermesError: text(e?.message || e, 500),
        hermesQueued: false,
      });
    }
  }

  async function tick() {
    if (ticking) return getStatus();
    ticking = true;
    const state = readState();
    const videoId = state.youtubeVideoId || DEFAULT_YOUTUBE_VIDEO_ID;
    let frameItem = null;
    let deskItem = null;
    let desk = null;
    let framePath = null;
    let rawFramePath = null;
    let deskFresh = false;
    const errors = [];

    try {
      // 1) Grab a live still (do NOT append raw — brand first)
      try {
        const grabbed = await captureYoutubeFrame(videoId);
        rawFramePath = grabbed.path || path.join(resolvedShotDir, path.basename(grabbed.url));
        framePath = rawFramePath;
      } catch (e) {
        errors.push(`frame: ${e.message || e}`);
        // Phase 1 continuity: when YouTube still-grab is bot-walled, use Watcher chunk still.
        try {
          const fallback = await captureStillFromLatestWatcherChunk();
          rawFramePath = fallback.path;
          framePath = rawFramePath;
          errors.push(`frame-fallback: watcher-chunk ${fallback.fromChunk || 'ok'}`);
        } catch (fe) {
          errors.push(`frame-fallback: ${fe.message || fe}`);
        }
      }

      // 2) Desk JSON: optional Phase 1/1a video watcher (+ captions in same Gemini call), else captions → Gemini
      let watcherModeUsed = '';
      let skipCaptionsForDesk = false;
      let tickCaption = '';
      let tickTrackUrl = '';
      let tickTrackKind = '';
      if (shouldUseVideoIngest(state)) {
        // Phase 1a: poll Caption Reader / YouTube captions for this tick to feed Gemini with the video clip.
        // Missing captions must not fail video-only; video failure still falls through to captions path.
        try {
          const got = await fetchLatestCaptions(
            videoId,
            state.captionTrackUrl,
            state.captionTrackKind,
          );
          tickCaption = got?.caption || '';
          tickTrackUrl = got?.trackUrl || '';
          tickTrackKind = got?.trackKind || '';
          if (tickCaption) {
            writeState({
              ...readState(),
              lastCaption: tickCaption,
              captionTrackUrl: tickTrackUrl || state.captionTrackUrl,
              captionTrackKind: tickTrackKind || state.captionTrackKind || '',
            });
          }
        } catch (ce) {
          errors.push(`captions-pre: ${ce.message || ce}`);
          if (ce?.clearTrack || /HTTP 403|HTTP 401|HTTP 404|Failed to fetch captions|HLS caption/i.test(String(ce?.message || ce))) {
            writeState({
              ...readState(),
              captionTrackUrl: '',
              captionTrackKind: '',
            });
          }
        }
        try {
          const key = hermesSecret.resolvedKey?.() || '';
          const watched = await runWatcherVideoIngest({
            videoId,
            apiKey: key,
            lastDesk: state.lastDesk,
            captionText: tickCaption,
            flags: state,
            cwd,
            runCommand,
            resolveYtDlp,
            fetchImpl,
            fsImpl,
            uuid,
            now,
          });
          const gated = applyDeskChangeGate(watched.desk, state.lastDesk);
          desk = gated.desk;
          deskFresh = Boolean(desk) && gated.changed;
          watcherModeUsed = watched.modeUsed || (tickCaption ? 'gemini_video+captions' : 'gemini_video');
          skipCaptionsForDesk = true;
          writeState({
            ...readState(),
            watcherLastError: watched.uriFallback
              ? text(`uri_fallback ok; segment: ${watched.segmentError || 'failed'}`, 500)
              : '',
            watcherLastModeUsed: watcherModeUsed,
            watcherLastChunkAt: watched.chunkAt || now().toISOString(),
            watcherLastModelId: watched.modelId || state.watcherModelId || '',
            lastDeskFingerprint: gated.fingerprint || deskContentFingerprint(desk),
          });
        } catch (we) {
          errors.push(`watcher: ${we.message || we}`);
          writeState({
            ...readState(),
            watcherLastError: text(we.message || we, 500),
            watcherLastModeUsed: 'captions_fallback',
          });
          watcherModeUsed = 'captions_fallback';
          // hybrid / gemini_video: never dead air — fall through to captions path
        }
      }

      if (!skipCaptionsForDesk) {
        try {
          let caption = tickCaption;
          let trackUrl = tickTrackUrl;
          let trackKind = tickTrackKind;
          if (!caption) {
            const got = await fetchLatestCaptions(
              videoId,
              state.captionTrackUrl,
              state.captionTrackKind,
            );
            caption = got.caption;
            trackUrl = got.trackUrl;
            trackKind = got.trackKind;
          }
          const captionChanged = caption && caption !== state.lastCaption;
          if (caption) {
            writeState({
              ...readState(),
              lastCaption: caption,
              captionTrackUrl: trackUrl || state.captionTrackUrl,
              captionTrackKind: trackKind || state.captionTrackKind || '',
            });
          }
          if (caption && (captionChanged || !state.lastDesk || watcherModeUsed === 'captions_fallback')) {
            try {
              desk = await produceDeskJson(caption);
            } catch (ge) {
              errors.push(`gemini: ${ge.message || ge}`);
              desk = localDeskFromCaption(caption);
            }
            {
              const gated = applyDeskChangeGate(desk, state.lastDesk);
              desk = gated.desk;
              deskFresh = Boolean(desk) && gated.changed;
            }
            if (!watcherModeUsed) watcherModeUsed = 'captions';
          } else if (caption && state.lastDesk) {
            desk = state.lastDesk;
            if (!watcherModeUsed) watcherModeUsed = 'captions';
          } else if (!caption) {
            errors.push('captions: empty caption text');
            desk = state.lastDesk || null;
          }
        } catch (e) {
          errors.push(`desk: ${e.message || e}`);
          desk = state.lastDesk || null;
          // Do not reuse a forever-stale caption URL when fetch fails (esp. HLS 403).
          if (e?.clearTrack || /HTTP 403|HTTP 401|HTTP 404|Failed to fetch captions|HLS caption/i.test(String(e?.message || e))) {
            writeState({
              ...readState(),
              captionTrackUrl: '',
              captionTrackKind: '',
            });
          }
        }
      } else if (watcherModeUsed && !readState().watcherLastModeUsed) {
        writeState({ ...readState(), watcherLastModeUsed: watcherModeUsed });
      }

      // 3) Phase 1 pixel-identical rebrand is PRIMARY on-air when a video frame is available.
      //    Falls back to legacy brandLiveFrame plate if pixel flag off; never append raw FOX.
      if (rawFramePath) {
        const deskForBrand = desk || state.lastDesk || null;
        const usePixel = isPixelRebrandV1Enabled(state);
        try {
          const branded = usePixel
            ? await appendPixelRebrandedFrame(rawFramePath, deskForBrand)
            : await brandLiveFrame(rawFramePath, deskForBrand);
          frameItem = branded.item;
          framePath = branded.path;
          try { if (rawFramePath !== branded.path) fsImpl.unlinkSync(rawFramePath); } catch { /* ignore */ }

          // Phase 2 UNIQUE slide (optional). Failure keeps Phase 1 LIVE REBRAND on air.
          if (usePixel && framePath && isUniqueSlideV1Enabled(readState())) {
            try {
              const unique = await appendUniqueAiSlide(framePath, deskForBrand, { deskFresh });
              if (unique?.item) {
                writeState({
                  ...readState(),
                  lastUniqueSlideItem: unique.item,
                  lastUniqueSlideError: '',
                });
              } else if (unique?.skipped) {
                // change-gate / disabled — silent
              }
            } catch (ue) {
              errors.push(`unique: ${ue.message || ue}`);
              writeState({
                ...readState(),
                lastUniqueSlideError: text(ue?.message || ue, 500),
              });
            }
          }
        } catch (be) {
          // Branding failed — do NOT append raw/unbranded YT frame to playlist.
          errors.push(`brand: ${be.message || be}`);
          try { if (rawFramePath && fsImpl.existsSync(rawFramePath)) fsImpl.unlinkSync(rawFramePath); } catch { /* ignore */ }
          rawFramePath = null;
        }
      }

      // 4) INFO SVG desk card = FALLBACK only when no frame/rebrand made it on air.
      //    Keeps desk JSON + Hermes speak as today; avoids INFO card beating LIVE REBRAND as newest.
      if (!frameItem && desk && (deskFresh || !state.lastDeskItem)) {
        try {
          const rendered = await renderDeskSlide(desk, null);
          deskItem = rendered.item;
        } catch (re) {
          errors.push(`render: ${re.message || re}`);
        }
      }

      const next = {
        ...readState(),
        lastTickAt: now().toISOString(),
        lastError: errors.length ? errors.join(' | ') : '',
      };
      if (watcherModeUsed) next.watcherLastModeUsed = watcherModeUsed;
      if (desk) next.lastDesk = desk;
      if (frameItem) next.lastFrameItem = frameItem;
      if (deskItem) next.lastDeskItem = deskItem;
      writeState(next);
      // Force Hermes speak on every successful branded frame / desk slide append (desk-primary).
      const appendedSlide = Boolean(frameItem || deskItem);
      if (appendedSlide && desk && readState().speakOnTick) {
        try {
          await feedHermesFromDesk(desk);
        } catch (he) {
          writeState({
            ...readState(),
            lastHermesAt: now().toISOString(),
            lastHermesError: text(he?.message || he, 500),
            hermesQueued: false,
          });
        }
      } else if (appendedSlide && !desk) {
        writeState({
          ...readState(),
          lastHermesAt: now().toISOString(),
          lastHermesError: 'slide appended but no desk script for Hermes',
          hermesQueued: false,
        });
      }
      return getStatus();
    } catch (e) {
      setError(e.message || String(e));
      return getStatus();
    } finally {
      ticking = false;
    }
  }

  function syncTimer() {
    const st = readState();
    const enabled = st.enabled;
    const intervalMs = effectivePollMs(pollMs, st);
    if (enabled && !timer) {
      timer = setInterval(() => {
        void tick().catch((e) => setError(e.message || String(e)));
      }, intervalMs);
      // Kick immediately so ADMIN Start shows results within ~30–60s
      // Watcher path may take ~35–50s (slice+upload+Gemini); captions remain faster.
      void tick().catch((e) => setError(e.message || String(e)));
    } else if (!enabled && timer) {
      clearInterval(timer);
      timer = null;
    } else if (enabled && timer) {
      // Re-arm if watcher flags changed effective interval
      clearInterval(timer);
      timer = setInterval(() => {
        void tick().catch((e) => setError(e.message || String(e)));
      }, intervalMs);
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  // Resume timer if state says enabled (dev server restart)
  try {
    if (readState().enabled) syncTimer();
  } catch { /* ignore */ }

  function setSpeakHermes(fn) {
    speakHermes = typeof fn === 'function' ? fn : null;
  }

  return {
    getStatus,
    configure,
    tick,
    stop,
    syncTimer,
    readState,
    writeState,
    setSpeakHermes,
    feedHermesFromDesk,
  };
}

export default createCcaiWeatherDesk;
