/**
 * Homepage Cloudy expression controller.
 *
 * Owns the single image inside #hermes-box-logo-slot and resolves concurrent
 * system, alert, Hermes, map/media, viewer, and idle signals by priority.
 */

const EXPRESSION_NAMES = `happy halfblink blink neutral mouthO talking wink laughing heart whoa confused thinking sad crying angry sleeping image video music code search write upload download radio coding schedule phonecall videocall live listening email translate reading maps gear lock bell loading success error offline updating shy proud scared bored shocked celebrating satellite rec cctv spy rocket globe target thermal noir snow retro contacts idea waiting remembering oops agree shrug hushed longtask greeting goodbye volup voldown mute determined dizzy nervous furious yawning sick starstruck mindblown pleading singing whistling disappointed relieved sneaky evilgrin gasp embarrassed suspicious gusty heavyrain hurricane tornado tracking thunderstorm hail heatwave flood blizzard forecast rainbowafter commercial berightback flights military earthquake hazard traffic vessel cable fire airquality park evcharger datacenter breakingnews anime soccer basketball football baseball tennis golf hockey boxing racing swimming cycling trophy`;

export const CLOUDY_EXPRESSION_IDS = Object.freeze(EXPRESSION_NAMES.split(' '));
export const CLOUDY_EXPRESSION_URLS = Object.freeze(Object.fromEntries(
  CLOUDY_EXPRESSION_IDS.map((id, index) => [
    id,
    `/cloud-expressions/${String(index + 1).padStart(3, '0')}-${id}.svg`,
  ]),
));

const NORMALIZED_EXPRESSIONS = Object.freeze(Object.fromEntries(
  CLOUDY_EXPRESSION_IDS.map((id) => [id.toLowerCase(), id]),
));

export const HERMES_TASK_LOGO_EVENT = 'gev:hermes-task-logo-status';
export const CLOUDY_HOME_EVENT = 'gev:cloudy-home-state';

export const CLOUDY_SOURCE_PRIORITY = Object.freeze({
  idle: 0,
  viewer: 20,
  map: 30,
  hermes: 40,
  alert: 50,
  system: 60,
});

export const HERMES_EXPRESSIONS = Object.freeze({
  idle: 'happy',
  neutral: 'happy',
  listening: 'listening',
  thinking: 'thinking',
  search: 'search',
  writing: 'write',
  coding: 'code',
  reading: 'reading',
  maps: 'maps',
  video: 'video',
  live: 'live',
  talking: 'talking',
  loading: 'loading',
  longtask: 'longtask',
  success: 'success',
  error: 'error',
  offline: 'offline',
});

const CATEGORY_RULES = Object.freeze([
  ['earthquake', /\b(earthquake|seismic)\b/i],
  ['hazard', /\b(alert|hazard|warning|emergency)\b/i],
  ['forecast', /\b(weather|forecast|temperature|storm)\b/i],
  ['flights', /\b(flight|aircraft|plane|aviation)\b/i],
  ['military', /\b(military|defense|troops)\b/i],
  ['vessel', /\b(vessel|ship|marine)\b/i],
  ['satellite', /\bsatellite\b/i],
  ['cctv', /\b(cctv|security camera|traffic camera)\b/i],
  ['radio', /\b(radio|station|broadcast|audio)\b/i],
  ['coding', /\b(code|coding|program|script|debug|bug|implement|developer|repository|github|npm|node|javascript|typescript|python|html|css|api)\b/i],
  ['search', /\b(search|research|find|look up|browse|web|online|trend|news)\b/i],
  ['writing', /\b(write|draft|edit|rewrite|compose|document|article|post|email|copy)\b/i],
  ['reading', /\b(read|review|summari[sz]e|analy[sz]e|inspect|study|document|file|pdf)\b/i],
  ['maps', /\b(map|globe|location|place|navigate|route|fly to|zoom|geospatial)\b/i],
  ['video', /\b(video|youtube|clip|stream|camera|footage|film)\b/i],
  ['live', /\b(live|realtime|real-time|viewer|comment|on air)\b/i],
  ['longtask', /\b(long task|training|learn|batch|all files|every file|entire project)\b/i],
]);

