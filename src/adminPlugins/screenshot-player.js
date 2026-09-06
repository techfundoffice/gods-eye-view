/**
 * ADMIN plugin for the persistent screenshot slideshow.
 *
 * @module adminPlugins/screenshot-player
 */

import { SCREENSHOT_PLAYER_UPDATED_EVENT } from '../screenshotPlayer.js';

export const SCREENSHOT_PLAYER_PLUGIN_ID = 'screenshot-player';
export const SCREENSHOT_PLAYER_PLUGIN_LABEL = 'Screenshot Player';
export const SCREENSHOT_PLAYER_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function renderScreenshotPlayerPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  const client = context.client || null;
  if (!container || typeof doc?.createElement !== 'function') return () => {};

  const root = el(doc, 'div', 'admin-screenshot-player');
  root.append(el(
    doc,
    'p',
    'admin-live-summary',
    'Upload one 1920×1080 PNG or JPEG at a time. New images append to the looping home-page slideshow.',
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
  root.append(form, settings, message, list);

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

  const refresh = async () => {
    if (!client?.screenshotPlayer) return say('ADMIN screenshot service is unavailable', true);
    try {
      render(await client.screenshotPlayer());
    } catch (error) {
      say(error?.message || 'Could not load screenshots', true);
    }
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
      say('Screenshot deleted.');
      notifyPlayer();
    } catch (error) {
      button.disabled = false;
      say(error?.message || 'Delete failed', true);
    }
  };

  form.addEventListener('submit', onSubmit);
  save.addEventListener('click', onSave);
  list.addEventListener('click', onListClick);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);
  void refresh();

  return () => {
    form.removeEventListener('submit', onSubmit);
    save.removeEventListener('click', onSave);
    list.removeEventListener('click', onListClick);
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

export default {
  id: SCREENSHOT_PLAYER_PLUGIN_ID,
  label: SCREENSHOT_PLAYER_PLUGIN_LABEL,
  description: 'Upload and manage the persistent home-page screenshot slideshow',
  render: renderScreenshotPlayerPane,
};