/**
 * Hermes Auto-Pilot director — deterministic "Chat Flies the Earth" loop.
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
export const AUTO_PILOT_SEED_CITIES = Object.freeze([
  Object.freeze({ id: 'nyc', label: 'New York', query: 'New York', streetQuery: 'Times Square, New York', latitude: 40.7580, longitude: -73.9855 }),
  Object.freeze({ id: 'tokyo', label: 'Tokyo', query: 'Tokyo', streetQuery: 'Shibuya Crossing, Tokyo', latitude: 35.6595, longitude: 139.7004 }),
  Object.freeze({ id: 'paris', label: 'Paris', query: 'Paris', streetQuery: 'Eiffel Tower, Paris', latitude: 48.8584, longitude: 2.2945 }),
  Object.freeze({ id: 'london', label: 'London', query: 'London', streetQuery: 'Tower Bridge, London', latitude: 51.5055, longitude: -0.0754 }),
  Object.freeze({ id: 'sf', label: 'San Francisco', query: 'San Francisco', streetQuery: 'Golden Gate Bridge, San Francisco', latitude: 37.8199, longitude: -122.4783 }),
  Object.freeze({ id: 'dubai', label: 'Dubai', query: 'Dubai', streetQuery: 'Burj Khalifa, Dubai', latitude: 25.1972, longitude: 55.2744 }),
  Object.freeze({ id: 'austin', label: 'Austin', query: 'Austin', streetQuery: 'Texas State Capitol, Austin', latitude: 30.2747, longitude: -97.7403 }),
  Object.freeze({ id: 'dc', label: 'Washington DC', query: 'Washington DC', streetQuery: 'US Capitol, Washington DC', latitude: 38.8897, longitude: -77.0091 }),
]);

/** Famous close-up hooks. Thermal is a look, not a stacked garnish. */
export const AUTO_PILOT_HOOKS = Object.freeze([
  Object.freeze({
    kind: 'street',
    query: 'Times Square, New York',
    label: 'Times Square',
    line: 'Hook: Times Square at street level. Chat, drop a city.',
  }),
  Object.freeze({
    kind: 'thermal',
    query: 'Eiffel Tower, Paris',
    label: 'Eiffel Tower',
    line: 'Hook: thermal on the Tower. Warm iron over the Seine.',
  }),
  Object.freeze({
    kind: 'street',
    query: 'Shibuya Crossing, Tokyo',
    label: 'Shibuya Crossing',
    line: 'Hook: Shibuya at shoe-leather height.',
  }),
  Object.freeze({ kind: 'orbit', line: 'Soft orbit while I cue the next city.' }),
  Object.freeze({
    kind: 'thermal',
    query: 'Golden Gate Bridge, San Francisco',
    label: 'Golden Gate Bridge',
    line: 'Hook: thermal on the Gate. Orange steel, cold bay.',
  }),
]);

/** Exactly one garnish per episode. Rotate; never stack. */
export const AUTO_PILOT_GARNISHES = Object.freeze([
  Object.freeze({
    kind: 'style',
    id: 'thermal',
    tool: 'set_visual_style',
    args: { style: 'thermal' },
    line: 'Garnish: thermal.',
  }),
  Object.freeze({
    kind: 'style',
    id: 'noir',
    tool: 'set_visual_style',
    args: { style: 'noir' },
    line: 'Garnish: noir.',
  }),
  Object.freeze({
    kind: 'style',
    id: 'anime',
    tool: 'set_visual_style',
    args: { style: 'anime' },
    line: 'Garnish: anime.',
  }),
  Object.freeze({
    kind: 'layer',
    id: 'flights',
    tool: 'set_layer_visibility',
    args: { layerId: 'flights', enabled: true },
    line: 'Garnish: live flights.',
  }),
  Object.freeze({
    kind: 'preset',
    id: 'space-missions',
    tool: 'run_view_preset',
    args: { preset: '/space-missions' },
    line: 'Garnish: space missions.',
  }),
  Object.freeze({
    kind: 'preset',
    id: 'live-contacts',
    tool: 'run_view_preset',
    args: { preset: '/live-contacts' },
    line: 'Garnish: live contacts.',
  }),
]);

const ENGAGE_QUESTIONS = Object.freeze([
  (city) => `Chat — name a city and I will fly there after ${city}.`,
  (city) => `Still with me over ${city}? Type a place for the next hop.`,
  (city) => `Thermal, noir, or a new city? You have about 25 seconds.`,
  (city) => `Where should Hermes go after ${city}?`,
]);

/** Live-show beat (~4–5 min including camera travel). Tests inject shorter values. */
export const AUTO_PILOT_TIMINGS = Object.freeze({
  hookHoldMs: 50_000,
  cityHoldMs: 20_000,
  streetHoldMs: 55_000,
  garnishHoldMs: 60_000,
  engageMs: 25_000,
  orbitFillerMs: 30_000,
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
export function planEpisode(index, lists = {}) {
  const cities = lists.cities || AUTO_PILOT_SEED_CITIES;
  const garnishes = lists.garnishes || AUTO_PILOT_GARNISHES;
  const hooks = lists.hooks || AUTO_PILOT_HOOKS;
  const i = Math.max(0, Number(index) || 0);
  const city = cities[i % cities.length];
  const garnish = garnishes[i % garnishes.length];
  const hook = hooks[i % hooks.length];
  const reset = i % 2 === 0 ? 'default-view' : 'gods-eye-view';
  const question = ENGAGE_QUESTIONS[i % ENGAGE_QUESTIONS.length](city.label);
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

  const runTool = async (name, args) => {
    if (typeof runner !== 'function') {
      return { ok: false, error: 'No globe runner' };
    }
    try {
      return await runner(name, args);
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
    const fly = await runTool('fly_to_location', {
      query: hook.query,
      viewMode: 'close',
      waitForArrival: true,
    });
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

    bubble(`Next stop: ${plan.city.label}.`);
    const overview = await runTool('fly_to_location', {
      query: plan.city.query,
      viewMode: 'overview',
      waitForArrival: true,
    });
    if (!alive(gen)) return;
    if (overview?.ok === false) {
      bubble(`Could not lock ${plan.city.label} — skipping ahead.`);
      return;
    }
    await pause(gen, timings.cityHoldMs);
    if (!alive(gen)) return;

    const street = await runTool('fly_to_location', {
      query: plan.city.streetQuery,
      viewMode: 'close',
      waitForArrival: true,
    });
    if (!alive(gen)) return;
    showStreet(street, plan.city);
    bubble(`Street-level in ${plan.city.label}.`);

    const cctv = await runTool('control_cctv', { action: 'nearest' });
    if (alive(gen)) skipEmpty(cctv, plan.city.label);
    await pause(gen, timings.streetHoldMs);
    if (!alive(gen)) return;

    const garnishResult = await applyGarnish(plan.garnish);
    if (!alive(gen)) return;
    if (plan.garnish.kind === 'layer' && isEmptyOrFallbackResult(garnishResult)) {
      bubble(`Traffic is a ghost town over ${plan.city.label} — one garnish was enough.`);
    } else {
      bubble(plan.garnish.line);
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

  const loop = async (gen) => {
    try {
      while (alive(gen) && episode < maxEpisodes) {
        const plan = planEpisode(episode);
        await runEpisode(gen, plan);
        if (!alive(gen)) break;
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
    getState: () => ({ running, episode, generation }),
    configure,
    waitForIdle: () => loopPromise || Promise.resolve(),
  };
}
