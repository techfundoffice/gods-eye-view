/**
 * Phase 1 / 1a / 2 Watcher helpers for CCAI Weather Desk.
 * Phase 1: slice short live chunks (audio on) → Gemini Files API → desk JSON.
 * Phase 1a: same-tick YouTube caption text is included with the video (one call).
 * Phase 2: when local slice/upload fails (yt-dlp bot/429), fall back to Gemini
 * YouTube URI ingest (`file_data.file_uri=https://www.youtube.com/watch?v=…`)
 * behind youtubeUriFallback (default ON for hybrid/gemini_video).
 *
 * @module ccaiWatcherVideo
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const WATCHER_INGEST_MODES = Object.freeze(['captions', 'gemini_video', 'hybrid']);
export const DEFAULT_WATCHER_MODEL_ID = 'gemini-3.8-flash';
export const FALLBACK_WATCHER_MODEL_ID = 'gemini-2.5-flash';
export const DEFAULT_CHUNK_DURATION_SEC = 30;
export const DEFAULT_CHUNK_OVERLAP_SEC = 4;
export const CHUNK_DURATION_MIN = 25;
export const CHUNK_DURATION_MAX = 30;
export const CHUNK_OVERLAP_MIN = 3;
export const CHUNK_OVERLAP_MAX = 5;
/** Prefer android client to avoid YouTube web bot wall on Replit egress. */
export const YTDLP_PLAYER_CLIENT_ARGS = ['--extractor-args', 'youtube:player_client=android,ios,mweb'];

/** ~35–50s end-to-end is acceptable; align poll near chunk length when watcher is on. */
export const WATCHER_LATENCY_NOTE =
  'Phase 1 watcher latency ~35–50s per chunk (slice+upload+Gemini); Phase 2 YouTube URI fallback ~10–40s. Poll should be ≥ chunkDurationSec.';

export const WATCHER_DEFAULTS = Object.freeze({
  watcherV1Enabled: false,
  ingestMode: 'captions',
  chunkDurationSec: DEFAULT_CHUNK_DURATION_SEC,
  chunkOverlapSec: DEFAULT_CHUNK_OVERLAP_SEC,
  deleteRemoteFilesImmediately: true,
  watcherModelId: DEFAULT_WATCHER_MODEL_ID,
  /** Phase 2: when segment slice fails, call Gemini with the YouTube watch URL. */
  youtubeUriFallback: true,
});

function text(value, max = 240) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function clampChunkDurationSec(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_CHUNK_DURATION_SEC;
  return Math.min(CHUNK_DURATION_MAX, Math.max(CHUNK_DURATION_MIN, Math.round(n)));
}

export function clampChunkOverlapSec(raw, durationSec = DEFAULT_CHUNK_DURATION_SEC) {
  const n = Number(raw);
  const dur = clampChunkDurationSec(durationSec);
  if (!Number.isFinite(n)) return Math.min(CHUNK_OVERLAP_MAX, Math.max(CHUNK_OVERLAP_MIN, DEFAULT_CHUNK_OVERLAP_SEC));
  const clamped = Math.min(CHUNK_OVERLAP_MAX, Math.max(CHUNK_OVERLAP_MIN, Math.round(n)));
  return Math.min(clamped, Math.max(0, dur - 1));
}

export function normalizeIngestMode(raw) {
  const m = String(raw || '').trim().toLowerCase();
  return WATCHER_INGEST_MODES.includes(m) ? m : 'captions';
}

/**
 * Pure helper: total record length includes lead overlap before the primary window.
 * @returns {{ durationSec: number, overlapSec: number, recordSec: number }}
 */
export function computeChunkWindow({
  chunkDurationSec = DEFAULT_CHUNK_DURATION_SEC,
  chunkOverlapSec = DEFAULT_CHUNK_OVERLAP_SEC,
} = {}) {
  const durationSec = clampChunkDurationSec(chunkDurationSec);
  const overlapSec = clampChunkOverlapSec(chunkOverlapSec, durationSec);
  return {
    durationSec,
    overlapSec,
    recordSec: durationSec + overlapSec,
  };
}

