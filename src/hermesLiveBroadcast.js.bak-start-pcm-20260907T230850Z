/**
 * Chunk 1 client controller for Hermes Live Broadcast.
 *
 * This deliberately arms a server-side session only. Gemini WebSocket,
 * capture, JPEG, and PCM work belongs to later chunks.
 */

const DEFAULT_STATUS = {
  present: false,
  source: 'missing',
  maskedKey: '',
  updatedAt: '',
  active: false,
  state: 'idle',
};

function apiFromFetch(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Hermes Live Broadcast requires fetch');
  async function request(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') {
      headers['X-GEV-Admin'] = '1';
      if (body !== undefined) headers['Content-Type'] = 'application/json';
    }
    const response = await fetchImpl(`/api/admin${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `Hermes Live Broadcast request failed (HTTP ${response.status})`);
      error.status = response.status;
      error.kind = payload?.error?.kind || 'request';
      throw error;
    }
    return payload;
  }
  return {
    status: () => request('/hermes-live-broadcast'),
    saveKey: (apiKey) => request('/hermes-live-broadcast', { method: 'POST', body: { apiKey } }),
    start: () => request('/hermes-live-broadcast/start', { method: 'POST', body: {} }),
    stop: () => request('/hermes-live-broadcast/stop', { method: 'POST', body: {} }),
  };
}

/**
 * @param {object} [options]
 * @param {object} [options.client] Admin API facade.
 * @param {typeof fetch} [options.fetchImpl] Fetch used when client is omitted.
 * @returns {{start: Function, stop: Function, getStatus: Function}}
 */
export function createHermesLiveBroadcastController({ client, fetchImpl } = {}) {
  const api = client || apiFromFetch(fetchImpl);
  let timer = null;
  let status = { ...DEFAULT_STATUS };

  function clearTimers() {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  async function getStatus() {
    const payload = await api.status();
    const session = payload?.session || {};
    status = {
      ...DEFAULT_STATUS,
      ...payload,
      active: Boolean(session.active ?? payload?.active),
      state: session.active ? 'armed (chunk1 — capture/WS next)' : (payload?.state || 'idle'),
      session,
    };
    return { ...status };
  }

  async function start() {
    clearTimers();
    const current = await getStatus();
    if (!current.present) {
      const error = new Error('Gemini API key required before starting Hermes Live Broadcast');
      error.kind = 'missing-key';
      throw error;
    }
    const payload = await api.start();
    const session = payload?.session || {};
    status = {
      ...current,
      ...payload,
      active: true,
      state: 'armed (chunk1 — capture/WS next)',
      session: { ...session, active: true },
    };
    return { ...status };
  }

  async function stop() {
    clearTimers();
    try {
      const payload = await api.stop();
      const session = payload?.session || {};
      status = {
        ...status,
        ...payload,
        active: false,
        state: 'stopped',
        session: { ...session, active: false },
      };
    } catch (error) {
      status = { ...status, active: false, state: 'stopped' };
      throw error;
    }
    return { ...status };
  }

  return { start, stop, getStatus };
}
