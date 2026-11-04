/**
 * `/api/admin` — the ADMIN console's server surface.
 *
 * Three groups of routes live here:
 *
 *   - Session: `GET /session`, native `GET /login` + `GET /callback`, and
 *     `POST /logout`.
 *   - Plugin builder: `GET|POST /plugins`, `GET /plugins/:id`,
 *     `POST /plugins/:id/messages`, `POST /plugins/:id/cancel`, and `GET /menu`
 *     for the generated plugins the dashboard should load.
 *   - MCP settings: `GET|POST /mcp/settings`, `POST /mcp/keys`,
 *     `DELETE /mcp/keys/:id`, and the external `POST /mcp` JSON-RPC endpoint.
 *   - Live stream: `GET /live`, `GET /live/broadcasts`, `POST /live/provision`,
 *     `POST /live/select`, `POST /live/start`, `POST /live/ingest-key`,
 *     `POST /live/stop`.
 *
 * Everything except `POST /mcp` requires the admin session cookie; `POST /mcp`
 * requires an API key instead and is refused outright while the MCP setting is
 * off. With no configured native login, every route reports `unconfigured`
 * and does nothing — the console cannot be opened by omission.
 *
 * @module adminServer
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  createAdminAuth,
  extractApiKey,
  parseCookies,
  serializeAdminCookie,
} from './adminAuth.js';
import { createAdminMcpServer } from './adminMcpServer.js';
import { gevApiDocumentation } from './gevApi.js';
import { getGevFunctionToggles, setGevFunctionEnabled, setGevFunctionToggles } from './gevFunctionToggles.js';
import { resolveHermesBin } from './nousHermesCliInterpreter.js';
import { createPluginBuilder, readPluginManifest } from './adminPluginBuilder.js';
import { normalizePluginManifest } from './adminPluginRegistry.js';
import { createAdminStore } from './adminStore.js';
import { publicComposioError } from './composioAdminServer.js';
import { createOpenRouterAdminSecret, resolveOpenRouterApiKey } from './openrouterAdminSecret.js';
import { createHermesLiveBroadcastSecret } from './hermesLiveBroadcastSecret.js';
import { createCcaiWeatherDesk } from './ccaiWeatherDesk.js';
import { getOverlayStatus } from './ccaiOverlayLibrary.js';
import {
  readScreenshotPlayerArchive,
  deleteScreenshotPlayerArchiveItem,
} from './screenshotPlayerServer.js';
// GEV_CCAI_DESK_ENABLE_NUDGE_V1

import { createHermesLiveGeminiSession } from './hermesLiveGeminiSession.js';
import { createGoogleApiSecret, verifyGoogleApiKey, verifyGoogleLibraryIntegrations, GOOGLE_API_LIBRARY_IDS, GOOGLE_API_LIBRARY_NAMES } from './googleApiLibraryServer.js';
import { normalizeHermesYoutubeAdmin } from './hermesYoutubeAdmin.js';
import { normalizeHomeVideoConfig } from './homeVideoModeration.js';
import { normalizeYoutubeTrendingConfig } from './youtubeTrendingCommentary.js';
import { postOpenRouterChat } from './openrouterFreeClient.js';
import { createLiveSessionController } from './liveSession.js';
import { splitYoutubeIngestPaste } from './liveStream.js';
import { youtubeLiveOperatorMessage } from './youtubeBroadcast.js';

/** Largest admin request body accepted, in bytes. */
export const ADMIN_MAX_BODY_BYTES = 256 * 1024;
/**
 * Browser callers must send this header. It is unforgeable by a plain
 * cross-origin form post, so together with the SameSite=Strict cookie it
 * closes CSRF against routes that can rewrite the codebase.
 */
export const ADMIN_REQUEST_HEADER = 'x-gev-admin';

/**
 * Split a mounted request URL into its path segments and query.
 *
 * @param {string} url Request URL as seen after the `/api/admin` mount.
 * @returns {{segments: string[], query: URLSearchParams}}
 */
export function parseAdminRoute(url) {
  const parsed = new URL(String(url || '/'), 'http://internal');
  const segments = parsed.pathname.split('/').filter(Boolean);
  return { segments, query: parsed.searchParams };
}

/**
 * Whether the deployment should mark cookies `Secure`.
 *
 * A plain-HTTP localhost checkout must still be able to log in, but any other
 * host — or anything behind an HTTPS proxy — gets the Secure flag.
 *
 * @param {object} req Node request.
 * @returns {boolean}
 */
