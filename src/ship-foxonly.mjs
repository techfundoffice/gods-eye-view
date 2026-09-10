import { pixelRebrandToFile } from './ccaiPixelRebrand.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const cwd = '/home/runner/workspace';
const src = path.join(cwd, '.gev-cache/ccai-pixel-rebrand-tmp/clean-src.jpg');
const id = randomUUID();
const out = path.join(cwd, 'public/screenshot-player', `${id}.jpg`);
const result = await pixelRebrandToFile(src, out, {});
console.log(JSON.stringify({ id, url: `/screenshot-player/${id}.jpg`, bytes: result.buffer.length, method: result.method, regions: result.regions }, null, 2));
const statePath = path.join(cwd, '.gev-cache/screenshot-player.json');
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
state.playlist = Array.isArray(state.playlist) ? state.playlist : [];
state.playlist.push({
  id,
  title: 'Cloud Computer AI Weather · LIVE REBRAND · Flash Flood Warnings Remain for Central Kentucky and Southern Indiana',
  url: `/screenshot-player/${id}.jpg`,
  uploadedAt: new Date().toISOString(),
  source: 'weather-desk-pixel-rebrand',
  captionFingerprint: 'fox-only-v4',
});
while (state.playlist.length > 2) state.playlist.shift();
fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
try {
  const desk = JSON.parse(fs.readFileSync(path.join(cwd, '.gev-cache/ccai-weather-desk.json'), 'utf8'));
  desk.lastFrameItem = { id, title: state.playlist.at(-1).title, url: state.playlist.at(-1).url, uploadedAt: state.playlist.at(-1).uploadedAt };
  fs.writeFileSync(path.join(cwd, '.gev-cache/ccai-weather-desk.json'), `${JSON.stringify(desk, null, 2)}\n`);
} catch {}
console.log('PLAYLIST_NEWEST', state.playlist.at(-1).url);
