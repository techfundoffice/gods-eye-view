/**
 * ADMIN plugin for the persistent screenshot slideshow + slide archive.
 *
 * @module adminPlugins/screenshot-player
 */

import { SCREENSHOT_PLAYER_UPDATED_EVENT } from '../screenshotPlayer.js';
import { ADMIN_REQUEST_HEADER } from '../adminConsole.js';

export const SCREENSHOT_PLAYER_PLUGIN_ID = 'screenshot-player';
export const SCREENSHOT_PLAYER_PLUGIN_LABEL = 'Screenshot Player';
export const SCREENSHOT_PLAYER_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

async function archiveApi(fetchImpl, path = '', { method = 'GET' } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET' && method !== 'HEAD') headers[ADMIN_REQUEST_HEADER] = '1';
  const response = await fetchImpl(`/api/admin/screenshot-player-archive${path}`, {
    method,
    headers,
    credentials: 'same-origin',
  });
  let payload = {};
  try { payload = await response.json(); } catch { /* empty */ }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || 'Slide archive request failed');
    error.kind = payload?.error?.kind || 'request';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

export function renderScreenshotPlayerPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  const client = context.client || null;
  const fetchImpl = context.fetchImpl || globalThis.fetch;
  if (!container || typeof doc?.createElement !== 'function') return () => {};

  const root = el(doc, 'div', 'admin-screenshot-player');
  root.append(el(
    doc,
    'p',
    'admin-live-summary',
    'Upload one 1920×1080 PNG or JPEG at a time. New images append to the looping home-page slideshow. Live deck keeps the last 20; every slide is copied into ADMIN Slide Archive before trim.',
  ));

  const form = el(doc, 'form', 'admin-screenshot-player-form');
  const file = el(doc, 'input', 'admin-field');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg';
  file.required = true;
  const title = el(doc, 'input', 'admin-field');
  title.type = 'text';
  title.maxLength = 120;
  title.placeholder = 'Optional title (filename is used by default)';
  const upload = el(doc, 'button', 'scene-btn', 'UPLOAD');
  upload.type = 'submit';
  form.append(file, title, upload);

  const settings = el(doc, 'div', 'admin-screenshot-player-settings');
  const secondsLabel = el(doc, 'label', 'admin-home-video-label', 'SECONDS PER IMAGE');
  const seconds = el(doc, 'input', 'admin-field');
  seconds.type = 'number';
  seconds.min = '2';
  seconds.max = '120';
  seconds.step = '1';
  seconds.value = '8';
  const save = el(doc, 'button', 'scene-btn', 'SAVE TIMING');
  save.type = 'button';
  settings.append(secondsLabel, seconds, save);

  const message = el(doc, 'p', 'admin-home-video-message');
  message.hidden = true;
  const list = el(doc, 'div', 'admin-screenshot-player-list');

  const archiveHeading = el(doc, 'h3', 'admin-screenshot-player-archive-title', 'Slide Archive');
  const archiveNote = el(
    doc,
    'p',
    'admin-live-summary',
    'Permanent ADMIN copies of every on-air slide (weather-desk + uploads). Not auto-deleted when the live window trims past 20.',
  );
  const archiveStatus = el(doc, 'p', 'admin-screenshot-player-archive-status', 'Archive: loading…');
  archiveStatus.id = 'admin-screenshot-player-archive-status';
  const archiveList = el(doc, 'div', 'admin-screenshot-player-archive-list');
  archiveList.id = 'admin-screenshot-player-archive-list';

  root.append(form, settings, message, list, archiveHeading, archiveNote, archiveStatus, archiveList);

  const say = (text, warn = false) => {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle('warn', Boolean(warn));
  };

  const notifyPlayer = () => {
    const EventClass = doc.defaultView?.CustomEvent || globalThis.CustomEvent;
    if (typeof EventClass === 'function') {
      doc.dispatchEvent(new EventClass(SCREENSHOT_PLAYER_UPDATED_EVENT));
    }
  };

  const render = (state = {}) => {
    seconds.value = String(state.secondsPerImage || 8);
    list.replaceChildren(...(state.playlist || []).map((item, index) => {
      const row = el(doc, 'div', 'admin-screenshot-player-item');
      const image = el(doc, 'img', 'admin-screenshot-player-thumb');
      image.src = item.url;
      image.alt = item.title;
      const copy = el(doc, 'div', 'admin-screenshot-player-copy');
      copy.append(el(doc, 'strong', '', `${index + 1}. ${item.title}`));
      copy.append(el(doc, 'small', '', item.uploadedAt || ''));
      const remove = el(doc, 'button', 'scene-btn', 'DELETE');
      remove.type = 'button';
      remove.dataset.screenshotId = item.id;
      row.append(image, copy, remove);
      return row;
    }));
  };

  const renderArchive = (payload = {}) => {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const count = payload.count ?? items.length;
    archiveStatus.textContent = `Archive: ${count} slide${count === 1 ? '' : 's'} (newest first)`;
    archiveList.replaceChildren(...items.map((item) => {
      const row = el(doc, 'div', 'admin-screenshot-player-item admin-screenshot-player-archive-item');
      const image = el(doc, 'img', 'admin-screenshot-player-thumb');
      image.src = item.url;
      image.alt = item.title || 'Archived slide';
      const copy = el(doc, 'div', 'admin-screenshot-player-copy');
      copy.append(el(doc, 'strong', '', item.title || item.id));
      copy.append(el(doc, 'small', '', `uploaded: ${item.uploadedAt || '—'}`));
      copy.append(el(doc, 'small', '', `archived: ${item.archivedAt || '—'}`));
      copy.append(el(doc, 'small', '', `source: ${item.source || '—'}`));
      if (item.captionFingerprint) {
        copy.append(el(doc, 'small', '', `captionFingerprint: ${item.captionFingerprint}`));
      }
      const open = el(doc, 'a', 'scene-btn', 'OPEN');
      open.href = item.url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const remove = el(doc, 'button', 'scene-btn', 'DELETE ARCHIVE');
      remove.type = 'button';
      remove.dataset.archiveId = item.id;
      row.append(image, copy, open, remove);
      return row;
    }));
  };

  const refreshArchive = async () => {
    try {
      if (client?.screenshotPlayerArchive) {
        renderArchive(await client.screenshotPlayerArchive());
      } else {
        renderArchive(await archiveApi(fetchImpl));
      }
    } catch (error) {
      archiveStatus.textContent = error?.message || 'Could not load slide archive';
      archiveStatus.classList.add('warn');
    }
  };

  const refresh = async () => {
    if (!client?.screenshotPlayer) return say('ADMIN screenshot service is unavailable', true);
    try {
      render(await client.screenshotPlayer());
    } catch (error) {
      say(error?.message || 'Could not load screenshots', true);
    }
    await refreshArchive();
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    const selected = file.files?.[0];
    if (!selected) return say('Choose one PNG or JPEG image.', true);
    if (!['image/png', 'image/jpeg'].includes(selected.type)) {
      return say('Only PNG or JPEG images are accepted.', true);
    }
    if (selected.size > SCREENSHOT_PLAYER_MAX_UPLOAD_BYTES) {
      return say('Image exceeds the 10 MB limit.', true);
    }
    upload.disabled = true;
    try {
      const state = await client.uploadScreenshot(selected, title.value);
      render(state);
      file.value = '';
      title.value = '';
      say(`Uploaded · ${state?.item?.title || selected.name}`);
      notifyPlayer();
      await refreshArchive();
    } catch (error) {
      say(error?.message || 'Upload failed', true);
    } finally {
      upload.disabled = false;
    }
  };

  const onSave = async () => {
    save.disabled = true;
    try {
      render(await client.saveScreenshotPlayer(Number(seconds.value)));
      say('Slideshow timing saved.');
      notifyPlayer();
    } catch (error) {
      say(error?.message || 'Could not save timing', true);
    } finally {
      save.disabled = false;
    }
  };

  const onListClick = async (event) => {
    const button = event.target.closest?.('[data-screenshot-id]');
    if (!button) return;
    button.disabled = true;
    try {
      render(await client.deleteScreenshot(button.dataset.screenshotId));
      say('Screenshot deleted (archived first when possible).');
      notifyPlayer();
      await refreshArchive();
    } catch (error) {
      button.disabled = false;
      say(error?.message || 'Delete failed', true);
    }
  };

  const onArchiveClick = async (event) => {
    const button = event.target.closest?.('[data-archive-id]');
    if (!button) return;
    button.disabled = true;
    try {
      const id = button.dataset.archiveId;
      const payload = client?.deleteScreenshotPlayerArchive
        ? await client.deleteScreenshotPlayerArchive(id)
        : await archiveApi(fetchImpl, `/${encodeURIComponent(id)}`, { method: 'DELETE' });
      renderArchive(payload);
      say('Archive slide deleted.');
    } catch (error) {
      button.disabled = false;
      say(error?.message || 'Archive delete failed', true);
    }
  };

  form.addEventListener('submit', onSubmit);
  save.addEventListener('click', onSave);
  list.addEventListener('click', onListClick);
  archiveList.addEventListener('click', onArchiveClick);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);
  void refresh();

  return () => {
    form.removeEventListener('submit', onSubmit);
    save.removeEventListener('click', onSave);
    list.removeEventListener('click', onListClick);
    archiveList.removeEventListener('click', onArchiveClick);
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

export default {
  id: SCREENSHOT_PLAYER_PLUGIN_ID,
  label: SCREENSHOT_PLAYER_PLUGIN_LABEL,
  description: 'Upload and manage the persistent home-page screenshot slideshow + ADMIN slide archive',
  render: renderScreenshotPlayerPane,
};