export function normalizeWatcherFlags(raw = {}) {
  const v = raw && typeof raw === 'object' ? raw : {};
  const durationSec = clampChunkDurationSec(
    v.chunkDurationSec !== undefined ? v.chunkDurationSec : WATCHER_DEFAULTS.chunkDurationSec,
  );
  const overlapSec = clampChunkOverlapSec(
    v.chunkOverlapSec !== undefined ? v.chunkOverlapSec : WATCHER_DEFAULTS.chunkOverlapSec,
    durationSec,
  );
  const deleteRemote = v.deleteRemoteFilesImmediately;
  const uriFb = v.youtubeUriFallback;
  return {
    watcherV1Enabled: Boolean(v.watcherV1Enabled),
    ingestMode: normalizeIngestMode(v.ingestMode ?? WATCHER_DEFAULTS.ingestMode),
    chunkDurationSec: durationSec,
    chunkOverlapSec: overlapSec,
    deleteRemoteFilesImmediately: deleteRemote === undefined
      ? true
      : !(deleteRemote === false || deleteRemote === 0 || deleteRemote === '0' || deleteRemote === 'false'),
    watcherModelId: text(v.watcherModelId, 80) || DEFAULT_WATCHER_MODEL_ID,
    youtubeUriFallback: uriFb === undefined
      ? true
      : !(uriFb === false || uriFb === 0 || uriFb === '0' || uriFb === 'false'),
    watcherLastError: text(v.watcherLastError, 500),
    watcherLastModeUsed: text(v.watcherLastModeUsed, 40),
    watcherLastChunkAt: text(v.watcherLastChunkAt, 40),
    watcherLastModelId: text(v.watcherLastModelId, 80),
  };
}

export function shouldUseVideoIngest(flags) {
  const f = normalizeWatcherFlags(flags);
  if (!f.watcherV1Enabled) return false;
  return f.ingestMode === 'gemini_video' || f.ingestMode === 'hybrid';
}

export function effectivePollMs(basePollMs, flags) {
  const f = normalizeWatcherFlags(flags);
  if (!shouldUseVideoIngest(f)) return basePollMs;
  const chunkMs = f.chunkDurationSec * 1000;
  return Math.max(Number(basePollMs) || 45_000, chunkMs);
}

