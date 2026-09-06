/**
 * Hermes Auto-Pilot director — worldwide traveler show (random cities, rotating GEV abilities).
 * Spine is a scheduler + existing GEV tool calls. Hermes bubbles are copy only;
 * optional LLM banter is never required to keep the show moving.
 *
 * @module autoPilotDirector
 */

import {
  AUTO_PILOT_OFF_REPLY,
  AUTO_PILOT_ON_REPLY,
  isAutoPilotStopRequest,
  parsePublicCommand,
  resolvePublicSlashTool,
} from './youtubePublicCommandPolicy.js';

export { AUTO_PILOT_OFF_REPLY, AUTO_PILOT_ON_REPLY };

/** Hardcoded seed playlist (YouTube chat queue comes later). */
/** Worldwide traveler playlist — random pick, avoid recent repeats. */
export const AUTO_PILOT_SEED_CITIES = Object.freeze([
  Object.freeze({ id: 'nyc', label: 'New York', query: 'New York', streetQuery: 'Times Square, New York', latitude: 40.7580, longitude: -73.9855, vibe: 'neon midnight snack run' }),
  Object.freeze({ id: 'tokyo', label: 'Tokyo', query: 'Tokyo', streetQuery: 'Shibuya Crossing, Tokyo', latitude: 35.6595, longitude: 139.7004, vibe: 'ramen steam and crosswalk theater' }),
  Object.freeze({ id: 'paris', label: 'Paris', query: 'Paris', streetQuery: 'Eiffel Tower, Paris', latitude: 48.8584, longitude: 2.2945, vibe: 'bakery weather and iron lace' }),
  Object.freeze({ id: 'london', label: 'London', query: 'London', streetQuery: 'Tower Bridge, London', latitude: 51.5055, longitude: -0.0754, vibe: 'fog tea and river traffic' }),
  Object.freeze({ id: 'sf', label: 'San Francisco', query: 'San Francisco', streetQuery: 'Golden Gate Bridge, San Francisco', latitude: 37.8199, longitude: -122.4783, vibe: 'cold bay wind and sourdough' }),
  Object.freeze({ id: 'dubai', label: 'Dubai', query: 'Dubai', streetQuery: 'Burj Khalifa, Dubai', latitude: 25.1972, longitude: 55.2744, vibe: 'desert heat meets glass towers' }),
  Object.freeze({ id: 'sydney', label: 'Sydney', query: 'Sydney', streetQuery: 'Sydney Opera House, Sydney', latitude: -33.8568, longitude: 151.2153, vibe: 'harbor light and flat whites' }),
  Object.freeze({ id: 'rio', label: 'Rio de Janeiro', query: 'Rio de Janeiro', streetQuery: 'Christ the Redeemer, Rio de Janeiro', latitude: -22.9519, longitude: -43.2105, vibe: 'sugarloaf sky and beach drums' }),
  Object.freeze({ id: 'cairo', label: 'Cairo', query: 'Cairo', streetQuery: 'Giza Pyramids, Cairo', latitude: 29.9792, longitude: 31.1342, vibe: 'desert dust and ancient geometry' }),
  Object.freeze({ id: 'mumbai', label: 'Mumbai', query: 'Mumbai', streetQuery: 'Gateway of India, Mumbai', latitude: 18.9220, longitude: 72.8347, vibe: 'monsoon spice and sea wall' }),
  Object.freeze({ id: 'lagos', label: 'Lagos', query: 'Lagos', streetQuery: 'Victoria Island, Lagos', latitude: 6.4281, longitude: 3.4219, vibe: 'Atlantic energy and street food smoke' }),
  Object.freeze({ id: 'nairobi', label: 'Nairobi', query: 'Nairobi', streetQuery: 'Nairobi National Park, Nairobi', latitude: -1.3733, longitude: 36.8580, vibe: 'savanna edge of a capital' }),
  Object.freeze({ id: 'singapore', label: 'Singapore', query: 'Singapore', streetQuery: 'Marina Bay Sands, Singapore', latitude: 1.2834, longitude: 103.8607, vibe: 'hawker heat and garden towers' }),
  Object.freeze({ id: 'seoul', label: 'Seoul', query: 'Seoul', streetQuery: 'Gyeongbokgung Palace, Seoul', latitude: 37.5796, longitude: 126.9770, vibe: 'kimchi nights and neon alleys' }),
  Object.freeze({ id: 'bangkok', label: 'Bangkok', query: 'Bangkok', streetQuery: 'Grand Palace, Bangkok', latitude: 13.7500, longitude: 100.4913, vibe: 'canal steam and street noodles' }),
  Object.freeze({ id: 'mexico', label: 'Mexico City', query: 'Mexico City', streetQuery: 'Zocalo, Mexico City', latitude: 19.4326, longitude: -99.1332, vibe: 'high-altitude tacos and volcano air' }),
  Object.freeze({ id: 'lima', label: 'Lima', query: 'Lima', streetQuery: 'Miraflores, Lima', latitude: -12.1196, longitude: -77.0349, vibe: 'Pacific mist and ceviche counters' }),
  Object.freeze({ id: 'buenos', label: 'Buenos Aires', query: 'Buenos Aires', streetQuery: 'Obelisco, Buenos Aires', latitude: -34.6037, longitude: -58.3816, vibe: 'steak nights and tango streets' }),
  Object.freeze({ id: 'reykjavik', label: 'Reykjavik', query: 'Reykjavik', streetQuery: 'Hallgrimskirkja, Reykjavik', latitude: 64.1420, longitude: -21.9266, vibe: 'north wind and geothermal steam' }),
  Object.freeze({ id: 'oslo', label: 'Oslo', query: 'Oslo', streetQuery: 'Oslo Opera House, Oslo', latitude: 59.9075, longitude: 10.7530, vibe: 'fjord light and crisp air' }),
  Object.freeze({ id: 'istanbul', label: 'Istanbul', query: 'Istanbul', streetQuery: 'Hagia Sophia, Istanbul', latitude: 41.0086, longitude: 28.9802, vibe: 'two continents, one spice market' }),
  Object.freeze({ id: 'athens', label: 'Athens', query: 'Athens', streetQuery: 'Acropolis, Athens', latitude: 37.9715, longitude: 23.7267, vibe: 'marble heat and island wind' }),
  Object.freeze({ id: 'marrakech', label: 'Marrakech', query: 'Marrakech', streetQuery: 'Jemaa el-Fnaa, Marrakech', latitude: 31.6258, longitude: -7.9891, vibe: 'souk smoke and desert dusk' }),
  Object.freeze({ id: 'cape', label: 'Cape Town', query: 'Cape Town', streetQuery: 'Table Mountain, Cape Town', latitude: -33.9628, longitude: 18.4098, vibe: 'ocean cliffs and wine-country air' }),
  Object.freeze({ id: 'vancouver', label: 'Vancouver', query: 'Vancouver', streetQuery: 'Stanley Park, Vancouver', latitude: 49.3043, longitude: -123.1443, vibe: 'rainforest city meets Pacific' }),
  Object.freeze({ id: 'chicago', label: 'Chicago', query: 'Chicago', streetQuery: 'Millennium Park, Chicago', latitude: 41.8826, longitude: -87.6226, vibe: 'lake wind and deep-dish skyline' }),
  Object.freeze({ id: 'miami', label: 'Miami', query: 'Miami', streetQuery: 'South Beach, Miami', latitude: 25.7826, longitude: -80.1341, vibe: 'hurricane season gossip and neon' }),
  Object.freeze({ id: 'honolulu', label: 'Honolulu', query: 'Honolulu', streetQuery: 'Waikiki Beach, Honolulu', latitude: 21.2793, longitude: -157.8292, vibe: 'trade winds and poke counters' }),
  Object.freeze({ id: 'auckland', label: 'Auckland', query: 'Auckland', streetQuery: 'Sky Tower, Auckland', latitude: -36.8485, longitude: 174.7633, vibe: 'volcano city and harbor ferries' }),
  Object.freeze({ id: 'hongkong', label: 'Hong Kong', query: 'Hong Kong', streetQuery: 'Victoria Peak, Hong Kong', latitude: 22.2711, longitude: 114.1499, vibe: 'harbor fog and dumpling steam' }),
  Object.freeze({ id: 'taipei', label: 'Taipei', query: 'Taipei', streetQuery: 'Taipei 101, Taipei', latitude: 25.0330, longitude: 121.5654, vibe: 'night market weather' }),
  Object.freeze({ id: 'berlin', label: 'Berlin', query: 'Berlin', streetQuery: 'Brandenburg Gate, Berlin', latitude: 52.5163, longitude: 13.3777, vibe: 'cold history and currywurst' }),
  Object.freeze({ id: 'prague', label: 'Prague', query: 'Prague', streetQuery: 'Charles Bridge, Prague', latitude: 50.0865, longitude: 14.4114, vibe: 'river mist and castle stone' }),
  Object.freeze({ id: 'moscow', label: 'Moscow', query: 'Moscow', streetQuery: 'Red Square, Moscow', latitude: 55.7539, longitude: 37.6208, vibe: 'winter light and onion domes' }),
  Object.freeze({ id: 'delhi', label: 'New Delhi', query: 'New Delhi', streetQuery: 'India Gate, New Delhi', latitude: 28.6129, longitude: 77.2295, vibe: 'monsoon dust and chai stalls' }),
  Object.freeze({ id: 'jakarta', label: 'Jakarta', query: 'Jakarta', streetQuery: 'Monas, Jakarta', latitude: -6.1754, longitude: 106.8272, vibe: 'equator rain and street grill' }),
  Object.freeze({ id: 'manila', label: 'Manila', query: 'Manila', streetQuery: 'Intramuros, Manila', latitude: 14.5896, longitude: 120.9747, vibe: 'bay breeze and jeepney nights' }),
  Object.freeze({ id: 'santiago', label: 'Santiago', query: 'Santiago', streetQuery: 'San Cristobal Hill, Santiago', latitude: -33.4253, longitude: -70.6344, vibe: 'Andes backdrop and city wine' }),
  Object.freeze({ id: 'bogota', label: 'Bogota', query: 'Bogota', streetQuery: 'Monserrate, Bogota', latitude: 4.6055, longitude: -74.0565, vibe: 'high-altitude coffee weather' }),
  Object.freeze({ id: 'lisbon', label: 'Lisbon', query: 'Lisbon', streetQuery: 'Belem Tower, Lisbon', latitude: 38.6916, longitude: -9.2160, vibe: 'atlantic tiles and pastel de nata' }),
]);


