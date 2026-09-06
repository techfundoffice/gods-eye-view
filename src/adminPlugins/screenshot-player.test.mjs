import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import plugin, { SCREENSHOT_PLAYER_PLUGIN_ID } from './screenshot-player.js';
import { normalizePluginManifest } from '../adminPluginRegistry.js';

test('Screenshot Player satisfies the ADMIN plugin contract', () => {
  assert.equal(plugin.id, SCREENSHOT_PLAYER_PLUGIN_ID);
  assert.equal(plugin.label, 'Screenshot Player');
  assert.equal(typeof plugin.render, 'function');
});

test('Screenshot Player is registered in the ADMIN manifest', () => {
  const manifest = normalizePluginManifest(JSON.parse(readFileSync('src/adminPlugins/manifest.json', 'utf8')));
  const entry = manifest.find((item) => item.id === SCREENSHOT_PLAYER_PLUGIN_ID);
  assert.ok(entry);
  assert.equal(entry.module, './screenshot-player.js');
});