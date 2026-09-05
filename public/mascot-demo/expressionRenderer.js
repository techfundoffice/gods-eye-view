import { EXPRESSION_IDS, EXPRESSION_MANIFEST, normalizeExpression } from './expressionEngine.js';

export async function preloadExpressions({
  ids = EXPRESSION_IDS,
  concurrency = 8,
  ImageCtor = globalThis.Image,
  onProgress = () => {},
} = {}) {
  const queue = [...new Set(ids.map(normalizeExpression))];
  const loaded = new Map();
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const id = queue[cursor++];
      const url = EXPRESSION_MANIFEST[id];
      const ok = await new Promise((resolve) => {
        if (typeof ImageCtor !== 'function') return resolve(false);
        const image = new ImageCtor();
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      });
      loaded.set(id, { url, ok });
      onProgress({ id, ok, loaded: loaded.size, total: queue.length });
    }
  };
  await Promise.all(Array.from(
    { length: Math.max(1, Math.min(Number(concurrency) || 1, queue.length || 1)) },
    worker,
  ));
  return loaded;
}

export function mountExpressionAvatar({
  engine,
  image,
  status,
  transitionMs = 150,
  windowRef = globalThis,
} = {}) {
  if (!engine || !image) throw new TypeError('engine and image are required');
  let swapTimer = null;
  let current = '';
  const reducedMotion = windowRef.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  image.style.transition = reducedMotion ? 'none' : `opacity ${transitionMs / 2}ms ease`;

  const paint = ({ expression, url, reason }) => {
    const requested = normalizeExpression(expression);
    if (requested === current) return;
    current = requested;
    const commit = (resolvedId, resolvedUrl) => {
      if (current !== requested) return;
      image.src = resolvedUrl;
      image.alt = `Cloud Computer AI mascot — ${resolvedId}`;
      image.dataset.expression = resolvedId;
      image.style.opacity = '1';
      if (status) status.textContent = `${resolvedId} · ${reason}`;
    };
    if (reducedMotion) return commit(requested, url);
    image.style.opacity = '0';
    windowRef.clearTimeout?.(swapTimer);
    swapTimer = windowRef.setTimeout?.(() => commit(requested, url), transitionMs / 2);
  };
  const onError = () => {
    if (current === 'happy') return;
    current = 'happy';
    image.src = EXPRESSION_MANIFEST.happy;
    image.alt = 'Cloud Computer AI mascot — happy';
    image.dataset.expression = 'happy';
    image.style.opacity = '1';
    if (status) status.textContent = 'happy · asset fallback';
  };
  image.addEventListener('error', onError);
  const unsubscribe = engine.subscribe(paint);
  return {
    destroy() {
      unsubscribe();
      windowRef.clearTimeout?.(swapTimer);
      image.removeEventListener('error', onError);
    },
  };
}
