import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SCREENSHOT_PLAYER_DEFAULT_SIZE,
  SCREENSHOT_PLAYER_FLOAT_SIZES,
  SCREENSHOT_PLAYER_ROOT_ID,
  SCREENSHOT_PLAYER_SIZES,
  SCREENSHOT_PLAYER_STORAGE_KEY,
  orderedScreenshotQueue,
  newestScreenshotIndex,
  SCREENSHOT_PLAYER_CURRENT_ONLY,
  readScreenshotMinimized,
  readScreenshotSize,
  writeScreenshotMinimized,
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

test('screenshot player defaults to medium and expanded unless preferences were stored', () => {
  const storage = fakeStorage();
  assert.equal(readScreenshotSize(storage), SCREENSHOT_PLAYER_DEFAULT_SIZE);
  assert.equal(readScreenshotMinimized(storage), false);
  writeScreenshotSize('sm', storage);
  assert.equal(readScreenshotSize(storage), 'sm');
  writeScreenshotMinimized(true, storage);
  assert.equal(readScreenshotMinimized(storage), true);
  assert.equal(readScreenshotSize(storage), 'sm');
  writeScreenshotSize('md', storage);
  assert.equal(readScreenshotMinimized(storage), true);
  writeScreenshotSize('lg', storage);
  assert.equal(readScreenshotSize(storage), 'lg');
  assert.equal(
    readScreenshotSize(fakeStorage({ [SCREENSHOT_PLAYER_STORAGE_KEY]: JSON.stringify({ size: 'fs' }) })),
    SCREENSHOT_PLAYER_DEFAULT_SIZE,
  );
  assert.deepEqual(SCREENSHOT_PLAYER_FLOAT_SIZES, ['sm', 'md', 'lg']);
  assert.deepEqual(SCREENSHOT_PLAYER_SIZES, ['sm', 'md', 'lg', 'fs']);
});

test('queue lists every remaining slide in playback order', () => {
  const playlist = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(orderedScreenshotQueue(playlist, 1).map((item) => item.id), ['c', 'a']);
  assert.deepEqual(orderedScreenshotQueue([playlist[0]], 0), []);
});

test('Screenshot Player is anchored above the Weather Desk, not inside the top media rail', () => {
  const html = readFileSync('index.html', 'utf8');
  const css = readFileSync('style.css', 'utf8');
  const main = readFileSync('src/main.js', 'utf8');
  assert.match(
    html,
    /id="broadcast-lower-third"[\s\S]*id="gev-screenshot-player-anchor"[\s\S]*id="gev-screenshot-player"/,
  );
  assert.ok(
    html.indexOf('id="gev-screenshot-player-anchor"') < html.indexOf('class="gev-home-video-rail"'),
    'the bottom anchor must be outside and before the title-bar media rail',
  );
  assert.match(css, /#gev-screenshot-player-anchor\s*\{[\s\S]*position:\s*fixed/);
  assert.match(css, /var\(--broadcast-lower-third-height,\s*5rem\)/);
  assert.match(css, /var\(--broadcast-lower-third-height,\s*5rem\)[\s\S]*\+\s*2px/);
  assert.match(css, /#gev-screenshot-player-anchor > #gev-screenshot-player\s*\{[\s\S]*padding:\s*5px 5px 3px/);
  assert.match(css, /body\.recording-mode #gev-screenshot-player-anchor/);
  assert.equal(
    [...main.matchAll(/initScreenshotPlayer\(document\)/g)].length,
    1,
    'the player must initialize exactly once',
  );
  assert.ok(
    main.indexOf('initScreenshotPlayer(document)') < main.indexOf('async function init()'),
    'the player must initialize before the WebGL capability gate',
  );
});

test('Screenshot Player provides separate Large and Fullscreen controls', () => {
  const html = readFileSync('index.html', 'utf8');
  const player = html.match(/id="gev-screenshot-player"[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(
    player,
    /data-home-video-size="lg"[^>]*title="Large"[^>]*aria-label="Large"[^>]*>L<\/button>/,
  );
  assert.match(
    player,
    /data-home-video-size="fs"[^>]*title="Fullscreen"[^>]*aria-label="Fullscreen"[^>]*>F<\/button>/,
  );
  const css = readFileSync('style.css', 'utf8');
  assert.match(css, /--gev-screenshot-player-lg:\s*960px/);
  assert.match(
    css,
    /#gev-screenshot-player-anchor\[data-player-size="lg"\]\s*\{[\s\S]*width:\s*min\(var\(--gev-screenshot-player-lg\),\s*calc\(100vw - 2rem\)\)/,
  );
  assert.match(css, /#gev-screenshot-player\[data-size="lg"\]\s*\{[\s\S]*--gev-screenshot-player-lg/);
  assert.match(css, /#gev-screenshot-player\[data-size="fs"\]\s*\{/);
});
test('current-only air pins to newest and does not imply a rotating queue', () => {
  assert.equal(SCREENSHOT_PLAYER_CURRENT_ONLY, true);
  const playlist = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  assert.equal(newestScreenshotIndex(playlist), 4);
  assert.equal(newestScreenshotIndex([]), -1);
  assert.equal(newestScreenshotIndex(null), -1);
  // Source contract: scheduleSlides must bail in current-only (no carousel of live history).
  const src = readFileSync(new URL('./screenshotPlayer.js', import.meta.url), 'utf8');
  assert.match(src, /if \(currentOnly\) return;/);
  assert.match(src, /LIVE · CURRENT/);
  assert.match(src, /newestScreenshotIndex\(playlist\)/);
});