/** Famous close-up hooks. Thermal is a look, not a stacked garnish. */
export const AUTO_PILOT_HOOKS = Object.freeze([
  Object.freeze({
    kind: 'street',
    query: 'Times Square, New York',
    label: 'Times Square',
    latitude: 40.7580,
    longitude: -73.9855,
    line: 'Hook: Times Square at street level. Chat, drop a city.',
  }),
  Object.freeze({
    kind: 'thermal',
    query: 'Eiffel Tower, Paris',
    label: 'Eiffel Tower',
    latitude: 48.8584,
    longitude: 2.2945,
    line: 'Hook: thermal on the Tower. Warm iron over the Seine.',
  }),
  Object.freeze({
    kind: 'street',
    query: 'Shibuya Crossing, Tokyo',
    label: 'Shibuya Crossing',
    latitude: 35.6595,
    longitude: 139.7004,
    line: 'Hook: Shibuya at shoe-leather height.',
  }),
  Object.freeze({ kind: 'orbit', line: 'Soft orbit while I cue the next city.' }),
  Object.freeze({
    kind: 'thermal',
    query: 'Golden Gate Bridge, San Francisco',
    label: 'Golden Gate Bridge',
    latitude: 37.8199,
    longitude: -122.4783,
    line: 'Hook: thermal on the Gate. Orange steel, cold bay.',
  }),
]);