export function youtubeWatchUrl(videoId) {
  const id = String(videoId || '').trim();
  if (!id) return '';
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Stable fingerprint for Phase 3 change-gate (skip identical desk slides). */
export function deskContentFingerprint(desk) {
  if (!desk || typeof desk !== 'object') return '';
  const bullets = Array.isArray(desk.bullets) ? desk.bullets.map((b) => String(b || '').trim()).filter(Boolean) : [];
  const blob = [
    String(desk.headline || '').trim(),
    String(desk.place || '').trim(),
    String(desk.severity || '').trim(),
    String(desk.ticker || '').trim(),
    ...bullets.slice(0, 5),
  ].join(' | ').replace(/\s+/g, ' ').trim().toLowerCase();
  return blob.slice(0, 600);
}

export function applyDeskChangeGate(desk, lastDesk) {
  if (!desk || typeof desk !== 'object') return { desk: null, changed: false, fingerprint: '' };
  const fp = deskContentFingerprint(desk);
  const prev = deskContentFingerprint(lastDesk);
  let changed = typeof desk.changed === 'boolean' ? desk.changed : (!lastDesk || fp !== prev);
  if (lastDesk && fp && fp === prev) changed = false;
  return {
    desk: { ...desk, changed },
    changed,
    fingerprint: fp,
  };
}

function scrubDeskField(s, n) {
  return text(String(s || '')
    .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
    .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
    .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com')
    .replace(/\b(FOX(?:\s*Weather)?|Fox Brothers|CNN|Weather Channel|NBC|ABC|CBS|MSNBC|The Weather Channel)\b/gi, ' ')
    .replace(/\bYT frame\b/gi, ' ')
    .replace(/\bcity\s*[123]\b/gi, ' ')
    .replace(/\bCity\s*[123]\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim(), n);
}

const SEVERITIES = new Set(['INFO', 'WATCH', 'WARNING', 'BREAKING', 'ADVISORY']);

export function normalizeDeskFromModel(parsed, { includeOptional = true } = {}) {
  const src = parsed && typeof parsed === 'object' ? parsed : {};
  let place = scrubDeskField(src.place, 120) || 'United States';
  if (/^city\s*[123]$/i.test(place)) place = 'United States';
  let hermesScript = scrubDeskField(src.hermesScript, 1200);
  hermesScript = hermesScript
    .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
    .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
    .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com')
    .replace(/\bcity\s*[123]\b/gi, 'the region');
  if (hermesScript && !/Cloud Computer AI\.com/i.test(hermesScript)
    && /\b(weather|desk|hermes|channel)\b/i.test(hermesScript)) {
    hermesScript = text(`Hermes with Cloud Computer AI.com. ${hermesScript}`, 1200);
  }
  let severity = text(src.severity, 40).toUpperCase() || 'INFO';
  if (!SEVERITIES.has(severity)) severity = 'INFO';
  const desk = {
    headline: scrubDeskField(src.headline, 160) || 'Weather Desk Update',
    place,
    severity,
    ticker: scrubDeskField(src.ticker, 280)
      || scrubDeskField(src.headline, 280)
      || 'CLOUD COMPUTER AI WEATHER · STAND BY',
    hermesScript,
    bullets: Array.isArray(src.bullets)
      ? src.bullets.map((b) => scrubDeskField(b, 180)).filter(Boolean)
        .filter((b) => !/^city\s*[123]$/i.test(b)).slice(0, 6)
      : [],
  };
  if (includeOptional) {
    if (typeof src.confidence === 'number' && Number.isFinite(src.confidence)) {
      desk.confidence = Math.max(0, Math.min(1, src.confidence));
    }
    if (typeof src.changed === 'boolean') desk.changed = src.changed;
    if (src.visualNotes != null) {
      const vn = scrubDeskField(src.visualNotes, 400);
      if (vn) desk.visualNotes = vn;
    }
  }
  return desk;
}

/**
 * Phase 1a prompt: video file + optional Caption Reader / YouTube caption text in one Gemini call.
 * VIDEO → visuals/maps/graphics; CAPTIONS → accurate spoken/cheat-sheet; reconcile both.
 * Empty captions → video-only (do not fail solely for missing captions).
 */
export function buildVideoSystemPrompt(lastDesk, captionText = '') {
  const parts = [
    'You are Cloud Computer AI Weather Desk copywriter for an on-air meteorologist named Hermes.',
    'Watch this short live weather segment (video + audio). Extract CURRENT weather facts only.',
    'Rewrite as ORIGINAL Cloud Computer AI Weather desk copy.',
    'Do NOT plagiarize FOX or any network wording — facts only, new phrasing.',
    'ALWAYS brand as Cloud Computer AI.com (pronounce cloud computer A I dot com). NEVER say CCAI, CCIA, or C.C.A.I.',
    'Never use placeholder cities like city 1, city 2, or city 3 — use real place names or omit.',
    'hermesScript is spoken on-air AUDIO: must say Cloud Computer AI.com — never CCAI/CCIA.',
    'Ignore competitor logos, bugs, lower-thirds, and network names on screen or in audio.',
    'MULTIMODAL RULES (Phase 1a): use VIDEO for visuals/maps/graphics and on-screen weather elements;',
    'use CAPTIONS (when provided below) as accurate spoken/cheat-sheet text for what was said;',
    'reconcile both — prefer caption wording for spoken facts (numbers, place names, alert types)',
    'when they conflict, and prefer video for visual context (radar shapes, map regions, graphics).',
    'If CAPTIONS are empty or missing, rely on the video + audio alone — do not invent captions.',
    'Return STRICT JSON only with keys:',
    'headline (string), place (string), severity (INFO|WATCH|WARNING|BREAKING|ADVISORY),',
    'ticker (string), hermesScript (string, 2-4 spoken sentences for Hermes),',
    'bullets (array of 3-5 short strings).',
    'Optional keys if useful: confidence (0-1 number), changed (boolean vs prior desk), visualNotes (string).',
  ];
  const caps = String(captionText || '').replace(/\s+/g, ' ').trim();
  if (caps) {
    parts.push(
      'CAPTIONS (accurate spoken / cheat-sheet for this tick — from Caption Reader / YouTube):',
      caps.slice(0, 3500),
    );
  } else {
    parts.push('CAPTIONS: (none this tick — video-only).');
  }
  if (lastDesk && typeof lastDesk === 'object') {
    parts.push(
      'PRIOR DESK JSON (continuity / dedupe across chunk overlap — only change when the beat advances):',
      JSON.stringify({
        headline: lastDesk.headline,
        place: lastDesk.place,
        severity: lastDesk.severity,
        ticker: lastDesk.ticker,
        hermesScript: lastDesk.hermesScript,
        bullets: lastDesk.bullets,
      }).slice(0, 2000),
    );
  }
  return parts.join(' ');
}

function parseJsonLoose(rawText) {
  try {
    return JSON.parse(rawText);
  } catch {
    const m = /\{[\s\S]*\}/.exec(rawText || '');
    if (!m) {
      const err = new Error('Gemini returned non-JSON desk copy');
      err.kind = 'gemini';
      throw err;
    }
    return JSON.parse(m[0]);
  }
}

/**
 * Slice a short live MP4/WebM from YouTube with AUDIO preserved (no -an).
 * Records (duration + overlap) seconds from the live edge.
 */
export async function sliceLiveChunk({
  videoId,
  chunkDurationSec = DEFAULT_CHUNK_DURATION_SEC,
  chunkOverlapSec = DEFAULT_CHUNK_OVERLAP_SEC,
  cwd = process.cwd(),
  tmpDir,
  runCommand,
  resolveYtDlp,
  fsImpl = fs,
  uuid = () => randomUUID(),
} = {}) {
  if (typeof runCommand !== 'function') throw new Error('sliceLiveChunk: runCommand required');
  const { durationSec, overlapSec, recordSec } = computeChunkWindow({ chunkDurationSec, chunkOverlapSec });
  const dir = tmpDir || path.join(cwd, '.gev-cache', 'ccai-watcher-tmp');
  fsImpl.mkdirSync(dir, { recursive: true });
  const id = uuid();
  const outPath = path.join(dir, `chunk-${id}.mp4`);
  try { fsImpl.unlinkSync(outPath); } catch { /* ignore */ }

  const ytdlp = typeof resolveYtDlp === 'function' ? resolveYtDlp(cwd) : 'yt-dlp';
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const errors = [];

  // Prefer: resolve AV stream URL, ffmpeg -t with audio copy/encode (never -an).
  const info = await runCommand(ytdlp, [
    url,
    ...YTDLP_PLAYER_CLIENT_ARGS,
    '-f', 'bv*[height<=720][protocol^=m3u8]+ba/b[height<=720][protocol^=m3u8]/bv*[height<=720]+ba/b[height<=720]/best',
    '-g',
    '--no-playlist',
    '--no-warnings',
  ], { timeoutMs: 60_000, cwd });
  const lines = (info.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const streamUrl = lines[0];
  const audioUrl = lines[1] && lines[1] !== streamUrl ? lines[1] : null;

  if (streamUrl) {
    const ffArgs = [
      '-y', '-loglevel', 'error',
      '-rw_timeout', '20000000',
      '-i', streamUrl,
    ];
    if (audioUrl) {
      ffArgs.push('-rw_timeout', '20000000', '-i', audioUrl, '-map', '0:v:0', '-map', '1:a:0?');
    }
    ffArgs.push(
      '-t', String(recordSec),
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '64k',
      '-movflags', '+faststart',
      outPath,
    );
    const grab = await runCommand('ffmpeg', ffArgs, { timeoutMs: 90_000, cwd });
    if (!(grab.code === 0 && fsImpl.existsSync(outPath) && fsImpl.statSync(outPath).size > 5000)) {
      errors.push(`ffmpeg-url: ${(grab.stderr || '').slice(0, 220)}`);
      try { fsImpl.unlinkSync(outPath); } catch { /* ignore */ }
    }
  } else {
    errors.push(`yt-dlp-g: ${(info.stderr || 'no url').slice(0, 220)}`);
  }

  if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 5000) {
    const dump = await runCommand(ytdlp, [
      url,
      ...YTDLP_PLAYER_CLIENT_ARGS,
      '-f', 'bv*[height<=720]+ba/b[height<=720]/b',
      '--no-playlist',
      '--no-warnings',
      '-o', outPath,
      '--downloader', 'ffmpeg',
      '--downloader-args', `ffmpeg_i:-t ${recordSec}`,
    ], { timeoutMs: 120_000, cwd });
    if (!(dump.code === 0 && fsImpl.existsSync(outPath) && fsImpl.statSync(outPath).size > 5000)) {
      errors.push(`yt-dlp-dump: ${(dump.stderr || '').slice(0, 220)}`);
    }
  }

  if (!fsImpl.existsSync(outPath) || fsImpl.statSync(outPath).size < 5000) {
    const err = new Error(`watcher slice failed: ${errors.join(' | ') || 'unknown'}`);
    err.kind = 'watcher-slice';
    throw err;
  }

  return {
    path: outPath,
    mimeType: 'video/mp4',
    durationSec,
    overlapSec,
    recordSec,
    size: fsImpl.statSync(outPath).size,
  };
}

export async function uploadGeminiFile({
  filePath,
  apiKey,
  mimeType = 'video/mp4',
  displayName = 'ccai-watcher-chunk',
  fetchImpl = globalThis.fetch,
  fsImpl = fs,
} = {}) {
  if (!apiKey) {
    const err = new Error('Gemini API key missing for watcher upload');
    err.kind = 'gemini-key';
    throw err;
  }
  const buf = fsImpl.readFileSync(filePath);
  const numBytes = buf.length;
  const startRes = await fetchImpl('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(numBytes),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
  });
  if (!startRes.ok) {
    const body = await startRes.text().catch(() => '');
    const err = new Error(`Gemini upload start HTTP ${startRes.status}: ${body.slice(0, 200)}`);
    err.kind = 'gemini-upload';
    throw err;
  }
  const uploadUrl = startRes.headers.get('x-goog-upload-url') || startRes.headers.get('X-Goog-Upload-URL');
  if (!uploadUrl) {
    const err = new Error('Gemini upload missing x-goog-upload-url');
    err.kind = 'gemini-upload';
    throw err;
  }
  const upRes = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(numBytes),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'Content-Type': mimeType,
    },
    body: buf,
  });
  if (!upRes.ok) {
    const body = await upRes.text().catch(() => '');
    const err = new Error(`Gemini upload finalize HTTP ${upRes.status}: ${body.slice(0, 200)}`);
    err.kind = 'gemini-upload';
    throw err;
  }
  const json = await upRes.json();
  const file = json.file || json;
  if (!file?.uri && !file?.name) {
    const err = new Error('Gemini upload returned no file uri');
    err.kind = 'gemini-upload';
    throw err;
  }
  return {
    name: file.name,
    uri: file.uri,
    mimeType: file.mimeType || mimeType,
    state: file.state || 'PROCESSING',
  };
}

