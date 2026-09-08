import test from 'node:test';
import assert from 'node:assert/strict';
import { maybeRunGlobeAction, initHermesBoxChat } from './hermesBoxChat.js';

test('maybeRunGlobeAction starts and stops the Hermes auto-pilot director', async () => {
  const calls = [];
  const director = {
    start: () => {
      calls.push('start');
      return { ok: true, reply: 'Auto-pilot on. Drop a city — or I will pick the next one.' };
    },
    stop: () => {
      calls.push('stop');
      return { ok: true, reply: 'Auto-pilot off' };
    },
  };
  const start = await maybeRunGlobeAction('/auto-pilot', {}, async () => ({ ok: true }), { director });
  assert.equal(start.autoPilot, 'start');
  assert.equal(start.tool, undefined);
  assert.match(start.reply, /Auto-pilot on/);
  const nl = await maybeRunGlobeAction('run on autopilot', {}, async () => ({ ok: true }), { director });
  assert.equal(nl.autoPilot, 'start');
  const stop = await maybeRunGlobeAction('stop autopilot', {}, async () => ({ ok: true }), { director });
  assert.equal(stop.autoPilot, 'stop');
  assert.equal(stop.reply, 'Auto-pilot off');
  assert.deepEqual(calls, ['start', 'start', 'stop']);
});

test('maybeRunGlobeAction executes slash commands via injected runner', async () => {
  const calls = [];
  const runner = async (name, args) => {
    calls.push({ name, args });
    return { ok: true, name };
  };

  const flyResult = await maybeRunGlobeAction('/fly Tokyo', {}, runner);
  assert.equal(flyResult?.ok, true);
  assert.equal(flyResult?.command, '/fly');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'fly_to_location');
  assert.equal(calls[0].args.query, 'Tokyo');
  assert.equal(calls[0].args.waitForArrival, true);

  const styleResult = await maybeRunGlobeAction('/style-thermal', {}, runner);
  assert.equal(styleResult?.ok, true);
  assert.equal(calls[1].name, 'set_visual_style');
  assert.equal(calls[1].args.style, 'thermal');
});

test('maybeRunGlobeAction executes natural language navigation', async () => {
  const calls = [];
  const runner = async (name, args) => {
    calls.push({ name, args });
    return { ok: true, name };
  };

  const navResult = await maybeRunGlobeAction('fly to Paris', {}, runner);
  assert.equal(navResult?.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'fly_to_location');
  assert.equal(calls[0].args.query, 'Paris');

  const globeResult = await maybeRunGlobeAction('show whole globe', {}, runner);
  assert.equal(globeResult?.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, 'zoom_to_globe');

  // Verify assistant conversational patterns also trigger actions
  const assistantNav = await maybeRunGlobeAction('Flying to Tokyo, Japan now! Where to next?', {}, runner);
  assert.equal(assistantNav?.ok, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].name, 'fly_to_location');
  assert.equal(calls[2].args.query, 'Tokyo, Japan');
});

test('maybeRunGlobeAction handles natural language layer toggling', async () => {
  const calls = [];
  const runner = async (name, args) => {
    calls.push({ name, args });
    return { ok: true, name };
  };

  await maybeRunGlobeAction('enable earthquakes', {}, runner);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'set_layer_visibility');
  assert.equal(calls[0].args.layerId, 'earthquakes');
  assert.equal(calls[0].args.enabled, true);

  await maybeRunGlobeAction('turn off flights', {}, runner);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, 'set_layer_visibility');
  assert.equal(calls[1].args.layerId, 'flights');
  assert.equal(calls[1].args.enabled, false);

  // Assistant affirmative reply
  await maybeRunGlobeAction('Flight tracking layer toggled OFF. Air traffic vectors are hidden.', {}, runner);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].name, 'set_layer_visibility');
  assert.equal(calls[2].args.layerId, 'flights');
  assert.equal(calls[2].args.enabled, false);
});