const MAP_LAYER_EXPRESSIONS = Object.freeze({
  'ais-live-vessels': 'vessel',
  aqicn: 'airquality',
  aviationapi: 'flights',
  cctv: 'cctv',
  earthquakes: 'earthquake',
  flights: 'flights',
  'local-datacenters': 'datacenter',
  'local-firms': 'fire',
  military: 'military',
  'military-awareness': 'spy',
  'military-installations': 'military',
  'natural-hazards': 'hazard',
  'nps-parks': 'park',
  'nws-alerts': 'hazard',
  'open-charge-map': 'evcharger',
  openaq: 'airquality',
  radio: 'radio',
  'rocket-launches': 'rocket',
  satellites: 'satellite',
  'telegeography-submarine-cables': 'cable',
  traffic: 'traffic',
});

const IDLE_SEQUENCE = Object.freeze([
  ['halfblink', 180],
  ['blink', 140],
  ['happy', 5_200],
  ['wink', 900],
  ['happy', 7_600],
  ['whistling', 1_400],
  ['happy', 8_800],
  ['bored', 1_800],
  ['happy', 6_400],
]);

const PRELOAD_EXPRESSIONS = Object.freeze([
  ...new Set([
    ...Object.values(HERMES_EXPRESSIONS),
    ...Object.values(MAP_LAYER_EXPRESSIONS),
    ...IDLE_SEQUENCE.map(([id]) => id),
    'lock', 'bell', 'celebrating', 'sad', 'shocked', 'confused', 'greeting',
    'yawning', 'sleeping', 'tracking', 'globe', 'trophy', 'oops',
  ]),
]);

const DEFAULT_BRAND_FALLBACK = '/cloud-computer-logo-dark.png?v=yellow5';

export function normalizeCloudyExpression(value) {
  return NORMALIZED_EXPRESSIONS[String(value ?? '').trim().toLowerCase()] || 'happy';
}

export function classifyHermesTask(value) {
  const bounded = String(value ?? '').slice(0, 600);
  for (const [category, matcher] of CATEGORY_RULES) {
    if (matcher.test(bounded)) return category;
  }
  return 'thinking';
}

export function classifyViewerMood(value, state = 'comment') {
  const text = String(value ?? '').slice(0, 600);
  const normalizedState = String(state || '').toLowerCase();
  if (['working', 'processing', 'interpreting'].includes(normalizedState)) {
    return HERMES_EXPRESSIONS[classifyHermesTask(text)] || classifyHermesTask(text);
  }
  if (normalizedState === 'finishing') return 'waiting';
  if (normalizedState === 'observing') return 'listening';
  if (/\b(amazing|awesome|beautiful|excellent|fantastic|great|love|nice|perfect|thanks?|wow)\b/i.test(text)) {
    return 'heart';
  }
  if (/\b(awful|bad|broken|hate|sad|terrible|wrong|worst)\b/i.test(text)) return 'sad';
  if (/\b(no way|omg|surpris|unbelievable|whoa|wow)\b/i.test(text)) return 'shocked';
  if (/\?$/.test(text.trim())) return 'confused';
  return normalizedState === 'reply' ? 'talking' : 'greeting';
}

export function classifyCloudyMapActivity(detail = {}) {
  const explicit = normalizeCloudyExpression(detail.expression || '');
  if (detail.expression && explicit !== 'happy') return explicit;
  const layerId = String(detail.layerId || '').trim().toLowerCase();
  if (MAP_LAYER_EXPRESSIONS[layerId]) return MAP_LAYER_EXPRESSIONS[layerId];
  const text = `${detail.text || ''} ${detail.name || ''} ${detail.kind || ''}`;
  const category = classifyHermesTask(text);
  if (category !== 'thinking') return HERMES_EXPRESSIONS[category] || category;
  if (detail.trackedEntity || String(detail.state || '').toLowerCase() === 'tracking') return 'tracking';
  if (detail.media === 'video') return 'video';
  if (detail.media === 'radio') return 'radio';
  return 'globe';
}

function signalRecords(signals) {
  if (signals instanceof Map) return [...signals.values()];
  return Object.entries(signals || {}).map(([source, value]) => (
    typeof value === 'string' ? { source, expression: value } : { source, ...(value || {}) }
  ));
}

