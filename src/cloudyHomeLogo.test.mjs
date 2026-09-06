import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CLOUDY_EXPRESSION_IDS,
  CLOUDY_EXPRESSION_URLS,
  CLOUDY_HOME_EVENT,
  HERMES_TASK_LOGO_EVENT,
  classifyCloudyMapActivity,
  classifyHermesTask,
  classifyViewerMood,
  createCloudyHomeLogoController,
  resolveCloudyExpression,
} from './cloudyHomeLogo.js';

test('right-navigation Cloudy slot keeps only enough top inset to avoid clipping', () => {
  const css = readFileSync('style.css', 'utf8');
  const block = css.match(
    /\/\* === GEV_EAST_CLOUDY_EDGE_TO_EDGE_V1 ===[\s\S]*?\/\* === \/GEV_EAST_CLOUDY_EDGE_TO_EDGE_V1 === \*\//,
  )?.[0] || '';
  assert.match(block, /#hermes-box-chat #hermes-box-logo-slot[\s\S]*padding:\s*0\.35rem 0 0\s*!important/);
  assert.match(block, /height:\s*11\.35rem\s*!important/);
  assert.match(block, /min-height:\s*11\.35rem\s*!important/);
  assert.match(block, /max-height:\s*11\.35rem\s*!important/);
  assert.match(block, /overflow:\s*visible\s*!important/);
  assert.match(block, /img\[src\*="\/cloud-expressions\/"\][\s\S]*object-fit:\s*contain\s*!important/);
  assert.match(block, /object-position:\s*center top\s*!important/);
  assert.match(block, /height:\s*11rem\s*!important/);
  assert.match(block, /transform:\s*none\s*!important/);
});

function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  const setTimeout = (callback, delay = 0) => {
    const timer = { id: ++id, at: now + Math.max(0, Number(delay) || 0), callback };
    timers.set(timer.id, timer);
    return timer.id;
  };
  const clearTimeout = (timerId) => timers.delete(timerId);
  const advance = (ms) => {
    const target = now + ms;
    while (true) {
      const due = [...timers.values()]
        .filter((timer) => timer.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      timers.delete(due.id);
      now = due.at;
      due.callback();
    }
    now = target;
  };
  return { setTimeout, clearTimeout, advance, now: () => now, timers };
}

function fakeEnvironment(clock, { failPattern = null, manualLoads = false } = {}) {
  const documentListeners = new Map();
  const windowListeners = new Map();
  const imageListeners = new Map();
  const attributes = new Map([['src', '/configured-brand.png']]);
  let imageSource = '/configured-brand.png';
  const pendingLoads = new Map();
  const image = {
    dataset: {},
    style: {},
    alt: '',
    get src() { return imageSource; },
    set src(value) {
      imageSource = String(value);
      attributes.set('src', imageSource);
    },
    getAttribute(name) {
      return name === 'src' ? (attributes.get(name) || this.src) : attributes.get(name) || null;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
      if (name === 'src') this.src = String(value);
    },
    addEventListener(name, callback) { imageListeners.set(name, callback); },
    removeEventListener(name) { imageListeners.delete(name); },
  };
  class FakeImage {
    set src(value) {
      if (manualLoads) {
        pendingLoads.set(String(value), this);
        return;
      }
      queueMicrotask(() => {
        if (failPattern?.test(String(value))) this.onerror?.();
        else this.onload?.();
      });
    }
  }
  const documentRef = {
    querySelector: () => image,
    addEventListener(name, callback) { documentListeners.set(name, callback); },
    removeEventListener(name) { documentListeners.delete(name); },
    dispatchEvent(event) { documentListeners.get(event.type)?.(event); },
  };
  const windowRef = {
    Image: FakeImage,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    matchMedia: () => ({ matches: true }),
    addEventListener(name, callback) { windowListeners.set(name, callback); },
    removeEventListener(name) { windowListeners.delete(name); },
  };
  return {
    documentRef,
    windowRef,
    ImageCtor: FakeImage,
    image,
    documentListeners,
    windowListeners,
    imageListeners,
    pendingLoads,
    settleLoad(pattern, success = true) {
      const entry = [...pendingLoads.entries()].find(([url]) => pattern.test(url));
      assert.ok(entry, `expected a pending image matching ${pattern}`);
      pendingLoads.delete(entry[0]);
      if (success) entry[1].onload?.();
      else entry[1].onerror?.();
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('Cloudy manifest allowlists all 132 supplied expression URLs', () => {
  assert.equal(CLOUDY_EXPRESSION_IDS.length, 132);
  assert.equal(Object.keys(CLOUDY_EXPRESSION_URLS).length, 132);
  assert.equal(CLOUDY_EXPRESSION_URLS.happy, '/cloud-expressions/001-happy.svg');
  assert.equal(CLOUDY_EXPRESSION_URLS.mouthO, '/cloud-expressions/005-mouthO.svg');
  assert.equal(CLOUDY_EXPRESSION_URLS.trophy, '/cloud-expressions/132-trophy.svg');
});

test('priority keeps system and alerts above Hermes, map, viewer, and idle', () => {
  assert.equal(resolveCloudyExpression({
    idle: 'happy',
    viewer: 'heart',
    map: 'tracking',
    hermes: 'code',
    alert: 'hazard',
    system: 'offline',
  }), 'offline');
  assert.equal(resolveCloudyExpression({
    viewer: 'heart',
    map: 'cctv',
    hermes: 'thinking',
    alert: 'hazard',
  }), 'hazard');
  assert.equal(resolveCloudyExpression({
    viewer: 'heart',
    map: 'cctv',
    hermes: 'thinking',
  }), 'thinking');
});

test('representative Hermes, viewer mood, and map/media signals map to Cloudy expressions', () => {
  assert.equal(classifyHermesTask('debug the JavaScript API'), 'coding');
  assert.equal(classifyHermesTask('track the live aircraft'), 'flights');
  assert.equal(classifyViewerMood('This view is amazing!', 'comment'), 'heart');
  assert.equal(classifyViewerMood('Why is this happening?', 'reply'), 'confused');
  assert.equal(classifyCloudyMapActivity({ layerId: 'cctv' }), 'cctv');
  assert.equal(classifyCloudyMapActivity({ layerId: 'nws-alerts' }), 'hazard');
  assert.equal(classifyCloudyMapActivity({ trackedEntity: true }), 'tracking');
});

test('controller restores lower-priority state and cancels stale transient expiry', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock);
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
    successHoldMs: 100,
  });
  await flush();
  controller.setViewerActivity({ state: 'comment', text: 'Amazing view', ttlMs: 500 });
  controller.setMapActivity({ state: 'tracking', trackedEntity: true, persistent: true });
  controller.setTask('write code');
  await flush();
  assert.equal(controller.expression, 'code');

  controller.success();
  await flush();
  assert.equal(controller.expression, 'success');
  controller.beginTask('search current news', 10);
  await flush();
  assert.equal(controller.expression, 'listening');
  clock.advance(10);
  await flush();
  assert.equal(controller.expression, 'search');
  clock.advance(100);
  await flush();
  assert.equal(controller.expression, 'search', 'an obsolete success timer must not replace the new task');

  controller.clearConversation();
  await flush();
  assert.equal(controller.expression, 'tracking', 'persistent map activity returns after Hermes clears');
  controller.destroy();
});

