/**
 * Home left-rail CCAI Weather Desk controls.
 * Operator Start/Stop + Speak-on-tick + status, wired to
 * `/api/admin/ccai-weather-desk` with the same admin cookie + X-GEV-Admin
 * header pattern used by ADMIN → CCAI Weather Desk.
 *
 * @module leftCcaiWeatherDesk
 */

import { ADMIN_REQUEST_HEADER } from './adminConsole.js';

const STATUS_POLL_MS = 8000;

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
    const error = new Error(payload?.error?.message || 'CCAI Weather Desk request failed');
    error.kind = payload?.error?.kind || 'request';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

/**
 * @param {object} value
 * @returns {string}
 */
function formatStatus(value = {}) {
  const enabled = Boolean(value.enabled);
  const tickAt = value.lastTickAt || 'never';
  const err = value.lastError || '';
  const hErr = value.lastHermesError || '';
  const headline = value.lastDesk?.headline || '—';
  const hermesBit = value.lastHermesAt
    ? ` · hermes: ${value.hermesQueued ? 'QUEUED' : (hErr ? 'ERR' : 'OK')} @ ${value.lastHermesAt}`
    : '';
  const base = enabled
    ? `RUNNING · ${value.youtubeVideoId || '?'} · last: ${headline} · tick: ${tickAt}`
    : `STOPPED · ${value.youtubeVideoId || '?'} · last: ${headline} · tick: ${tickAt}`;
  return `${base}${hermesBit}${err ? ` · ERR: ${err}` : ''}${hErr ? ` · HERMES: ${hErr}` : ''}`;
}

/**
 * @param {Document} [doc]
 * @param {{ fetchImpl?: typeof fetch }} [options]
 * @returns {{ stop: () => void } | null}
 */
