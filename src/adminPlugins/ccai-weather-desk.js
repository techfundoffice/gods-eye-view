/**
 * ADMIN plugin: CCAI Weather Desk
 * Poll YouTube weather live captions → Gemini desk JSON → Screenshot Player
 * (raw YT frame + CCAI synthesized desk slide).
 */

import { createAdminClient, ADMIN_REQUEST_HEADER } from '../adminConsole.js';

export const CCAI_WEATHER_DESK_PLUGIN_ID = 'ccai-weather-desk';
export const CCAI_WEATHER_DESK_PLUGIN_LABEL = 'CCAI Weather Desk';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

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
  try { payload = await response.json(); } catch { /* empty */ }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || 'CCAI Weather Desk request failed');
    error.kind = payload?.error?.kind || 'request';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

export function renderCcaiWeatherDeskPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  if (!container || typeof doc?.createElement !== 'function') return () => {};
  const fetchImpl = context.fetchImpl || globalThis.fetch;

  const root = el(doc, 'div', 'admin-ccai-weather-desk');
  const title = el(doc, 'h2', 'admin-ccai-weather-desk-title', CCAI_WEATHER_DESK_PLUGIN_LABEL);
  const note = el(
    doc,
    'p',
    'admin-ccai-weather-desk-note',
    'Ingest FOX Weather (or any YouTube live) captions → CCAI desk JSON → Screenshot Player (YT frame + desk slide) → Hermes Live speak (24 kHz PCM + ticker). Wire needs Gemini Live credits.',
  );
  const status = el(doc, 'p', 'admin-ccai-weather-desk-status', 'Loading…');
  status.id = 'admin-ccai-weather-desk-status';
  status.setAttribute('role', 'status');

  const form = el(doc, 'form', 'admin-ccai-weather-desk-form');
  const label = el(doc, 'label', 'admin-ccai-weather-desk-label', 'YouTube video id / URL');
  label.setAttribute('for', 'admin-ccai-weather-desk-video');
  const input = el(doc, 'input', 'admin-ccai-weather-desk-video');
  input.id = 'admin-ccai-weather-desk-video';
  input.type = 'text';
  input.autocomplete = 'off';
  input.placeholder = 'wt6SIE7BXS8 or https://youtube.com/watch?v=…';
  const save = el(doc, 'button', 'scene-btn', 'SAVE SOURCE');
  save.type = 'submit';
  form.append(label, input, save);

  const speakRow = el(doc, 'label', 'admin-ccai-weather-desk-speak-row');
  const speakToggle = el(doc, 'input', 'admin-ccai-weather-desk-speak');
  speakToggle.id = 'admin-ccai-weather-desk-speak';
  speakToggle.type = 'checkbox';
  speakToggle.checked = true;
  const speakText = el(doc, 'span', null, ' Speak desk on tick (Hermes Live audio + ticker)');
  speakRow.append(speakToggle, speakText);
  speakRow.setAttribute('for', 'admin-ccai-weather-desk-speak');

  const hearNote = el(
    doc,
    'p',
    'admin-ccai-weather-desk-hear',
    'To hear Hermes: (1) set Gemini key in Hermes Live Broadcast, (2) ensure Live is STARTED (or leave homepage auto-on), (3) unlock audio on the home Screenshot Player chip, (4) START Weather Desk / TICK NOW. If lastHermesError mentions 429/quota, top up prepaid credits.',
  );

  const actions = el(doc, 'div', 'admin-ccai-weather-desk-actions');
  const start = el(doc, 'button', 'scene-btn', 'START');
  const stop = el(doc, 'button', 'scene-btn scene-btn-danger', 'STOP');
  const tick = el(doc, 'button', 'scene-btn', 'TICK NOW');
  start.type = 'button';
  stop.type = 'button';
  tick.type = 'button';
  start.id = 'admin-ccai-weather-desk-start';
  stop.id = 'admin-ccai-weather-desk-stop';
  tick.id = 'admin-ccai-weather-desk-tick';
  actions.append(start, stop, tick);

  const details = el(doc, 'pre', 'admin-ccai-weather-desk-details', '');
  details.id = 'admin-ccai-weather-desk-details';
  const message = el(doc, 'p', 'admin-ccai-weather-desk-message', '');
  message.hidden = true;

  function paint(value = {}) {
    const enabled = Boolean(value.enabled);
    const headline = value.lastDesk?.headline || '—';
    const tickAt = value.lastTickAt || 'never';
    const err = value.lastError || '';
    const hErr = value.lastHermesError || '';
    const hermesBit = value.lastHermesAt
      ? ` · hermes: ${value.hermesQueued ? 'QUEUED' : (hErr ? 'ERR' : 'OK')} @ ${value.lastHermesAt}`
      : '';
    status.textContent = enabled
      ? `RUNNING · ${value.youtubeVideoId || '?'} · last: ${headline} · tick: ${tickAt}${hermesBit}${err ? ` · ERR: ${err}` : ''}${hErr ? ` · HERMES: ${hErr}` : ''}`
      : `STOPPED · ${value.youtubeVideoId || '?'} · last: ${headline} · tick: ${tickAt}${hermesBit}${err ? ` · ERR: ${err}` : ''}${hErr ? ` · HERMES: ${hErr}` : ''}`;
    status.dataset.state = enabled ? 'active' : 'idle';
    status.classList.toggle('warn', Boolean(err || hErr));
    start.disabled = enabled;
    stop.disabled = !enabled;
    if (value.youtubeVideoId && !input.value) input.value = value.youtubeVideoId;
    if (Object.prototype.hasOwnProperty.call(value, 'speakOnTick')) {
      speakToggle.checked = value.speakOnTick !== false;
    }
    details.textContent = JSON.stringify({
      enabled: value.enabled,
      youtubeVideoId: value.youtubeVideoId,
      speakOnTick: value.speakOnTick !== false,
      lastTickAt: value.lastTickAt,
      lastError: value.lastError,
      lastHermesAt: value.lastHermesAt,
      lastHermesError: value.lastHermesError,
      hermesQueued: value.hermesQueued,
      lastDesk: value.lastDesk,
      lastFrameItem: value.lastFrameItem,
      lastDeskItem: value.lastDeskItem,
      geminiKeyPresent: value.geminiKeyPresent,
    }, null, 2);
    return enabled;
  }

  async function refresh() {
    paint(await api(fetchImpl, '/ccai-weather-desk'));
  }

  async function onSave(event) {
    event.preventDefault();
    message.hidden = true;
    try {
      const value = await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: {
          youtubeVideoId: String(input.value || '').trim(),
          speakOnTick: Boolean(speakToggle.checked),
        },
      });
      paint(value);
      message.hidden = false;
      message.textContent = `Source set to ${value.youtubeVideoId}`;
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not save source.';
    }
  }

  async function onStart() {
    message.hidden = true;
    try {
      const body = { enabled: true, speakOnTick: Boolean(speakToggle.checked) };
      const vid = String(input.value || '').trim();
      if (vid) body.youtubeVideoId = vid;
      const value = await api(fetchImpl, '/ccai-weather-desk', { method: 'POST', body });
      paint(value);
      message.hidden = false;
      message.textContent = 'Weather Desk started — polling captions + capturing frames.';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not start Weather Desk.';
    }
  }

  async function onStop() {
    message.hidden = true;
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', { method: 'POST', body: { enabled: false } }));
      message.hidden = false;
      message.textContent = 'Weather Desk stopped.';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not stop Weather Desk.';
    }
  }

  async function onTick() {
    message.hidden = true;
    try {
      message.hidden = false;
      message.textContent = 'Tick running (captions + frame grab)…';
      const value = await api(fetchImpl, '/ccai-weather-desk/tick', { method: 'POST', body: {} });
      paint(value);
      const hermesMsg = value.lastHermesError
        ? ` · hermes ERR: ${value.lastHermesError}`
        : (value.lastHermesAt ? ` · hermes ${value.hermesQueued ? 'queued' : 'sent'} @ ${value.lastHermesAt}` : '');
      message.textContent = value.lastError
        ? `Tick finished with errors: ${value.lastError}${hermesMsg}`
        : `Tick OK · frame=${value.lastFrameItem?.id || '—'} · desk=${value.lastDeskItem?.id || '—'}${hermesMsg}`;
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Tick failed.';
    }
  }

  async function onSpeakToggle() {
    message.hidden = true;
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: { speakOnTick: Boolean(speakToggle.checked) },
      }));
      message.hidden = false;
      message.textContent = speakToggle.checked
        ? 'Speak desk on tick: ON — fresh desk JSON will feed Hermes Live.'
        : 'Speak desk on tick: OFF';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not update speak toggle.';
    }
  }

  form.addEventListener('submit', onSave);
  start.addEventListener('click', onStart);
  stop.addEventListener('click', onStop);
  tick.addEventListener('click', onTick);
  speakToggle.addEventListener('change', onSpeakToggle);
  root.append(title, note, status, form, speakRow, hearNote, actions, details, message);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);
  void refresh().catch((error) => {
    message.hidden = false;
    message.textContent = error?.message || 'Could not load Weather Desk status.';
  });

  return () => {
    form.removeEventListener?.('submit', onSave);
    start.removeEventListener?.('click', onStart);
    stop.removeEventListener?.('click', onStop);
    tick.removeEventListener?.('click', onTick);
    speakToggle.removeEventListener?.('change', onSpeakToggle);
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

export default {
  id: CCAI_WEATHER_DESK_PLUGIN_ID,
  label: CCAI_WEATHER_DESK_PLUGIN_LABEL,
  description: 'Ingest YouTube weather live captions into CCAI desk slides and YT frames for Screenshot Player.',
  render: renderCcaiWeatherDeskPane,
};