function winningSignal(signals) {
  const records = signalRecords(signals)
    .filter((signal) => signal && signal.active !== false && signal.expression)
    .map((signal) => ({
      ...signal,
      expression: normalizeCloudyExpression(signal.expression),
      priority: Number.isFinite(Number(signal.priority))
        ? Number(signal.priority)
        : (CLOUDY_SOURCE_PRIORITY[signal.source] ?? CLOUDY_SOURCE_PRIORITY.idle),
      sequence: Number(signal.sequence) || 0,
    }));
  records.sort((a, b) => b.priority - a.priority || b.sequence - a.sequence);
  return records[0] || {
    source: 'idle',
    expression: 'happy',
    priority: CLOUDY_SOURCE_PRIORITY.idle,
    sequence: 0,
  };
}

export function resolveCloudyExpression(signals = {}) {
  return winningSignal(signals).expression;
}

/** Compatibility resolver retained for existing imports and focused tests. */
export function resolveHermesExpression({ system = 'idle', conversation = '', taskCategory = '' } = {}) {
  const signals = {};
  if (system === 'offline' || system === 'error') {
    signals.system = { expression: system, priority: CLOUDY_SOURCE_PRIORITY.system };
  } else if (system === 'loading') {
    signals.hermes = { expression: 'loading', priority: CLOUDY_SOURCE_PRIORITY.hermes };
  }
  if (taskCategory && HERMES_EXPRESSIONS[taskCategory]) {
    signals.task = { expression: HERMES_EXPRESSIONS[taskCategory], priority: CLOUDY_SOURCE_PRIORITY.hermes };
  }
  if (conversation && HERMES_EXPRESSIONS[conversation]) {
    signals.conversation = {
      expression: HERMES_EXPRESSIONS[conversation],
      priority: CLOUDY_SOURCE_PRIORITY.hermes + 1,
    };
  }
  return resolveCloudyExpression(signals);
}

