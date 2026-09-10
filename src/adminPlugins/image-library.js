/**
 * ADMIN plugin: Image Library — Youtube Chat brand logo + Weather Overlay Templates.
 *
 * @module adminPlugins/image-library
 */

import {
  DEFAULT_BRAND_LOGO_URL,
  EVENT,
  applyBrandLogo,
  readConfig,
  writeConfig,
} from '../imageLibrary.js';

export const IMAGE_LIBRARY_PLUGIN_ID = 'image-library';
export const IMAGE_LIBRARY_PLUGIN_LABEL = 'Image Library';

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/**
 * @param {HTMLElement} container
 * @param {object} [context]
 * @returns {() => void}
 */
export function renderImageLibraryPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  if (!container || typeof doc?.createElement !== 'function') return () => {};
  const fetchImpl = context.fetchImpl || globalThis.fetch;

  const root = el(doc, 'div', 'admin-image-library');
  root.append(el(doc, 'h2', 'admin-image-library-title', IMAGE_LIBRARY_PLUGIN_LABEL));
  root.append(
    el(
      doc,
      'p',
      'admin-image-library-lead',
      'Brand images for the live HUD. The Youtube Chat brand block (#youtube-chat-brand) shows this logo above NOW TAKING REQUESTS.',
    ),
  );

  const previewWrap = el(doc, 'div', 'admin-image-library-preview');
  const previewImg = el(doc, 'img', 'admin-image-library-preview-img');
  previewImg.alt = 'Brand logo preview';
  previewWrap.append(previewImg);

  const urlField = el(doc, 'label', 'admin-field');
  urlField.append(doc.createTextNode('Logo URL (site path or https)'));
  const urlInput = el(doc, 'input', 'admin-field');
  urlInput.type = 'url';
  urlInput.id = 'admin-image-library-logo-url';
  urlInput.placeholder = DEFAULT_BRAND_LOGO_URL;
  urlInput.autocomplete = 'off';
  urlField.append(urlInput);

  const fileField = el(doc, 'label', 'admin-field');
  fileField.append(doc.createTextNode('Or upload image (stored as data URL in this browser)'));
  const fileInput = el(doc, 'input', 'admin-field');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/jpeg,image/webp,image/svg+xml,image/gif';
  fileInput.id = 'admin-image-library-file';
  fileField.append(fileInput);

  const row = el(doc, 'div', 'admin-image-library-actions');
  const saveBtn = el(doc, 'button', 'scene-btn', 'SAVE');
  saveBtn.type = 'button';
  saveBtn.id = 'admin-image-library-save';
  const resetBtn = el(doc, 'button', 'scene-btn', 'RESET DEFAULT');
  resetBtn.type = 'button';
  resetBtn.id = 'admin-image-library-reset';
  row.append(saveBtn, resetBtn);

  const message = el(doc, 'p', 'admin-image-library-message', '');
  message.hidden = true;

  // —— Weather Overlay Templates (server-backed) ——
  const overlaySection = el(doc, 'section', 'admin-image-library-overlays');
  overlaySection.style.cssText = 'margin-top:22px;padding:14px 16px;background:rgba(12,22,40,0.95);border:1px solid #2a4a6a;border-radius:10px;color:#d5e4f4;';
  overlaySection.append(el(doc, 'h3', null, 'Weather Overlay Templates'));
  const overlayLead = el(
    doc,
    'p',
    null,
    'Approved Cloud Computer AI.com bug / bumper pack used by LIVE REBRAND (Phase 1 PNG bugs) and UNIQUE slides. Served from disk (public/ccai-weather-overlays + .gev-cache/ccai-overlay-library.json) — not localStorage.',
  );
  overlayLead.style.cssText = 'font-size:12px;color:#8aa4bc;line-height:1.45;margin:6px 0 10px;';
  overlaySection.append(overlayLead);
  const overlayMeta = el(doc, 'p', 'admin-image-library-overlay-meta', 'Loading overlay catalog…');
  overlayMeta.style.cssText = 'font-size:12px;color:#9ec8ff;margin:0 0 10px;';
  const overlayGrid = el(doc, 'div', 'admin-image-library-overlay-grid');
  overlayGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;';
  const overlayReset = el(
    doc,
    'p',
    null,
    'Reset note: restore PNGs under public/ccai-weather-overlays/ and .gev-cache/ccai-overlay-library.json from *.bak-overlay-* backups. Optional replace-upload comes later.',
  );
  overlayReset.style.cssText = 'font-size:11px;color:#8aa4bc;margin:12px 0 0;line-height:1.4;';
  overlaySection.append(overlayMeta, overlayGrid, overlayReset);

  root.append(previewWrap, urlField, fileField, row, message, overlaySection);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);

  const say = (text, warn = false) => {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle('warn', Boolean(warn));
  };

  const paint = (url) => {
    const next = String(url || DEFAULT_BRAND_LOGO_URL).trim() || DEFAULT_BRAND_LOGO_URL;
    urlInput.value = next;
    previewImg.src = next;
  };

  paint(readConfig().brandLogoUrl);

  async function loadOverlays() {
    overlayGrid.replaceChildren?.();
    while (overlayGrid.firstChild) overlayGrid.removeChild(overlayGrid.firstChild);
    try {
      const res = await fetchImpl('/api/admin/ccai-weather-overlays', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });
      let payload = {};
      try { payload = await res.json(); } catch { /* empty */ }
      if (!res.ok) throw new Error(payload?.error?.message || `HTTP ${res.status}`);
      const overlays = Array.isArray(payload.overlays) ? payload.overlays : [];
      overlayMeta.textContent = `${overlays.length} templates · source=${payload.source || 'catalog'} · brand=${payload.brand || 'Cloud Computer AI.com'}`;
      for (const o of overlays) {
        const card = el(doc, 'div', 'admin-image-library-overlay-card');
        card.style.cssText = 'background:rgba(8,14,28,0.9);border:1px solid #2a3d55;border-radius:8px;padding:8px;';
        const img = el(doc, 'img');
        img.src = o.path;
        img.alt = o.id || o.role || 'overlay';
        img.style.cssText = 'width:100%;height:72px;object-fit:contain;background:#0a1628;border-radius:4px;';
        const idEl = el(doc, 'div', null, o.id || o.role || '—');
        idEl.style.cssText = 'font-size:11px;font-weight:700;color:#e8eef7;margin-top:6px;word-break:break-all;';
        const pathEl = el(doc, 'div', null, o.path || '');
        pathEl.style.cssText = 'font-size:10px;color:#8aa4bc;word-break:break-all;';
        const sizeEl = el(doc, 'div', null, (o.width && o.height) ? `${o.width}×${o.height}` : 'size n/a');
        sizeEl.style.cssText = 'font-size:10px;color:#9fd0a8;margin-top:2px;';
        card.append(img, idEl, pathEl, sizeEl);
        overlayGrid.append(card);
      }
      if (!overlays.length) {
        overlayMeta.textContent = 'No overlay templates found on disk yet.';
      }
    } catch (err) {
      overlayMeta.textContent = `Could not load overlay catalog: ${err?.message || err}`;
    }
  }

  const onFile = () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 2_500_000) {
      say('Image too large (max ~2.5 MB for localStorage).', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        say('Could not read that image.', true);
        return;
      }
      paint(dataUrl);
      say('Upload loaded into preview — click SAVE to apply.');
    };
    reader.onerror = () => say('Upload failed.', true);
    reader.readAsDataURL(file);
  };

  const onSave = () => {
    const url = String(urlInput.value || '').trim() || DEFAULT_BRAND_LOGO_URL;
    const saved = writeConfig({ brandLogoUrl: url });
    applyBrandLogo(doc, saved);
    paint(saved.brandLogoUrl);
    say('Saved — live Youtube Chat brand logo updated.');
  };

  const onReset = () => {
    const saved = writeConfig({ brandLogoUrl: DEFAULT_BRAND_LOGO_URL });
    applyBrandLogo(doc, saved);
    paint(saved.brandLogoUrl);
    fileInput.value = '';
    say('Reset to default Cloud Computer AI.com logo.');
  };

  fileInput.addEventListener('change', onFile);
  saveBtn.addEventListener('click', onSave);
  resetBtn.addEventListener('click', onReset);
  void loadOverlays();

  return () => {
    fileInput.removeEventListener('change', onFile);
    saveBtn.removeEventListener('click', onSave);
    resetBtn.removeEventListener('click', onReset);
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

const imageLibraryPlugin = {
  id: IMAGE_LIBRARY_PLUGIN_ID,
  label: IMAGE_LIBRARY_PLUGIN_LABEL,
  description: 'Youtube Chat brand logo + Cloud Computer AI Weather Overlay Templates (server catalog)',
  render: renderImageLibraryPane,
};

export default imageLibraryPlugin;
export { EVENT };