export async function waitGeminiFileActive({
  fileName,
  apiKey,
  fetchImpl = globalThis.fetch,
  maxWaitMs = 60_000,
  pollMs = 2_000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < maxWaitMs) {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/${encodeURI(fileName)}`,
      { headers: { 'x-goog-api-key': apiKey } },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Gemini file status HTTP ${res.status}: ${body.slice(0, 160)}`);
      err.kind = 'gemini-upload';
      throw err;
    }
    last = await res.json();
    const state = last.state || last.file?.state;
    if (state === 'ACTIVE') {
      return {
        name: last.name || fileName,
        uri: last.uri || last.file?.uri,
        mimeType: last.mimeType || last.file?.mimeType,
        state,
      };
    }
    if (state === 'FAILED') {
      const err = new Error('Gemini file processing FAILED');
      err.kind = 'gemini-upload';
      throw err;
    }
    await sleep(pollMs);
  }
  const err = new Error(`Gemini file not ACTIVE within ${maxWaitMs}ms (last=${last?.state || '?'})`);
  err.kind = 'gemini-upload';
  throw err;
}

export async function deleteGeminiFile({
  fileName,
  apiKey,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!fileName || !apiKey) return false;
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/${encodeURI(fileName)}`,
      { method: 'DELETE', headers: { 'x-goog-api-key': apiKey } },
    );
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

async function generateDeskViaGenerateContent({
  modelId,
  apiKey,
  fileUri,
  mimeType,
  prompt,
  fetchImpl,
}) {
  const fileData = { file_uri: fileUri };
  if (mimeType) fileData.mime_type = mimeType;
  const res = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { file_data: fileData },
            { text: prompt },
          ],
        }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
        },
      }),
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Gemini generateContent HTTP ${res.status}: ${body.slice(0, 220)}`);
    err.kind = 'gemini';
    err.status = res.status;
    throw err;
  }
  const json = await res.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return parseJsonLoose(rawText);
}