/** Rotate god-mode abilities from left-nav / GEV — one per episode, never stack. */
export const AUTO_PILOT_GARNISHES = Object.freeze([
  Object.freeze({ kind: 'style', id: 'thermal', tool: 'set_visual_style', args: { style: 'thermal' }, line: 'Thermal pass — heat map over the city.', traveler: 'Weather-nerd mode: thermal tells the truth about the streets.' }),
  Object.freeze({ kind: 'style', id: 'noir', tool: 'set_visual_style', args: { style: 'noir' }, line: 'Noir grade — travelogue after midnight.', traveler: 'Food-travel night shoot. Shadows do the seasoning.' }),
  Object.freeze({ kind: 'style', id: 'anime', tool: 'set_visual_style', args: { style: 'anime' }, line: 'Anime grade — cartoon skyline flex.', traveler: 'YouTuber thumbnail energy unlocked.' }),
  Object.freeze({ kind: 'style', id: 'surveillance', tool: 'set_visual_style', args: { style: 'surveillance' }, line: 'Surveillance look — ops overlay.', traveler: 'God-mode HUD: we are watching the watchers.' }),
  Object.freeze({ kind: 'style', id: 'retro', tool: 'set_visual_style', args: { style: 'retro' }, line: 'Retro grade — vintage postcard Earth.', traveler: 'Old-film travel channel vibes.' }),
  Object.freeze({ kind: 'style', id: 'snow', tool: 'set_visual_style', args: { style: 'snow' }, line: 'Snow grade — cold-front fantasy.', traveler: 'Weather follower fantasy: instant blizzard aesthetic.' }),
  Object.freeze({ kind: 'layer', id: 'flights', tool: 'set_layer_visibility', args: { layerId: 'flights', enabled: true }, line: 'Flights layer on — sky full of stories.', traveler: 'Every plane is someone else\'s layover.' }),
  Object.freeze({ kind: 'layer', id: 'traffic', tool: 'set_layer_visibility', args: { layerId: 'traffic', enabled: true }, line: 'Traffic layer — pulse of the streets.', traveler: 'Rush hour is the real local cuisine of movement.' }),
  Object.freeze({ kind: 'layer', id: 'vessels', tool: 'set_layer_visibility', args: { layerId: 'ais-live-vessels', enabled: true }, line: 'Live vessels — harbor gossip.', traveler: 'Ships carry spice, weather, and plot twists.' }),
  Object.freeze({ kind: 'layer', id: 'earthquakes', tool: 'set_layer_visibility', args: { layerId: 'earthquakes', enabled: true }, line: 'Earthquakes layer — planet pulse.', traveler: 'Weather follower adjacent: the ground has opinions too.' }),
  Object.freeze({ kind: 'layer', id: 'firms', tool: 'set_layer_visibility', args: { layerId: 'local-firms', enabled: true }, line: 'FIRMS heat — fire weather watch.', traveler: 'Smoke plumes are tonight\'s travel advisory.' }),
  Object.freeze({ kind: 'layer', id: 'satellites', tool: 'set_layer_visibility', args: { layerId: 'satellites', enabled: true }, line: 'Satellites on — orbital neighbors.', traveler: 'Look up: we are not alone in the sky.' }),
  Object.freeze({ kind: 'layer', id: 'military', tool: 'set_layer_visibility', args: { layerId: 'military', enabled: true }, line: 'Military air picture — rare ops glance.', traveler: 'God-eye caution tape: brief look only.' }),
  Object.freeze({ kind: 'preset', id: 'space-missions', tool: 'run_view_preset', args: { preset: '/space-missions' }, line: 'Space missions board.', traveler: 'From street food to orbital tracks in one cut.' }),
  Object.freeze({ kind: 'preset', id: 'live-contacts', tool: 'run_view_preset', args: { preset: '/live-contacts' }, line: 'Live contacts board.', traveler: 'Who else is moving on this board with us?' }),
  Object.freeze({ kind: 'preset', id: 'environmental', tool: 'run_view_preset', args: { preset: '/environmental' }, line: 'Environmental view.', traveler: 'Climate chapter: the planet is the main character.' }),
  Object.freeze({ kind: 'radio', id: 'radio', tool: 'control_radio', args: { action: 'enable' }, line: 'Local radio bed — ear to the city.', traveler: 'Food travel audio: let the dial cook.' }),
  Object.freeze({ kind: 'cctv', id: 'cctv', tool: 'control_cctv', args: { action: 'nearest' }, line: 'Nearest CCTV if the city has eyes.', traveler: 'Street cam snack — skip if the feed is empty.' }),
  Object.freeze({ kind: 'scene', id: 'scene', tool: 'control_scene', args: { action: 'next' }, line: 'Scene next — cinematic cut.', traveler: 'Director mode: one more shot for the vlog.' }),
]);