export function initLeftCcaiWeatherDesk(doc = globalThis.document, options = {}) {
  const root = doc.getElementById('ccai-weather-desk-panel');
  if (!root) return null;

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const statusEl = doc.getElementById('left-ccai-wx-status');
  const messageEl = doc.getElementById('left-ccai-wx-message');
  const startBtn = doc.getElementById('left-ccai-wx-start');
  const stopBtn = doc.getElementById('left-ccai-wx-stop');
  const tickBtn = doc.getElementById('left-ccai-wx-tick');
  const speakToggle = doc.getElementById('left-ccai-wx-speak');
  const authHint = doc.getElementById('left-ccai-wx-auth');

  if (!statusEl || !startBtn || !stopBtn || !speakToggle) return null;

  let pollTimer = 0;
  let busy = false;

  function setMessage(text, { warn = false } = {}) {
    if (!messageEl) return;
    if (!text) {
      messageEl.hidden = true;
      messageEl.textContent = '';
      messageEl.classList.remove('warn');
      return;
    }
    messageEl.hidden = false;
    messageEl.textContent = text;
    messageEl.classList.toggle('warn', Boolean(warn));
  }

  function paint(value = {}) {
    const enabled = Boolean(value.enabled);
    statusEl.textContent = formatStatus(value);
    statusEl.dataset.state = enabled ? 'active' : 'idle';
    statusEl.classList.toggle('warn', Boolean(value.lastError || value.lastHermesError));
    startBtn.disabled = busy || enabled;
    stopBtn.disabled = busy || !enabled;
    if (tickBtn) tickBtn.disabled = busy;
    if (Object.prototype.hasOwnProperty.call(value, 'speakOnTick')) {
      speakToggle.checked = value.speakOnTick !== false;
    }
    if (authHint) authHint.hidden = true;
    root.dataset.auth = 'ok';
    return enabled;
  }

  function paintAuthRequired(error) {
    statusEl.textContent = 'Admin sign-in required';
    statusEl.dataset.state = 'auth';
    statusEl.classList.add('warn');
    startBtn.disabled = true;
    stopBtn.disabled = true;
    if (tickBtn) tickBtn.disabled = true;
    if (authHint) authHint.hidden = false;
    root.dataset.auth = 'required';
    setMessage(error?.message || 'Open ADMIN to sign in, then return here.', { warn: true });
  }

  async function refresh() {
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk'));
      if (messageEl?.dataset.sticky !== '1') setMessage('');
    } catch (error) {
      if (error?.status === 401 || error?.kind === 'auth') {
        paintAuthRequired(error);
        return;
      }
      statusEl.textContent = error?.message || 'Could not load Weather Desk status.';
      statusEl.classList.add('warn');
      setMessage(error?.message || 'Status refresh failed.', { warn: true });
    }
  }

  async function withBusy(fn) {
    if (busy) return;
    busy = true;
    startBtn.disabled = true;
    stopBtn.disabled = true;
    if (tickBtn) tickBtn.disabled = true;
    try {
      await fn();
    } finally {
      busy = false;
      // refresh paints correct enablement
      await refresh();
    }
  }

  async function onStart() {
    setMessage('');
    await withBusy(async () => {
      try {
        paint(await api(fetchImpl, '/ccai-weather-desk', {
          method: 'POST',
          body: { enabled: true, speakOnTick: Boolean(speakToggle.checked) },
        }));
        setMessage('Weather Desk started.');
      } catch (error) {
        if (error?.status === 401 || error?.kind === 'auth') {
          paintAuthRequired(error);
          return;
        }
        setMessage(error?.message || 'Could not start Weather Desk.', { warn: true });
      }
    });
  }

  async function onStop() {
    setMessage('');
    await withBusy(async () => {
      try {
        paint(await api(fetchImpl, '/ccai-weather-desk', {
          method: 'POST',
          body: { enabled: false },
        }));
        setMessage('Weather Desk stopped.');
      } catch (error) {
        if (error?.status === 401 || error?.kind === 'auth') {
          paintAuthRequired(error);
          return;
        }
        setMessage(error?.message || 'Could not stop Weather Desk.', { warn: true });
      }
    });
  }

  async function onTick() {
    setMessage('Tick running…');
    await withBusy(async () => {
      try {
        const value = await api(fetchImpl, '/ccai-weather-desk/tick', { method: 'POST', body: {} });
        paint(value);
        const hermesMsg = value.lastHermesError
          ? ` · hermes ERR: ${value.lastHermesError}`
          : (value.lastHermesAt ? ` · hermes ${value.hermesQueued ? 'queued' : 'sent'}` : '');
        setMessage(
          value.lastError
            ? `Tick finished with errors: ${value.lastError}${hermesMsg}`
            : `Tick OK${hermesMsg}`,
          { warn: Boolean(value.lastError || value.lastHermesError) },
        );
      } catch (error) {
        if (error?.status === 401 || error?.kind === 'auth') {
          paintAuthRequired(error);
          return;
        }
        setMessage(error?.message || 'Tick failed.', { warn: true });
      }
    });
  }

  async function onSpeakToggle() {
    setMessage('');
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: { speakOnTick: Boolean(speakToggle.checked) },
      }));
      setMessage(speakToggle.checked ? 'Speak-on-tick: ON' : 'Speak-on-tick: OFF');
    } catch (error) {
      if (error?.status === 401 || error?.kind === 'auth') {
        paintAuthRequired(error);
        return;
      }
      setMessage(error?.message || 'Could not update speak toggle.', { warn: true });
      // revert checkbox on failure by refresh
      await refresh();
    }
  }

  startBtn.addEventListener('click', () => { void onStart(); });
  stopBtn.addEventListener('click', () => { void onStop(); });
  tickBtn?.addEventListener('click', () => { void onTick(); });
  speakToggle.addEventListener('change', () => { void onSpeakToggle(); });

  void refresh();
  pollTimer = globalThis.setInterval?.(() => { void refresh(); }, STATUS_POLL_MS) || 0;

  return {
    stop() {
      if (pollTimer) globalThis.clearInterval?.(pollTimer);
      pollTimer = 0;
    },
    refresh,
  };
}

export default { initLeftCcaiWeatherDesk };
