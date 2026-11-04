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
 * Auto-arms full channel on homepage load.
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

  const win = options.windowRef || doc.defaultView || globalThis;
  const fetchImpl = options.fetchImpl || win.fetch?.bind?.(win) || globalThis.fetch;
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
  let autoArmAttempted = false;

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
    const mode = String(value.ingestMode || (on ? 'hybrid' : 'captions'));
    const err = value.lastError || value.watcherLastError || value?.hermesLive?.error?.message || '';
    if (statusEl) {
      statusEl.textContent = on ? 'ON' : 'OFF';
      statusEl.dataset.state = on ? 'active' : 'idle';
      statusEl.classList.toggle('warn', Boolean(err));
    }
    tip(on
      ? `ON · weather channel live · video+captions · speech ${speaking ? 'ON' : 'arming'}${err ? ` · ${err}` : ''}`
      : `OFF · press START for Cloud Computer AI.com weather channel (watch + speak)`);
    // When live: RUNNING (not a grey dead START); STOP stays prominent.
    startBtn.textContent = on ? 'RUNNING' : 'START';
    startBtn.setAttribute('aria-label', on
      ? `${LABEL} Running`
      : `${LABEL} Start weather channel`);
    startBtn.disabled = busy || on;
    stopBtn.disabled = busy || !on;
    startBtn.setAttribute('aria-pressed', on ? 'false' : 'true');
    stopBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    startBtn.classList.toggle('is-running', on);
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
    await runBusy(async () => {
      tip('Starting weather channel (watch + speak)…');
      if (statusEl) statusEl.textContent = '…';
      const value = await api(fetchImpl, '/ccai-watcher/start', {
        method: 'POST',
        body: {},
      });
      paint(value);
      armHomeAudio();
      // Brief poll so Hermes Live shows active / PCM path warms.
      for (let i = 0; i < 5; i += 1) {
        await new Promise((r) => setTimeout(r, 900));
        try {
          await hermesController.getStatus();
        } catch { /* ignore */ }
        try { await refresh(); } catch { break; }
      }
    });
  }

  async function onStop() {
    await runBusy(async () => {
      tip('Stopping weather channel…');
      if (statusEl) statusEl.textContent = '…';
      disarmHomeAudio();
      paint(await api(fetchImpl, '/ccai-watcher/stop', {
        method: 'POST',
        body: {},
      }));
    });
  }

  /** Fresh home load: auto-start full weather channel (Watcher + Hermes speech). */
  async function maybeAutoArm() {
    if (!autoArm || autoArmAttempted) return;
    autoArmAttempted = true;
    try {
      const status = await api(fetchImpl, '/ccai-watcher');
      const on = Boolean(status.watcherV1Enabled);
      const speaking = Boolean(status.speakOnTick);
      paint(status);
      if (on && speaking) {
        armHomeAudio();
        return;
      }
      tip('Auto-starting weather channel…');
      if (statusEl) statusEl.textContent = '…';
      await runBusy(async () => {
        const value = await api(fetchImpl, '/ccai-watcher/start', {
          method: 'POST',
          body: {},
        });
        paint(value);
        armHomeAudio();
      });
    } catch {
      /* runBusy/refresh paint errors */
    }
  }

  startBtn.addEventListener('click', () => { void onStart(); });
  stopBtn.addEventListener('click', () => { void onStop(); });

  void maybeAutoArm();
  pollTimer = win.setInterval?.(() => { void refresh(); }, STATUS_POLL_MS) || 0;

  return {
    stop() {
      if (pollTimer) win.clearInterval?.(pollTimer);
      pollTimer = 0;
    },
    refresh,
  };
}

export default { initLeftWatcherControl };