const ENGAGE_QUESTIONS = Object.freeze([
  (city) => `Chat — where should this globetrotter hop after ${city}?`,
  (city) => `Still hungry for ${city}? Drop a city, a food, or a weather dare.`,
  (city) => `Vote the next continent after ${city}. Wrong answers only welcome.`,
  (city) => `Weather check complete over ${city}. Name the next landing.`,
  (city) => `If this were your food-travel episode, where after ${city}?`,
]);

/** Live-show beat (~4–5 min including camera travel). Tests inject shorter values. */
export const AUTO_PILOT_TIMINGS = Object.freeze({
  hookHoldMs: 28_000,
  cityHoldMs: 14_000,
  streetHoldMs: 32_000,
  garnishHoldMs: 36_000,
  engageMs: 18_000,
  orbitFillerMs: 16_000,
});

const START_NL = /\b(?:run\s+on|start|enable|begin|go\s+on)\s+auto[-\s]?pilot\b/i;
const STOP_NL = /\b(?:stop|disable|end|cancel|quit)\s+auto[-\s]?pilot\b|\bauto[-\s]?pilot\s+off\b|\bturn\s+off\s+auto[-\s]?pilot\b/i;

/**
 * Map slash or natural-language text to start/stop. Unknown text is null.
 * @param {string} value
 * @returns {'start'|'stop'|null}
 */
