import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';
import { cloudySlashMenuDefault, cloudySlashMenuItems } from './cloudySlashMenu.js';

test('Cloudy dropdown lists /auto-pilot as default above the Skills group', () => {
  const rows = cloudySlashMenuItems();
  assert.equal(cloudySlashMenuDefault(), '/auto-pilot');
  assert.equal(rows[0].command, '/auto-pilot');
  assert.equal(rows[0].default, true);
  assert.equal(rows[0].group, 'default');
  const skills = rows.filter((row) => row.group === 'skills');
  assert.ok(skills.length > 0);
  assert.equal(rows[1].group, 'skills');
  assert.equal(rows[1].groupLabel, 'Skills');
  assert.ok(skills.some((row) => row.command === '/street-level'));
  assert.ok(skills.some((row) => row.command === '/fly'));
  assert.equal(rows.some((row) => row.command === '/autopilot'), false);
});

test('Cloudy picker filters against the flat registry', () => {
  const thermal = cloudySlashMenuItems(PUBLIC_COMMAND_REGISTRY, '/style-th');
  assert.ok(thermal.every((row) => row.command.includes('thermal') || row.command === '/auto-pilot' || row.group === 'skills'));
  assert.ok(thermal.some((row) => row.command === '/style-thermal'));
  const empty = cloudySlashMenuItems(PUBLIC_COMMAND_REGISTRY, '/zzzz-missing');
  assert.equal(empty.length, 0);
});
