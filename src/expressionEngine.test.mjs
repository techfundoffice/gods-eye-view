import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPRESSION_IDS,
  EXPRESSION_MANIFEST,
  classifyExpression,
  createExpressionEngine,
  normalizeExpression,
} from '../public/mascot-demo/expressionEngine.js';
import {
  mountExpressionAvatar,
  preloadExpressions,
} from '../public/mascot-demo/expressionRenderer.js';

function fakeClock() {
  const timers = [];
  return {
    timers,
    setTimeoutFn(fn, ms) {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn(timer) { timer.cleared = true; },
    run(ms) {
      const timer = timers.find((candidate) => !candidate.cleared && candidate.ms === ms);
      assert.ok(timer, `expected active ${ms}ms timer`);
      timer.cleared = true;
      timer.fn();
    },
  };
}

test('manifest contains every supplied expression with stable numbered URLs', () => {
  assert.equal(EXPRESSION_IDS.length, 132);
  assert.equal(new Set(EXPRESSION_IDS).size, 132);
  assert.equal(Object.keys(EXPRESSION_MANIFEST).length, 132);
  assert.equal(EXPRESSION_MANIFEST.happy, '/cloud-expressions/001-happy.svg');
  assert.equal(EXPRESSION_MANIFEST.tracking, '/cloud-expressions/097-tracking.svg');
  assert.equal(EXPRESSION_MANIFEST.trophy, '/cloud-expressions/132-trophy.svg');
});

test('unknown expressions safely fall back to happy', () => {
  assert.equal(normalizeExpression('coding'), 'coding');
  assert.equal(normalizeExpression('mouthO'), 'mouthO');
  assert.equal(normalizeExpression('MOUTHO'), 'mouthO');
  assert.equal(normalizeExpression('../secret'), 'happy');
  assert.equal(normalizeExpression(), 'happy');
});

test('classifier maps input, task, domain, result, and priority states', () => {
  assert.equal(classifyExpression('input', { text: 'hello' }), 'listening');
  assert.equal(classifyExpression('input', { paused: true }), 'waiting');
  assert.equal(classifyExpression('input', { text: 'x'.repeat(400) }), 'reading');
  assert.equal(classifyExpression('task', { text: 'debug this JavaScript API' }), 'coding');
  assert.equal(classifyExpression('task', { text: 'show hurricane forecast' }), 'hurricane');
  assert.equal(classifyExpression('task', { text: 'track military flights' }), 'military');
  assert.equal(classifyExpression('result', { ok: true }), 'success');
  assert.equal(classifyExpression('task', { text: 'make a video', offline: true }), 'offline');
  assert.equal(classifyExpression('task', { text: 'make a video', permission: false }), 'lock');
  assert.equal(classifyExpression('task', { text: 'make a video', error: true }), 'error');
});

test('processing advances from thinking to loading to longtask', () => {
  const clock = fakeClock();
  const engine = createExpressionEngine({
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    idleDelayMs: 30_000,
    sleepDelayMs: 300_000,
  });
  engine.setState('processing');
  assert.equal(engine.expression, 'thinking');
  clock.run(2_000);
  assert.equal(engine.expression, 'loading');
  clock.run(10_000);
  assert.equal(engine.expression, 'longtask');
  engine.destroy();
});

test('idle progression, return greeting, and cleanup are deterministic', () => {
  const clock = fakeClock();
  const seen = [];
  const engine = createExpressionEngine({
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    idleDelayMs: 30,
    sleepDelayMs: 300,
    blinkIntervalMs: 4,
    resultHoldMs: 8,
  });
  engine.subscribe(({ expression }) => seen.push(expression));
  engine.setState('idle');
  clock.run(30);
  assert.equal(engine.expression, 'halfblink');
  clock.run(4);
  assert.equal(engine.expression, 'blink');
  engine.setState('activity');
  assert.equal(engine.expression, 'greeting');
  clock.run(8);
  assert.equal(engine.expression, 'happy');
  engine.destroy();
  const count = seen.length;
  for (const timer of clock.timers.filter((item) => !item.cleared)) timer.fn();
  assert.equal(seen.length, count);
});

test('idle progression reaches yawning and sleeping after the long idle threshold', () => {
  const clock = fakeClock();
  const engine = createExpressionEngine({
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    idleDelayMs: 30,
    sleepDelayMs: 300,
    blinkIntervalMs: 4,
  });
  engine.setState('idle');
  clock.run(300);
  assert.equal(engine.expression, 'yawning');
  clock.run(4);
  assert.equal(engine.expression, 'sleeping');
  engine.destroy();
});

test('preloader loads all 132 canonical assets with bounded workers', async () => {
  let active = 0;
  let peak = 0;
  class FakeImage {
    set src(_value) {
      active += 1;
      peak = Math.max(peak, active);
      queueMicrotask(() => {
        active -= 1;
        this.onload();
      });
    }
  }
  const loaded = await preloadExpressions({ ImageCtor: FakeImage, concurrency: 5 });
  assert.equal(loaded.size, 132);
  assert.equal([...loaded.values()].every(({ ok }) => ok), true);
  assert.ok(peak <= 5);
});

test('renderer falls back to happy when an expression asset fails', () => {
  const listeners = new Map();
  const image = {
    style: {},
    dataset: {},
    src: '',
    alt: '',
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: (name) => listeners.delete(name),
  };
  const engine = {
    subscribe(listener) {
      listener({ expression: 'error', url: '/missing.svg', reason: 'test' });
      return () => {};
    },
  };
  const renderer = mountExpressionAvatar({
    engine,
    image,
    windowRef: { matchMedia: () => ({ matches: true }) },
  });
  assert.equal(image.dataset.expression, 'error');
  listeners.get('error')();
  assert.equal(image.dataset.expression, 'happy');
  assert.equal(image.src, EXPRESSION_MANIFEST.happy);
  renderer.destroy();
  assert.equal(listeners.has('error'), false);
});
