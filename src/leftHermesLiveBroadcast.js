/**
 * Home left-rail Hermes Youtube Caption Reader.
 * Clones ADMIN → Hermes Live Broadcast onto the homepage left-yt chrome strip.
 * Same endpoints: /api/admin/hermes-live-broadcast[/start|/stop]
 * Optional row: Watcher START owns the weather channel (watch+speak).
 * This Caption Reader START is only needed if Watcher is off and you want speech alone.
 * STOP mutes Hermes Live PCM and (server-side) speakOnTick so captions stop talking.
 *
 * @module leftHermesLiveBroadcast
 */

import { ADMIN_REQUEST_HEADER } from './adminConsole.js';
import { createHermesLiveBroadcastController } from './hermesLiveBroadcast.js';
import { createHermesLiveHomePlayer } from './hermesLiveHomePlayer.js';

const STATUS_POLL_MS = 2000;
const LABEL = 'Hermes Youtube Caption Reader';

/**
 * Best-effort mute of weather-desk speakOnTick via public watcher stop flags
 * without requiring admin session. Prefer dedicated mute when present.
 * @param {typeof fetch} fetchImpl
 */
async function muteSpeakOnTick(fetchImpl) {
  try {
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [ADMIN_REQUEST_HEADER]: '1',
    };
    // Public hermes-live /stop now also clears speakOnTick server-side.
    // Extra: if watcher is off we only need speech mute — hermes stop handles it.
    await fetchImpl('/api/admin/hermes-live-broadcast/stop', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: '{}',
    });
  } catch {
    /* ignore */
  }
}

/**
 * @param {Document} [doc]
 * @param {{ fetchImpl?: typeof fetch, windowRef?: Window }} [options]
 * @returns {{ stop: () => void, refresh: () => Promise<void> } | null}
 */
export function initLeftHermesLiveBroadcast(doc = globalThis.document, options = {}) {
  const root = doc.getElementById('left-hermes-live-row');
  if (!root) return null;

  if (root.dataset.gevHermesLiveWired === '1') {
    return root.__gevHermesLiveApi || null;
  }
  root.dataset.gevHermesLiveWired = '1';

  const win = options.windowRef || doc.defaultView || globalThis;
  const fetchImpl = options.fetchImpl || win.fetch?.bind?.(win) || globalThis.fetch;
  const statusEl = doc.getElementById('left-hermes-live-status');
  const startBtn = doc.getElementById('left-hermes-live-start');
  const stopBtn = doc.getElementById('left-hermes-live-stop');
  const labelEl = doc.getElementById('left-hermes-live-label');
  if (!startBtn || !stopBtn) return null;

  if (labelEl) labelEl.textContent = LABEL;

  const controller = createHermesLiveBroadcastController({ fetchImpl });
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
  let lastActive = false;
  let stopEpoch = 0;

  function tip(text) {
    const t = String(text || '');
    if (statusEl) statusEl.title = t;
    startBtn.title = t ? `${LABEL} · ${t}` : `${LABEL} · START`;
    stopBtn.title = t ? `${LABEL} · ${t}` : `${LABEL} · STOP`;
    root.title = t ? `${LABEL} · ${t}` : LABEL;
  }

  function paint(value = {}) {
    const active = Boolean(value.active || value.session?.active);
    const present = Boolean(value.present);
    const model = String(value.model || value.gemini?.model || '').replace(/^models\//, '');
    const phase = value.state || value.gemini?.phase || (active ? 'live' : 'idle');
    const err = value.lastError || value.gemini?.lastError || '';
    let short = 'IDLE';
    if (!present) short = 'KEY?';
    else if (err && active) short = 'ERR';
    else if (active) short = 'LIVE';
    else if (value.state === 'stopped') short = 'STOP';
    else if (present) short = 'RDY';
    if (statusEl) {
      statusEl.textContent = short;
      statusEl.dataset.state = active ? 'active' : (present ? 'ready' : 'missing');
      statusEl.classList.toggle('warn', Boolean(err) || (!present && !active));
    }
    const detail = !present
      ? 'Gemini key required (ADMIN)'
      : (err
        ? `${phase}${model ? ` · ${model}` : ''} · ${err}`
        : (active
          ? `LIVE · ${phase}${model ? ` · ${model}` : ''}`
          : (value.state === 'stopped' ? 'STOPPED' : `READY${value.maskedKey ? ` · ${value.maskedKey}` : ''}`)));
    tip(detail);
    startBtn.disabled = busy || !present || active;
    stopBtn.disabled = busy || !active;
    startBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    stopBtn.setAttribute('aria-pressed', 'false');
    startBtn.classList.toggle('is-running', active);
    startBtn.classList.toggle('is-idle-ready', !active && present && !busy);
    stopBtn.classList.toggle('is-stop-armed', active && !busy);
    startBtn.textContent = active ? 'RUNNING' : 'START';
    root.dataset.state = active ? 'active' : (present ? 'ready' : 'missing');
    root.classList.toggle('is-live', active);
    lastActive = active;
    try { win.__gevHermesLiveBroadcast = controller; } catch { /* ignore */ }
    return active;
  }

  async function refresh() {
    try {
      paint(await controller.getStatus());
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
        statusEl.textContent = 'ERR';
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
      tip('Starting…');
      if (statusEl) statusEl.textContent = '…';
      const value = await controller.start();
      if (epoch !== stopEpoch) {
        try { homePlayer.stop(); } catch { /* ignore */ }
        paint(await controller.stop());
        return;
      }
      paint(value);
      try { homePlayer.start(); } catch { /* ignore */ }
      try { homePlayer.unlockAudio?.(); } catch { /* ignore */ }
      for (let i = 0; i < 6; i += 1) {
        if (epoch !== stopEpoch) return;
        await new Promise((r) => setTimeout(r, 1200));
        if (epoch !== stopEpoch) return;
        try { paint(await controller.getStatus()); } catch { break; }
        if (lastActive) break;
      }
    });
  }

  async function onStop() {
    stopEpoch += 1;
    const epoch = stopEpoch;
    // Optimistic: clear lit START immediately.
    try { homePlayer.stop(); } catch { /* ignore */ }
    paint({
      present: true,
      active: false,
      session: { active: false },
      state: 'stopped',
    });
    await runBusy(async () => {
      tip('Stopping…');
      if (statusEl) statusEl.textContent = '…';
      const value = await controller.stop();
      if (epoch !== stopEpoch) return;
      paint(value);
      // Ensure speakOnTick muted even if controller.stop already hit the route.
      try { await muteSpeakOnTick(fetchImpl); } catch { /* ignore */ }
    });
  }

  startBtn.addEventListener('click', () => { void onStart(); });
  stopBtn.addEventListener('click', () => { void onStop(); });

  void refresh();
  pollTimer = win.setInterval?.(() => { void refresh(); }, STATUS_POLL_MS) || 0;

  const apiHandle = {
    stop() {
      if (pollTimer) win.clearInterval?.(pollTimer);
      pollTimer = 0;
    },
    refresh,
  };
  try { root.__gevHermesLiveApi = apiHandle; } catch { /* ignore */ }
  return apiHandle;
}

export default { initLeftHermesLiveBroadcast };
