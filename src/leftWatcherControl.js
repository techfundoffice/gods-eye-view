/**
 * Home left-rail Cloud Computer AI.com weather channel (master switch).
 * START = Watcher hybrid + speakOnTick + Hermes Live speech + home PCM.
 * STOP  = disarm Watcher + mute speak + stop Hermes Live + stop home PCM.
 * Caption Reader row may remain, but this control owns the weather channel.
 *
 * Public home routes (CSRF header only):
 *   GET  /api/admin/ccai-watcher[/status]
 *   POST /api/admin/ccai-watcher/start
 *   POST /api/admin/ccai-watcher/stop
 *
 * Does NOT auto-start on homepage load — OFF stays OFF across reload.
 * If already running server-side, only arms home PCM so audio can play.
 *
 * @module leftWatcherControl
 */

import { ADMIN_REQUEST_HEADER } from './adminConsole.js';
import { createHermesLiveBroadcastController } from './hermesLiveBroadcast.js';
import { createHermesLiveHomePlayer } from './hermesLiveHomePlayer.js';

const STATUS_POLL_MS = 4000;
const LABEL = 'Gemini Video + Captions Watcher';

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} path
 * @param {{ method?: string, body?: object }} [opts]
 */
async function api(fetchImpl, path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers[ADMIN_REQUEST_HEADER] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
  }
  const response = await fetchImpl(`/api/admin${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    /* empty */
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || 'Watcher request failed');
    error.kind = payload?.error?.kind || 'request';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

/**
 * @param {Document} [doc]
 * @param {{ fetchImpl?: typeof fetch, windowRef?: Window, autoArm?: boolean }} [options]
 * @returns {{ stop: () => void, refresh: () => Promise<void> } | null}
 */
export function initLeftWatcherControl(doc = globalThis.document, options = {}) {
  const root = doc.getElementById('left-watcher-row');
  if (!root) return null;

  // Singleton: avoid double handlers / racing auto-arm from fallback+success paths.
  if (root.dataset.gevWatcherWired === '1') {
    return root.__gevWatcherApi || null;
  }
  root.dataset.gevWatcherWired = '1';

  const win = options.windowRef || doc.defaultView || globalThis;
  const fetchImpl = options.fetchImpl || win.fetch?.bind?.(win) || globalThis.fetch;
  // Default OFF on reload. autoArm only means "resume PCM if server already ON".
  const autoArm = options.autoArm !== false;
  const statusEl = doc.getElementById('left-watcher-status');
  const startBtn = doc.getElementById('left-watcher-start');
  const stopBtn = doc.getElementById('left-watcher-stop');
  const labelEl = doc.getElementById('left-watcher-label');
  if (!startBtn || !stopBtn) return null;

  if (labelEl) labelEl.textContent = LABEL;

  const hermesController = createHermesLiveBroadcastController({ fetchImpl });
  let homePlayer = win.__gevHermesLiveHome;
  if (!homePlayer || typeof homePlayer.start !== 'function') {
    homePlayer = createHermesLiveHomePlayer({
      windowRef: win,
      documentRef: doc,
      fetchImpl,
    });
    try { win.__gevHermesLiveHome = homePlayer; } catch { /* ignore */ }
  }

  let pollTimer = 0;
  let busy = false;
  let hydrateAttempted = false;
  /** Bumped on every STOP so in-flight START / hydrate cannot re-light chrome. */
  let stopEpoch = 0;

  function tip(text) {
    const t = String(text || '');
    if (statusEl) statusEl.title = t;
    startBtn.title = t ? `${LABEL} · ${t}` : `${LABEL} · START weather channel`;
    stopBtn.title = t ? `${LABEL} · ${t}` : `${LABEL} · STOP weather channel`;
    root.title = t ? `${LABEL} · ${t}` : LABEL;
  }

  function armHomeAudio() {
    try { homePlayer.start(); } catch { /* ignore */ }
    try { homePlayer.unlockAudio?.(); } catch { /* ignore */ }
  }

  function disarmHomeAudio() {
    try { homePlayer.stop(); } catch { /* ignore */ }
  }

  function paint(value = {}) {
    const on = Boolean(value.watcherV1Enabled);
    const speaking = Boolean(value.speakOnTick);
    const err = value.lastError || value.watcherLastError || value?.hermesLive?.error?.message || '';
    if (statusEl) {
      statusEl.textContent = on ? 'ON' : 'OFF';
      statusEl.dataset.state = on ? 'active' : 'idle';
      statusEl.classList.toggle('warn', Boolean(err));
    }
    tip(on
      ? `ON · weather channel live · video+captions · speech ${speaking ? 'ON' : 'arming'}${err ? ` · ${err}` : ''}`
      : `OFF · press START for Cloud Computer AI.com weather channel (watch + speak)`);
    // When live: RUNNING; STOP stays prominent. When off: clear lit chrome.
    startBtn.textContent = on ? 'RUNNING' : 'START';
    startBtn.setAttribute('aria-label', on
      ? `${LABEL} Running`
      : `${LABEL} Start weather channel`);
    startBtn.disabled = busy || on;
    stopBtn.disabled = busy || !on;
    // aria-pressed tracks live channel (START pressed while running).
    startBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    stopBtn.setAttribute('aria-pressed', 'false');
    startBtn.classList.toggle('is-running', on);
    startBtn.classList.toggle('is-idle-ready', !on && !busy);
    stopBtn.classList.toggle('is-stop-armed', on && !busy);
    root.dataset.state = on ? 'active' : 'idle';
    root.classList.toggle('is-live', on);
    return on;
  }

  async function refresh() {
    try {
      return paint(await api(fetchImpl, '/ccai-watcher'));
    } catch (error) {
      const msg = error?.message || 'Status failed';
      if (statusEl) {
        statusEl.textContent = error?.status === 401 ? 'AUTH' : 'ERR';
        statusEl.dataset.state = 'error';
        statusEl.classList.add('warn');
      }
      tip(msg);
      if (error?.status === 401 || error?.kind === 'auth') {
        startBtn.disabled = true;
        stopBtn.disabled = true;
      }
      return false;
    }
  }

  async function runBusy(fn) {
    if (busy) return;
    busy = true;
    startBtn.disabled = true;
    stopBtn.disabled = true;
    let errTip = '';
    try {
      await fn();
    } catch (error) {
      errTip = error?.message || 'Request failed';
      tip(errTip);
      if (statusEl) {
        statusEl.textContent = error?.status === 401 ? 'AUTH' : 'ERR';
        statusEl.classList.add('warn');
      }
    } finally {
      busy = false;
      try {
        await refresh();
      } catch { /* ignore */ }
      if (errTip) tip(errTip);
    }
  }

  async function onStart() {
    const epoch = stopEpoch;
    await runBusy(async () => {
      if (epoch !== stopEpoch) return;
      tip('Starting weather channel (watch + speak)…');
      if (statusEl) statusEl.textContent = '…';
      const value = await api(fetchImpl, '/ccai-watcher/start', {
        method: 'POST',
        body: {},
      });
      if (epoch !== stopEpoch) {
        // User hit STOP while start was in flight — re-assert stop.
        disarmHomeAudio();
        paint(await api(fetchImpl, '/ccai-watcher/stop', { method: 'POST', body: {} }));
        return;
      }
      paint(value);
      armHomeAudio();
      for (let i = 0; i < 5; i += 1) {
        if (epoch !== stopEpoch) return;
        await new Promise((r) => setTimeout(r, 900));
        if (epoch !== stopEpoch) return;
        try {
          await hermesController.getStatus();
        } catch { /* ignore */ }
        try { await refresh(); } catch { break; }
      }
    });
  }

  async function onStop() {
    stopEpoch += 1;
    const epoch = stopEpoch;
    // Optimistic UI: clear lit START immediately so STOP never "lies".
    disarmHomeAudio();
    paint({
      watcherV1Enabled: false,
      speakOnTick: false,
      ingestMode: 'hybrid',
    });
    await runBusy(async () => {
      tip('Stopping weather channel…');
      if (statusEl) statusEl.textContent = '…';
      const value = await api(fetchImpl, '/ccai-watcher/stop', {
        method: 'POST',
        body: {},
      });
      if (epoch !== stopEpoch) return;
      paint(value);
      try {
        win.document?.getElementById('left-hermes-live-row')?.classList?.remove('is-live');
      } catch { /* ignore */ }
    });
  }

  /**
   * Fresh home load: mirror server state only.
   * NEVER call /start here — OFF must stay OFF across reload (user STOP persists).
   * If server is already ON, arm home PCM so speech can play.
   */
  async function maybeHydrate() {
    if (!autoArm || hydrateAttempted) return;
    hydrateAttempted = true;
    const epoch = stopEpoch;
    try {
      const status = await api(fetchImpl, '/ccai-watcher');
      if (epoch !== stopEpoch) return;
      const on = Boolean(status.watcherV1Enabled);
      paint(status);
      if (on) armHomeAudio();
    } catch {
      /* refresh paints errors */
    }
  }

  startBtn.addEventListener('click', () => { void onStart(); });
  stopBtn.addEventListener('click', () => { void onStop(); });

  void maybeHydrate();
  pollTimer = win.setInterval?.(() => { void refresh(); }, STATUS_POLL_MS) || 0;

  const apiHandle = {
    stop() {
      if (pollTimer) win.clearInterval?.(pollTimer);
      pollTimer = 0;
    },
    refresh,
  };
  try { root.__gevWatcherApi = apiHandle; } catch { /* ignore */ }
  return apiHandle;
}

export default { initLeftWatcherControl };