export function parseAutoPilotIntent(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const slash = resolvePublicSlashTool(text);
  if (slash.ok && slash.autoPilot) return slash.autoPilot;
  const parsed = parsePublicCommand(text);
  if (parsed.recognized && (parsed.command === '/auto-pilot' || parsed.command === '/autopilot')) {
    return isAutoPilotStopRequest(parsed.request) ? 'stop' : 'start';
  }
  if (STOP_NL.test(text)) return 'stop';
  if (START_NL.test(text)) return 'start';
  return null;
}

/**
 * Pure episode plan for the seed playlist.
 * @param {number} index
 * @param {{cities?: object[], garnishes?: object[], hooks?: object[]}} [lists]
 * @returns {{index: number, city: object, garnish: object, hook: object, reset: 'default-view'|'gods-eye-view', question: string}}
 */
export function pickAvoiding(list, recentIds = [], rand = Math.random) {
  const items = Array.isArray(list) ? list : [];
  if (!items.length) return null;
  const recent = new Set((recentIds || []).filter(Boolean));
  const fresh = items.filter((item) => !recent.has(item.id));
  const pool = fresh.length ? fresh : items;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[Math.max(0, idx)];
}

/**
 * Pure episode plan — random worldwide city + ability, avoiding recent repeats.
 * @param {number} index
 * @param {{cities?: object[], garnishes?: object[], hooks?: object[], recentCityIds?: string[], recentGarnishIds?: string[], rand?: function}} [lists]
 */
export function planEpisode(index, lists = {}) {
  const cities = lists.cities || AUTO_PILOT_SEED_CITIES;
  const garnishes = lists.garnishes || AUTO_PILOT_GARNISHES;
  const hooks = lists.hooks || AUTO_PILOT_HOOKS;
  const rand = typeof lists.rand === 'function' ? lists.rand : Math.random;
  const i = Math.max(0, Number(index) || 0);
  const city = pickAvoiding(cities, lists.recentCityIds || [], rand) || cities[0];
  const garnish = pickAvoiding(garnishes, lists.recentGarnishIds || [], rand) || garnishes[0];
  const hook = hooks[Math.floor(rand() * hooks.length) % hooks.length];
  const reset = rand() < 0.5 ? 'default-view' : 'gods-eye-view';
  const question = ENGAGE_QUESTIONS[Math.floor(rand() * ENGAGE_QUESTIONS.length) % ENGAGE_QUESTIONS.length](city.label);
  return { index: i, city, garnish, hook, reset, question };
}

/**
 * Empty / FALLBACK CCTV or traffic results — skip with one line, no retry.
 * @param {object|null|undefined} result
 * @returns {boolean}
 */
export function isEmptyOrFallbackResult(result) {
  if (!result) return true;
  if (result.ok === false) return true;
  if (result.cancelled) return true;
  if (Number(result.cameraCount) === 0) return true;
  const blob = [
    result.error, result.reason, result.source, result.fallback,
    result.state, result.feed, result.label,
  ].filter(Boolean).join(' ');
  return /fallback|unavailable|no camera|empty|key required|no traffic/i.test(blob);
}

function text(value, max = 240) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * @param {object} [options]
 * @param {function} [options.runner]
 * @param {function} [options.say]
 * @param {function} [options.sleep]
 * @param {function} [options.streetView]
 * @param {object} [options.timings]
 * @returns {{start: function, stop: function, isRunning: function, getState: function, configure: function}}
 */
