/**
 * ADMIN plugin: Hermes Live Broadcast Chunk 1.
 *
 * This pane only stores the Gemini key and arms/stops the server session.
 * WebSocket, capture, JPEG, and PCM transport are explicitly deferred.
 */

import { createAdminClient } from '../adminConsole.js';
import { createHermesLiveBroadcastController } from '../hermesLiveBroadcast.js';

export const HERMES_LIVE_BROADCAST_PLUGIN_ID = 'hermes-live-broadcast';
export const HERMES_LIVE_BROADCAST_PLUGIN_LABEL = 'Hermes Live Broadcast';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function renderHermesLiveBroadcastPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  if (!container || typeof doc?.createElement !== 'function') return () => {};

  const client = context.client || createAdminClient({ fetchImpl: context.fetchImpl });
  const controller = context.controller || createHermesLiveBroadcastController({ client });
  const root = el(doc, 'div', 'admin-hermes-live-broadcast');
  const title = el(doc, 'h2', 'admin-hermes-live-broadcast-title', HERMES_LIVE_BROADCAST_PLUGIN_LABEL);
  const note = el(doc, 'p', 'admin-hermes-live-broadcast-note', 'LIVE · Screenshot Player frames + slide text → Gemini Live → 24 kHz audio on the home page. Ticker shows spoken transcript.');
  const status = el(doc, 'p', 'admin-hermes-live-broadcast-status', 'Loading…');
  status.id = 'admin-hermes-live-broadcast-status';
  status.setAttribute('role', 'status');
  const actions = el(doc, 'div', 'admin-hermes-live-broadcast-actions');
  const start = el(doc, 'button', 'scene-btn', 'START');
  const stop = el(doc, 'button', 'scene-btn scene-btn-danger', 'STOP');
  start.type = 'button';
  stop.type = 'button';
  start.id = 'admin-hermes-live-broadcast-start';
  stop.id = 'admin-hermes-live-broadcast-stop';
  actions.append(start, stop);

  const form = el(doc, 'form', 'admin-hermes-live-broadcast-form');
  const label = el(doc, 'label', 'admin-hermes-live-broadcast-label', 'Gemini API key');
  label.setAttribute('for', 'admin-hermes-live-broadcast-key');
  const input = el(doc, 'input', 'admin-hermes-live-broadcast-key');
  input.id = 'admin-hermes-live-broadcast-key';
  input.type = 'password';
  input.autocomplete = 'off';
  input.placeholder = 'AIza… (stored server-side)';
  const save = el(doc, 'button', 'scene-btn', 'SAVE KEY');
  save.type = 'submit';
  form.append(label, input, save);
  const message = el(doc, 'p', 'admin-hermes-live-broadcast-message', '');
  message.hidden = true;

  function paint(value = {}) {
    const active = Boolean(value.active || value.session?.active);
    const armed = value.state === 'armed (chunk1 — capture/WS next)' || active;
    status.textContent = active
      ? 'ARMED · chunk 1 — capture/WS next'
      : value.state === 'stopped' ? 'STOPPED'
        : value.present ? `READY · ${value.maskedKey || 'key present'}` : 'KEY REQUIRED';
    status.dataset.state = active ? 'active' : (value.present ? 'ready' : 'missing');
    status.classList.toggle('warn', !value.present && !active);
    start.disabled = !value.present || active;
    stop.disabled = !active;
    if (typeof globalThis !== 'undefined') globalThis.__gevHermesLiveBroadcast = controller;
    return armed;
  }

  async function refresh() {
    paint(await controller.getStatus());
  }

  async function onSave(event) {
    event.preventDefault();
    message.hidden = true;
    try {
      const value = await client.saveHermesLiveBroadcastKey(String(input.value || ''));
      input.value = '';
      paint(value);
      message.hidden = false;
      message.textContent = value.present ? 'Gemini key saved securely.' : 'Gemini key cleared.';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not save the Gemini key.';
    }
  }

  async function onStart() {
    message.hidden = true;
    try {
      paint(await controller.start());
      message.hidden = false;
      message.textContent = 'Live connecting. Open the home page — you should hear Hermes and see transcript on the ticker.';
      try { globalThis.__gevHermesLiveHome?.start?.(); } catch {}
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not start Hermes Live Broadcast.';
      void refresh().catch(() => {});
    }
  }

  async function onStop() {
    message.hidden = true;
    try {
      paint(await controller.stop());
      message.hidden = false;
      message.textContent = 'Hermes Live Broadcast stopped.';
      try { globalThis.__gevHermesLiveHome?.stop?.(); } catch {}
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not stop Hermes Live Broadcast.';
    }
  }

  form.addEventListener('submit', onSave);
  start.addEventListener('click', onStart);
  stop.addEventListener('click', onStop);
  root.append(title, note, status, actions, form, message);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);
  void refresh().catch((error) => {
    message.hidden = false;
    message.textContent = error?.message || 'Could not load Hermes Live Broadcast status.';
  });

  return () => {
    form.removeEventListener?.('submit', onSave);
    start.removeEventListener?.('click', onStart);
    stop.removeEventListener?.('click', onStop);
    if (globalThis.__gevHermesLiveBroadcast === controller) delete globalThis.__gevHermesLiveBroadcast;
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

export default {
  id: HERMES_LIVE_BROADCAST_PLUGIN_ID,
  label: HERMES_LIVE_BROADCAST_PLUGIN_LABEL,
  description: 'Arm or stop the Hermes Live Broadcast session and securely store its Gemini API key.',
  render: renderHermesLiveBroadcastPane,
};
