import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCREENSHOT_PLAYER_DEFAULT_SIZE,
  SCREENSHOT_PLAYER_ROOT_ID,
  SCREENSHOT_PLAYER_STORAGE_KEY,
  orderedScreenshotQueue,
  readScreenshotSize,
  writeScreenshotSize,
} from './screenshotPlayer.js';

function fakeStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

test('screenshot player follows the home-player naming convention', () => {
  assert.equal(SCREENSHOT_PLAYER_ROOT_ID, 'gev-screenshot-player');
});

test('screenshot player defaults to medium and persists float sizes only', () => {
  const storage = fakeStorage();
  assert.equal(readScreenshotSize(storage), SCREENSHOT_PLAYER_DEFAULT_SIZE);
  writeScreenshotSize('sm', storage);
  assert.equal(readScreenshotSize(storage), 'sm');
  writeScreenshotSize('lg', storage);
  assert.equal(readScreenshotSize(storage), 'sm');
  assert.equal(
    readScreenshotSize(fakeStorage({ [SCREENSHOT_PLAYER_STORAGE_KEY]: JSON.stringify({ size: 'lg' }) })),
    SCREENSHOT_PLAYER_DEFAULT_SIZE,
  );
});

test('queue lists every remaining slide in playback order', () => {
  const playlist = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(orderedScreenshotQueue(playlist, 1).map((item) => item.id), ['c', 'a']);
  assert.deepEqual(orderedScreenshotQueue([playlist[0]], 0), []);
});