export function createCloudyHomeLogoController({
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  ImageCtor = windowRef?.Image || globalThis.Image,
  now = () => Date.now(),
  minHoldMs = 240,
  successHoldMs = 1_200,
  viewerHoldMs = 4_000,
  mapHoldMs = 5_000,
  alertHoldMs = 7_000,
  idleDelayMs = 30_000,
  sleepDelayMs = 300_000,
  sleepTransitionMs = 1_500,
  transitionMs = 150,
  preloadConcurrency = 5,
} = {}) {
  let destroyed = false;
  let current = '';
  let currentPriority = CLOUDY_SOURCE_PRIORITY.idle;
  let changedAt = 0;
  let sequence = 0;
  let requestEpoch = 0;
  let idleIndex = 0;
  let fallbackUrl = '';
  const signals = new Map();
  const timers = new Map();
  const loaded = new Set();
  const loading = new Map();

  const setTimeoutFn = typeof windowRef?.setTimeout === 'function'
    ? windowRef.setTimeout.bind(windowRef)
    : globalThis.setTimeout?.bind(globalThis);
  const clearTimeoutFn = typeof windowRef?.clearTimeout === 'function'
    ? windowRef.clearTimeout.bind(windowRef)
    : globalThis.clearTimeout?.bind(globalThis);
  const image = () => documentRef?.querySelector?.('#hermes-box-logo-slot img');

  const clearTimer = (name) => {
    const timer = timers.get(name);
    if (timer != null) clearTimeoutFn?.(timer);
    timers.delete(name);
  };
  const schedule = (name, callback, delay) => {
    clearTimer(name);
    if (typeof setTimeoutFn !== 'function') return null;
    const timer = setTimeoutFn(() => {
      timers.delete(name);
      if (!destroyed) callback();
    }, Math.max(0, Number(delay) || 0));
    timers.set(name, timer);
    return timer;
  };

  const ensureLoaded = (expression) => {
    const id = normalizeCloudyExpression(expression);
    const url = CLOUDY_EXPRESSION_URLS[id];
    if (loaded.has(id) || typeof ImageCtor !== 'function') return Promise.resolve(url);
    if (loading.has(id)) return loading.get(id);
    const promise = new Promise((resolve, reject) => {
      const preload = new ImageCtor();
      preload.onload = () => {
        loaded.add(id);
        loading.delete(id);
        resolve(url);
      };
      preload.onerror = () => {
        loading.delete(id);
        reject(new Error(`Cloudy expression unavailable: ${id}`));
      };
      preload.src = url;
    });
    loading.set(id, promise);
    return promise;
  };

  const showFallback = (img) => {
    if (!img || destroyed) return;
    clearTimer('swap');
    requestEpoch += 1;
    img.dataset.cloudyExpressionFallback = 'true';
    img.dataset.hermesExpressionFallback = 'true';
    img.style.opacity = '1';
    const configuredFallback = img.dataset.brandLogoFallback || fallbackUrl;
    if (configuredFallback && img.getAttribute?.('src') !== configuredFallback) img.src = configuredFallback;
    current = '';
  };

  const commit = (record, url, epoch) => {
    if (destroyed || epoch !== requestEpoch) return;
    const img = image();
    if (!img) return;
    current = record.expression;
    currentPriority = record.priority;
    changedAt = now();
    img.dataset.hermesTaskLogoManaged = 'true';
    img.dataset.cloudyExpression = record.expression;
    img.dataset.hermesExpression = record.expression;
    img.dataset.cloudySource = record.source;
    delete img.dataset.cloudyExpressionFallback;
    delete img.dataset.hermesExpressionFallback;
    img.alt = `Cloudy — ${record.expression}`;
    img.src = url;
    img.style.opacity = '1';
  };

  const paint = (record) => {
    const epoch = ++requestEpoch;
    const img = image();
    if (!img) return;
    void ensureLoaded(record.expression).then((url) => {
      if (destroyed || epoch !== requestEpoch || image() !== img) return;
      const reducedMotion = windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
      if (reducedMotion || transitionMs <= 0) {
        commit(record, url, epoch);
        return;
      }
      img.style.opacity = '0';
      schedule('swap', () => commit(record, url, epoch), transitionMs / 2);
    }).catch(() => {
      if (destroyed || epoch !== requestEpoch || image() !== img) return;
      showFallback(img);
    });
  };

  const render = ({ immediate = false } = {}) => {
    const record = winningSignal(signals);
    if (record.expression === current) {
      currentPriority = record.priority;
      const img = image();
      if (img) img.dataset.cloudySource = record.source;
      return 0;
    }
    clearTimer('pending-render');
    const critical = record.priority >= CLOUDY_SOURCE_PRIORITY.alert;
    const wait = immediate || critical || !current
      ? 0
      : Math.max(0, minHoldMs - (now() - changedAt));
    if (!wait) paint(record);
    else schedule('pending-render', () => paint(winningSignal(signals)), wait);
    return wait;
  };

  const clearIdleTimers = () => {
    clearTimer('idle-start');
    clearTimer('idle-cycle');
    clearTimer('idle-sleep');
    clearTimer('idle-sleep-finish');
  };

  const setIdleExpression = (expression) => {
    signals.set('idle', {
      source: 'idle',
      expression: normalizeCloudyExpression(expression),
      priority: CLOUDY_SOURCE_PRIORITY.idle,
      sequence: ++sequence,
    });
    render();
  };

  const runIdleCycle = () => {
    const [expression, delay] = IDLE_SEQUENCE[idleIndex % IDLE_SEQUENCE.length];
    idleIndex += 1;
    setIdleExpression(expression);
    schedule('idle-cycle', runIdleCycle, delay);
  };

  const armIdle = () => {
    if ([...signals.keys()].some((source) => source !== 'idle')) return;
    if (!signals.has('idle')) {
      signals.set('idle', {
        source: 'idle',
        expression: 'happy',
        priority: CLOUDY_SOURCE_PRIORITY.idle,
        sequence: ++sequence,
      });
    }
    if (!timers.has('idle-start') && !timers.has('idle-cycle') && !timers.has('idle-sleep')) {
      idleIndex = 0;
      schedule('idle-start', runIdleCycle, idleDelayMs);
      schedule('idle-sleep', () => {
        clearTimer('idle-start');
        clearTimer('idle-cycle');
        setIdleExpression('yawning');
        schedule('idle-sleep-finish', () => setIdleExpression('sleeping'), sleepTransitionMs);
      }, sleepDelayMs);
    }
  };

  const reconcileIdle = () => {
    const active = [...signals.keys()].some((source) => source !== 'idle');
    if (active) {
      signals.delete('idle');
      clearIdleTimers();
    } else {
      armIdle();
    }
  };

  const clearSignal = (source) => {
    clearTimer(`source:${source}`);
    if (!signals.delete(source)) return false;
    reconcileIdle();
    render();
    return true;
  };

  const setSignal = (source, expression, {
    priority = CLOUDY_SOURCE_PRIORITY[source] ?? CLOUDY_SOURCE_PRIORITY.idle,
    ttlMs = 0,
  } = {}) => {
    const record = {
      source,
      expression: normalizeCloudyExpression(expression),
      priority,
      sequence: ++sequence,
    };
    signals.set(source, record);
    reconcileIdle();
    render();
    if (ttlMs > 0) {
      const recordSequence = record.sequence;
      schedule(`source:${source}`, () => {
        if (signals.get(source)?.sequence === recordSequence) clearSignal(source);
      }, ttlMs);
    } else {
      clearTimer(`source:${source}`);
    }
    return record.expression;
  };

  const setConversation = (state, { transientMs = 0 } = {}) => {
    const expression = HERMES_EXPRESSIONS[state] || normalizeCloudyExpression(state);
    return setSignal('conversation', expression, {
      priority: CLOUDY_SOURCE_PRIORITY.hermes + 1,
      ttlMs: transientMs,
    });
  };

  const setTask = (categoryOrText) => {
    const category = HERMES_EXPRESSIONS[categoryOrText] ? categoryOrText : classifyHermesTask(categoryOrText);
    return setSignal('hermes', HERMES_EXPRESSIONS[category] || category, {
      priority: CLOUDY_SOURCE_PRIORITY.hermes,
    });
  };

  const beginTask = (taskText, listeningMs = 420) => {
    clearTimer('listening');
    setConversation('listening');
    schedule('listening', () => {
      clearSignal('conversation');
      setTask(taskText);
    }, listeningMs);
  };

  const finishTask = (state, transientMs, source = 'conversation') => {
    clearTimer('listening');
    clearSignal('hermes');
    clearSignal('conversation');
    return setSignal(source, state, {
      priority: state === 'error' ? CLOUDY_SOURCE_PRIORITY.system : CLOUDY_SOURCE_PRIORITY.hermes + 2,
      ttlMs: transientMs,
    });
  };

  const setViewerActivity = (detail = {}) => {
    const state = String(detail.state || '').toLowerCase();
    if (!state || ['idle', 'clear', 'offline'].includes(state) || detail.active === false) {
      clearSignal('viewer');
      return 'happy';
    }
    return setSignal('viewer', classifyViewerMood(detail.text, state), {
      priority: CLOUDY_SOURCE_PRIORITY.viewer,
      ttlMs: Math.max(0, Number(detail.ttlMs) || viewerHoldMs),
    });
  };

  const setMapActivity = (detail = {}) => {
    const state = String(detail.state || '').toLowerCase();
    const source = detail.source === 'alert' ? 'alert' : 'map';
    if (['idle', 'clear'].includes(state) || detail.active === false) {
      clearSignal(source);
      return 'happy';
    }
    return setSignal(source, classifyCloudyMapActivity(detail), {
      priority: CLOUDY_SOURCE_PRIORITY[source],
      ttlMs: detail.persistent === true
        ? 0
        : Math.max(0, Number(detail.ttlMs) || (source === 'alert' ? alertHoldMs : mapHoldMs)),
    });
  };

  const setSystem = (state, detail = {}) => {
    const normalized = String(state || '').toLowerCase();
    if (!normalized || ['idle', 'ready', 'clear'].includes(normalized)) {
      clearSignal('system');
      clearSignal('system-warning');
      return 'happy';
    }
    const expression = normalized === 'blocked' || normalized === 'permission'
      ? 'lock'
      : normalized === 'warning'
        ? 'hazard'
        : normalizeCloudyExpression(normalized);
    const source = normalized === 'warning' ? 'system-warning' : 'system';
    return setSignal(source, expression, {
      priority: source === 'system-warning'
        ? CLOUDY_SOURCE_PRIORITY.alert
        : CLOUDY_SOURCE_PRIORITY.system,
      ttlMs: Math.max(0, Number(detail.ttlMs) || 0),
    });
  };

  const onHarnessStatus = (event) => {
    const detail = event?.detail || {};
    const system = String(detail.system || 'idle').toLowerCase();
    if (system === 'offline' || system === 'error') setSystem(system);
    else setSystem('idle');
    if (system === 'loading') {
      setSignal('harness', 'loading', { priority: CLOUDY_SOURCE_PRIORITY.hermes });
    } else if (detail.taskCategory) {
      const category = String(detail.taskCategory);
      setSignal('harness', HERMES_EXPRESSIONS[category] || category, {
        priority: CLOUDY_SOURCE_PRIORITY.hermes,
      });
    } else {
      clearSignal('harness');
    }
  };

  const onCloudyState = (event) => {
    const detail = event?.detail || {};
    const source = String(detail.source || '').toLowerCase();
    if (source === 'viewer') setViewerActivity(detail);
    else if (source === 'map' || source === 'media' || source === 'alert') {
      setMapActivity({ ...detail, source });
    } else if (source === 'system') {
      setSystem(detail.state || detail.expression, detail);
    }
  };

  const onMapStackChange = (event) => {
    setMapActivity({
      state: 'map-stack',
      text: event?.detail?.activeId || event?.detail?.stackId || 'globe',
      expression: 'globe',
    });
  };

  const onImageError = () => showFallback(image());
  const managedImage = image();
  if (managedImage) {
    const initialSource = managedImage.dataset.brandLogoFallback
      || managedImage.getAttribute?.('src')
      || managedImage.src
      || '';
    fallbackUrl = String(initialSource).includes('/cloud-expressions/')
      ? DEFAULT_BRAND_FALLBACK
      : initialSource;
    managedImage.dataset.hermesTaskLogoManaged = 'true';
    managedImage.dataset.cloudyExpression = 'loading';
    managedImage.addEventListener?.('error', onImageError);
  }

  documentRef?.addEventListener?.(HERMES_TASK_LOGO_EVENT, onHarnessStatus);
  documentRef?.addEventListener?.(CLOUDY_HOME_EVENT, onCloudyState);
  windowRef?.addEventListener?.('gev:map-stack-changed', onMapStackChange);
  armIdle();
  render({ immediate: true });

  let preloadCursor = 0;
  const preloadWorker = async () => {
    while (!destroyed && preloadCursor < PRELOAD_EXPRESSIONS.length) {
      const id = PRELOAD_EXPRESSIONS[preloadCursor++];
      await ensureLoaded(id).catch(() => {});
    }
  };
  void Promise.all(Array.from(
    { length: Math.max(1, Math.min(Number(preloadConcurrency) || 1, PRELOAD_EXPRESSIONS.length)) },
    preloadWorker,
  ));

  return {
    setConversation,
    setTask,
    beginTask,
    setViewerActivity,
    setMapActivity,
    setSystem,
    listening() { setConversation('listening'); },
    replying() { setConversation('talking'); },
    success() { finishTask('success', successHoldMs); },
    error() { finishTask('error', Math.max(successHoldMs, 1_600), 'system-transient'); },
    clearConversation() {
      clearTimer('listening');
      clearSignal('conversation');
      clearSignal('hermes');
      clearSignal('system-transient');
    },
    get expression() { return current || resolveCloudyExpression(signals); },
    get source() { return winningSignal(signals).source; },
    get priority() { return currentPriority; },
    destroy() {
      destroyed = true;
      requestEpoch += 1;
      for (const name of [...timers.keys()]) clearTimer(name);
      documentRef?.removeEventListener?.(HERMES_TASK_LOGO_EVENT, onHarnessStatus);
      documentRef?.removeEventListener?.(CLOUDY_HOME_EVENT, onCloudyState);
      windowRef?.removeEventListener?.('gev:map-stack-changed', onMapStackChange);
      managedImage?.removeEventListener?.('error', onImageError);
      signals.clear();
      loading.clear();
    },
  };
}

export const createHermesTaskLogoController = createCloudyHomeLogoController;