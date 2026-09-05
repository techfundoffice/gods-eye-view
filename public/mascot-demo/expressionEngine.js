const NAMES = `happy halfblink blink neutral mouthO talking wink laughing heart whoa confused thinking sad crying angry sleeping image video music code search write upload download radio coding schedule phonecall videocall live listening email translate reading maps gear lock bell loading success error offline updating shy proud scared bored shocked celebrating satellite rec cctv spy rocket globe target thermal noir snow retro contacts idea waiting remembering oops agree shrug hushed longtask greeting goodbye volup voldown mute determined dizzy nervous furious yawning sick starstruck mindblown pleading singing whistling disappointed relieved sneaky evilgrin gasp embarrassed suspicious gusty heavyrain hurricane tornado tracking thunderstorm hail heatwave flood blizzard forecast rainbowafter commercial berightback flights military earthquake hazard traffic vessel cable fire airquality park evcharger datacenter breakingnews anime soccer basketball football baseball tennis golf hockey boxing racing swimming cycling trophy`;

export const EXPRESSION_IDS = Object.freeze(NAMES.split(' '));

export const EXPRESSION_MANIFEST = Object.freeze(Object.fromEntries(
  EXPRESSION_IDS.map((id, index) => [
    id,
    `/cloud-expressions/${String(index + 1).padStart(3, '0')}-${id}.svg`,
  ]),
));

const NORMALIZED_IDS = Object.freeze(Object.fromEntries(
  EXPRESSION_IDS.map((id) => [id.toLowerCase(), id]),
));

const TASK_RULES = Object.freeze([
  ['image', /\b(image|photo|picture|illustration|graphic|render)\b/i],
  ['video', /\b(video|movie|clip|youtube|stream|film)\b/i],
  ['coding', /\b(code|coding|program|script|debug|software|javascript|typescript|python|html|css|api)\b/i],
  ['search', /\b(search|research|find|browse|look up|web|news)\b/i],
  ['email', /\b(email|inbox|message|newsletter)\b/i],
  ['translate', /\b(translate|translation|language|localize)\b/i],
  ['maps', /\b(map|maps|route|navigate|location|geospatial|globe)\b/i],
  ['schedule', /\b(schedule|calendar|appointment|meeting|reminder)\b/i],
  ['videocall', /\b(video call|videocall|zoom|meet call)\b/i],
  ['phonecall', /\b(phone|call|telephone)\b/i],
  ['radio', /\b(radio|station|broadcast)\b/i],
  ['music', /\b(music|song|audio|playlist|album)\b/i],
  ['download', /\b(download|export|save file)\b/i],
  ['upload', /\b(upload|attach|import file)\b/i],
]);

const DOMAIN_RULES = Object.freeze([
  ['heavyrain', /\b(heavy rain|downpour)\b/i],
  ['hurricane', /\b(hurricane|cyclone)\b/i],
  ['tornado', /\b(tornado|twister)\b/i],
  ['thunderstorm', /\b(thunderstorm|lightning)\b/i],
  ['heatwave', /\b(heatwave|extreme heat)\b/i],
  ['flood', /\b(flood|flooding)\b/i],
  ['blizzard', /\b(blizzard|whiteout)\b/i],
  ['hail', /\bhail\b/i],
  ['gusty', /\b(gust|windy|high winds)\b/i],
  ['forecast', /\b(weather|forecast|temperature)\b/i],
  ['soccer', /\b(soccer|football match)\b/i],
  ['basketball', /\bbasketball\b/i],
  ['football', /\b(american football|nfl)\b/i],
  ['baseball', /\b(baseball|mlb)\b/i],
  ['tennis', /\btennis\b/i],
  ['golf', /\bgolf\b/i],
  ['hockey', /\b(hockey|nhl)\b/i],
  ['boxing', /\bboxing\b/i],
  ['racing', /\b(racing|formula one|nascar)\b/i],
  ['swimming', /\bswimming\b/i],
  ['cycling', /\b(cycling|bicycle race)\b/i],
  ['flights', /\b(flight|aircraft|plane|aviation)\b/i],
  ['military', /\b(military|defense|troops)\b/i],
  ['earthquake', /\b(earthquake|seismic)\b/i],
  ['traffic', /\b(traffic|congestion)\b/i],
  ['vessel', /\b(vessel|ship|marine)\b/i],
  ['cable', /\b(submarine cable|fiber cable)\b/i],
  ['fire', /\b(fire|wildfire)\b/i],
  ['airquality', /\b(air quality|pollution|aqi)\b/i],
  ['park', /\b(park|nature reserve)\b/i],
  ['evcharger', /\b(ev charger|charging station)\b/i],
  ['datacenter', /\b(data center|datacenter)\b/i],
  ['satellite', /\bsatellite\b/i],
  ['cctv', /\b(cctv|security camera)\b/i],
  ['target', /\b(target|tracking target)\b/i],
]);

const DIRECT_STATES = Object.freeze({
  success: 'success',
  error: 'error',
  blocked: 'lock',
  permission: 'lock',
  offline: 'offline',
  warning: 'hazard',
  goodnews: 'celebrating',
  badnews: 'sad',
  surprise: 'shocked',
  mindblown: 'mindblown',
  mute: 'mute',
  volup: 'volup',
  voldown: 'voldown',
  commercial: 'commercial',
  berightback: 'berightback',
  goodbye: 'goodbye',
});

export function normalizeExpression(id) {
  const normalized = String(id ?? '').trim().toLowerCase();
  return NORMALIZED_IDS[normalized] || 'happy';
}

