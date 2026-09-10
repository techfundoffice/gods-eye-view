/**
 * Client controller for Hermes Live Broadcast.
 * Arms the server Gemini Live session; PCM plays via hermesLiveHomePlayer SSE.
 */

const DEFAULT_STATUS = {
  present: false,
  source: 'missing',
  maskedKey: '',
  updatedAt: '',
  active: false,
  state: 'idle',
  model: '',
  transcript: '',
  lastError: '',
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

  function mergeStatus(payload = {}) {
    const session = payload?.session || {};
    const gemini = payload?.gemini || {};
    const active = Boolean(session.active ?? payload?.active);
    const state = payload?.state
      || gemini?.phase
      || (active ? 'live' : 'idle');
    status = {
      ...DEFAULT_STATUS,
      ...payload,
      active,
      state,
      model: payload?.model || gemini?.model || '',
      transcript: payload?.transcript || gemini?.transcript || '',
      lastError: payload?.lastError || gemini?.lastError || '',
      session,
      gemini,
    };
    return { ...status };
  }

  async function getStatus() {
    return mergeStatus(await api.status());
  }

  async function start() {
    clearTimers();
    const current = await getStatus();
    if (!current.present) {
      const error = new Error('Gemini API key required before starting Hermes Live Broadcast');
      error.kind = 'missing-key';
      throw error;
    }
    return mergeStatus(await api.start());
  }

  async function stop() {
    clearTimers();
    try {
      return mergeStatus(await api.stop());
    } catch (error) {
      status = { ...status, active: false, state: 'stopped' };
      throw error;
    }
  }

  return { start, stop, getStatus };
}
