import {
  EXPRESSION_IDS,
  EXPRESSION_MANIFEST,
  classifyExpression,
  createExpressionEngine,
} from './expressionEngine.js';
import { mountExpressionAvatar, preloadExpressions } from './expressionRenderer.js';

const $ = (selector) => document.querySelector(selector);
const engine = createExpressionEngine();
const renderer = mountExpressionAvatar({
  engine,
  image: $('#mascot-image'),
  status: $('#expression-status'),
});

const lifecycleButton = $('#run-lifecycle');
const sampleInput = $('#sample-input');
const gallery = $('#expression-gallery');
const preloadStatus = $('#preload-status');

for (const button of document.querySelectorAll('[data-state]')) {
  button.addEventListener('click', () => {
    const meta = button.dataset.meta ? JSON.parse(button.dataset.meta) : {};
    engine.setState(button.dataset.state, meta);
  });
}

$('#inspect-text').addEventListener('click', () => {
  const text = sampleInput.value.trim();
  const expression = classifyExpression('task', { text });
  engine.setExpression(expression, 'text match');
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
lifecycleButton.addEventListener('click', async () => {
  lifecycleButton.disabled = true;
  engine.setState('input', { text: sampleInput.value || 'Build a weather map' });
  await wait(900);
  engine.setState('input', { paused: true });
  await wait(700);
  engine.setState('processing');
  await wait(2_200);
  engine.setExpression(classifyExpression('task', { text: sampleInput.value || 'Build a weather map' }), 'task');
  await wait(1_200);
  engine.setState('result', { ok: true });
  await wait(1_800);
  lifecycleButton.disabled = false;
});

for (const id of EXPRESSION_IDS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'expression-card';
  button.setAttribute('aria-label', `Show ${id} expression`);
  const image = document.createElement('img');
  image.loading = 'lazy';
  image.src = EXPRESSION_MANIFEST[id];
  image.alt = '';
  const label = document.createElement('span');
  label.textContent = id;
  button.append(image, label);
  button.addEventListener('click', () => engine.setExpression(id, 'gallery'));
  gallery.append(button);
}

void preloadExpressions({
  concurrency: 8,
  onProgress: ({ loaded, total }) => {
    preloadStatus.textContent = `Preloading mascot pack · ${loaded}/${total}`;
  },
}).then((results) => {
  const failures = [...results.values()].filter(({ ok }) => !ok).length;
  preloadStatus.textContent = failures
    ? `Mascot pack ready with ${failures} asset fallback${failures === 1 ? '' : 's'}`
    : `All ${results.size} expressions preloaded`;
});

window.addEventListener('pagehide', () => {
  renderer.destroy();
  engine.destroy();
}, { once: true });
