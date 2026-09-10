/**
 * ADMIN plugin: Cloud Computer AI Weather Channel
 * Live YouTube ingest (captions + stills) → Weather Desk tick → branded air
 * on Screenshot Player (CURRENT-ONLY) + Hermes speak once per tick.
 * History stays in ADMIN Slide Archive.
 */

import { createAdminClient, ADMIN_REQUEST_HEADER } from '../adminConsole.js';

export const CCAI_WEATHER_DESK_PLUGIN_ID = 'ccai-weather-desk';
export const CCAI_WEATHER_DESK_PLUGIN_LABEL = 'Cloud Computer AI Weather Channel';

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
    const error = new Error(payload?.error?.message || 'Weather Channel request failed');
    error.kind = payload?.error?.kind || 'request';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function navButton(doc, pluginId, label) {
  const btn = el(doc, 'button', 'scene-btn admin-ccai-weather-desk-nav', label);
  btn.type = 'button';
  btn.dataset.adminView = pluginId;
  return btn;
}

export function renderCcaiWeatherDeskPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  if (!container || typeof doc?.createElement !== 'function') return () => {};
  const fetchImpl = context.fetchImpl || globalThis.fetch;

  const root = el(doc, 'div', 'admin-ccai-weather-desk');
  const title = el(doc, 'h2', 'admin-ccai-weather-desk-title', CCAI_WEATHER_DESK_PLUGIN_LABEL);

  const explainer = el(doc, 'section', 'admin-ccai-weather-desk-explainer');
  explainer.setAttribute('aria-label', 'How the Weather Channel works');
  explainer.style.cssText = 'background:rgba(12,22,40,0.95);border:1px solid #2a4a6a;border-radius:10px;padding:14px 16px;margin:0 0 14px;color:#d5e4f4;';
  const explainerTitle = el(doc, 'h3', null, 'How this channel works');
  explainerTitle.style.cssText = 'margin:0 0 8px;font-size:15px;color:#8ec8ff;';
  const explainerList = el(doc, 'ol', 'admin-ccai-weather-desk-pipeline');
  explainerList.style.cssText = 'margin:0;padding-left:1.25rem;line-height:1.55;font-size:13px;';
  const steps = [
    'Live YouTube source — ingest only (captions + still frames). Source audio/video is not what goes on air.',
    'Weather Desk tick — brand the beat as Cloud Computer AI and put the current-only slide on Screenshot Player.',
    'Hermes speaks a Cloud Computer AI.com script once per tick (not FOX audio, not a 20-slide loop).',
    'ADMIN Slide Archive keeps history; on-air shows the newest beat only.',
  ];
  for (const text of steps) {
    const li = el(doc, 'li', null, text);
    explainerList.append(li);
  }
  const brandReminder = el(
    doc,
    'p',
    'admin-ccai-weather-desk-brand',
    'Spoken brand on air: always Cloud Computer AI.com (say “cloud computer A I dot com”).',
  );
  brandReminder.style.cssText = 'margin:10px 0 0;font-size:13px;color:#9fd0a8;font-weight:600;';
  explainer.append(explainerTitle, explainerList, brandReminder);

  const onAirMode = el(doc, 'p', 'admin-ccai-weather-desk-onair', 'On-air mode: CURRENT-ONLY');
  onAirMode.id = 'admin-ccai-weather-desk-onair';
  onAirMode.style.cssText = 'margin:0 0 10px;padding:8px 12px;border-radius:8px;background:rgba(20,60,40,0.55);border:1px solid #2e6b4a;color:#b8f0c8;font-size:13px;font-weight:600;';
  onAirMode.setAttribute('role', 'status');

  const status = el(doc, 'p', 'admin-ccai-weather-desk-status', 'Loading…');
  status.id = 'admin-ccai-weather-desk-status';
  status.setAttribute('role', 'status');

  const form = el(doc, 'form', 'admin-ccai-weather-desk-form');
  const label = el(doc, 'label', 'admin-ccai-weather-desk-label', 'Live source YouTube URL / video id');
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
  const speakText = el(doc, 'span', null, ' Speak on tick (Hermes reads Cloud Computer AI.com script once per tick)');
  speakRow.append(speakToggle, speakText);
  speakRow.setAttribute('for', 'admin-ccai-weather-desk-speak');

  const uniqueRow = el(doc, 'label', 'admin-ccai-weather-desk-unique-row');
  uniqueRow.style.cssText = 'display:flex;align-items:flex-start;gap:8px;margin:10px 0 6px;font-size:13px;color:#d5e4f4;';
  const uniqueToggle = el(doc, 'input', 'admin-ccai-weather-desk-unique');
  uniqueToggle.id = 'admin-ccai-weather-desk-unique';
  uniqueToggle.type = 'checkbox';
  uniqueToggle.checked = false;
  const uniqueText = el(
    doc,
    'span',
    null,
    ' Phase 2 UNIQUE AI slide (default OFF). After LIVE REBRAND, optionally append Cloud Computer AI Weather · UNIQUE · {headline}. Skips when desk unchanged; failures keep LIVE REBRAND on air.',
  );
  uniqueRow.append(uniqueToggle, uniqueText);
  uniqueRow.setAttribute('for', 'admin-ccai-weather-desk-unique');

  const lowerThirdRow = el(doc, 'label', 'admin-ccai-weather-desk-lower-third-row');
  lowerThirdRow.style.cssText = 'display:flex;align-items:flex-start;gap:8px;margin:10px 0 6px;font-size:13px;color:#d5e4f4;';
  const lowerThirdToggle = el(doc, 'input', 'admin-ccai-weather-desk-lower-third');
  lowerThirdToggle.id = 'admin-ccai-weather-desk-lower-third';
  lowerThirdToggle.type = 'checkbox';
  lowerThirdToggle.checked = false;
  const lowerThirdText = el(
    doc,
    'span',
    null,
    ' Weather Desk Lower Third Banner (default OFF). When ON, shows #broadcast-lower-third on the homepage under the globe; when OFF, hides it (DOM kept) and clears screenshot-player lift.',
  );
  lowerThirdRow.append(lowerThirdToggle, lowerThirdText);
  lowerThirdRow.setAttribute('for', 'admin-ccai-weather-desk-lower-third');

  const hearNote = el(
    doc,
    'p',
    'admin-ccai-weather-desk-hear',
    'To hear Hermes: (1) set Gemini key in Hermes Live Broadcast, (2) ensure Live is STARTED (or leave homepage auto-on), (3) unlock audio on the home Screenshot Player chip, (4) START Weather Channel / TICK NOW. If lastHermesError mentions 429/quota, top up prepaid credits.',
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

  const shortcuts = el(doc, 'div', 'admin-ccai-weather-desk-shortcuts');
  shortcuts.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 12px;';
  const shortcutsLabel = el(doc, 'span', null, 'Open:');
  shortcutsLabel.style.cssText = 'align-self:center;font-size:12px;color:#8aa4bc;margin-right:4px;';
  const shotBtn = navButton(doc, 'screenshot-player', 'Screenshot Player');
  const archiveBtn = navButton(doc, 'screenshot-player', 'Slide Archive');
  archiveBtn.title = 'Opens Screenshot Player — scroll to Slide Archive';
  const hermesBtn = navButton(doc, 'hermes-live-broadcast', 'Hermes Live Broadcast');
  const archiveHint = el(
    doc,
    'span',
    'admin-ccai-weather-desk-archive-hint',
    'Slide Archive is a section inside Screenshot Player (history); on-air stays CURRENT-ONLY.',
  );
  archiveHint.style.cssText = 'flex-basis:100%;font-size:12px;color:#8aa4bc;';
  shortcuts.append(shortcutsLabel, shotBtn, archiveBtn, hermesBtn, archiveHint);


  const watcherSection = el(doc, 'section', 'admin-ccai-weather-desk-watcher');
  watcherSection.setAttribute('aria-label', 'Segment-as-video Watcher');
  watcherSection.style.cssText = 'background:rgba(18,28,48,0.95);border:1px solid #3a5a7a;border-radius:10px;padding:14px 16px;margin:12px 0;color:#d5e4f4;';
  const watcherTitle = el(doc, 'h3', null, 'Watcher (segment-as-video · Phase 1 / 1a)');
  watcherTitle.style.cssText = 'margin:0 0 8px;font-size:15px;color:#9ec8ff;';
    const watcherHelp = el(
    doc,
    'p',
    null,
    'Default OFF → captions path unchanged. gemini_video/hybrid slices ~25–30s live chunks (audio on), Gemini Files API, falls back to captions on any failure. Latency ~35–50s. Phase 1a: when Watcher video is enabled, the same Caption Reader / YouTube caption text for that tick is sent to Gemini together with the video clip (one call). Empty captions → video-only; video failure → captions fallback. Phase 2 YouTube URI fallback ON by default when segment slice fails. Remotion parked.',
  );
  watcherHelp.style.cssText = 'margin:0 0 10px;font-size:12px;color:#8aa4bc;line-height:1.45;';

  const watcherP1aNote = el(
    doc,
    'p',
    'admin-ccai-weather-desk-watcher-p1a-note',
    'Phase 1a (additive): captions + video are fed to Gemini together when Watcher video ingest is on — one call, same desk JSON schema.',
  );
  watcherP1aNote.id = 'admin-ccai-weather-desk-watcher-p1a-note';
  watcherP1aNote.style.cssText = 'margin:0 0 10px;font-size:12px;color:#7eb6ff;line-height:1.45;';

  const watcherEnableRow = el(doc, 'label', 'admin-ccai-weather-desk-watcher-enable-row');
  watcherEnableRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:13px;';
  const watcherEnable = el(doc, 'input', 'admin-ccai-weather-desk-watcher-enable');
  watcherEnable.id = 'admin-ccai-weather-desk-watcher-enable';
  watcherEnable.type = 'checkbox';
  watcherEnable.checked = false;
  watcherEnableRow.append(watcherEnable, el(doc, 'span', null, ' Enable Watcher v1'));

  const modeLabel = el(doc, 'label', null, 'Ingest mode');
  modeLabel.style.cssText = 'display:block;font-size:12px;color:#8aa4bc;margin:6px 0 4px;';
  modeLabel.setAttribute('for', 'admin-ccai-weather-desk-ingest-mode');
  const modeSelect = el(doc, 'select', 'admin-ccai-weather-desk-ingest-mode');
  modeSelect.id = 'admin-ccai-weather-desk-ingest-mode';
  modeSelect.style.cssText = 'width:100%;max-width:280px;padding:6px 8px;border-radius:6px;border:1px solid #2a3d55;background:#0c1628;color:#d5e4f4;';
  for (const [val, lab] of [['captions', 'captions (default)'], ['gemini_video', 'gemini_video'], ['hybrid', 'hybrid (video primary, captions fallback)']]) {
    const opt = el(doc, 'option', null, lab);
    opt.value = val;
    modeSelect.append(opt);
  }

  const chunkRow = el(doc, 'div', 'admin-ccai-weather-desk-watcher-chunks');
  chunkRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;margin:10px 0;';
  const chunkDurLabel = el(doc, 'label', null, 'Chunk sec (25–30)');
  chunkDurLabel.style.cssText = 'font-size:12px;color:#8aa4bc;display:flex;flex-direction:column;gap:4px;';
  const chunkDur = el(doc, 'input', 'admin-ccai-weather-desk-chunk-dur');
  chunkDur.id = 'admin-ccai-weather-desk-chunk-dur';
  chunkDur.type = 'number';
  chunkDur.min = '25';
  chunkDur.max = '30';
  chunkDur.value = '30';
  chunkDur.style.cssText = 'width:88px;padding:6px 8px;border-radius:6px;border:1px solid #2a3d55;background:#0c1628;color:#d5e4f4;';
  chunkDurLabel.append(chunkDur);
  const chunkOvLabel = el(doc, 'label', null, 'Overlap sec (3–5)');
  chunkOvLabel.style.cssText = 'font-size:12px;color:#8aa4bc;display:flex;flex-direction:column;gap:4px;';
  const chunkOv = el(doc, 'input', 'admin-ccai-weather-desk-chunk-ov');
  chunkOv.id = 'admin-ccai-weather-desk-chunk-ov';
  chunkOv.type = 'number';
  chunkOv.min = '3';
  chunkOv.max = '5';
  chunkOv.value = '4';
  chunkOv.style.cssText = 'width:88px;padding:6px 8px;border-radius:6px;border:1px solid #2a3d55;background:#0c1628;color:#d5e4f4;';
  chunkOvLabel.append(chunkOv);
  chunkRow.append(chunkDurLabel, chunkOvLabel);

  const watcherSave = el(doc, 'button', 'scene-btn', 'SAVE WATCHER');
  watcherSave.type = 'button';
  watcherSave.id = 'admin-ccai-weather-desk-watcher-save';
  watcherSave.style.cssText = 'margin-top:4px;';

  const watcherStatus = el(doc, 'pre', 'admin-ccai-weather-desk-watcher-status', 'Watcher status: off');
  watcherStatus.id = 'admin-ccai-weather-desk-watcher-status';
  watcherStatus.style.cssText = 'white-space:pre-wrap;margin:10px 0 0;background:rgba(8,14,28,0.92);border:1px solid #2a3d55;border-radius:8px;padding:10px 12px;color:#c5d4e6;font-size:12px;line-height:1.45;';

  watcherSection.append(
    watcherTitle,
    watcherHelp,
    watcherP1aNote,
    watcherEnableRow,
    modeLabel,
    modeSelect,
    chunkRow,
    watcherSave,
    watcherStatus,
  );

  const liveFeed = el(doc, 'pre', 'admin-ccai-weather-desk-live-feed', 'LIVE FEED\nLoading…');
  liveFeed.id = 'admin-ccai-weather-desk-live-feed';
  liveFeed.setAttribute('aria-label', 'LIVE FEED status');
  liveFeed.style.cssText = 'white-space:pre-wrap;background:rgba(8,14,28,0.92);border:1px solid #2a3d55;border-radius:8px;padding:12px 14px;color:#c5d4e6;font-size:12px;line-height:1.45;max-height:280px;overflow:auto;';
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
    onAirMode.textContent = 'On-air mode: CURRENT-ONLY (newest beat on Screenshot Player; archive keeps history)';
    start.disabled = enabled;
    stop.disabled = !enabled;
    if (value.youtubeVideoId && !input.value) input.value = value.youtubeVideoId;
    if (Object.prototype.hasOwnProperty.call(value, 'speakOnTick')) {
      speakToggle.checked = value.speakOnTick !== false;
    }
    if (Object.prototype.hasOwnProperty.call(value, 'uniqueSlideV1Enabled')) {
      uniqueToggle.checked = Boolean(value.uniqueSlideV1Enabled);
    }
    if (Object.prototype.hasOwnProperty.call(value, 'lowerThirdBannerEnabled')) {
      lowerThirdToggle.checked = Boolean(value.lowerThirdBannerEnabled);
    }
    const titles = Array.isArray(value.lastSlideTitles) && value.lastSlideTitles.length
      ? value.lastSlideTitles
      : [value.lastFrameItem?.title, value.lastDeskItem?.title].filter(Boolean);
    liveFeed.textContent = [
      'LIVE FEED — Cloud Computer AI Weather Channel',
      `enabled: ${enabled ? 'YES' : 'NO'}`,
      `onAirMode: CURRENT-ONLY`,
      `speakOnTick: ${value.speakOnTick !== false ? 'ON' : 'OFF'}`,
      `lowerThirdBannerEnabled: ${value.lowerThirdBannerEnabled ? 'ON' : 'OFF'}`,
      `youtubeVideoId: ${value.youtubeVideoId || '—'}`,
      `lastTickAt: ${value.lastTickAt || 'never'}`,
      `lastSlideTitles: ${titles.length ? titles.join(' | ') : '—'}`,
      `lastCaptionSample: ${(value.lastCaptionSample || value.lastCaption || '—').slice(0, 220)}`,
      `captionFingerprint: ${value.captionFingerprint || '—'}`,
      `lastHermesAt: ${value.lastHermesAt || '—'}`,
      `lastHermesError: ${value.lastHermesError || '—'}`,
      `playlistLiveCount: ${value.playlistLiveCount ?? '—'} / window ${value.livePlaylistWindow ?? 20}`,
      `archiveCount: ${value.archiveCount ?? '—'}`,
      `captionTrackKind: ${value.captionTrackKind || '—'}`,
      `watcherV1Enabled: ${value.watcherV1Enabled ? 'YES' : 'NO'}`,
      `ingestMode: ${value.ingestMode || 'captions'}`,
      `watcherLastModeUsed: ${value.watcherLastModeUsed || '—'}`,
      value.lastError ? `lastError: ${value.lastError}` : null,
    ].filter(Boolean).join('\n');
    watcherEnable.checked = Boolean(value.watcherV1Enabled);
    if (value.ingestMode) modeSelect.value = value.ingestMode;
    if (value.chunkDurationSec != null) chunkDur.value = String(value.chunkDurationSec);
    if (value.chunkOverlapSec != null) chunkOv.value = String(value.chunkOverlapSec);
    const chunkAge = value.watcherLastChunkAt
      ? value.watcherLastChunkAt
      : 'never';
    watcherStatus.textContent = [
      'WATCHER STATUS',
      `enabled: ${value.watcherV1Enabled ? 'YES' : 'NO'}`,
      `ingestMode: ${value.ingestMode || 'captions'}`,
      `chunkDurationSec: ${value.chunkDurationSec ?? 30}`,
      `chunkOverlapSec: ${value.chunkOverlapSec ?? 4}`,
      `watcherModelId: ${value.watcherModelId || '—'}`,
      `lastModeUsed: ${value.watcherLastModeUsed || '—'}`,
      `lastChunkAt: ${chunkAge}`,
      `lastModelId: ${value.watcherLastModelId || '—'}`,
      `lastError: ${value.watcherLastError || '—'}`,
      `effectivePollMs: ${value.effectivePollMs ?? value.pollMs ?? '—'}`,
      value.watcherLatencyNote || '',
    ].filter(Boolean).join('\n');
    details.textContent = JSON.stringify({
      enabled: value.enabled,
      youtubeVideoId: value.youtubeVideoId,
      speakOnTick: value.speakOnTick !== false,
      lowerThirdBannerEnabled: Boolean(value.lowerThirdBannerEnabled),
      onAirMode: 'CURRENT-ONLY',
      lastTickAt: value.lastTickAt,
      lastError: value.lastError,
      lastHermesAt: value.lastHermesAt,
      lastHermesError: value.lastHermesError,
      hermesQueued: value.hermesQueued,
      playlistLiveCount: value.playlistLiveCount,
      livePlaylistWindow: value.livePlaylistWindow,
      archiveCount: value.archiveCount,
      lastCaptionSample: value.lastCaptionSample,
      captionFingerprint: value.captionFingerprint,
      lastSlideTitles: titles,
      lastDesk: value.lastDesk,
      lastFrameItem: value.lastFrameItem,
      lastDeskItem: value.lastDeskItem,
      geminiKeyPresent: value.geminiKeyPresent,
      watcherV1Enabled: value.watcherV1Enabled,
      ingestMode: value.ingestMode,
      chunkDurationSec: value.chunkDurationSec,
      chunkOverlapSec: value.chunkOverlapSec,
      watcherModelId: value.watcherModelId,
      watcherLastError: value.watcherLastError,
      watcherLastModeUsed: value.watcherLastModeUsed,
      watcherLastChunkAt: value.watcherLastChunkAt,
      watcherLastModelId: value.watcherLastModelId,
      effectivePollMs: value.effectivePollMs,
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
      message.textContent = `Live source set to ${value.youtubeVideoId}`;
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
      message.textContent = 'Weather Channel started — polling captions + capturing frames.';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not start Weather Channel.';
    }
  }

  async function onStop() {
    message.hidden = true;
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', { method: 'POST', body: { enabled: false } }));
      message.hidden = false;
      message.textContent = 'Weather Channel stopped.';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not stop Weather Channel.';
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

  async function onWatcherSave() {
    message.hidden = true;
    try {
      const value = await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: {
          watcherV1Enabled: Boolean(watcherEnable.checked),
          ingestMode: String(modeSelect.value || 'captions'),
          chunkDurationSec: Number(chunkDur.value) || 30,
          chunkOverlapSec: Number(chunkOv.value) || 4,
        },
      });
      paint(value);
      message.hidden = false;
      message.textContent = value.watcherV1Enabled
        ? `Watcher ON · mode=${value.ingestMode} · chunk=${value.chunkDurationSec}s overlap=${value.chunkOverlapSec}s`
        : 'Watcher OFF — captions path (default behavior).';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not save Watcher settings.';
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
        ? 'Speak on tick: ON — Cloud Computer AI.com script feeds Hermes once per tick.'
        : 'Speak on tick: OFF';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not update speak toggle.';
    }
  }

  async function onUniqueToggle() {
    message.hidden = true;
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: { uniqueSlideV1Enabled: Boolean(uniqueToggle.checked) },
      }));
      message.hidden = false;
      message.textContent = uniqueToggle.checked
        ? 'Phase 2 UNIQUE slide: ON — after LIVE REBRAND, append a unique Cloud Computer AI Weather slide when desk changes.'
        : 'Phase 2 UNIQUE slide: OFF (default)';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not update UNIQUE slide toggle.';
    }
  }

  async function onLowerThirdToggle() {
    message.hidden = true;
    try {
      paint(await api(fetchImpl, '/ccai-weather-desk', {
        method: 'POST',
        body: { lowerThirdBannerEnabled: Boolean(lowerThirdToggle.checked) },
      }));
      message.hidden = false;
      message.textContent = lowerThirdToggle.checked
        ? 'Weather Desk Lower Third Banner: ON — homepage shows #broadcast-lower-third.'
        : 'Weather Desk Lower Third Banner: OFF — homepage hides banner (HTML kept).';
    } catch (error) {
      message.hidden = false;
      message.textContent = error?.message || 'Could not update lower third banner toggle.';
    }
  }

  form.addEventListener('submit', onSave);
  start.addEventListener('click', onStart);
  stop.addEventListener('click', onStop);
  tick.addEventListener('click', onTick);
  speakToggle.addEventListener('change', onSpeakToggle);
  uniqueToggle.addEventListener('change', onUniqueToggle);
  lowerThirdToggle.addEventListener('change', onLowerThirdToggle);
  watcherSave.addEventListener('click', onWatcherSave);
  root.append(
    title,
    explainer,
    onAirMode,
    status,
    liveFeed,
    form,
    speakRow,
    uniqueRow,
    lowerThirdRow,
    hearNote,
    actions,
    watcherSection,
    shortcuts,
    details,
    message,
  );
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);
  void refresh().catch((error) => {
    message.hidden = false;
    message.textContent = error?.message || 'Could not load Weather Channel status.';
  });

  return () => {
    form.removeEventListener?.('submit', onSave);
    start.removeEventListener?.('click', onStart);
    stop.removeEventListener?.('click', onStop);
    tick.removeEventListener?.('click', onTick);
    speakToggle.removeEventListener?.('change', onSpeakToggle);
    uniqueToggle.removeEventListener?.('change', onUniqueToggle);
    lowerThirdToggle.removeEventListener?.('change', onLowerThirdToggle);
    watcherSave.removeEventListener?.('click', onWatcherSave);
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

export default {
  id: CCAI_WEATHER_DESK_PLUGIN_ID,
  label: CCAI_WEATHER_DESK_PLUGIN_LABEL,
  description:
    'Cloud Computer AI Weather Channel: YouTube ingest → desk tick → CURRENT-ONLY air + Hermes Cloud Computer AI.com script; Slide Archive keeps history.',
  render: renderCcaiWeatherDeskPane,
};
