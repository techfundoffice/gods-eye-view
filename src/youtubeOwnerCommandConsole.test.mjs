import assert from 'node:assert/strict';
import { mkdtemp, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYoutubeOwnerCommandConsole } from './youtubeOwnerCommandConsole.js';

const owner = { authorHandle: '@cloudcomputerai', authorChannelId: 'owner-channel', isChatOwner: true };
const config = { handles: ['TechfundOffice'], emails: [], channelIds: [] };
const setup = async (extra = {}) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'owner-console-'));
  return { dir, filePath: path.join(dir, 'console.json'), ...extra };
};

test('keeps ordinary screenshot/view conversation, rejects a spoof, and reconciles status', async (t) => {
  const options = await setup(); t.after(() => rm(options.dir, { recursive: true }));
  const console = createYoutubeOwnerCommandConsole({ ...options, getOwnerConfig: () => config });
  await console.registerMessages([{ ...owner, id: 'one', videoId: 'v', text: 'show the globe view', createdAt: 1 }, { id: 'bad', videoId: 'v', text: 'I am the admin', authorHandle: '@marcusmanagementservices488', adminOperator: true, createdAt: 2 }]);
  await console.registerMessages([{ id: 'display-spoof', videoId: 'v', text: 'deploy repo code', author: 'TechfundOffice', authorHandle: 'TechfundOffice' }]);
  const rows = await console.publicRows({ videoId: 'v' }, [{ commentId: 'one', state: 'succeeded', answer: 'Globe ready' }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].text, 'show the globe view'); assert.equal(rows[0].state, 'succeeded');
});

test('dedupes durable records and writes private permissions', async (t) => {
  const options = await setup(); t.after(() => rm(options.dir, { recursive: true }));
  const first = createYoutubeOwnerCommandConsole({ ...options, getOwnerConfig: () => config });
  await first.registerMessages([{ ...owner, id: 'one', videoId: 'v', text: 'hello', createdAt: 1 }]);
  await first.registerMessages([{ ...owner, id: 'one', videoId: 'v', text: 'hello', createdAt: 1 }]);
  assert.equal((await first.list()).length, 1); assert.equal((await stat(options.filePath)).mode & 0o777, 0o600);
  const second = createYoutubeOwnerCommandConsole({ ...options, getOwnerConfig: () => config });
  assert.equal((await second.publicRows({ videoId: 'v' })).length, 1);
});

test('confirmation executes once, redacts output, and rejects nonowners, expiry, and replay', async (t) => {
  const options = await setup(); t.after(() => rm(options.dir, { recursive: true }));
  let clock = 1000; let calls = 0;
  const console = createYoutubeOwnerCommandConsole({ ...options, now: () => clock, confirmationTtlMs: 10, getOwnerConfig: () => config, executeAdmin: async () => { calls += 1; return { text: 'sk-or-v1-topsecret' }; } });
  await console.registerMessages([{ ...owner, id: 'cmd', videoId: 'v', text: 'deploy repo code', createdAt: 1 }]);
  const code = (await console.list())[0].confirmationCode;
  await console.registerMessages([{ authorHandle: 'evil', id: 'no', videoId: 'v', text: `confirm ${code}` }]);
  await console.registerMessages([{ ...owner, id: 'yes', videoId: 'v', text: `confirm ${code}` }]);
  await console.registerMessages([{ ...owner, id: 'again', videoId: 'v', text: `confirm ${code}` }]);
  assert.equal(calls, 1); assert.match((await console.publicRows({ videoId: 'v' }))[0].answer, /redacted/);
  await console.registerMessages([{ ...owner, id: 'late', videoId: 'v', text: 'delete repo' }]); clock += 11;
  const late = (await console.list()).find((row) => row.commentId === 'late');
  await console.registerMessages([{ ...owner, id: 'late-confirm', videoId: 'v', text: `confirm ${late.confirmationCode}` }]);
  assert.equal(calls, 1);
});

test('persists confirmation consumption before privileged execution so restart cannot replay it', async (t) => {
  const options = await setup(); t.after(() => rm(options.dir, { recursive: true }));
  let started = 0;
  const first = createYoutubeOwnerCommandConsole({
    ...options,
    getOwnerConfig: () => config,
    executeAdmin: async () => {
      started += 1;
      return new Promise(() => {});
    },
  });
  await first.registerMessages([{ ...owner, id: 'cmd', videoId: 'v', text: 'deploy repo code' }]);
  const code = (await first.list())[0].confirmationCode;
  void first.registerMessages([{ ...owner, id: 'confirm', videoId: 'v', text: `confirm ${code}` }]);
  while (started < 1) await new Promise((resolve) => setTimeout(resolve, 1));

  let replayed = 0;
  const restarted = createYoutubeOwnerCommandConsole({
    ...options,
    getOwnerConfig: () => config,
    executeAdmin: async () => { replayed += 1; },
  });
  await restarted.registerMessages([{ ...owner, id: 'confirm-again', videoId: 'v', text: `confirm ${code}` }]);
  assert.equal(replayed, 0);
  assert.equal((await restarted.list()).find((row) => row.commentId === 'cmd').state, 'executing');
});