async function generateDeskViaInteractionsAgentic({
  modelId,
  apiKey,
  fileUri,
  mimeType,
  prompt,
  fetchImpl,
}) {
  const res = await fetchImpl(
    'https://generativelanguage.googleapis.com/v1beta/interactions',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: modelId,
        input: [
          {
            type: 'video',
            uri: fileUri,
            mime_type: mimeType,
            processing: 'agentic',
          },
          { type: 'text', text: prompt },
        ],
        response_mime_type: 'application/json',
      }),
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Gemini interactions HTTP ${res.status}: ${body.slice(0, 220)}`);
    err.kind = 'gemini';
    err.status = res.status;
    throw err;
  }
  const json = await res.json();
  let rawText = json?.output_text || json?.outputText || '';
  if (!rawText && Array.isArray(json?.steps)) {
    for (let i = json.steps.length - 1; i >= 0; i -= 1) {
      const step = json.steps[i];
      if (step?.type === 'model_output' || step?.content) {
        const c = step.content;
        if (typeof c === 'string') rawText = c;
        else if (Array.isArray(c)) rawText = c.map((p) => p.text || '').join('');
        if (rawText) break;
      }
    }
  }
  if (!rawText && json?.outputs) {
    rawText = JSON.stringify(json.outputs);
  }
  return parseJsonLoose(rawText);
}

export async function produceDeskJsonFromVideo({
  apiKey,
  fileUri,
  mimeType = 'video/mp4',
  modelId = DEFAULT_WATCHER_MODEL_ID,
  lastDesk = null,
  captionText = '',
  fetchImpl = globalThis.fetch,
  preferAgentic = true,
} = {}) {
  if (!apiKey) {
    const err = new Error('Gemini API key missing (set Hermes Live Broadcast key)');
    err.kind = 'gemini-key';
    throw err;
  }
  if (!fileUri) {
    const err = new Error('produceDeskJsonFromVideo: missing fileUri');
    err.kind = 'gemini';
    throw err;
  }
  const prompt = buildVideoSystemPrompt(lastDesk, captionText);
  const models = [modelId, FALLBACK_WATCHER_MODEL_ID].filter((m, i, a) => m && a.indexOf(m) === i);
  const errors = [];

  for (const mid of models) {
    if (preferAgentic && /^gemini-3/i.test(mid)) {
      try {
        const parsed = await generateDeskViaInteractionsAgentic({
          modelId: mid,
          apiKey,
          fileUri,
          mimeType,
          prompt,
          fetchImpl,
        });
        return {
          desk: normalizeDeskFromModel(parsed),
          modelId: mid,
          processing: 'agentic',
        };
      } catch (e) {
        errors.push(`agentic:${mid}:${e.message || e}`);
      }
    }
    try {
      const parsed = await generateDeskViaGenerateContent({
        modelId: mid,
        apiKey,
        fileUri,
        mimeType,
        prompt,
        fetchImpl,
      });
      return {
        desk: normalizeDeskFromModel(parsed),
        modelId: mid,
        processing: 'static',
      };
    } catch (e) {
      errors.push(`gc:${mid}:${e.message || e}`);
    }
  }

  const err = new Error(`watcher Gemini failed: ${errors.slice(0, 3).join(' | ')}`);
  err.kind = 'gemini';
  throw err;
}

/**
 * Phase 2: Gemini reads the public YouTube URL directly (no local yt-dlp slice).
 * Prefer generateContent; skip Files API. Captions still ride in the text prompt (1a).
 */
export async function produceDeskJsonFromYoutubeUri({
  apiKey,
  videoId,
  modelId = DEFAULT_WATCHER_MODEL_ID,
  lastDesk = null,
  captionText = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) {
    const err = new Error('Gemini API key missing (set Hermes Live Broadcast key)');
    err.kind = 'gemini-key';
    throw err;
  }
  const fileUri = youtubeWatchUrl(videoId);
  if (!fileUri) {
    const err = new Error('produceDeskJsonFromYoutubeUri: missing videoId');
    err.kind = 'gemini';
    throw err;
  }
  const prompt = [
    buildVideoSystemPrompt(lastDesk, captionText),
    '',
    'SOURCE: public YouTube watch URL (Phase 2 URI). Prefer the latest on-air weather story visible/audible on that stream.',
    'If the stream is live, describe the current beat, not an old VOD recap.',
  ].join('\n');
  const models = [modelId, FALLBACK_WATCHER_MODEL_ID].filter((m, i, a) => m && a.indexOf(m) === i);
  const errors = [];
  for (const mid of models) {
    try {
      const parsed = await generateDeskViaGenerateContent({
        modelId: mid,
        apiKey,
        fileUri,
        mimeType: '', // YouTube URI: omit mime_type
        prompt,
        fetchImpl,
      });
      return {
        desk: normalizeDeskFromModel(parsed),
        modelId: mid,
        processing: 'youtube_uri',
        fileUri,
      };
    } catch (e) {
      errors.push(`yturi:${mid}:${e.message || e}`);
    }
  }
  const err = new Error(`watcher YouTube URI Gemini failed: ${errors.slice(0, 3).join(' | ')}`);
  err.kind = 'gemini';
  throw err;
}

/**
 * Full Phase 1 watcher ingest: slice → upload → wait ACTIVE → generate → delete remote.
 * Phase 2: on slice/upload failure, optional YouTube URI fallback (youtubeUriFallback).
 * Always deletes remote file in finally when deleteRemoteFilesImmediately is true.
 */
export async function runWatcherVideoIngest({
  videoId,
  apiKey,
  lastDesk = null,
  captionText = '',
  flags = {},
  cwd = process.cwd(),
  tmpDir,
  runCommand,
  resolveYtDlp,
  fetchImpl = globalThis.fetch,
  fsImpl = fs,
  uuid = () => randomUUID(),
  now = () => new Date(),
} = {}) {
  const f = normalizeWatcherFlags(flags);
  let localPath = null;
  let remoteName = null;
  const caps = String(captionText || '').trim();
  let sliceError = null;

  try {
    try {
      const sliced = await sliceLiveChunk({
        videoId,
        chunkDurationSec: f.chunkDurationSec,
        chunkOverlapSec: f.chunkOverlapSec,
        cwd,
        tmpDir,
        runCommand,
        resolveYtDlp,
        fsImpl,
        uuid,
      });
      localPath = sliced.path;

      const uploaded = await uploadGeminiFile({
        filePath: sliced.path,
        apiKey,
        mimeType: sliced.mimeType,
        displayName: `ccai-watcher-${videoId}-${Date.now()}`,
        fetchImpl,
        fsImpl,
      });
      remoteName = uploaded.name;

      const active = uploaded.state === 'ACTIVE'
        ? uploaded
        : await waitGeminiFileActive({
          fileName: uploaded.name,
          apiKey,
          fetchImpl,
        });

      const produced = await produceDeskJsonFromVideo({
        apiKey,
        fileUri: active.uri || uploaded.uri,
        mimeType: active.mimeType || sliced.mimeType,
        modelId: f.watcherModelId,
        lastDesk,
        captionText: caps,
        fetchImpl,
        preferAgentic: true,
      });

      return {
        desk: produced.desk,
        modelId: produced.modelId,
        processing: produced.processing,
        modeUsed: caps ? 'gemini_video+captions' : 'gemini_video',
        captionsIncluded: Boolean(caps),
        chunkAt: now().toISOString(),
        recordSec: sliced.recordSec,
        localPath: sliced.path,
        remoteName,
      };
    } catch (segErr) {
      sliceError = segErr;
      // fall through to Phase 2 URI when enabled
    }

    if (!f.youtubeUriFallback) {
      throw sliceError || new Error('watcher segment failed and youtubeUriFallback disabled');
    }

    const produced = await produceDeskJsonFromYoutubeUri({
      apiKey,
      videoId,
      modelId: f.watcherModelId,
      lastDesk,
      captionText: caps,
      fetchImpl,
    });

    return {
      desk: produced.desk,
      modelId: produced.modelId,
      processing: produced.processing,
      modeUsed: caps ? 'gemini_youtube_uri+captions' : 'gemini_youtube_uri',
      captionsIncluded: Boolean(caps),
      chunkAt: now().toISOString(),
      recordSec: 0,
      localPath: null,
      remoteName: null,
      uriFallback: true,
      segmentError: text(sliceError?.message || sliceError, 400),
    };
  } finally {
    if (f.deleteRemoteFilesImmediately && remoteName) {
      await deleteGeminiFile({ fileName: remoteName, apiKey, fetchImpl });
    }
    if (localPath) {
      try { fsImpl.unlinkSync(localPath); } catch { /* ignore */ }
    }
  }
}

export default {
  WATCHER_DEFAULTS,
  WATCHER_LATENCY_NOTE,
  YTDLP_PLAYER_CLIENT_ARGS,
  normalizeWatcherFlags,
  clampChunkDurationSec,
  clampChunkOverlapSec,
  computeChunkWindow,
  shouldUseVideoIngest,
  effectivePollMs,
  youtubeWatchUrl,
  deskContentFingerprint,
  applyDeskChangeGate,
  normalizeDeskFromModel,
  buildVideoSystemPrompt,
  sliceLiveChunk,
  uploadGeminiFile,
  waitGeminiFileActive,
  deleteGeminiFile,
  produceDeskJsonFromVideo,
  produceDeskJsonFromYoutubeUri,
  runWatcherVideoIngest,
};