function match(rules, text) {
  for (const [id, pattern] of rules) {
    if (pattern.test(text)) return id;
  }
  return '';
}

export function classifyExpression(state, meta = {}) {
  const normalizedState = String(state ?? '').trim().toLowerCase();
  const text = String(meta.text ?? meta.query ?? '').slice(0, 2_000);

  if (meta.offline || normalizedState === 'offline') return 'offline';
  if (meta.blocked || meta.permission === false || ['blocked', 'permission'].includes(normalizedState)) return 'lock';
  if (meta.error || normalizedState === 'error') return 'error';
  if (meta.warning || normalizedState === 'warning') return 'hazard';
  if (DIRECT_STATES[normalizedState]) return DIRECT_STATES[normalizedState];

  if (normalizedState === 'input') {
    if (meta.long || text.length >= 400) return 'reading';
    if (meta.paused) return 'waiting';
    return 'listening';
  }
  if (normalizedState === 'processing') return 'thinking';
  if (normalizedState === 'result') return meta.ok === false ? 'error' : 'success';
  if (normalizedState === 'media') return normalizeExpression(meta.action || 'music');
  if (normalizedState === 'stream') return normalizeExpression(meta.action || 'live');

  const domain = match(DOMAIN_RULES, `${meta.domain || ''} ${text}`);
  if (domain) return domain;
  const task = match(TASK_RULES, `${meta.intent || ''} ${text}`);
  if (task) return task;

  const sentiment = String(meta.sentiment || normalizedState).toLowerCase();
  if (/\b(good|positive|celebrat)/.test(sentiment)) return 'celebrating';
  if (/\b(bad|negative|sad)\b/.test(sentiment)) return 'sad';
  if (/\b(surprise|shocked)\b/.test(sentiment)) return 'shocked';
  return normalizeExpression(normalizedState || 'happy');
}

export function createExpressionEngine({
  setTimeoutFn = globalThis.setTimeout?.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout?.bind(globalThis),
  processingDelayMs = 2_000,
  longTaskDelayMs = 10_000,
  resultHoldMs = 1_400,
  idleDelayMs = 30_000,
  sleepDelayMs = 300_000,
  blinkIntervalMs = 2_400,
} = {}) {
  let expression = 'happy';
  let destroyed = false;
  let idleActive = false;
  let blinkIndex = 0;
  const listeners = new Set();
  const timers = new Set();

  const schedule = (callback, delay) => {
    if (typeof setTimeoutFn !== 'function') return null;
    const timer = setTimeoutFn(() => {
      timers.delete(timer);
      if (!destroyed) callback();
    }, delay);
    timers.add(timer);
    return timer;
  };
  const clearTimers = () => {
    for (const timer of timers) clearTimeoutFn?.(timer);
    timers.clear();
  };
  const emit = (id, reason = 'manual') => {
    if (destroyed) return expression;
    const next = normalizeExpression(id);
    if (next === expression && reason !== 'initial') return expression;
    expression = next;
    for (const listener of listeners) listener({ expression, url: EXPRESSION_MANIFEST[expression], reason });
    return expression;
  };
  const runIdleBlink = () => {
    if (!idleActive) return;
    const sequence = ['halfblink', 'blink', 'happy'];
    emit(sequence[blinkIndex % sequence.length], 'idle');
    blinkIndex += 1;
    schedule(runIdleBlink, blinkIntervalMs);
  };
  const armIdle = ({ clearExisting = true } = {}) => {
    if (clearExisting) clearTimers();
    idleActive = false;
    schedule(() => {
      idleActive = true;
      blinkIndex = 0;
      runIdleBlink();
    }, idleDelayMs);
    schedule(() => {
      idleActive = false;
      emit('yawning', 'idle');
      schedule(() => emit('sleeping', 'idle'), blinkIntervalMs);
    }, sleepDelayMs);
  };
  const setExpression = (id, reason = 'manual') => {
    clearTimers();
    idleActive = false;
    const selected = emit(id, reason);
    armIdle();
    return selected;
  };
  const setState = (state, meta = {}) => {
    clearTimers();
    idleActive = false;
    const normalizedState = String(state ?? '').trim().toLowerCase();

    if (normalizedState === 'activity' || normalizedState === 'return') {
      emit('greeting', 'return');
      schedule(() => emit('happy', 'return'), resultHoldMs);
      armIdle({ clearExisting: false });
      return expression;
    }
    if (normalizedState === 'idle') {
      emit('happy', 'idle');
      armIdle();
      return expression;
    }
    if (normalizedState === 'processing') {
      emit('thinking', 'processing');
      schedule(() => emit('loading', 'processing'), processingDelayMs);
      schedule(() => emit('longtask', 'processing'), longTaskDelayMs);
      return expression;
    }
    const selected = emit(classifyExpression(normalizedState, meta), normalizedState || 'state');
    if (['result', 'success', 'error'].includes(normalizedState)) {
      schedule(() => {
        emit(normalizedState === 'error' ? 'oops' : 'happy', 'result');
        armIdle();
      }, resultHoldMs);
    } else if (!['goodbye', 'offline'].includes(normalizedState)) {
      armIdle();
    }
    return selected;
  };

  armIdle();
  return {
    setExpression,
    setState,
    subscribe(listener, { immediate = true } = {}) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      if (immediate) listener({ expression, url: EXPRESSION_MANIFEST[expression], reason: 'initial' });
      return () => listeners.delete(listener);
    },
    get expression() { return expression; },
    destroy() {
      destroyed = true;
      clearTimers();
      listeners.clear();
    },
  };
}