test('ask executes globe action triggered by assistant response', async () => {
  const calls = [];
  const runner = async (name, args) => {
    calls.push({ name, args });
    return { ok: true, name };
  };

  const mockStorage = { getItem: () => null, setItem: () => {} };
  const makeEl = (id = '') => ({
    id,
    dataset: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    setAttribute: () => {},
    getAttribute: () => null,
    append: () => {},
    remove: () => {},
    replaceChildren: () => {},
    scrollIntoView: () => {},
    focus: () => {},
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    style: {},
  });
  const elements = {
    'hermes-agent-card': makeEl('hermes-agent-card'),
    'hermes-box-chat': makeEl('hermes-box-chat'),
    'hermes-box-thread': makeEl('hermes-box-thread'),
    'hermes-box-empty': makeEl('hermes-box-empty'),
    'hermes-box-input': makeEl('hermes-box-input'),
    'hermes-box-send': makeEl('hermes-box-send'),
  };
  const mockDoc = {
    getElementById: (id) => elements[id] || makeEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const mockWindow = {
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout: (id) => clearTimeout(id),
  };

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      reply: 'Flying to Tokyo, Japan now! Where to next?',
      source: 'hermes-cli',
    }),
  });

  const chat = initHermesBoxChat({
    documentRef: mockDoc,
    windowRef: mockWindow,
    storage: mockStorage,
    actionRunner: runner,
    fetchImpl: fakeFetch,
  });

  // Prompt does not trigger a client action on its own:
  const result = await chat.ask('Where are we heading?');
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'fly_to_location');
  assert.equal(calls[0].args.query, 'Tokyo, Japan');
});

test('initHermesBoxChat binds runner and exposes setRunner when DOM elements exist', () => {
  const mockStorage = {
    getItem: () => null,
    setItem: () => {},
  };
  const makeEl = (id = '') => ({
    id,
    dataset: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    setAttribute: () => {},
    getAttribute: () => null,
    append: () => {},
    remove: () => {},
    replaceChildren: () => {},
    scrollIntoView: () => {},
    focus: () => {},
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    style: {},
  });

  const elements = {
    'hermes-agent-card': makeEl('hermes-agent-card'),
    'hermes-box-chat': makeEl('hermes-box-chat'),
    'hermes-box-thread': makeEl('hermes-box-thread'),
    'hermes-box-empty': makeEl('hermes-box-empty'),
    'hermes-box-input': makeEl('hermes-box-input'),
    'hermes-box-send': makeEl('hermes-box-send'),
  };

  const mockDoc = {
    getElementById: (id) => elements[id] || makeEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const mockWindow = {
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout: (id) => clearTimeout(id),
  };

  const chat = initHermesBoxChat({
    documentRef: mockDoc,
    windowRef: mockWindow,
    storage: mockStorage,
  });

  assert.ok(chat);
  assert.equal(typeof chat.setRunner, 'function');
  assert.equal(typeof chat.ask, 'function');
});

test('Cloudy STOP persists the user stop and scheduled boot callbacks cannot restart it', async () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  const listeners = new Map();
  const makeEl = (id = '') => ({
    id,
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    getAttribute: () => null,
    append() {},
    remove() {},
    replaceChildren() {},
    scrollIntoView() {},
    focus() {},
    addEventListener(type, listener) { listeners.set(`${id}:${type}`, listener); },
    querySelector: () => null,
    querySelectorAll: () => [],
    style: {},
  });
  const elements = Object.fromEntries([
    'hermes-agent-card',
    'hermes-box-chat',
    'hermes-box-thread',
    'hermes-box-empty',
    'hermes-box-input',
    'hermes-box-send',
    'hermes-box-stop-cloudy',
  ].map((id) => [id, makeEl(id)]));
  const scheduled = [];
  const fetchCalls = [];
  const mockWindow = {
    sessionStorage: storage,
    setTimeout(fn) { scheduled.push(fn); return scheduled.length; },
    clearTimeout() {},
    fetch: async (url, options = {}) => {
      fetchCalls.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ present: false }) };
    },
    __gevAutoPilot: {
      stop() {},
      start() {},
      isRunning: () => false,
    },
  };
  const mockDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };

  const chat = initHermesBoxChat({
    documentRef: mockDoc,
    windowRef: mockWindow,
    storage,
    fetchImpl: mockWindow.fetch,
  });
  assert.equal(typeof chat.stopCloudy, 'function');

  listeners.get('hermes-box-stop-cloudy:click')({
    preventDefault() {},
    stopPropagation() {},
  });
  await mockWindow.__gevCloudyStopRequest;

  assert.equal(values.get('gev:cloudy-stopped'), '1');
  assert.equal(values.get('gev:auto-pilot-user-stop'), '1');
  assert.equal(values.get('gev:auto-pilot'), 'off');
  assert.equal(chat.director.isRunning(), false);
  const stopCalls = fetchCalls.filter((entry) => entry.url === '/api/admin/hermes-live-broadcast/stop');
  assert.equal(stopCalls.length, 1);
  assert.equal(stopCalls[0].options.method, 'POST');
  assert.equal(stopCalls[0].options.headers['X-GEV-Admin'], '1');

  for (const callback of scheduled.splice(0)) await callback();
  assert.equal(chat.director.isRunning(), false);
  assert.equal(values.get('gev:auto-pilot-user-stop'), '1');
});
