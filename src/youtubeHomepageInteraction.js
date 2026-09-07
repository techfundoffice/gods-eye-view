import { PUBLIC_HELP_REPLY } from './youtubePublicCommandPolicy.js';
import { parseAutoPilotIntent, parseWeatherCityRequest } from './autoPilotDirector.js';
import { contextualFollowUps, formatUtcTime, FOLLOW_UP_WINDOW_MS } from './voice/nextchat.js';
import { CLOUDY_HOME_EVENT } from './cloudyHomeLogo.js';

/** Browser wait for local /feed memory. Not the YouTube InnerTube interval. */
export const MEMORY_POLL_LIVE_MS = 800;
export const MEMORY_POLL_HIDDEN_MS = 5_000;
export const MEMORY_POLL_IDLE_MS = 8_000;
export const MIN_POLL_MS = MEMORY_POLL_LIVE_MS;
export const MAX_POLL_MS = 30_000;
const GLOBAL_ACTION_COOLDOWN_MS = 45_000;
const VIEWER_ACTION_COOLDOWN_MS = 90_000;
const MAX_SEEN = 500;
const MAX_PENDING_ACTIONS = 20;

const MAX_PANEL_COMMENTS = 100;
/** Visible rows that fit a 720p public frame without clipping mid-comment. */
export const MAX_VISIBLE_COMMENTS = 14;
export const MAX_VISIBLE_ACTIONS = 14;