export function createAutoPilotDirector(options = {}) {
  let runner = options.runner;
  let say = options.say;
  let streetView = options.streetView;
  let timings = { ...AUTO_PILOT_TIMINGS, ...(options.timings || {}) };
  const sleepFn = options.sleep || ((ms) => new Promise((resolve) => {
    const t = globalThis.setTimeout?.(resolve, ms);
    if (t == null) resolve();
  }));

  let running = false;
  let generation = 0;
  let episode = 0;
  let previousGarnish = null;
  let loopPromise = null;
  const recentCityIds = [];
  const recentGarnishIds = [];
  const visitLog = [];
  const REMEMBER = 12;
  const hydrateVisitMemory = () => {
    try {
      const raw = globalThis.window?.localStorage?.getItem?.('gev-auto-pilot-visit-log');
      if (!raw) return;
      const rows = JSON.parse(raw);
      if (!Array.isArray(rows)) return;
      for (const row of rows.slice(-40)) {
        if (!row || typeof row !== 'object') continue;
        visitLog.push(row);
        if (row.cityId) recentCityIds.push(String(row.cityId));
        if (row.garnishId) recentGarnishIds.push(String(row.garnishId));
      }
      while (visitLog.length > 80) visitLog.shift();
      while (recentCityIds.length > REMEMBER) recentCityIds.shift();
      while (recentGarnishIds.length > REMEMBER) recentGarnishIds.shift();
    } catch { /* ignore */ }
  };
  hydrateVisitMemory();

  const maxEpisodes = Number.isFinite(Number(options.maxEpisodes))
    ? Math.max(1, Number(options.maxEpisodes))
    : Infinity;

  const configure = (next = {}) => {
    if (typeof next.runner === 'function') runner = next.runner;
    if (typeof next.say === 'function') say = next.say;
    if (typeof next.streetView === 'function') streetView = next.streetView;
    if (next.timings && typeof next.timings === 'object') {
      timings = { ...timings, ...next.timings };
    }
  };

  const alive = (gen) => running && gen === generation;

  const bubble = (message) => {
    const line = text(message, 280);
    if (!line) return;
    try { say?.(line); } catch { /* ignore */ }
  };

  const withTimeout = (promise, ms, label) => {
    const wait = Math.max(1000, Number(ms) || 20000);
    let timer = null;
    const tag = label || 'tool';
    return Promise.race([
      Promise.resolve(promise).finally(() => { if (timer != null) globalThis.clearTimeout?.(timer); }),
      new Promise((resolve) => {
        timer = globalThis.setTimeout?.(() => {
          resolve({ ok: false, error: tag + ' timed out after ' + wait + 'ms', timedOut: true });
        }, wait);
      }),
    ]);
  };

  const runTool = async (name, args) => {
    if (typeof runner !== 'function') {
      return { ok: false, error: 'No globe runner' };
    }
    try {
      const call = runner(name, args);
      // fly_to_location waitForArrival can hang forever if Cesium never settles.
      if (name === 'fly_to_location') {
        return await withTimeout(call, 22000, name);
      }
      return await call;
    } catch (error) {
      return { ok: false, error: error?.message || `${name} failed` };
    }
  };

  const pause = async (gen, ms) => {
    const wait = Math.max(0, Number(ms) || 0);
    if (!wait || !alive(gen)) return;
    await sleepFn(wait);
  };

  const showStreet = (result, fallback) => {
    const dest = {
      latitude: Number(result?.latitude ?? fallback?.latitude),
      longitude: Number(result?.longitude ?? fallback?.longitude),
      label: result?.label || fallback?.label || fallback?.query,
    };
    if (!Number.isFinite(dest.latitude) || !Number.isFinite(dest.longitude)) {
      if (!dest.label) return;
    }
    try { streetView?.(dest); } catch { /* ignore */ }
  };

  const skipEmpty = (result, cityLabel) => {
    if (!isEmptyOrFallbackResult(result)) return false;
    bubble(`Cameras are napping in ${cityLabel} — we will take the streets ourselves.`);
    return true;
  };

  const clearGarnish = async (garnish) => {
    if (!garnish) return;
    if (garnish.kind === 'style') {
      await runTool('set_visual_style', { style: 'normal' });
      return;
    }
    if (garnish.kind === 'layer') {
      await runTool('set_layer_visibility', { layerId: garnish.args.layerId, enabled: false });
      return;
    }
    if (garnish.kind === 'preset') {
      await runTool('set_context_mode', { mode: 'off' });
      return;
    }
    if (garnish.kind === 'radio') {
      await runTool('control_radio', { action: 'disable' });
      return;
    }
    if (garnish.kind === 'cctv') {
      await runTool('control_cctv', { action: 'disable' });
      return;
    }
    if (garnish.kind === 'scene') {
      await runTool('control_scene', { action: 'stop' });
    }
  };

  const applyGarnish = async (garnish) => {
    await clearGarnish(previousGarnish);
    previousGarnish = null;
    if (!garnish) return;
    const result = await runTool(garnish.tool, garnish.args);
    previousGarnish = garnish;
    return result;
  };

  const stopOrbit = async () => {
    await runTool('move_camera', { motion: 'stop' });
  };

  const runHook = async (gen, plan) => {
    const hook = plan.hook;
    if (hook.kind === 'orbit') {
      await runTool('move_camera', {
        motion: 'orbit', direction: 'right', speed: 'slow', mode: 'continuous',
      });
      bubble(hook.line);
      await pause(gen, timings.orbitFillerMs);
      if (alive(gen)) await stopOrbit();
      return;
    }
    const hookArgs = (Number.isFinite(Number(hook.latitude)) && Number.isFinite(Number(hook.longitude)))
      ? { latitude: Number(hook.latitude), longitude: Number(hook.longitude), viewMode: 'close', waitForArrival: false }
      : { query: hook.query, viewMode: 'close', waitForArrival: false };
    let fly = await runTool('fly_to_location', hookArgs);
    if (fly?.ok === false && hookArgs.query && !(Number.isFinite(Number(hook.latitude)) && Number.isFinite(Number(hook.longitude)))) {
      fly = fly; // keep
    } else if (fly?.ok === false && Number.isFinite(Number(hook.latitude)) && Number.isFinite(Number(hook.longitude)) && hookArgs.query) {
      fly = await runTool('fly_to_location', {
        latitude: Number(hook.latitude), longitude: Number(hook.longitude), viewMode: 'close', waitForArrival: false,
      });
    }
    if (!alive(gen)) return;
    if (hook.kind === 'thermal') {
      await runTool('set_visual_style', { style: 'thermal' });
    }
    showStreet(fly, hook);
    bubble(hook.line);
    await pause(gen, timings.hookHoldMs);
    if (hook.kind === 'thermal' && alive(gen)) {
      await runTool('set_visual_style', { style: 'normal' });
    }
  };

  const runEpisode = async (gen, plan) => {
    await runHook(gen, plan);
    if (!alive(gen)) return;

    const vibe = plan.city.vibe ? ` — ${plan.city.vibe}` : '';
    bubble(`Next stop: ${plan.city.label}${vibe}.`);
    const hasCoords = Number.isFinite(Number(plan.city.latitude)) && Number.isFinite(Number(plan.city.longitude));
    // Prefer lat/lon for seed cities — geocode/deferred nav was returning ok:false for every stop.
    let overview = hasCoords
      ? await runTool('fly_to_location', {
          latitude: Number(plan.city.latitude),
          longitude: Number(plan.city.longitude),
          viewMode: 'overview',
          waitForArrival: false,
        })
      : await runTool('fly_to_location', {
          query: plan.city.query,
          viewMode: 'overview',
          waitForArrival: false,
        });
    if (!alive(gen)) return;
    if (overview?.ok === false && hasCoords) {
      // Retry once without arrival wait in case complete-callback races.
      overview = await runTool('fly_to_location', {
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        viewMode: 'overview',
        waitForArrival: false,
      });
    }
    if (!alive(gen)) return;
    if (overview?.ok === false && plan.city.query) {
      overview = await runTool('fly_to_location', {
        query: plan.city.query,
        viewMode: 'overview',
        waitForArrival: false,
      });
    }
    if (!alive(gen)) return;
    if (overview?.ok === false) {
      bubble(`Could not lock ${plan.city.label} — skipping ahead.`);
      return;
    }
    await pause(gen, timings.cityHoldMs);
    if (!alive(gen)) return;

    // Prefer seed lat/lon for street pass too — query geocode often locks wrong/fails.
    let street = hasCoords
      ? await runTool('fly_to_location', {
          latitude: Number(plan.city.latitude),
          longitude: Number(plan.city.longitude),
          viewMode: 'close',
          waitForArrival: false,
        })
      : await runTool('fly_to_location', {
          query: plan.city.streetQuery || plan.city.query,
          viewMode: 'close',
          waitForArrival: false,
        });
    if (street?.ok === false && (plan.city.streetQuery || plan.city.query)) {
      street = await runTool('fly_to_location', {
        query: plan.city.streetQuery || plan.city.query,
        viewMode: 'close',
        waitForArrival: false,
      });
    }
    if (street?.ok === false && hasCoords) {
      street = await runTool('fly_to_location', {
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        viewMode: 'close',
        waitForArrival: false,
      });
    }
    if (!alive(gen)) return;
    showStreet(street, plan.city);
    bubble(`Street-level in ${plan.city.label}. Shoes on the ground.`);

    const cctv = await runTool('control_cctv', { action: 'nearest' });
    if (alive(gen)) skipEmpty(cctv, plan.city.label);
    await pause(gen, timings.streetHoldMs);
    if (!alive(gen)) return;

    const garnishResult = await applyGarnish(plan.garnish);
    if (!alive(gen)) return;
    if (plan.garnish.kind === 'layer' && isEmptyOrFallbackResult(garnishResult)) {
      bubble(`Traffic is a ghost town over ${plan.city.label} — one garnish was enough.`);
    } else {
      bubble(plan.garnish.traveler || plan.garnish.line);
    }
    await pause(gen, timings.garnishHoldMs);
    if (!alive(gen)) return;

    bubble(plan.question);
    await pause(gen, timings.engageMs);
    if (!alive(gen)) return;

    await clearGarnish(previousGarnish);
    previousGarnish = null;
    if (plan.reset === 'gods-eye-view') {
      await runTool('zoom_to_globe', {});
      bubble('Back to the whole Earth.');
    } else {
      await runTool('apply_default_view', {});
      bubble('Default view. Next city incoming.');
    }
    await pause(gen, timings.orbitFillerMs);
  };

  const remember = (arr, id) => {
    if (!id) return;
    arr.push(id);
    while (arr.length > REMEMBER) arr.shift();
  };

  const recordVisit = (plan) => {
    const row = {
      at: Date.now(),
      episode,
      cityId: plan.city?.id,
      city: plan.city?.label,
      garnishId: plan.garnish?.id,
      garnish: plan.garnish?.id,
      vibe: plan.city?.vibe || '',
    };
    visitLog.push(row);
    while (visitLog.length > 80) visitLog.shift();
    try {
      globalThis.window?.localStorage?.setItem?.(
        'gev-auto-pilot-visit-log',
        JSON.stringify(visitLog.slice(-40)),
      );
    } catch { /* ignore */ }
    remember(recentCityIds, plan.city?.id);
    remember(recentGarnishIds, plan.garnish?.id);
  };

  const loop = async (gen) => {
    try {
      while (alive(gen) && episode < maxEpisodes) {
        const plan = planEpisode(episode, {
          recentCityIds: [...recentCityIds],
          recentGarnishIds: [...recentGarnishIds],
        });
        await runEpisode(gen, plan);
        if (!alive(gen)) break;
        recordVisit(plan);
        episode += 1;
      }
    } finally {
      if (gen === generation) {
        running = false;
      }
    }
  };

  const start = () => {
    if (running) {
      return { ok: true, already: true, reply: 'Already on auto-pilot.' };
    }
    running = true;
    generation += 1;
    const gen = generation;
    bubble(AUTO_PILOT_ON_REPLY);
    loopPromise = loop(gen);
    return { ok: true, reply: AUTO_PILOT_ON_REPLY };
  };

  const stop = () => {
    const wasRunning = running;
    running = false;
    generation += 1;
    previousGarnish = null;
    void stopOrbit();
    if (wasRunning) bubble(AUTO_PILOT_OFF_REPLY);
    return {
      ok: true,
      stopped: wasRunning,
      reply: AUTO_PILOT_OFF_REPLY,
    };
  };

  return {
    start,
    stop,
    isRunning: () => running,
    getState: () => ({ running, episode, generation, recentCityIds: [...recentCityIds], recentGarnishIds: [...recentGarnishIds], visitLog: visitLog.slice(-20) }),
    configure,
    waitForIdle: () => loopPromise || Promise.resolve(),
  };
}