export function requiresSecureCookie(req) {
  const authority = String(req?.headers?.host || '').trim();
  let host = '';
  try {
    host = new URL(`http://${authority}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    host = '';
  }
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  return forwardedProto === 'https' || !local;
}

/**
 * Build the same ADMIN-session verifier used by the console for sibling
 * server plugins. Native Replit Login is checked first; the password-backed
 * session is the fallback.
 *
 * @param {object} [options]
 * @param {object} [options.auth] Password/session auth facade.
 * @param {object|null} [options.replitAuth] Native Replit Login facade.
 * @returns {(req: object) => object|null}
 */
export function createAdminSessionAuthorizer({
  auth = createAdminAuth(),
  replitAuth = null,
} = {}) {
  return function authorizeAdminSession(req) {
    if (replitAuth) {
      const session = replitAuth.authenticate(req);
      if (session) return session;
    }
    if (!auth?.configured) return null;
    const cookies = parseCookies(req?.headers?.cookie);
    return auth.authenticate(cookies[ADMIN_SESSION_COOKIE]);
  };
}

/**
 * @param {object} res Node response.
 * @param {number} status
 * @param {object} payload
 * @returns {void}
 */
export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

/**
 * Read and JSON-parse a bounded request body.
 *
 * @param {object} req Node request.
 * @param {number} [limit] Byte ceiling.
 * @returns {Promise<object>} Parsed object; `{}` for an empty body.
 */
export function readJsonBody(req, limit = ADMIN_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('Body must be JSON'), { status: 400 }));
      }
    });
  });
}

/**
 * Build the `/api/admin` middleware.
 *
 * @param {object} [options]
 * @param {object} [options.auth] Auth facade; defaults to env-configured.
 * @param {object|null} [options.replitAuth] Native Replit Login facade.
 * @param {object} [options.builder] Plugin builder; defaults to a real one.
 * @param {object} [options.store] Durable admin state.
 * @param {Function} [options.readManifest] Reads the generated-plugin manifest.
 * @param {string} [options.version] Version reported over MCP.
 * @returns {(req: object, res: object, next: Function) => void}
 */
export function createAdminMiddleware({
  store = createAdminStore(),
  auth = createAdminAuth({ store }),
  replitAuth = null,
  builder = createPluginBuilder(),
  live = createLiveSessionController(),
  youtubeAuth = { authorizeRequest: async () => null, proxy: null },
  readManifest = readPluginManifest,
  version = '1.0.0',
  openrouterSecret = createOpenRouterAdminSecret(),
  hermesLiveSecret = createHermesLiveBroadcastSecret(),
  googleSecret = createGoogleApiSecret(),
  commandRuntime = null,
  getGevBinding = () => ({}),
  getHermesStatus = () => ({}),
  onMcpServer = null,
  youtubeTrending = null,
  composio = null,
} = {}) {
  const mcp = createAdminMcpServer({
    builder,
    version,
    runGevAction: async (name, args) => {
      if (typeof commandRuntime?.enqueueTool !== 'function') {
        return { ok: false, error: { kind: 'unavailable', message: 'GEV action runtime is not ready' } };
      }
      const binding = typeof getGevBinding === 'function' ? (getGevBinding() || {}) : {};
      return commandRuntime.enqueueTool({ name, args, source: 'mcp' }, binding);
    },
  });
  // Hermes receives this exact in-process server only for initialize/list.
  // It never gets an external MCP credential or a second server instance.
  onMcpServer?.(mcp);

  /**
   * @param {object} req
   * @returns {object|null} Live session, or null.
   */
  function sessionFor(req) {
    if (replitAuth) {
      const session = replitAuth.authenticate(req);
      if (session) return session;
    }
    if (!auth.configured) return null;
    const cookies = parseCookies(req.headers?.cookie);
    return auth.authenticate(cookies[ADMIN_SESSION_COOKIE]);
  }

  const operatorConfigured = () => Boolean((replitAuth && replitAuth.configured) || auth.configured);
  const hermesLiveSession = { active: false, updatedAt: '', lastAction: '' };
  const ccaiWeatherDesk = createCcaiWeatherDesk({ hermesSecret: hermesLiveSecret });
  let hermesLiveTranscript = '';
  let hermesLiveLastError = '';
  let hermesLiveLastPcmAt = 0;
  const hermesLiveGemini = createHermesLiveGeminiSession({
    getApiKey: () => hermesLiveSecret.resolvedKey(),
    onPcm: () => { hermesLiveLastPcmAt = Date.now(); },
    onTranscript: (txt, meta) => {
      hermesLiveTranscript = (meta && meta.full) || txt || hermesLiveTranscript;
    },
    onError: (e) => { hermesLiveLastError = String(e || ''); },
    onStatus: () => {},
  });

  let hermesLiveSlideTimer = null;
  let hermesLiveSlideStartTimer = null;
  let hermesLiveSlideIndex = 0;
  let hermesLiveSilenceTimer = null;
  const HERMES_LIVE_SILENCE_MS = 22000;

  function stopHermesLiveSlideshow() {
    if (hermesLiveSlideStartTimer) {
      clearTimeout(hermesLiveSlideStartTimer);
      hermesLiveSlideStartTimer = null;
    }
    if (hermesLiveSlideTimer) {
      clearInterval(hermesLiveSlideTimer);
      hermesLiveSlideTimer = null;
    }
  }

  /** Weather Desk speak-on-tick is the primary air audio — pause slideshow auto-narrate loop. */
  function isWeatherDeskSpeakPrimary() {
    try {
      const st = ccaiWeatherDesk?.getStatus?.() || {};
      return Boolean(st.enabled && st.speakOnTick === true);
    } catch {
      return false;
    }
  }


  function readScreenshotPlaylist() {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.gev-cache', 'screenshot-player.json'), 'utf8'));
      return Array.isArray(raw?.playlist) ? raw.playlist : [];
    } catch {
      return [];
    }
  }

  function feedHermesLiveSlide() {
    try {
      // Real-time Weather Desk ticks own the air mic — do not loop old slide narration.
      if (isWeatherDeskSpeakPrimary()) {
        console.info('[Hermes Live Broadcast] skip slide narrate — Weather Desk speak-on-tick is primary');
        return;
      }
      const playlist = readScreenshotPlaylist();
      if (!playlist.length || !hermesLiveGemini?.isActive?.()) return;
      const item = playlist[hermesLiveSlideIndex % playlist.length];
      hermesLiveSlideIndex += 1;
      const rel = String(item.url || '').replace(/^\/+/, '');
      let buf = null;
      for (const base of ['public', 'dist']) {
        try {
          buf = fs.readFileSync(path.join(process.cwd(), base, rel));
          break;
        } catch { /* try next */ }
      }
      const mime = /\.png$/i.test(rel) ? 'image/png' : 'image/jpeg';
      if (buf) {
        hermesLiveGemini.sendJpegFrame(buf.toString('base64'), mime);
      }
      hermesLiveGemini.sendSlideNarration({
        headline: item.title || '',
        body: item.title || '',
        place: '',
      });
      console.info('[Hermes Live Broadcast] fed slide', item.id || hermesLiveSlideIndex, item.title || '');
    } catch (error) {
      console.warn('[Hermes Live Broadcast] slide feed failed:', error?.message || error);
    }
  }

  function startHermesLiveSlideshow() {
    // Prefer real-time desk-tick speak over continuous slideshow narration loop.
    if (isWeatherDeskSpeakPrimary()) {
      stopHermesLiveSlideshow();
      console.info('[Hermes Live Broadcast] slideshow auto-narrate paused (Weather Desk speak-on-tick primary)');
      return;
    }
    stopHermesLiveSlideshow();
    hermesLiveSlideIndex = 0;
    // Wait briefly for Gemini setupComplete, then feed; then every 8s
    hermesLiveSlideStartTimer = setTimeout(() => {
      hermesLiveSlideStartTimer = null;
      try { feedHermesLiveSlide(); } catch {}
    }, 2500);
    hermesLiveSlideTimer = setInterval(() => { try { feedHermesLiveSlide(); } catch {} }, 8000);
  }

  function startHermesLiveSession() {
    if (!hermesLiveSecret.publicStatus().present) {
      const error = new Error('Gemini API key required before starting Hermes Live Broadcast');
      error.status = 400;
      error.kind = 'missing-key';
      throw error;
    }
    hermesLiveSession.active = true;
    hermesLiveSession.updatedAt = new Date().toISOString();
    hermesLiveSession.lastAction = 'start';
    hermesLiveLastError = '';
    hermesLiveTranscript = '';
    const g = hermesLiveGemini.start();
    try { startHermesLiveSlideshow(); } catch {}
    console.info('[Hermes Live Broadcast] Gemini Live connecting', g?.model || '');
    return {
      ...hermesLiveSecret.publicStatus(),
      session: { ...hermesLiveSession },
      state: g?.phase || 'connecting',
      model: g?.model || '',
      transcript: hermesLiveTranscript,
      lastError: hermesLiveLastError || g?.lastError || '',
      gemini: hermesLiveGemini.getStatus?.() || g,
      active: true,
    };
  }

  function stopHermesLiveSession() {
    hermesLiveSession.active = false;
    hermesLiveSession.updatedAt = new Date().toISOString();
    hermesLiveSession.lastAction = 'stop';
    try { stopHermesLiveSlideshow(); } catch {}
    try { hermesLiveGemini.stop(); } catch {}
    console.info('[Hermes Live Broadcast] session stopped');
    return {
      ...hermesLiveSecret.publicStatus(),
      session: { ...hermesLiveSession },
      state: 'stopped',
      transcript: hermesLiveTranscript,
      lastError: hermesLiveLastError,
    };
  }

  /** Homepage OFF by default — repair only; never cold-start from boot/status/audio. */
  function ensureHermesLiveHomeDefault(reason = 'boot', { force = false } = {}) {
    try {
      const g0 = hermesLiveGemini.getStatus?.() || {};
      if (g0.fatalStop && !force) {
        hermesLiveLastError = g0.lastError || hermesLiveLastError || 'Gemini Live billing/credits error';
        return { ok: false, reason: 'fatal-billing', phase: g0.phase || 'fatal-billing', lastError: hermesLiveLastError };
      }
      if (!hermesLiveSecret.publicStatus().present) return { ok: false, reason: 'missing-key' };
      // Honor explicit ADMIN/home STOP until START or process restart.
      if (hermesLiveSession.lastAction === 'stop') {
        return { ok: false, reason: 'operator-stopped' };
      }
      // GEV_HERMES_LIVE_HOME_OFF_DEFAULT_V1: Caption Reader stays OFF on reload.
      // Do not arm a cold (inactive) session from homepage polls/boot/SSE.
      // Silence-watchdog may pass force while session is already active (caller gates).
      if (!hermesLiveSession.active && !force) {
        return { ok: false, reason: 'home-off-default' };
      }
      // GEV_HERMES_LIVE_SILENCE_WATCHDOG_V1: only isLive() counts as already-live.
      // Prior fallback (setupDone + turn-complete) skipped ensure/slideshow while WS
      // was hung open with no PCM — homepage stayed silent until ADMIN START.
      const alreadyLive = Boolean(!force && hermesLiveGemini?.isLive?.());
      if (alreadyLive) {
        // Keep slideshow armed only when Weather Desk is NOT the primary air chain.
        if (isWeatherDeskSpeakPrimary()) {
          try { stopHermesLiveSlideshow(); } catch { /* ignore */ }
        } else if (!hermesLiveSlideTimer) {
          try { startHermesLiveSlideshow(); } catch { /* ignore */ }
        }
        return { ok: true, already: true, reason, live: true };
      }
      hermesLiveSession.active = true;
      hermesLiveSession.updatedAt = new Date().toISOString();
      hermesLiveSession.lastAction = `auto-${reason}`;
      hermesLiveLastError = '';
      const g = hermesLiveGemini.ensureLive
        ? hermesLiveGemini.ensureLive(reason, { force })
        : hermesLiveGemini.start();
      if (isWeatherDeskSpeakPrimary()) {
        try { stopHermesLiveSlideshow(); } catch { /* ignore */ }
      } else {
        try { startHermesLiveSlideshow(); } catch { /* ignore */ }
      }
      console.info('[Hermes Live Broadcast] homepage default ensure', reason, force ? 'force' : '', g?.model || '', g?.phase || '');
      return { ok: true, reason, model: g?.model || '', phase: g?.phase || '', live: Boolean(g?.live), force };
    } catch (error) {
      console.warn('[Hermes Live Broadcast] auto-start failed:', error?.message || error);
      return { ok: false, error: String(error?.message || error) };
    }
  }

  function tickHermesLiveSilenceWatchdog() {
    try {
      if (!hermesLiveSession.active) return;
      if (hermesLiveSession.lastAction === 'stop') return;
      if (!hermesLiveSecret.publicStatus().present) return;
      const gWatch = hermesLiveGemini.getStatus?.() || {};
      if (gWatch.fatalStop) return;
      const since = hermesLiveGemini?.msSincePcm?.() ?? (hermesLiveLastPcmAt ? Date.now() - hermesLiveLastPcmAt : null);
      // No PCM yet since connect: give setup + first narration up to 35s.
      const limit = since == null ? 35000 : HERMES_LIVE_SILENCE_MS;
      const age = since == null ? (Date.now() - (Date.parse(hermesLiveSession.updatedAt) || Date.now())) : since;
      if (age < limit) return;
      console.warn('[Hermes Live Broadcast] silence watchdog — forcing reconnect', { since, age, limit });
      hermesLiveLastPcmAt = 0;
      ensureHermesLiveHomeDefault('silence-watchdog', { force: true });
      try { feedHermesLiveSlide(); } catch { /* ignore */ }
    } catch (error) {
      console.warn('[Hermes Live Broadcast] silence watchdog error:', error?.message || error);
    }
  }

  // GEV_HERMES_LIVE_HOME_OFF_DEFAULT_V1: do NOT auto-arm Live on boot.
  // Operator must press START (left-nav Caption Reader / ADMIN).
  // setTimeout(() => { try { ensureHermesLiveHomeDefault('boot'); } catch { /* ignore */ } }, 1800);

  // GEV_WEATHER_CHANNEL_BOOT_ARM_HERMES_V1: after Vite restart, Watcher state may
  // already be ON with speakOnTick — re-arm Hermes Live so home can hear again.
  setTimeout(() => {
    try {
      if (!isWeatherDeskSpeakPrimary()) return;
      if (hermesLiveSession.lastAction === 'stop') return;
      if (hermesLiveSession.active && hermesLiveGemini.isLive?.()) return;
      console.info('[Cloud Computer AI Weather Channel] boot-arm Hermes Live (speakOnTick already on)');
      startHermesLiveSession();
    } catch (error) {
      console.warn('[Cloud Computer AI Weather Channel] boot-arm Hermes failed:', error?.message || error);
    }
  }, 2500);

  if (!hermesLiveSilenceTimer) {
    hermesLiveSilenceTimer = setInterval(() => { try { tickHermesLiveSilenceWatchdog(); } catch { /* ignore */ } }, 5000);
  }

  // C3: Weather Desk → Hermes Live speak (fresh hermesScript per caption tick = REAL-TIME audio)
  ccaiWeatherDesk.setSpeakHermes(async (desk) => {
    const expandBrand = (s) => String(s || '')
      .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
      .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
      .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com');
    const script = expandBrand(String(desk?.hermesScript || desk?.ticker || desk?.headline || ''))
      .replace(/\bcity\s*[123]\b/gi, 'the region')
      .replace(/\s+/g, ' ')
      .trim();
    if (!script) return { ok: false, error: 'empty hermesScript' };
    if (!hermesLiveSecret.publicStatus().present) {
      return { ok: false, error: 'Gemini API key missing — set key in Hermes Live Broadcast' };
    }
    // GEV_HERMES_LIVE_HOME_OFF_DEFAULT_V1: honor explicit STOP.
    // Weather Channel (Watcher + speakOnTick) owns voice: arm Hermes if session went cold
    // after a Vite restart so desk ticks are not stuck on hermes-live-off-default.
    if (hermesLiveSession.lastAction === 'stop') {
      return { ok: false, skipped: true, error: 'hermes-live-off-default' };
    }
    try {
      if (!hermesLiveSession.active) {
        if (isWeatherDeskSpeakPrimary()) {
          try { startHermesLiveSession(); }
          catch (armErr) {
            return { ok: false, error: String(armErr?.message || armErr || 'hermes-arm-failed') };
          }
        } else {
          return { ok: false, skipped: true, error: 'hermes-live-off-default' };
        }
      }
      hermesLiveSession.updatedAt = new Date().toISOString();
      // Desk-tick speak is the air chain: ensure Live WS, but PAUSE slideshow auto-narrate loop.
      try { stopHermesLiveSlideshow(); } catch { /* ignore */ }
      if (!hermesLiveGemini.isLive?.()) {
        if (hermesLiveGemini.ensureLive) hermesLiveGemini.ensureLive('ccai-desk-tick', { force: false });
        else hermesLiveGemini.start();
      }
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
    try {
      const tickerLine = expandBrand(String(desk?.ticker || desk?.headline || script)).slice(0, 280);
      if (tickerLine) hermesLiveTranscript = tickerLine;
    } catch { /* ignore */ }

    const speak = () => {
      if (typeof hermesLiveGemini.speakScript === 'function') {
        return hermesLiveGemini.speakScript(script, {
          headline: expandBrand(desk?.headline || ''),
          place: expandBrand(desk?.place || ''),
          label: 'Cloud Computer AI.com Weather Desk',
        });
      }
      return hermesLiveGemini.sendClientContent(script, true) ? 'sent' : false;
    };

    const creditRe = /429|RESOURCE_EXHAUSTED|quota|credit|Billing|RESOURCE/i;
    let result = speak();
    if (result === 'sent' || result === true) {
      const err = hermesLiveLastError || hermesLiveGemini.getStatus?.()?.lastError || '';
      if (creditRe.test(err)) return { ok: false, error: err, result: 'sent' };
      console.info('[Cloud Computer AI Weather Desk] Hermes speak sent', (desk?.headline || '').slice(0, 80));
      return { ok: true, queued: false, result: 'sent' };
    }
    if (result === 'queued') {
      for (let i = 0; i < 24; i += 1) {
        await new Promise((r) => setTimeout(r, 500));
        const st = hermesLiveGemini.getStatus?.() || {};
        const err = hermesLiveLastError || st.lastError || '';
        if (creditRe.test(err)) return { ok: false, error: err, queued: true };
        if (hermesLiveGemini.isLive?.()) {
          const again = speak();
          if (again === 'queued') {
            hermesLiveGemini.sendClientContent(script, true);
          }
          console.info('[Cloud Computer AI Weather Desk] Hermes speak flushed after queue', (desk?.headline || '').slice(0, 80));
          return { ok: true, queued: false, result: 'sent' };
        }
      }
      const err = hermesLiveLastError || hermesLiveGemini.getStatus?.()?.lastError || 'Hermes Live not ready (WS/setup timeout)';
      return { ok: false, error: err, queued: true };
    }
    const err = hermesLiveLastError || hermesLiveGemini.getStatus?.()?.lastError || 'Hermes speak send failed';
    return { ok: false, error: err };
  });




  /**
   * @param {object} req
   * @returns {string} Rate-limit bucket for login attempts.
   */
  function clientId(req) {
    const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    return forwarded || req.socket?.remoteAddress || 'unknown';
  }

  /**
   * Public view of the console's configuration and the caller's status.
   *
   * @param {object} req
   * @returns {object}
   */
  function sessionState(req) {
    const session = sessionFor(req);
    return {
      configured: operatorConfigured(),
      authenticated: Boolean(session),
      expiresAt: session ? new Date(session.expiresAt).toISOString() : null,
      username: session?.username || null,
      mcpEnabled: auth.mcpEnabled(),
      agentCommand: builder.command,
    };
  }

  /**
   * @returns {object} MCP settings view for the console.
   */
  function mcpSettings() {
    return {
      enabled: auth.mcpEnabled(),
      endpoint: '/api/admin/mcp',
      transport: 'http-json-rpc',
      keys: auth.listApiKeys(),
    };
  }

  /**
   * The external MCP endpoint. Authenticated by API key, never by cookie.
   *
   * @param {object} req
   * @param {object} res
   * @returns {Promise<void>}
   */
  async function handleMcp(req, res) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: { kind: 'method', message: 'MCP endpoint accepts POST only' } });
      return;
    }
    if (!operatorConfigured()) {
      sendJson(res, 503, { error: { kind: 'unconfigured', message: 'Admin console is not configured' } });
      return;
    }
    if (!auth.mcpEnabled()) {
      sendJson(res, 403, { error: { kind: 'disabled', message: 'MCP server is switched off in ADMIN settings' } });
      return;
    }
    const key = auth.verifyApiKey(extractApiKey(req.headers || {}));
    if (!key) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="gev-admin"');
      sendJson(res, 401, { error: { kind: 'auth', message: 'Valid admin API key required' } });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { error: { kind: 'body', message: error.message } });
      return;
    }
    // A batch is a JSON array; notifications inside it produce no response.
    if (Array.isArray(body)) {
      const responses = (await Promise.all(body.map((entry) => mcp.handle(entry)))).filter(Boolean);
      if (!responses.length) {
        res.statusCode = 204;
        res.end();
        return;
      }
      sendJson(res, 200, responses);
      return;
    }
    const response = await mcp.handle(body);
    if (!response) {
      res.statusCode = 204;
      res.end();
      return;
    }
    sendJson(res, 200, response);
  }

  /**
   * @param {object} res
   * @param {object|null} authorization
   * @returns {boolean} True when the response was already sent.
   */
  function rejectYoutubeWrite(res, authorization) {
    if (!authorization) {
      sendJson(res, 401, {
        error: {
          kind: 'authentication',
          message: youtubeLiveOperatorMessage('authentication'),
        },
      });
      return true;
    }
    if (authorization.canWrite === false) {
      sendJson(res, 403, {
        error: {
          kind: 'insufficient-scope',
          message: youtubeLiveOperatorMessage('insufficient-scope'),
        },
      });
      return true;
    }
    return false;
  }

  /**
   * @param {object} res
   * @param {Error} error
   * @returns {void}
   */
  function sendYoutubeLiveError(res, error) {
    const kind = error?.kind || 'invalid';
    let status = Number(error?.status);
    if (!Number.isFinite(status) || status < 400) {
      status = {
        authentication: 401,
        'insufficient-scope': 403,
        quota: 403,
        incompatible: 409,
        'not-found': 404,
        invalid: 400,
        'invalid-request': 400,
        upstream: 502,
      }[kind] || 400;
    }
    sendJson(res, status, {
      error: {
        kind,
        message: youtubeLiveOperatorMessage(kind, error?.message || 'YouTube live-control request failed.'),
      },
    });
  }

  return async function adminMiddleware(req, res, next) {
    const { segments, query } = parseAdminRoute(req.url);
    const [first, second, third] = segments;

    try {
      if (first === 'mcp' && segments.length === 1) {
        await handleMcp(req, res);
        return;
      }

      if (replitAuth && first === 'login' && req.method === 'GET') {
        await replitAuth.login(req, res, query.get('returnTo'));
        return;
      }

      if (replitAuth && first === 'callback' && req.method === 'GET') {
        await replitAuth.callback(req, res);
        return;
      }

      if (!operatorConfigured()) {
        sendJson(res, 503, {
          error: {
            kind: 'unconfigured',
            message: replitAuth
              ? 'Native Replit Login is not configured for this ADMIN console.'
              : 'Set ADMIN_PASSWORD_HASH (or ADMIN_PASSWORD) and restart to enable the ADMIN console.',
          },
          configured: false,
        });
        return;
      }

      // Cross-origin form posts cannot set a custom header; requiring one keeps
      // a logged-in browser from being driven by another site.
      const mutating = req.method !== 'GET' && req.method !== 'HEAD';
      if (mutating && !req.headers?.[ADMIN_REQUEST_HEADER]) {
        sendJson(res, 403, { error: { kind: 'csrf', message: `Missing ${ADMIN_REQUEST_HEADER} header` } });
        return;
      }

      if (first === 'session' && req.method === 'GET') {
        sendJson(res, 200, sessionState(req));
        return;
      }

      if (first === 'login' && req.method === 'POST') {
        if (!auth.configured) {
          sendJson(res, 405, {
            error: {
              kind: 'method',
              message: replitAuth?.configured
                ? 'Use native Replit Login.'
                : 'Admin password is not configured.',
            },
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = auth.login(String(body.password ?? ''), { clientId: clientId(req) });
        if (!result.ok) {
          const status = result.reason === 'throttled' ? 429 : 401;
          if (result.retryAfterMs) {
            res.setHeader('Retry-After', String(Math.ceil(result.retryAfterMs / 1000)));
          }
          sendJson(res, status, {
            error: {
              kind: result.reason,
              message: result.reason === 'throttled'
                ? 'Too many failed attempts. Wait before trying again.'
                : 'Incorrect admin password.',
              retryAfterMs: result.retryAfterMs || 0,
            },
          });
          return;
        }
        res.setHeader('Set-Cookie', serializeAdminCookie(
          result.sessionId,
          ADMIN_SESSION_TTL_MS / 1000,
          requiresSecureCookie(req),
        ));
        // The request that carried the password has no session cookie on it
        // yet, so the caller is described from the session just minted rather
        // than from `sessionState`, which would report them still signed out.
        sendJson(res, 200, {
          ...sessionState(req),
          authenticated: true,
          expiresAt: new Date(result.expiresAt ?? Date.now() + ADMIN_SESSION_TTL_MS).toISOString(),
        });
        return;
      }

      if (first === 'logout' && req.method === 'POST') {
        if (replitAuth) {
          replitAuth.logout(req, res);
          sendJson(res, 200, { configured: true, authenticated: false, mcpEnabled: auth.mcpEnabled() });
          return;
        }
        const cookies = parseCookies(req.headers?.cookie);
        auth.logout(cookies[ADMIN_SESSION_COOKIE]);
        res.setHeader('Set-Cookie', serializeAdminCookie('', 0, requiresSecureCookie(req)));
        sendJson(res, 200, { configured: true, authenticated: false, mcpEnabled: auth.mcpEnabled() });
        return;
      }

      // Public homepage listen path for Hermes Live (status + PCM SSE only).
      // Mutating routes (start/stop/key/frame) stay behind the operator gate below.
      if (first === 'hermes-live-broadcast' && (req.method === 'GET' || req.method === 'HEAD')) {
        const session = hermesLiveSession;
        const publicSession = () => ({ ...session });
        if (segments.length === 1) {
          // OFF default: status poll must not auto-start Caption Reader.
          // try { ensureHermesLiveHomeDefault('status-get'); } catch { /* ignore */ }
          const g = hermesLiveGemini.getStatus();
          sendJson(res, 200, {
            ...hermesLiveSecret.publicStatus(),
            session: publicSession(),
            state: g.phase || (session.active ? 'active' : 'idle'),
            model: g.model || '',
            transcript: hermesLiveTranscript || g.transcript || '',
            lastError: hermesLiveLastError || g.lastError || '',
            gemini: g,
            homeDefault: true,
            live: Boolean(hermesLiveGemini.isLive?.() ?? (g.live ?? (g.setupDone && g.active))),
            phase: g.phase || '',
            silenceMs: g.silenceMs ?? null,
          });
          return;
        }
        if (segments.length === 2 && second === 'audio') {
          // OFF default: opening PCM SSE must not auto-start Caption Reader.
          // try { ensureHermesLiveHomeDefault('audio-sse'); } catch { /* ignore */ }
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          const send = (event, data) => {
            try {
              res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
            } catch { /* ignore */ }
          };
          send('status', hermesLiveGemini.getStatus());
          if (hermesLiveTranscript) send('transcript', { text: hermesLiveTranscript });
          const client = {
            readyState: 1,
            send: (buf) => {
              if (Buffer.isBuffer(buf)) send('pcm', buf.toString('base64'));
              else if (typeof buf === 'string') send('message', buf);
            },
          };
          hermesLiveGemini.addAudioClient(client);
          const iv = setInterval(() => {
            send('transcript', { text: hermesLiveTranscript, error: hermesLiveLastError });
          }, 1000);
          req.on('close', () => {
            clearInterval(iv);
            hermesLiveGemini.removeAudioClient(client);
          });
          return;
        }
      }

      // Homepage Start/Stop: same CSRF header gate as other mutating admin
      // routes, but no ADMIN session — mirrors auto-start on status/audio GET.
      // Without this, left-nav START 401s while STOP (public) returns 200.
      if (
        first === 'hermes-live-broadcast'
        && segments.length === 2
        && second === 'start'
        && req.method === 'POST'
      ) {
        try {
          await readJsonBody(req).catch(() => ({}));
          sendJson(res, 200, startHermesLiveSession());
        } catch (error) {
          sendJson(res, error.status || 500, {
            error: {
              kind: error.kind || 'start',
              message: error.message || 'Could not start Hermes Live Broadcast',
            },
          });
        }
        return;
      }
      if (
        first === 'hermes-live-broadcast'
        && segments.length === 2
        && second === 'stop'
        && req.method === 'POST'
      ) {
        // Caption Reader STOP: end Live PCM and mute speakOnTick so desk ticks stay silent.
        try {
          ccaiWeatherDesk.configure({ speakOnTick: false });
        } catch (muteErr) {
          console.warn('[hermes-live-broadcast/stop] speakOnTick mute failed:', muteErr?.message || muteErr);
        }
        sendJson(res, 200, stopHermesLiveSession());
        return;
      }

      // Brand / speak test — CSRF header only (same class as home START), no ADMIN session.
      if (
        first === 'hermes-live-broadcast'
        && segments.length === 2
        && second === 'speak'
        && req.method === 'POST'
      ) {
        try {
          const body = await readJsonBody(req).catch(() => ({}));
          const expandBrand = (s) => String(s || '')
            .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
            .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
            .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com');
          const raw = String(body?.script || body?.text || '').trim();
          const script = expandBrand(raw || 'Hermes with Cloud Computer AI.com. Short on-air brand check.');
          if (!hermesLiveSecret.publicStatus().present) {
            sendJson(res, 400, { error: { kind: 'missing-key', message: 'Gemini API key missing' } });
            return;
          }
          hermesLiveSession.active = true;
          hermesLiveSession.lastAction = 'admin-speak-test';
          hermesLiveSession.updatedAt = new Date().toISOString();
          try { stopHermesLiveSlideshow(); } catch { /* ignore */ }
          if (!hermesLiveGemini.isLive?.()) {
            if (hermesLiveGemini.ensureLive) hermesLiveGemini.ensureLive('admin-speak', { force: false });
            else hermesLiveGemini.start();
          }
          const result = hermesLiveGemini.speakScript
            ? hermesLiveGemini.speakScript(script, {
                headline: expandBrand(body?.headline || 'Brand check'),
                place: expandBrand(body?.place || ''),
                label: 'Cloud Computer AI.com Weather Desk',
              })
            : false;
          hermesLiveTranscript = script.slice(0, 280);
          sendJson(res, 200, {
            ok: Boolean(result),
            result,
            script,
            containsFullBrand: /Cloud Computer AI\.com/i.test(script),
            containsAbbrev: /\bCCAI\b|\bCCIA\b|C\.C\.A\.I/i.test(script),
            gemini: hermesLiveGemini.getStatus?.() || {},
          });
        } catch (error) {
          sendJson(res, 500, { error: { kind: 'speak', message: error?.message || String(error) } });
        }
        return;
      }

      // Homepage Gemini Video + Captions Watcher Start/Stop/Status:
      // CSRF header only (same class as hermes-live-broadcast home START),
      // no ADMIN session — left-nav must work for anonymous homepage visitors.
      // Full desk configure stays behind the operator gate at ccai-weather-desk.
      if (first === 'ccai-watcher' && (req.method === 'GET' || req.method === 'HEAD') && segments.length === 1) {
        sendJson(res, 200, ccaiWeatherDesk.getStatus());
        return;
      }
      if (
        first === 'ccai-watcher'
        && segments.length === 2
        && second === 'status'
        && (req.method === 'GET' || req.method === 'HEAD')
      ) {
        sendJson(res, 200, ccaiWeatherDesk.getStatus());
        return;
      }
      if (
        first === 'ccai-watcher'
        && segments.length === 2
        && second === 'start'
        && req.method === 'POST'
      ) {
        try {
          await readJsonBody(req).catch(() => ({}));
          // Master weather-channel START: Watcher hybrid + speakOnTick + Hermes Live speech.
          // Caption Reader row is optional; this one switch owns watching AND on-air audio.
          const desk = ccaiWeatherDesk.configure({
            watcherV1Enabled: true,
            ingestMode: 'hybrid',
            enabled: true,
            speakOnTick: true,
          });
          let hermes = null;
          try {
            hermes = startHermesLiveSession();
          } catch (hermesErr) {
            console.warn('[ccai-watcher/start] Hermes Live start failed:', hermesErr?.message || hermesErr);
            hermes = {
              error: {
                kind: hermesErr?.kind || 'hermes-start',
                message: hermesErr?.message || String(hermesErr),
              },
            };
          }
          sendJson(res, 200, {
            ...desk,
            weatherChannel: true,
            hermesLive: hermes,
          });
        } catch (error) {
          sendJson(res, error.status || 500, {
            error: {
              kind: error.kind || 'start',
              message: error.message || 'Could not start Cloud Computer AI.com weather channel',
            },
          });
        }
        return;
      }
      if (
        first === 'ccai-watcher'
        && segments.length === 2
        && second === 'stop'
        && req.method === 'POST'
      ) {
        try {
          await readJsonBody(req).catch(() => ({}));
          // Master weather-channel STOP: disarm Watcher + mute desk speak + stop Hermes Live.
          // Overnight STOP: fully disarm Watcher + desk Gemini ticks (not just speak).
          const desk = ccaiWeatherDesk.configure({
            watcherV1Enabled: false,
            speakOnTick: false,
            enabled: false,
          });
          let hermes = null;
          try {
            hermes = stopHermesLiveSession();
          } catch (hermesErr) {
            console.warn('[ccai-watcher/stop] Hermes Live stop failed:', hermesErr?.message || hermesErr);
            hermes = { error: { message: hermesErr?.message || String(hermesErr) } };
          }
          sendJson(res, 200, {
            ...desk,
            weatherChannel: false,
            hermesLive: hermes,
          });
        } catch (error) {
          sendJson(res, error.status || 500, {
            error: {
              kind: error.kind || 'stop',
              message: error.message || 'Could not stop Cloud Computer AI.com weather channel',
            },
          });
        }
        return;
      }

      // Everything past this point is operator-only.
      if (!sessionFor(req)) {
        sendJson(res, 401, {
          error: { kind: 'auth', message: 'Admin sign-in required' },
          configured: true,
          authenticated: false,
        });
        return;
      }

      // The generated-plugin menu. Read fresh from disk on every request so a
      // build that just finished shows up without restarting the dev server.
      if (first === 'gev' && segments.length === 1 && req.method === 'GET') {
        const host = String(req.headers?.host || '').trim();
        const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
        const origin = host ? `${proto}://${host}` : '';
        const docs = gevApiDocumentation({ origin });
        const hermes = typeof getHermesStatus === 'function' ? (getHermesStatus() || {}) : {};
        sendJson(res, 200, {
          ...docs,
          functions: (docs.functions || []).map((fn) => ({
            ...fn,
            enabled: getGevFunctionToggles()[fn.name] !== false,
          })),
          control: {
            youtubeOwner: normalizeHermesYoutubeAdmin(auth.hermesYoutubeAdmin?.() || null),
            hermes: {
              ...hermes,
              bin: resolveHermesBin(),
              cli: Boolean(resolveHermesBin()),
            },
            mcpEnabled: Boolean(auth.mcpEnabled?.()),
            openrouter: openrouterSecret.publicStatus?.() || {},
          },
        });
        return;
      }

      if (first === 'gev-functions') {
        if (req.method === 'GET') {
          sendJson(res, 200, { functions: getGevFunctionToggles() });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const result = setGevFunctionEnabled(String(body.name || ''), body.enabled !== false);
          if (!result.ok) {
            sendJson(res, 400, { error: { kind: 'invalid', message: result.reason } });
            return;
          }
          auth.setGevFunctionToggles?.(result.toggles);
          setGevFunctionToggles(result.toggles);
          sendJson(res, 200, result);
          return;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or POST' } });
        return;
      }

      if (first === 'menu' && segments.length === 1 && req.method === 'GET') {
        sendJson(res, 200, { plugins: normalizePluginManifest(readManifest()) });
        return;
      }

      if (first === 'plugins') {
        if (segments.length === 1 && req.method === 'GET') {
          sendJson(res, 200, { plugins: builder.list() });
          return;
        }
        if (segments.length === 1 && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            sendJson(res, 202, { plugin: builder.start({
              name: String(body.name ?? ''),
              instructions: String(body.instructions ?? ''),
            }) });
          } catch (error) {
            sendJson(res, 400, { error: { kind: 'name', message: error?.message || 'Invalid plugin name' } });
          }
          return;
        }
        if (segments.length === 2 && req.method === 'GET') {
          const job = builder.get(second);
          if (!job) {
            sendJson(res, 404, { error: { kind: 'missing', message: 'No such plugin build' } });
            return;
          }
          sendJson(res, 200, { plugin: job });
          return;
        }
        if (segments.length === 3 && third === 'messages' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const job = builder.send(second, String(body.message ?? ''));
          if (!job) {
            sendJson(res, 404, { error: { kind: 'missing', message: 'No such plugin build' } });
            return;
          }
          sendJson(res, 202, { plugin: job });
          return;
        }
        if (segments.length === 3 && third === 'cancel' && req.method === 'POST') {
          sendJson(res, 200, { stopped: builder.cancel(second) });
          return;
        }
      }

      if (first === 'composio') {
        if (!composio) {
          sendJson(res, 503, { error: { kind: 'unconfigured', message: 'Composio is not configured for this app.' } });
          return;
        }
        if (segments.length === 2 && second === 'status' && req.method === 'GET') {
          try {
            sendJson(res, 200, { composio: await composio.status() });
          } catch (error) {
            sendJson(res, error?.status || 502, { error: publicComposioError(error), composio: {
              configured: Boolean(composio.configured),
              state: error?.kind === 'authentication' ? 'connection-error' : 'error',
              health: 'error',
              accounts: [],
              tools: [],
              capabilities: [],
            } });
          }
          return;
        }
        if (segments.length === 2 && second === 'validate' && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            sendJson(res, 200, { result: await composio.validate({
              capabilityId: body.capabilityId,
              arguments: body.arguments,
            }) });
          } catch (error) {
            sendJson(res, error?.status || 400, { error: publicComposioError(error) });
          }
          return;
        }
        if (segments.length === 3 && second === 'actions' && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            sendJson(res, 200, { result: await composio.execute({
              capabilityId: body.capabilityId || third,
              arguments: body.arguments,
              connectedAccountId: body.connectedAccountId,
            }) });
          } catch (error) {
            sendJson(res, error?.status || 400, { error: publicComposioError(error) });
          }
          return;
        }
      }

      if (first === 'live') {
        const authorization = typeof youtubeAuth?.authorizeRequest === 'function'
          ? await youtubeAuth.authorizeRequest(req)
          : null;
        if (typeof live.bindAuth === 'function') {
          live.bindAuth(authorization, youtubeAuth?.proxy);
        }

        if (segments.length === 1 && req.method === 'GET') {
          sendJson(res, 200, { live: live.status() });
          return;
        }

        if (segments.length === 2 && second === 'broadcasts' && req.method === 'GET') {
          if (rejectYoutubeWrite(res, authorization)) return;
          try {
            sendJson(res, 200, { broadcasts: await live.listBroadcasts() });
          } catch (error) {
            sendYoutubeLiveError(res, error);
          }
          return;
        }

        if (segments.length === 2 && second === 'provision' && req.method === 'POST') {
          if (rejectYoutubeWrite(res, authorization)) return;
          const body = await readJsonBody(req);
          try {
            const result = await live.provision({
              title: body.title,
              description: body.description,
              privacyStatus: body.privacyStatus,
              autoGoLive: body.autoGoLive !== false,
            });
            sendJson(res, 201, result);
          } catch (error) {
            sendYoutubeLiveError(res, error);
          }
          return;
        }

        if (segments.length === 2 && second === 'select' && req.method === 'POST') {
          if (rejectYoutubeWrite(res, authorization)) return;
          const body = await readJsonBody(req);
          try {
            const result = await live.select({ broadcastId: body.broadcastId });
            sendJson(res, 200, result);
          } catch (error) {
            sendYoutubeLiveError(res, error);
          }
          return;
        }

        if (segments.length === 2 && second === 'ingest-key' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const split = splitYoutubeIngestPaste(
            String(body.streamKey || '').trim(),
            String(body.ingestUrl || 'rtmps://a.rtmp.youtube.com/live2').trim(),
          );
          if (!split.streamKey) {
            sendJson(res, 400, {
              error: { kind: 'invalid', message: 'A YouTube stream key is required.' },
            });
            return;
          }
          try {
            const result = typeof live.start === 'function'
              ? await live.start({
                streamKey: split.streamKey,
                ingestUrl: split.ingestUrl,
                captureUrl: body.captureUrl,
              }, { authorization, proxy: youtubeAuth?.proxy, req })
              : await live.start({ streamKey: split.streamKey, ingestUrl: split.ingestUrl });
            sendJson(res, result.status === 'error' ? 502 : 202, { live: result });
          } catch (error) {
            sendJson(res, error?.status === 409 ? 409 : (error?.status || 400), {
              error: {
                kind: error?.kind || (error?.status === 409 ? 'conflict' : 'invalid'),
                message: error?.message || 'Unable to start the broadcast',
              },
              live: live.status(),
            });
          }
          return;
        }

        if (segments.length === 2 && second === 'start' && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            const result = typeof live.start === 'function'
              ? await live.start(body, { authorization, proxy: youtubeAuth?.proxy, req })
              : await live.start(body);
            // A refused or failed start is reported in the payload, not as a
            // transport error: the console renders the log either way.
            sendJson(res, result.status === 'error' ? 502 : 202, { live: result });
          } catch (error) {
            sendJson(res, error?.status === 409 ? 409 : (error?.status || 400), {
              error: {
                kind: error?.kind || (error?.status === 409 ? 'conflict' : 'invalid'),
                message: error?.message || 'Unable to start the broadcast',
              },
              live: live.status(),
            });
          }
          return;
        }
        if (segments.length === 2 && second === 'refresh' && req.method === 'POST') {
          try {
            sendJson(res, 200, { live: await live.refresh() });
          } catch (error) {
            sendJson(res, error?.status || 502, {
              error: {
                kind: error?.status === 409 ? 'conflict' : 'capture-refresh',
                message: error?.message || 'Unable to refresh the live capture',
              },
              live: live.status(),
            });
          }
          return;
        }
        if (segments.length === 2 && second === 'stop' && req.method === 'POST') {
          sendJson(res, 200, { live: await live.stop() });
          return;
        }
      }

      if (first === 'mcp' && second === 'settings') {
        if (req.method === 'GET') {
          sendJson(res, 200, mcpSettings());
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          auth.setMcpEnabled(Boolean(body.enabled));
          sendJson(res, 200, mcpSettings());
          return;
        }
      }

      if (first === 'home-video') {
        if (req.method === 'GET') {
          sendJson(res, 200, normalizeHomeVideoConfig(auth.homeVideo?.() || null));
          return true;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const saved = normalizeHomeVideoConfig(body);
          auth.setHomeVideo?.(saved);
          sendJson(res, 200, saved);
          return true;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or POST' } });
        return true;
      }
      if (first === 'youtube-trending') {
        if (second === 'refresh' && req.method === 'POST') {
          if (!youtubeTrending) { sendJson(res, 503, { error: { kind: 'unavailable', message: 'Trending service unavailable' } }); return true; }
          sendJson(res, 200, await youtubeTrending.snapshot({ force: true })); return true;
        }
        if (req.method === 'GET') { sendJson(res, 200, normalizeYoutubeTrendingConfig(auth.youtubeTrending?.() || null)); return true; }
        if (req.method === 'POST') {
          const saved = normalizeYoutubeTrendingConfig(await readJsonBody(req).catch(() => ({})));
          auth.setYoutubeTrending?.(saved); sendJson(res, 200, saved); return true;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or POST' } }); return true;
      }

      if (first === 'hermes-youtube-admin') {
        if (req.method === 'GET') {
          sendJson(res, 200, normalizeHermesYoutubeAdmin(auth.hermesYoutubeAdmin?.() || null));
          return true;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const saved = normalizeHermesYoutubeAdmin(body);
          auth.setHermesYoutubeAdmin?.(saved);
          sendJson(res, 200, saved);
          return true;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or POST' } });
        return true;
      }
      if (first === 'google-library') {
        if (segments.length === 1 && req.method === 'GET') {
          const status=googleSecret.publicStatus();
          const gemini=hermesLiveSecret.publicStatus();
          sendJson(res,200,{...status,gemini,libraries:GOOGLE_API_LIBRARY_IDS.map(id=>({id,name:GOOGLE_API_LIBRARY_NAMES[id],active:false}))});
          return;
        }
        if (segments[1] === 'verify' && req.method === 'POST') {
          const result=await verifyGoogleLibraryIntegrations({secret:googleSecret});
          googleSecret.recordVerify(result);
          googleSecret.recordIntegrationVerify('earthEngine',result.earthEngine);
          googleSecret.recordIntegrationVerify('immersive',result.immersive);
          sendJson(res,result.ok?200:(result.status||502),{...googleSecret.publicStatus(),...result});
          return;
        }
        if (segments.length === 1 && req.method === 'POST') {
          const body=await readJsonBody(req);
          try {
            if (body.apiKey) googleSecret.setKey(body.apiKey,{isDemo:Boolean(body.isDemo),label:body.label});
            if (body.earthEngine && typeof body.earthEngine === 'object') googleSecret.setEarthEngine(body.earthEngine);
            if (body.immersive && typeof body.immersive === 'object') googleSecret.setImmersive(body.immersive);
            if (Object.prototype.hasOwnProperty.call(body || {}, 'geminiApiKey')) {
              hermesLiveSecret.setKey(body.geminiApiKey);
            }
            const gemini=hermesLiveSecret.publicStatus();
            sendJson(res,200,{...googleSecret.publicStatus(),gemini,libraries:GOOGLE_API_LIBRARY_IDS.map(id=>({id,name:GOOGLE_API_LIBRARY_NAMES[id],active:false}))});
          } catch(error) { sendJson(res,error.status||400,{error:{kind:'invalid',message:error.message}}); }
          return;
        }
        sendJson(res,405,{error:{kind:'method',message:'Use GET or POST'}}); return;
      }

      if (first === 'screenshot-player-archive') {
        if (segments.length === 1 && (req.method === 'GET' || req.method === 'HEAD')) {
          const archive = readScreenshotPlayerArchive();
          sendJson(res, 200, {
            count: archive.items.length,
            items: archive.items,
          });
          return;
        }
        if (segments.length === 2 && req.method === 'DELETE') {
          const id = decodeURIComponent(second || '');
          const removed = deleteScreenshotPlayerArchiveItem(id);
          if (!removed) {
            sendJson(res, 404, { error: { kind: 'not-found', message: 'Archive slide not found' } });
            return;
          }
          const archive = readScreenshotPlayerArchive();
          sendJson(res, 200, {
            removed: removed.id,
            count: archive.items.length,
            items: archive.items,
          });
          return;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or DELETE /:id' } });
        return;
      }

      if (first === 'ccai-weather-overlays') {
        if (segments.length === 1 && (req.method === 'GET' || req.method === 'HEAD')) {
          sendJson(res, 200, getOverlayStatus(process.cwd()));
          return;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET' } });
        return;
      }

      if (first === 'ccai-weather-desk') {
        if (segments.length === 1 && (req.method === 'GET' || req.method === 'HEAD')) {
          sendJson(res, 200, ccaiWeatherDesk.getStatus());
          return;
        }
        if (segments.length === 1 && req.method === 'POST') {
          try {
            const body = await readJsonBody(req).catch(() => ({}));
            const patch = {};
            if (Object.prototype.hasOwnProperty.call(body || {}, 'youtubeVideoId')) {
              patch.youtubeVideoId = body.youtubeVideoId;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'enabled')) {
              patch.enabled = body.enabled;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'speakOnTick')) {
              patch.speakOnTick = body.speakOnTick;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'watcherV1Enabled')) {
              patch.watcherV1Enabled = body.watcherV1Enabled;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'ingestMode')) {
              patch.ingestMode = body.ingestMode;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'chunkDurationSec')) {
              patch.chunkDurationSec = body.chunkDurationSec;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'chunkOverlapSec')) {
              patch.chunkOverlapSec = body.chunkOverlapSec;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'deleteRemoteFilesImmediately')) {
              patch.deleteRemoteFilesImmediately = body.deleteRemoteFilesImmediately;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'youtubeUriFallback')) {
              patch.youtubeUriFallback = body.youtubeUriFallback;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'watcherModelId')) {
              patch.watcherModelId = body.watcherModelId;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'pixelRebrandV1Enabled')) {
              patch.pixelRebrandV1Enabled = body.pixelRebrandV1Enabled;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'uniqueSlideV1Enabled')) {
              patch.uniqueSlideV1Enabled = body.uniqueSlideV1Enabled;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'lowerThirdBannerEnabled')) {
              patch.lowerThirdBannerEnabled = body.lowerThirdBannerEnabled;
            }
            sendJson(res, 200, ccaiWeatherDesk.configure(patch));
          } catch (error) {
            sendJson(res, error.status || 400, {
              error: { kind: error.kind || 'invalid', message: error.message || 'Weather Desk configure failed' },
            });
          }
          return;
        }
        if (segments.length === 2 && second === 'tick' && req.method === 'POST') {
          try {
            await readJsonBody(req).catch(() => ({}));
            const status = await ccaiWeatherDesk.tick();
            sendJson(res, 200, status);
          } catch (error) {
            sendJson(res, error.status || 500, {
              error: { kind: error.kind || 'tick', message: error.message || 'Weather Desk tick failed' },
            });
          }
          return;
        }
        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET, POST, or POST /tick' } });
        return;
      }

      if (first === 'hermes-live-broadcast') {
        const session = hermesLiveSession;
        const publicSession = () => ({ ...session });
        if (segments.length === 1 && req.method === 'GET') {
          const g = hermesLiveGemini.getStatus();
          sendJson(res, 200, {
            ...hermesLiveSecret.publicStatus(),
            session: publicSession(),
            state: g.phase || (session.active ? 'active' : 'idle'),
            model: g.model || '',
            transcript: hermesLiveTranscript || g.transcript || '',
            lastError: hermesLiveLastError || g.lastError || '',
            gemini: g,
          });
          return;
        }
        if (segments.length === 1 && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            if (!Object.prototype.hasOwnProperty.call(body || {}, 'apiKey')) {
              const error = new Error('Provide an apiKey');
              error.status = 400;
              error.kind = 'invalid';
              throw error;
            }
            hermesLiveSecret.setKey(body.apiKey);
            sendJson(res, 200, { ...hermesLiveSecret.publicStatus(), session: publicSession() });
          } catch (error) {
            sendJson(res, error.status || 400, {
              error: { kind: error.kind || 'invalid', message: error.message || 'Invalid Gemini API key' },
            });
          }
          return;
        }
        if (segments.length === 2 && second === 'start' && req.method === 'POST') {
          try {
            await readJsonBody(req).catch(() => ({}));
            sendJson(res, 200, startHermesLiveSession());
          } catch (error) {
            sendJson(res, error.status || 500, {
              error: {
                kind: error.kind || 'start',
                message: error.message || 'Could not start Hermes Live Broadcast',
              },
            });
          }
          return;
        }
        if (segments.length === 2 && second === 'stop' && req.method === 'POST') {
          sendJson(res, 200, stopHermesLiveSession());
          return;
        }
        if (segments.length === 2 && second === 'frame' && req.method === 'POST') {
          if (!session.active) {
            sendJson(res, 400, { error: { kind: 'inactive', message: 'Hermes Live not active' } });
            return;
          }
          const body = await readJsonBody(req);
          try {
            if (body?.jpeg) hermesLiveGemini.sendJpegFrame(body.jpeg);
            if (body?.headline || body?.body || body?.place) {
              hermesLiveGemini.sendSlideNarration({
                headline: body.headline || '',
                body: body.body || '',
                place: body.place || '',
              });
            }
            sendJson(res, 200, {
              ok: true,
              transcript: hermesLiveTranscript,
              lastError: hermesLiveLastError,
              gemini: hermesLiveGemini.getStatus(),
            });
          } catch (error) {
            sendJson(res, 400, { error: { kind: 'frame', message: error.message || 'frame failed' } });
          }
          return;
        }
        if (segments.length === 2 && second === 'audio' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          const send = (event, data) => {
            try {
              res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
            } catch {}
          };
          send('status', hermesLiveGemini.getStatus());
          if (hermesLiveTranscript) send('transcript', { text: hermesLiveTranscript });
          const client = {
            readyState: 1,
            send: (buf) => {
              if (Buffer.isBuffer(buf)) send('pcm', buf.toString('base64'));
              else if (typeof buf === 'string') send('message', buf);
            },
          };
          hermesLiveGemini.addAudioClient(client);
          const iv = setInterval(() => {
            send('transcript', { text: hermesLiveTranscript, error: hermesLiveLastError });
          }, 1000);
          req.on('close', () => {
            clearInterval(iv);
            hermesLiveGemini.removeAudioClient(client);
          });
          return;
        }

        sendJson(res, 405, { error: { kind: 'method', message: 'Use GET or POST' } });
        return;
      }

      if (first === 'openrouter') {
        if (segments.length === 1 && req.method === 'GET') {
          sendJson(res, 200, openrouterSecret.publicStatus());
          return;
        }
        if (segments.length === 1 && req.method === 'POST') {
          const body = await readJsonBody(req);
          try {
            if (Object.prototype.hasOwnProperty.call(body || {}, 'apiKey')) {
              openrouterSecret.setKey(body.apiKey);
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, 'model')) {
              openrouterSecret.setModel(body.model);
            }
            if (!Object.prototype.hasOwnProperty.call(body || {}, 'apiKey')
              && !Object.prototype.hasOwnProperty.call(body || {}, 'model')) {
              const error = new Error('Provide an apiKey or model');
              error.status = 400;
              error.kind = 'invalid';
              throw error;
            }
          } catch (error) {
            sendJson(res, error.status || 400, {
              error: { kind: error.kind || 'invalid', message: error.message || 'Invalid OpenRouter settings' },
            });
            return;
          }
          sendJson(res, 200, openrouterSecret.publicStatus());
          return;
        }
        if (segments.length === 2 && second === 'test' && req.method === 'POST') {
          const apiKey = resolveOpenRouterApiKey({
            adminKey: openrouterSecret.read().apiKey,
            envKey: process.env.OPENROUTER_API_KEY,
          });
          if (!apiKey) {
            sendJson(res, 503, {
              ok: false,
              status: 503,
              present: false,
              error: 'OPENROUTER_API_KEY is not set',
            });
            return;
          }
          const result = await postOpenRouterChat({
            apiKey,
            messages: [{ role: 'user', content: 'Reply with the single word pong.' }],
            maxTokens: 8,
          });
          const err = result.payload?.error;
          const errorText = typeof err === 'string' ? err : err?.message;
          sendJson(res, 200, {
            ok: result.ok,
            status: result.status,
            model: result.ok ? (result.model || null) : null,
            error: result.ok ? null : (errorText || 'OpenRouter test failed'),
          });
          return;
        }
      }

      if (first === 'mcp' && second === 'keys') {
        if (segments.length === 2 && req.method === 'POST') {
          const body = await readJsonBody(req);
          const { token, record } = auth.createApiKey(body.label);
          // The only time the plaintext key is ever transmitted.
          sendJson(res, 201, { key: record, token });
          return;
        }
        if (segments.length === 3 && req.method === 'DELETE') {
          sendJson(res, 200, { revoked: auth.revokeApiKey(third), ...mcpSettings() });
          return;
        }
      }

      sendJson(res, 404, { error: { kind: 'route', message: 'Unknown admin route' } });
    } catch (error) {
      if (res.writableEnded) return;
      const status = error?.status || 500;
      sendJson(res, status, { error: { kind: 'server', message: error?.message || 'Admin request failed' } });
      if (status >= 500) next?.(error);
    }
  };

}