export function formatFollowUpCountdown(remainingMs) {
  const seconds = Math.max(0, Math.ceil(Number(remainingMs || 0) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function appendAgentCta(replyRow, comment, documentRef, currentTime) {
  const state = String(comment?.replyState || '');
  if (state !== 'succeeded' && state !== 'replied' && state !== 'validated') return;
  const cta = documentRef.createElement('span');
  cta.className = 'youtube-agent-cta';
  const remaining = Number(comment.followUpExpiresAt || 0) - currentTime;
  cta.textContent = remaining > 0
    ? `REPLY TO ASK: ${(comment.followUpOptions || []).join(' · ')}`
    : 'TURN EXPIRED · COMMENT SET ASIDE';
  if (remaining > 0 && remaining <= 30_000) cta.classList?.add?.('youtube-agent-cta-urgent');
  replyRow.append(cta);
}

function isConversationActive(comment, currentTime) {
  const state = String(comment?.replyState || 'display');
  if (['pending', 'interpreting', 'received', 'awaiting-execution', 'executing', 'awaiting-model'].includes(state)) return true;
  return ['succeeded', 'replied', 'validated'].includes(state)
    && Number(comment?.followUpExpiresAt || 0) > currentTime;
}

function appendCommentBody(row, comment, documentRef) {
  // YouTube Top Chat row: avatar | @handle + message (same line).
  const avatar = documentRef.createElement('span');
  avatar.className = 'youtube-topchat-avatar';
  const avatarUrl = safeText(comment.avatarUrl, 500);
  if (avatarUrl) {
    const image = documentRef.createElement('img');
    image.src = avatarUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    avatar.append(image);
  } else {
    avatar.textContent = safeText(comment.authorHandle || comment.author || 'V', 1).replace('@', '').toUpperCase() || 'V';
  }
  const content = documentRef.createElement('div');
  content.className = 'youtube-topchat-line';
  const handle = documentRef.createElement('span');
  handle.className = 'youtube-feed-meta youtube-topchat-handle';
  let who = safeText(comment.authorHandle || comment.author || 'viewer', 80);
  if (who && !who.startsWith('@')) who = `@${who.replace(/^@+/, '')}`;
  handle.textContent = who || '@viewer';
  const body = documentRef.createElement('span');
  body.className = 'youtube-feed-text';
  body.textContent = comment.text;
  content.append(handle, documentRef.createTextNode(' '), body);
  if (row.classList?.contains?.('youtube-active-conversation')) {
    row.append(content);
  } else {
    row.append(avatar, content);
  }
}

function appendConversationReply(row, comment, documentRef, currentTime, { showCountdown = false } = {}) {
  const replyRow = documentRef.createElement('div');
  replyRow.className = 'youtube-agent-reply';
  const state = String(comment.replyState || 'display');
  const processing = ['interpreting', 'pending', 'received', 'awaiting-execution', 'executing', 'awaiting-model'].includes(state);
  const remaining = Number(comment.followUpExpiresAt || 0) - currentTime;
  if (showCountdown && !processing && remaining > 0) {
    const countdown = documentRef.createElement('div');
    countdown.className = `youtube-followup-countdown${remaining <= 30_000 ? ' is-urgent' : ''}`;
    const countdownValue = documentRef.createElement('span');
    countdownValue.className = 'youtube-followup-countdown-value';
    countdownValue.textContent = formatFollowUpCountdown(remaining);
    const countdownLabel = documentRef.createElement('span');
    countdownLabel.className = 'youtube-followup-countdown-label';
    countdownLabel.textContent = 'TIME LEFT TO REPLY';
    countdown.append(countdownValue, countdownLabel);
    replyRow.append(countdown);
  }
  const turn = documentRef.createElement('span');
  turn.className = `youtube-conversation-turn ${processing ? 'is-agent-turn' : 'is-viewer-turn'}`;
  turn.textContent = processing
    ? "CLOUD COMPUTER AI.COM'S TURN"
    : `${comment.authorHandle || comment.author || 'VIEWER'}'S TURN`;
  const replyWho = documentRef.createElement('span');
  replyWho.className = 'youtube-agent-role';
  replyWho.textContent = `CLOUD COMPUTER AI.COM REPLY${formatUtcTime(comment.replyAt) ? ` · ${formatUtcTime(comment.replyAt)}` : ''}`;
  const label = documentRef.createElement('span');
  label.className = `youtube-agent-state youtube-agent-state-${state}`;
  const stateLabel = processing
    ? 'INTERPRETING'
    : state === 'replied' ? 'REPLIED'
    : state === 'failed' ? 'FAILED'
    : state === 'rejected' ? 'REJECTED'
    : state === 'display' ? ''
    : state.toUpperCase();
  label.textContent = stateLabel;
  const replyBody = documentRef.createElement('span');
  replyBody.className = 'youtube-feed-text youtube-agent-text';
  replyBody.textContent = comment.replyText || (processing ? 'Interpreting request...' : '');
  replyRow.append(turn, replyWho);
  if (stateLabel) replyRow.append(label);
  replyRow.append(replyBody);
  appendAgentCta(replyRow, comment, documentRef, currentTime);
  row.append(replyRow);
}

function viewerLabel(comment) {
  return comment?.authorHandle || comment?.author || 'VIEWER';
}

function displayViewerLabel(value) {
  const label = safeText(value || 'VIEWER', 80);
  if (label.length <= 30) return label;
  return `${label.slice(0, 27).trimEnd()}…`;
}

/** Ensure a public @handle for the brand greeting. */
function formatAtHandle(value) {
  const raw = safeText(value || 'Username', 80).replace(/^@+/, '').trim();
  return `@${raw || 'Username'}`;
}

/** Newest live comment author → @handle (fallback @Username). */
function latestCommentHandle(comments) {
  if (!Array.isArray(comments) || !comments.length) return '@Username';
  let best = comments[0];
  let bestTs = Date.parse(best?.publishedAt) || 0;
  for (let i = 1; i < comments.length; i += 1) {
    const row = comments[i];
    const ts = Date.parse(row?.publishedAt) || 0;
    if (ts >= bestTs) {
      best = row;
      bestTs = ts;
    }
  }
  return formatAtHandle(best?.authorHandle || best?.author || 'Username');
}

/** Gemini-literal idle starter prompts (exact copy). */
export const GEV_IDLE_STARTER_PROMPTS = Object.freeze([
  'Summarize takeaways from a page',
  'What kinds of questions can I ask?',
  'Help me with my writing',
]);

function helloHeadline(viewer) {
  return `Hello ${formatAtHandle(viewer || 'Username')}`;
}

function helloSubline() {
  return 'How can I help you today?';
}

/**
 * The status sits in a streamed 720p composition, where a single all-caps
 * sentence loses the important information. Keep the state and the person in
 * dedicated, stable visual slots while the live region retains a clear phrase.
 */
function renderChatActivity(activity, state = 'idle', viewer = '', onStarter = null) {
  if (!activity) return;
  const fullViewer = safeText(viewer || 'VIEWER', 80);
  const visibleViewer = displayViewerLabel(fullViewer);
  const idle = state !== 'working' && state !== 'reply';
  // Brand strip stays ask-only. Hermes header owns live status — no Working… placeholder.
  const copy = {
    kicker: 'LIVE CAMERA DESK',
    headline: helloSubline(),
    detail: 'WAITING FOR THE NEXT VIEWER REQUEST',
  };
  activity.dataset.state = state;
  activity.setAttribute('aria-label', state === 'working'
    ? 'Working on a viewer request'
    : state === 'reply'
      ? 'Waiting for a viewer reply'
      : 'How can I help you today?');
  const doc = activity.ownerDocument;
  const kicker = doc.createElement('span');
  kicker.className = 'youtube-chat-activity-kicker';
  kicker.textContent = copy.kicker;
  // Ask headline removed per user — starters only under the brand logo/Hermes.
  const detail = doc.createElement('span');
  detail.className = 'youtube-chat-activity-detail';
  detail.textContent = copy.detail;
  const nodes = [kicker, detail];
  // Gemini starter chips removed per user.
  activity.replaceChildren(...nodes);
}

function dispatchCloudyViewerState(els, state, text = '') {
  const documentRef = els?.hermesCard?.ownerDocument || globalThis.document;
  if (!documentRef?.dispatchEvent) return;
  const EventCtor = documentRef.defaultView?.CustomEvent || globalThis.CustomEvent;
  if (typeof EventCtor !== 'function') return;
  documentRef.dispatchEvent(new EventCtor(CLOUDY_HOME_EVENT, {
    detail: {
      source: 'viewer',
      state,
      text: safeText(text, 500),
    },
  }));
}

function renderHermesAgent(els, state = 'idle', viewer = '', viewerText = '') {
  if (!els?.hermesCard) return;
  const activeViewer = safeText(viewer || 'VIEWER', 80);
  const channelLabel = 'youtube.com/@cloudcomputer Responding';
  const copy = state === 'working'
    ? { mode: '', status: channelLabel, detail: 'VIEWER TURN ACTIVE · GLOBE CONTROL IN PROGRESS' }
    : state === 'reply'
      ? { mode: '', status: channelLabel, detail: 'VIEWER TURN ACTIVE · REPLY WINDOW OPEN' }
      : state === 'finishing'
        ? { mode: '', status: channelLabel, detail: 'VIEWER COMMENT QUEUED · TRAINING TASK IN PROGRESS' }
      : state === 'observing'
        ? { mode: '', status: channelLabel, detail: 'NO VIEWER TURN ACTIVE · LEARNING FROM CHAT' }
        : { mode: '', status: channelLabel, detail: 'NO VIEWER TURN ACTIVE · EXPLORING THE INTERFACE' };
  els.hermesCard.dataset.state = state;
  const titleEl = els.hermesTitle
    || els.hermesCard?.querySelector?.('#hermes-agent-title')
    || globalThis.document?.getElementById?.('hermes-agent-title');
  if (titleEl) titleEl.textContent = channelLabel;
  if (els.hermesMode) {
    els.hermesMode.textContent = '';
    els.hermesMode.hidden = true;
  }
  if (els.hermesStatus) {
    els.hermesStatus.replaceChildren();
    const documentOwner = els.hermesStatus.ownerDocument || globalThis.document;
    const headline = documentOwner.createElement('strong');
    headline.textContent = copy.status;
    const detail = documentOwner.createElement('span');
    detail.textContent = state === 'idle'
      ? 'Thanks for watching me train myself. I’m kind of lonely—can you please chat with me here?'
       : state === 'working'
         ? 'I finished my training task and am working on this viewer request.'
         : state === 'finishing'
           ? `I’ll reply to your comment as soon as I finish the current task I’m executing${activeViewer !== 'VIEWER' ? `, ${activeViewer}` : ''}.`
        : 'I will continue training when this viewer turn is complete.';
    els.hermesStatus.append(headline, detail);
  }
  if (els.hermesDetail) els.hermesDetail.textContent = copy.detail;
  dispatchCloudyViewerState(els, state, viewerText);
}

function isProcessing(comment) {
  return ['pending', 'interpreting', 'received', 'awaiting-execution', 'executing', 'awaiting-model']
    .includes(String(comment?.replyState || ''));
}

function isQueued(comment, currentTime) {
  return comment?.queued === true && String(comment?.replyState || '') === 'received';
}

function looksActionable(text) {
  const raw = String(text || '');
  return /^\s*\//.test(raw)
    || /\b(?:turn|switch|enable|disable|hide|show|display|open|close|zoom|fly|navigate|focus|locate|find|track|follow|view|look)\b/i.test(raw)
    || /\b(?:earthquakes?|flights?|ships?|satellites?|contacts?|layers?|traffic|cctv|weather|storms?|fires?)\b/i.test(raw);
}

function appendWaitingRow(list, comment, position, documentRef) {
  const row = documentRef.createElement('li');
  row.className = 'youtube-feed-item youtube-waiting-request';
  const positionEl = documentRef.createElement('span');
  positionEl.className = 'youtube-queue-position';
  positionEl.textContent = `#${position} WAITING`;
  const who = documentRef.createElement('span');
  who.className = 'youtube-feed-meta';
  who.textContent = viewerLabel(comment);
  const summary = documentRef.createElement('span');
  summary.className = 'youtube-feed-text';
  summary.textContent = comment.text;
  row.append(positionEl, who, summary);
  if (/finishes its current training task/i.test(String(comment?.replyReason || ''))) {
    const notice = documentRef.createElement('span');
    notice.className = 'youtube-feed-text youtube-agent-text';
    notice.textContent = `${viewerLabel(comment)} — I’ll reply to your comment as soon as I finish the current task I’m executing.`;
    row.append(notice);
  }
  list.append(row);
}


function clampPoll(value) {
  const number = Number(value);
  return Math.max(MIN_POLL_MS, Math.min(MAX_POLL_MS, Number.isFinite(number) ? number : MIN_POLL_MS));
}

/**
 * Browser /feed cadence. Never uses ingestPollingIntervalMillis (YouTube worker).
 *
 * @param {object} payload
 * @param {{hidden?: boolean}} [options]
 * @returns {number}
 */
export function memoryPollDelay(payload, { hidden = false } = {}) {
  if (hidden) return MEMORY_POLL_HIDDEN_MS;
  const status = String(payload?.status || '');
  if (payload?.active === true && status === 'live') {
    return clampPoll(payload.pollingIntervalMillis || MEMORY_POLL_LIVE_MS);
  }
  if (status === 'connecting') return 1_000;
  return MEMORY_POLL_IDLE_MS;
}

function safeText(value, max = 160) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function safeStreamUrl(value) {
  const candidate = safeText(value, 240);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

function summarizeActionResults(actions, actionResults) {
  const completed = Array.isArray(actionResults) ? actionResults : [];
  const navigation = completed.findLast?.((item) => item.action === 'fly_to_location');
  const destination = navigation?.result?.destination
    || navigation?.result?.label
    || navigation?.args?.query;
  const mode = navigation?.result?.viewMode
    || navigation?.result?.mode
    || navigation?.args?.viewMode;
  const layers = completed
    .filter((item) => item.action === 'set_layer_visibility' && item.args?.enabled !== false)
    .map((item) => item.result?.label || item.args?.layerId)
    .filter(Boolean);
  if (destination) {
    return `I NAVIGATED TO ${safeText(destination, 100).toUpperCase()}${mode ? ` · ${safeText(mode, 32).toUpperCase()} VIEW` : ''}${layers.length ? ` · ${layers.join(', ').toUpperCase()} ON` : ''}`;
  }
  if (layers.length) return `I ENABLED ${layers.join(', ').toUpperCase()}`;
  const last = completed.at(-1);
  const outcome = last?.result?.message || last?.result?.label || last?.action || actions?.at?.(-1)?.action;
  return outcome ? `I UPDATED THE VIEW · ${safeText(outcome, 120).toUpperCase()}` : 'I UPDATED THE VIEW';
}

export function createYoutubeHomepageInteraction({
  fetchImpl = globalThis.fetch,
  nextchat = null,
  runner = null,
  getViewContext = null,
  documentRef = globalThis.document,
  now = Date.now,
  clock = globalThis,
} = {}) {
  let actionRunner = typeof runner === 'function' ? runner : null;
  let timer = null;
  let stopped = false;
  let continuation = '';
  let videoId = '';
  let generation = 0;
  let commandsEnabled = false;
  let executorBusy = false;
  let lastActionAt = 0;
  const viewerLastActionAt = new Map();
  const seen = new Set();
  const pendingActions = [];
  const commandStates = new Map();
  const liveComments = [];
  let broadcastTitle = '';
  const badge = documentRef?.getElementById?.('gev-nextchat-live-badge') || null;
  const ticker = documentRef?.getElementById?.('live-news-ticker') || null;
  const tickerUrl = documentRef?.getElementById?.('live-news-ticker-url') || null;


  function commentsPanelEls() {
    const root = documentRef?.getElementById?.('youtube-comments-panel');
    if (!root) return null;
    return {
      root,
      list: root.querySelector('#youtube-comments-list'),
      progressList: root.querySelector('#youtube-progress-list'),
      progressStatus: root.querySelector('#youtube-progress-status'),
      progressCount: root.querySelector('#youtube-progress-count'),
      brand: root.querySelector('#youtube-chat-brand'),
      activity: root.querySelector('#youtube-chat-activity'),
      hermesCard: root.querySelector('#hermes-agent-card'),
      hermesTitle: root.querySelector('#hermes-agent-title'),
      hermesMode: root.querySelector('#youtube-hermes-mode'),
      hermesStatus: root.querySelector('#youtube-hermes-status'),
      hermesDetail: root.querySelector('#youtube-hermes-detail'),
      status: root.querySelector('#youtube-comments-status'),
      subject: root.querySelector('#youtube-comments-video'),
      count: root.querySelector('#youtube-comments-count'),
      refresh: root.querySelector('#youtube-comments-refresh'),
      more: root.querySelector('#youtube-comments-more'),
    };
  }

  function renderLiveCommentsPanel({ active = false, title = '', videoId: liveVideoId = '' } = {}) {
    const els = commentsPanelEls();
    if (!els) return;
    if (!active) {
      delete els.root.dataset.liveHomepage;
      liveComments.length = 0;
      if (els.subject) els.subject.textContent = 'NO VIDEO SELECTED';
      if (els.status) els.status.textContent = 'CONNECT YOUTUBE TO LOAD COMMENTS';
      if (els.count) els.count.textContent = '0';
      if (els.progressCount) els.progressCount.textContent = '0';
      if (els.progressStatus) els.progressStatus.textContent = 'NO ACTIVE VIEWER · 0 WAITING';
      if (els.brand) els.brand.dataset.turnState = 'idle';
       renderChatActivity(els.activity, 'idle', latestCommentHandle(liveComments), runIdleStarter);
       renderHermesAgent(els, 'idle');
      if (els.refresh) els.refresh.disabled = true;
      if (els.more) els.more.disabled = true;
      if (els.list) {
        els.list.replaceChildren();
        const empty = documentRef.createElement('li');
        empty.className = 'youtube-feed-empty';
        empty.textContent = 'CONNECT YOUTUBE TO LOAD COMMENTS';
        els.list.append(empty);
      }
      els.progressList?.replaceChildren?.();
      return;
    }
    els.root.dataset.liveHomepage = '1';
    const heading = safeText(title || liveVideoId || 'LIVE', 100);
    if (els.subject) els.subject.textContent = `${heading} · LIVE`;
    if (els.status) {
      els.status.textContent = liveComments.length
        ? `${liveComments.length} LIVE COMMENT${liveComments.length === 1 ? '' : 'S'}`
        : 'YT LIVE · waiting for comments';
    }
    if (els.count) els.count.textContent = String(liveComments.length);
    if (els.refresh) els.refresh.disabled = true;
    if (els.more) els.more.disabled = true;
    if (!els.list) return;
    els.list.replaceChildren();
    if (!liveComments.length) {
      const empty = documentRef.createElement('li');
      empty.className = 'youtube-feed-empty';
      empty.textContent = 'YT LIVE · waiting for comments';
      els.list.append(empty);
      if (els.progressCount) els.progressCount.textContent = '0';
        if (els.progressStatus) els.progressStatus.textContent = 'NO ACTIVE VIEWER · 0 WAITING';
        if (els.brand) els.brand.dataset.turnState = 'idle';
         renderChatActivity(els.activity, 'idle', latestCommentHandle(liveComments), runIdleStarter);
         renderHermesAgent(els, 'idle');
      if (els.progressList) {
        els.progressList.replaceChildren();
        const progressEmpty = documentRef.createElement('li');
        progressEmpty.className = 'youtube-feed-empty youtube-progress-empty';
        progressEmpty.textContent = 'WAITING FOR THE NEXT VIEWER REQUEST';
        els.progressList.append(progressEmpty);
      }
      return;
    }
    const chronological = [...liveComments].sort((a, b) => {
      const ta = Date.parse(a.publishedAt) || 0;
      const tb = Date.parse(b.publishedAt) || 0;
      return ta - tb;
    });
    const visibleComments = [...chronological].reverse();
    for (const comment of visibleComments) {
      const row = documentRef.createElement('li');
      row.className = 'youtube-feed-item youtube-comment-thread';
      appendCommentBody(row, comment, documentRef);
      els.list.append(row);
    }
    if (!els.progressList) return;
    els.progressList.replaceChildren();
    const currentTime = now();
    const activeConversations = chronological
      .filter((comment) => isConversationActive(comment, currentTime) && !isQueued(comment, currentTime))
      .sort((a, b) => {
        const aProcessing = ['pending', 'interpreting', 'received', 'awaiting-execution', 'executing', 'awaiting-model'].includes(String(a.replyState));
        const bProcessing = ['pending', 'interpreting', 'received', 'awaiting-execution', 'executing', 'awaiting-model'].includes(String(b.replyState));
        if (aProcessing !== bProcessing) return aProcessing ? -1 : 1;
        return (Number(a.followUpExpiresAt || 0) || Date.parse(a.publishedAt) || 0)
          - (Number(b.followUpExpiresAt || 0) || Date.parse(b.publishedAt) || 0);
      })
      .slice(0, 1);
    const waitingConversations = chronological
      .filter((comment) => isQueued(comment, currentTime))
      .slice(0, MAX_VISIBLE_ACTIONS);
    const activeConversation = activeConversations[0] || null;
    if (els.progressCount) els.progressCount.textContent = String((activeConversation ? 1 : 0) + waitingConversations.length);
    if (els.progressStatus) {
      els.progressStatus.textContent = `${activeConversation ? '1 ACTIVE VIEWER' : 'NO ACTIVE VIEWER'} · ${waitingConversations.length} WAITING`;
    }
    if (!activeConversation) {
      if (els.brand) els.brand.dataset.turnState = 'idle';
       renderChatActivity(els.activity, 'idle', latestCommentHandle(liveComments), runIdleStarter);
       const waitingForTraining = waitingConversations.some((comment) => /finishes its current training task/i.test(String(comment?.replyReason || '')));
       renderHermesAgent(
         els,
         waitingForTraining ? 'finishing' : waitingConversations.length ? 'observing' : 'idle',
         waitingForTraining ? viewerLabel(waitingConversations[0]) : '',
          waitingConversations[0]?.text || '',
       );
      waitingConversations.forEach((comment, index) => appendWaitingRow(els.progressList, comment, index + 1, documentRef));
      if (waitingConversations.length) return;
      const empty = documentRef.createElement('li');
      empty.className = 'youtube-feed-empty youtube-progress-empty';
      empty.textContent = 'WAITING FOR THE NEXT VIEWER REQUEST';
      els.progressList.append(empty);
      return;
    }
    const processing = isProcessing(activeConversation);
    if (els.brand) els.brand.dataset.turnState = processing ? 'working' : 'reply';
     renderChatActivity(els.activity, processing ? 'working' : 'reply', viewerLabel(activeConversation));
     renderHermesAgent(
       els,
       processing ? 'working' : 'reply',
       viewerLabel(activeConversation),
       activeConversation.text,
     );
    const row = documentRef.createElement('li');
    row.className = 'youtube-feed-item youtube-comment-thread youtube-active-conversation';
    appendCommentBody(row, activeConversation, documentRef);
    appendConversationReply(row, activeConversation, documentRef, currentTime, { showCountdown: !processing });
    els.progressList.append(row);
    waitingConversations.forEach((comment, index) => appendWaitingRow(els.progressList, comment, index + 1, documentRef));
  }

  function notifyAgentReply(payload) {
    nextchat?.updateAgentReply?.(payload);
    const id = safeText(payload?.commentId, 160);
    if (!id) return;
    const row = liveComments.find((item) => item.id === id);
    if (!row) return;
    if (row.actionable !== true && !/^Queued\b/i.test(String(payload.reason || ''))) return;
    if (payload.replyState) row.replyState = String(payload.replyState);
    if (payload.reason != null) row.replyReason = safeText(payload.reason, 160);
    if (payload.holdUntil != null) row.holdUntil = Math.max(0, Number(payload.holdUntil) || 0);
    row.queued = row.replyState === 'received' && /^Queued\b/i.test(row.replyReason || '');
    if (payload.replyText != null && payload.replyText !== '') {
      row.replyText = safeText(payload.replyText, 240);
    } else if (row.replyState === 'interpreting' || row.replyState === 'pending') {
      row.replyText = row.replyText || 'Interpreting request...';
    }
    row.replyAt = safeText(payload?.replyAt || new Date(now()).toISOString(), 40);
    row.actions = Array.isArray(payload?.actions) ? payload.actions : (row.actions || []);
    row.actionResult = payload?.actionResult ?? row.actionResult;
    if (row.replyState === 'replied' || row.replyState === 'succeeded' || row.replyState === 'validated') {
      row.followUpOptions = contextualFollowUps(row);
      row.followUpExpiresAt ||= now() + FOLLOW_UP_WINDOW_MS;
    }
    renderLiveCommentsPanel({ active: true, title: broadcastTitle, videoId });
  }

  function setStatus(message, state = '') {
    nextchat?.setHarnessStatus?.(safeText(message, 200));
    if (badge) {
      badge.textContent = state === 'live' ? 'YT LIVE' : state === 'error' ? 'YT ERROR' : 'YT OFFLINE';
      badge.dataset.state = state || 'offline';
      badge.hidden = false;
    }
  }

  async function readViewContext() {
    if (typeof getViewContext !== 'function') return {};
    try {
      const context = await getViewContext();
      return context && typeof context === 'object' ? context : {};
    } catch {
      return {};
    }
  }

  function setTickerUrl(value, active = false) {
    if (!tickerUrl) return;
    const url = safeStreamUrl(value);
    if (url) {
      tickerUrl.href = url;
      tickerUrl.textContent = url;
      tickerUrl.removeAttribute('aria-disabled');
      ticker?.setAttribute?.('data-state', 'live');
      return;
    }

    tickerUrl.removeAttribute('href');
    tickerUrl.textContent = active ? 'CURRENT STREAM URL PENDING' : 'STREAM OFFLINE';
    tickerUrl.setAttribute('aria-disabled', 'true');
    ticker?.setAttribute?.('data-state', active ? 'pending' : 'offline');
  }

  function remember(id) {
    seen.add(id);
    while (seen.size > MAX_SEEN) seen.delete(seen.values().next().value);
  }

  function dismissFirstRunLauncher() {
    const launcher = documentRef?.getElementById?.('first-run-launcher');
    if (!launcher || launcher.hidden || !launcher.classList?.contains?.('visible')) return;
    launcher.querySelector?.('[data-first-run-choice="explore"]')?.click?.();
  }

  async function applyMessageActions(message) {
    const actions = Array.isArray(message.actions) ? message.actions : [];
    if (!actions.length) return;
    if (!actionRunner) {
      pendingActions.push(message);
      while (pendingActions.length > MAX_PENDING_ACTIONS) pendingActions.shift();
      setStatus(`YT LIVE · ${safeText(message.author, 80) || 'Viewer'} request queued until globe is ready`, 'live');
      return;
    }
    const current = now();
    const viewer = safeText(message.author, 80) || 'Viewer';
    if ((current - lastActionAt) < GLOBAL_ACTION_COOLDOWN_MS
      || (current - (viewerLastActionAt.get(viewer) || 0)) < VIEWER_ACTION_COOLDOWN_MS) {
      setStatus(`YT LIVE · ${viewer} request skipped during camera cooldown`, 'live');
      return;
    }
    lastActionAt = current;
    viewerLastActionAt.set(viewer, current);
    setStatus(`YT LIVE · applying ${viewer}'s view request`, 'live');
    dismissFirstRunLauncher();
    const actionResults = [];
    for (const intent of actions) {
      try {
        const args = intent.action === 'fly_to_location'
          ? { ...(intent.args || {}), waitForArrival: true }
          : (intent.args || {});
        const result = await actionRunner(intent.action, args, {
          isCurrent: () => !stopped && message.videoId === videoId,
        });
        actionResults.push({ action: intent.action, args, result });
        if (result?.ok === false) {
          setStatus(`YT LIVE · request rejected: ${safeText(result.error || result.reason || 'view unavailable', 100)}`, 'live');
          notifyAgentReply({
            commentId: safeText(message.id, 160),
            videoId: safeText(message.videoId, 80),
            generation,
            replyState: 'failed',
            replyText: safeText(result.error || result.reason || 'view unavailable', 180),
          });
          return;
        }
      } catch (error) {
        setStatus(`YT LIVE · view request failed: ${safeText(error?.message || 'unavailable', 100)}`, 'error');
        notifyAgentReply({
          commentId: safeText(message.id, 160),
          videoId: safeText(message.videoId, 80),
          generation,
          replyState: 'failed',
          replyText: safeText(error?.message || 'unavailable', 180),
        });
        return;
      }
    }
    const destination = actions.findLast?.((action) => action.action === 'fly_to_location')?.args?.query
      || actions.at?.(-1)?.action
      || 'view';
    setStatus(`YT LIVE · showing ${safeText(destination, 100)} for ${viewer}`, 'live');
    notifyAgentReply({
      commentId: safeText(message.id, 160),
      videoId: safeText(message.videoId, 80),
      generation,
      replyState: 'replied',
      replyText: summarizeActionResults(actions, actionResults),
      actions,
      actionResult: actionResults,
      replyAt: new Date(now()).toISOString(),
      address: false,
    });
  }

  async function runIdleStarter(prompt) {
    const textPrompt = safeText(prompt, 200);
    if (!GEV_IDLE_STARTER_PROMPTS.includes(textPrompt)) return;
    const handle = latestCommentHandle(liveComments);
    const author = handle.replace(/^@+/, '') || 'Viewer';
    const id = `starter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const publishedAt = new Date(now()).toISOString();
    const itemVideoId = videoId || 'local-starter';
    const item = {
      id,
      videoId: itemVideoId,
      author,
      authorHandle: handle,
      text: textPrompt,
      publishedAt,
      agentMode: true,
    };
    try { await ingest([item]); } catch { /* continue */ }
    try {
      await fetchImpl('/api/youtube/homepage-chat/starter', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          text: textPrompt,
          author,
          authorHandle: handle,
          videoId: itemVideoId === 'local-starter' ? (videoId || '') : itemVideoId,
          id,
        }),
      });
    } catch { /* panel mirror already ran */ }
    if (/what kinds of questions can i ask/i.test(textPrompt)) {
      try {
        const answer = PUBLIC_HELP_REPLY;
        if (typeof nextchat?.typeActionReply === 'function') {
          nextchat.typeActionReply(answer, {
            commentId: id,
            videoId: itemVideoId,
            generation,
            author,
            authorHandle: handle,
            actionState: 'succeeded',
          });
        }
        notifyAgentReply({
          commentId: id,
          videoId: itemVideoId,
          generation,
          replyState: 'replied',
          replyText: answer,
          actionState: 'succeeded',
        });
      } catch { /* ignore */ }
    }
  }

  async function ingest(items) {
    for (const message of items || []) {
      const id = `${safeText(message.videoId, 80)}:${safeText(message.id, 160)}`;
      if (!message.id || seen.has(id)) continue;
      remember(id);
      dispatchCloudyViewerState(
        commentsPanelEls(),
        'comment',
        message.text,
      );
      const actions = Array.isArray(message.actions) ? message.actions : [];
      const agentRequested = Boolean(message.agentMode);
      const actionable = actions.length > 0 || (agentRequested && looksActionable(message.text));
      nextchat?.publishViewerMessage?.({
        author: safeText(message.author, 80) || 'YouTube viewer',
        authorHandle: safeText(message.authorHandle, 80),
        avatarUrl: safeText(message.avatarUrl, 500),
        text: safeText(message.text, 500),
        metadata: {
          source: 'youtube',
          commentId: safeText(message.id, 160),
          videoId: safeText(message.videoId, 80),
          generation,
          receivedAt: safeText(message.publishedAt, 40),
          actionState: actionable ? 'interpreting' : 'chat',
          actionCount: actions.length,
        },
      });
      nextchat?.upsertLiveComment?.({
        commentId: safeText(message.id, 160),
        videoId: safeText(message.videoId, 80),
        generation,
        author: safeText(message.author, 80) || 'YouTube viewer',
        authorHandle: safeText(message.authorHandle, 80),
        text: safeText(message.text, 500),
        receivedAt: safeText(message.publishedAt, 40),
        replyState: actionable ? 'interpreting' : 'display',
        actionCount: actions.length,
      });
      liveComments.unshift({
        id: safeText(message.id, 160),
        author: safeText(message.author, 80) || 'YouTube viewer',
        authorHandle: safeText(message.authorHandle, 80),
        avatarUrl: safeText(message.avatarUrl, 500),
        text: safeText(message.text, 500),
        publishedAt: safeText(message.publishedAt, 40),
        replyState: actionable ? 'interpreting' : 'display',
        replyAt: actionable ? new Date(now()).toISOString() : '',
        actionable,
      });
      while (liveComments.length > MAX_PANEL_COMMENTS) liveComments.pop();
      // #AI tags also route into the Hermes desk conversation box (non-fly unless actionable).
      if (/#AI\b/i.test(String(message.text || ''))) {
        const hermesBox = globalThis.__gevHermesBox;
        const prompt = safeText(message.text, 500).replace(/^\s*#AI\b[:\s-]*/i, '').trim()
          || safeText(message.text, 500);
        if (hermesBox && typeof hermesBox.ask === 'function' && prompt) {
          void hermesBox.ask(prompt, {
            source: 'youtube-#AI',
            author: safeText(message.authorHandle || message.author, 80),
          });
        }
      }
      // Auto-pilot traveler desk: queue city hops (navigate/weather) instead of fighting the camera.
      {
        const director = globalThis.__gevAutoPilot;
        const hopText = safeText(message.text, 500);
        const author = safeText(message.authorHandle || message.author, 80);
        const authorNorm = String(author || '').replace(/^@+/, '').trim().toLowerCase();
        const isOwnerEcho = (
          message?.isChatOwner === true
          || message?.isOwner === true
          || authorNorm === 'cloudcomputerai'
          || authorNorm.includes('cloudcomputer')
          || authorNorm === 'cloudy'
          || authorNorm === 'hermes'
        );
        // GEV_AP_WX_SELFFEED_V1: never re-queue Cloudy/owner live-chat narration into the weather desk.
        if (
          !isOwnerEcho
          && director?.isRunning?.()
          && typeof director.enqueueWeatherRequest === 'function'
          && hopText
          && parseWeatherCityRequest(hopText)
        ) {
          void director.enqueueWeatherRequest(hopText, { author }).then((queued) => {
            if (queued?.ok) {
              setStatus(
                `YT LIVE · queued auto-pilot hop → ${safeText(queued.city?.label || hopText, 80)} for ${author || 'viewer'}`,
                'live',
              );
              notifyAgentReply({
                commentId: safeText(message.id, 160),
                videoId: safeText(message.videoId, 80),
                generation,
                replyState: 'replied',
                replyText: queued.city
                  ? `Queued next stop: ${queued.city.label} (live weather desk).`
                  : 'Queued your city on auto-pilot.',
              });
            }
          }).catch(() => {});
          // Skip direct fly — director owns the camera while traveling.
          continue;
        }
      }
      await applyMessageActions(message);
    }
    renderLiveCommentsPanel({ active: true, title: broadcastTitle, videoId });
  }

  function publishCommandStatuses(commands) {
    for (const command of commands || []) {
      const id = safeText(command.id, 160);
      const state = safeText(command.state, 32);
      if (!id || !state || commandStates.get(id) === state) continue;
      commandStates.set(id, state);
      while (commandStates.size > 100) commandStates.delete(commandStates.keys().next().value);
      const slash = safeText(command.command, 32);
      const commentId = safeText(command.commentId, 160);
      const commandVideoId = safeText(command.videoId, 80);
      const commandGeneration = Math.max(0, Number(command.generation) || generation);
      if ((slash === '/auto-pilot' || slash === '/autopilot') && state === 'succeeded') {
        const intent = parseAutoPilotIntent(command.comment || slash) || 'start';
        try {
          const director = globalThis.__gevAutoPilot;
          if (intent === 'stop') director?.stop?.();
          else director?.start?.();
        } catch { /* ignore */ }
        const answer = safeText(
          command.answer,
          240,
        ) || (intent === 'stop' ? 'Auto-pilot off' : 'Auto-pilot on. Drop a city — or I will pick the next one.');
        notifyAgentReply({
          commentId,
          videoId: commandVideoId,
          generation: commandGeneration,
          replyState: 'replied',
          replyText: answer,
          actionState: 'succeeded',
        });
        continue;
      }
      if (slash === '/help' && state === 'succeeded') {
        const answer = safeText(command.answer, 1000) || PUBLIC_HELP_REPLY;
        if (typeof nextchat?.typeActionReply === 'function') {
          nextchat.typeActionReply(answer, {
            commentId,
            videoId: commandVideoId,
            generation: commandGeneration,
            author: safeText(command.viewer, 80),
            authorHandle: safeText(command.authorHandle, 80),
            actionState: 'succeeded',
          });
          notifyAgentReply({
            commentId,
            videoId: commandVideoId,
            generation: commandGeneration,
            replyState: 'replied',
            replyText: answer,
          });
        } else {
          notifyAgentReply({
            commentId,
            videoId: commandVideoId,
            generation: commandGeneration,
            replyState: 'replied',
            replyText: answer,
            actionState: 'succeeded',
          });
        }
        continue;
      }
      const detail = safeText(command.answer || command.reason, 180);
      notifyAgentReply({
        commentId,
        videoId: commandVideoId,
        generation: commandGeneration,
        replyState: state,
        reason: command.reason,
        holdUntil: command.holdUntil,
        actionState: state,
        replyText: `${slash || 'command'} · ${state}${detail ? ` · ${detail}` : ''}`,
        address: state === 'succeeded' || state === 'validated',
      });
    }
  }

  async function drainCaptureExecutor() {
    if (executorBusy || !commandsEnabled || !actionRunner || globalThis.__GEV_CAPTURE_EXECUTOR__ !== true) return;
    executorBusy = true;
    try {
      const response = await fetchImpl('/api/youtube/homepage-chat/executor/lease', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => ({}));
      const lease = payload?.lease;
      if (!lease?.commandId || Number(lease.generation) !== generation || safeText(lease.videoId, 80) !== videoId) return;
      const tool = lease.tool || {};
      let result;
      const actionAbort = new AbortController();
      let validityTimer = null;
      let monitorStopped = false;
      const verifyLease = async () => {
        try {
          const check = await fetchImpl(
            `/api/youtube/homepage-chat/executor/valid?commandId=${encodeURIComponent(lease.commandId)}&captureEpoch=${encodeURIComponent(lease.captureEpoch)}`,
            {
              method: 'GET',
              headers: { Accept: 'application/json' },
              credentials: 'same-origin',
            },
          );
          const state = check.ok ? await check.json().catch(() => ({})) : {};
          if (!check.ok || state.active !== true) {
            actionAbort.abort(new Error('Idle practice was preempted'));
            return false;
          }
          return true;
        } catch {
          actionAbort.abort(new Error('Could not verify the active practice lease'));
          return false;
        }
      };
      const monitorLease = async () => {
        if (monitorStopped || actionAbort.signal.aborted) return;
        await verifyLease();
        if (!monitorStopped && !actionAbort.signal.aborted) {
          validityTimer = clock.setTimeout(() => void monitorLease(), 50);
        }
      };
      try {
        if (!await verifyLease()) throw actionAbort.signal.reason;
        validityTimer = clock.setTimeout(() => void monitorLease(), 50);
        const output = await actionRunner(tool.name, tool.arguments || {}, {
          signal: actionAbort.signal,
          isCurrent: () => !stopped
            && commandsEnabled
            && !actionAbort.signal.aborted
            && Number(lease.generation) === generation
            && safeText(lease.videoId, 80) === videoId,
        });
        result = output && typeof output === 'object' ? output : { ok: true };
      } catch (error) {
        result = { ok: false, error: safeText(error?.message || 'GEV action failed', 160) };
      } finally {
        monitorStopped = true;
        if (validityTimer != null) clock.clearTimeout(validityTimer);
      }
      await fetchImpl('/api/youtube/homepage-chat/executor/result', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          commandId: lease.commandId,
          captureEpoch: lease.captureEpoch,
          result,
        }),
      });
    } finally {
      executorBusy = false;
    }
  }

  async function drainViewerAgent() {
    if (
      executorBusy
      || !commandsEnabled
      || !actionRunner
      || globalThis.__GEV_CAPTURE_EXECUTOR__ !== true
    ) return;
    executorBusy = true;
    try {
      const response = await fetchImpl('/api/youtube/homepage-chat/agent/lease', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ viewContext: await readViewContext() }),
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => ({}));
      const lease = payload?.lease;
      if (!lease?.commandId || Number(lease.generation) !== generation || safeText(lease.videoId, 80) !== videoId) return;
      const tool = lease.tool || {};
      let result;
      const actionAbort = new AbortController();
      let validityTimer = null;
      let monitorStopped = false;
      const verifyLease = async () => {
        try {
          const check = await fetchImpl(
            `/api/youtube/homepage-chat/agent/valid?commandId=${encodeURIComponent(lease.commandId)}&nonce=${encodeURIComponent(lease.nonce)}`,
            {
              method: 'GET',
              headers: { Accept: 'application/json' },
              credentials: 'same-origin',
            },
          );
          const state = check.ok ? await check.json().catch(() => ({})) : {};
          if (!check.ok || state.active !== true) {
            actionAbort.abort(new Error('Viewer work preempted this action'));
            return false;
          }
          return true;
        } catch {
          actionAbort.abort(new Error('Could not verify the active viewer lease'));
          return false;
        }
      };
      const monitorLease = async () => {
        if (monitorStopped || actionAbort.signal.aborted) return;
        await verifyLease();
        if (!monitorStopped && !actionAbort.signal.aborted) {
          validityTimer = clock.setTimeout(() => void monitorLease(), 50);
        }
      };
      try {
        if (!await verifyLease()) throw actionAbort.signal.reason;
        validityTimer = clock.setTimeout(() => void monitorLease(), 50);
        const output = await actionRunner(tool.name, tool.arguments || {}, {
          signal: actionAbort.signal,
          isCurrent: () => !stopped
            && commandsEnabled
            && !actionAbort.signal.aborted
            && Number(lease.generation) === generation
            && safeText(lease.videoId, 80) === videoId,
        });
        result = output && typeof output === 'object' ? output : { ok: true };
      } catch (error) {
        result = { ok: false, error: safeText(error?.message || 'GEV action failed', 160) };
      } finally {
        monitorStopped = true;
        if (validityTimer != null) clock.clearTimeout(validityTimer);
      }
      await fetchImpl('/api/youtube/homepage-chat/agent/result', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          commandId: lease.commandId,
          nonce: lease.nonce,
          result,
          viewContext: await readViewContext(),
        }),
      });
    } finally {
      executorBusy = false;
    }
  }

  async function poll() {
    if (stopped) return;
    let delay = MIN_POLL_MS;
    try {
      const query = continuation ? `?continuation=${encodeURIComponent(continuation)}` : '';
      const response = await fetchImpl(`/api/youtube/homepage-chat/feed${query}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });
      const payload = await response.json().catch(() => ({}));
      const hidden = Boolean(documentRef?.hidden) || documentRef?.visibilityState === 'hidden';
      delay = memoryPollDelay(payload, { hidden });
      if (!response.ok) throw new Error(payload?.error?.message || 'YouTube live chat unavailable');
      if (!payload.active) {
        continuation = '';
        videoId = '';
        generation = 0;
        commandsEnabled = false;
        seen.clear();
        commandStates.clear();
        nextchat?.setLiveBroadcast?.({ videoId: '', generation: 0 });
        const feedStatus = safeText(payload.status, 40);
        const errorText = safeText(payload.error?.message, 160);
        if (feedStatus === 'connecting') {
          setTickerUrl(payload.watchUrl, true);
          setStatus('YT LIVE · connecting to YouTube chat', 'live');
        } else {
          broadcastTitle = '';
          renderLiveCommentsPanel({ active: false });
          setTickerUrl('', false);
          const state = ['ended', 'unavailable', 'unauthenticated', 'error'].includes(feedStatus)
            ? 'error'
            : 'offline';
          setStatus(
            errorText
              ? `YT chat unavailable · ${errorText}`
              : feedStatus === 'unauthenticated'
                ? 'YT chat unavailable · YouTube sign-in required'
                : feedStatus === 'ended'
                  ? 'YT chat unavailable · This live broadcast has ended.'
                  : 'YT chat is waiting for an active broadcast',
            state,
          );
        }
      } else {
        const nextVideoId = safeText(payload.videoId, 80);
        const nextGeneration = Math.max(0, Number(payload.generation) || 0);
        if ((videoId && nextVideoId !== videoId) || (generation && nextGeneration !== generation)) {
          continuation = '';
          seen.clear();
          viewerLastActionAt.clear();
          lastActionAt = 0;
          commandStates.clear();
          liveComments.length = 0;
        }
        videoId = nextVideoId;
        generation = nextGeneration;
        broadcastTitle = safeText(payload.title, 100);
        const channelHandle = safeText(payload.channelHandle, 80);
        nextchat?.setLiveBroadcast?.({ videoId, generation });
        commandsEnabled = payload.commandsEnabled === true;
        continuation = safeText(payload.nextPageToken, 4096) || continuation;
        setTickerUrl(payload.watchUrl, true);
        setStatus(
          `YT LIVE · ${channelHandle ? `${channelHandle} · ` : ''}showing every comment from ${safeText(payload.title || videoId, 100)}`,
          'live',
        );
        await ingest(payload.items || []);
        publishCommandStatuses(payload.commands || []);
        await drainViewerAgent();
        await drainCaptureExecutor();
      }
    } catch (error) {
      delay = 10_000;
      commandsEnabled = false;
      setTickerUrl('', false);
      setStatus(`YT chat unavailable · ${safeText(error?.message || 'retrying', 120)}`, 'error');
    } finally {
      if (!stopped) timer = clock.setTimeout(() => void poll(), delay);
    }
  }

  return {
    start() {
      if (stopped) stopped = false;
      if (timer == null) void poll();
    },
    stop() {
      stopped = true;
      if (timer != null) clock.clearTimeout(timer);
      timer = null;
      continuation = '';
      generation = 0;
      commandsEnabled = false;
      commandStates.clear();
    },
    setRunner(nextRunner) {
      actionRunner = typeof nextRunner === 'function' ? nextRunner : null;
      if (actionRunner && pendingActions.length) {
        const queued = pendingActions.splice(0, pendingActions.length);
        void (async () => {
          for (const message of queued) await applyMessageActions(message);
        })();
      }
    },
    ingest,
    publishCommandStatuses,
    getState() {
      return {
        videoId,
        generation,
        continuation,
        seen: seen.size,
        pendingActions: pendingActions.length,
        runnerReady: Boolean(actionRunner),
        running: !stopped,
      };
    },
  };
}

export function initYoutubeHomepageInteraction(options = {}) {
  const interaction = createYoutubeHomepageInteraction(options);
  interaction.start();
  return interaction;
}
