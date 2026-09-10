/**
 * Home left-rail Hermes Live Broadcast Start/Stop.
 * Clones ADMIN → Hermes Live Broadcast onto the homepage left-yt chrome strip.
 * Same endpoints: /api/admin/hermes-live-broadcast[/start|/stop]
 * Does NOT enable CCAI Weather Desk ticks — Hermes air chain only.
 *
 * @module leftHermesLiveBroadcast
 */

import { createHermesLiveBroadcastController } from './hermesLiveBroadcast.js';
import { createHermesLiveHomePlayer } from './hermesLiveHomePlayer.js';

const STATUS_POLL_MS = 2000;
const LABEL = 'Hermes Live Broadcast Start Stop';

/**
 * @param {Document} [doc]
 * @param {{ fetchImpl?: typeof fetch, windowRef?: Window }} [options]
 * @returns {{ stop: () => void, refresh: () => Promise<void> } | null}
 */
export function initLeftHermesLiveBroadcast(doc = globalThis.document, options = {}) {
  const root = doc.getElementById('left-hermes-live-row');
  if (!root) return null;

  const win = options.windowRef || doc.defaultView || globalThis;
  const fetchImpl = options.fetchImpl || win.fetch?.bind?.(win) || globalThis.fetch;
  const statusEl = doc.getElementById('left-hermes-live-status');
  const startBtn = doc.getElementById('left-hermes-live-start');
  const stopBtn = doc.getElementById('left-hermes-live-stop');
  const labelEl = doc.getElementById('left-hermes-live-label');
  if (!statusEl || !startBtn || !stopBtn) return null;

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

  function tip(text) {
    const t = String(text || '');
    statusEl.title = t;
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
    statusEl.textContent = short;
    statusEl.dataset.state = active ? 'active' : (present ? 'ready' : 'missing');
    statusEl.classList.toggle('warn', Boolean(err) || (!present && !active));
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
    startBtn.setAttribute('aria-pressed', active ? 'false' : 'true');
    stopBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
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
      statusEl.textContent = error?.status === 401 ? 'AUTH' : 'ERR';
      statusEl.dataset.state = 'error';
      statusEl.classList.add('warn');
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
    try {
      await fn();
    } finally {
      busy = false;
      await refresh();
    }
  }

  async function onStart() {
    await runBusy(async () => {
      tip('Starting…');
      statusEl.textContent = '…';
      try {
        const value = await controller.start();
        paint(value);
        try { homePlayer.start(); } catch { /* ignore */ }
        try { homePlayer.unlockAudio?.(); } catch { /* ignore */ }
        for (let i = 0; i < 6; i += 1) {
          await new Promise((r) => setTimeout(r, 1200));
          try { paint(await controller.getStatus()); } catch { break; }
          if (lastActive) break;
        }
      } catch (error) {
        tip(error?.message || 'Could not start Hermes Live Broadcast');
        statusEl.textContent = 'ERR';
        statusEl.classList.add('warn');
      }
    });
  }

  async function onStop() {
    await runBusy(async () => {
      tip('Stopping…');
      statusEl.textContent = '…';
      try {
        try { homePlayer.stop(); } catch { /* ignore */ }
        paint(await controller.stop());
      } catch (error) {
        tip(error?.message || 'Could not stop Hermes Live Broadcast');
        statusEl.textContent = 'ERR';
        statusEl.classList.add('warn');
      }
    });
  }

  startBtn.addEventListener('click', () => { void onStart(); });
  stopBtn.addEventListener('click', () => { void onStop(); });

  void refresh();
  pollTimer = win.setInterval?.(() => { void refresh(); }, STATUS_POLL_MS) || 0;

  return {
    stop() {
      if (pollTimer) win.clearInterval?.(pollTimer);
      pollTimer = 0;
    },
    refresh,
  };
}

export default { initLeftHermesLiveBroadcast };