test('event inputs honor viewer, alert, and persistent system precedence', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock);
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
  });
  await flush();
  env.documentListeners.get(CLOUDY_HOME_EVENT)?.({
    detail: { source: 'viewer', state: 'comment', text: 'I love this' },
  });
  env.documentListeners.get(CLOUDY_HOME_EVENT)?.({
    detail: { source: 'alert', state: 'warning', layerId: 'nws-alerts' },
  });
  await flush();
  assert.equal(controller.expression, 'hazard');
  env.documentListeners.get(HERMES_TASK_LOGO_EVENT)?.({
    detail: { system: 'offline', taskCategory: 'coding' },
  });
  await flush();
  assert.equal(controller.expression, 'offline');
  assert.equal(env.image.dataset.cloudySource, 'system');
  controller.destroy();
  assert.equal(env.documentListeners.has(CLOUDY_HOME_EVENT), false);
  assert.equal(env.windowListeners.has('gev:map-stack-changed'), false);
});

test('clearing a system warning releases only its warning signal', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock);
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
  });
  await flush();
  controller.setMapActivity({ source: 'alert', layerId: 'nws-alerts', persistent: true });
  controller.setSystem('warning');
  controller.setSystem('clear');
  await flush();
  assert.equal(controller.expression, 'hazard');
  assert.equal(controller.source, 'alert', 'the independent map alert remains active');
  controller.setMapActivity({ source: 'alert', state: 'clear' });
  await flush();
  assert.equal(controller.expression, 'happy');
  controller.destroy();
});

test('a stale failed preload cannot replace a newer system expression', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock, { manualLoads: true });
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
  });
  env.settleLoad(/001-happy/);
  await flush();
  controller.setMapActivity({ layerId: 'cctv', ttlMs: 10_000 });
  controller.setSystem('offline');
  env.settleLoad(/042-offline/);
  await flush();
  assert.equal(controller.expression, 'offline');
  env.settleLoad(/052-cctv/, false);
  await flush();
  assert.equal(controller.expression, 'offline');
  assert.equal(env.image.src, '/cloud-expressions/042-offline.svg');
  assert.equal(env.image.dataset.cloudyExpressionFallback, undefined);
  controller.destroy();
});

test('idle personality progresses through blink, yawn, and sleep', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock);
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
    idleDelayMs: 30,
    sleepDelayMs: 300,
    sleepTransitionMs: 10,
  });
  await flush();
  assert.equal(controller.expression, 'happy');
  clock.advance(30);
  await flush();
  assert.equal(controller.expression, 'halfblink');
  clock.advance(270);
  await flush();
  assert.equal(controller.expression, 'yawning');
  clock.advance(10);
  await flush();
  assert.equal(controller.expression, 'sleeping');
  controller.destroy();
});

test('failed Cloudy assets restore the configured brand fallback', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock, { failPattern: /052-cctv/ });
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    minHoldMs: 0,
    transitionMs: 0,
    preloadConcurrency: 1,
  });
  await flush();
  controller.setMapActivity({ layerId: 'cctv' });
  await flush();
  assert.equal(env.image.src, '/configured-brand.png');
  assert.equal(env.image.dataset.cloudyExpressionFallback, 'true');
  controller.destroy();
});

test('an initial Cloudy failure preserves the already-applied ADMIN brand fallback', async () => {
  const clock = fakeClock();
  const env = fakeEnvironment(clock, { failPattern: /001-happy/ });
  env.image.dataset.brandLogoFallback = '/saved-admin-brand.png';
  const controller = createCloudyHomeLogoController({
    ...env,
    now: clock.now,
    transitionMs: 0,
    preloadConcurrency: 1,
  });
  await flush();
  assert.equal(env.image.src, '/saved-admin-brand.png');
  assert.equal(env.image.dataset.cloudyExpressionFallback, 'true');
  controller.destroy();
});