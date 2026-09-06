import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHermesYoutubeMirror } from './hermesYoutubeMirror.js';
import { createYoutubeHomepageChatMiddleware } from './youtubeHomepageChatServer.js';

const live = { active: true, status: 'live', videoId: 'obs-video', liveChatId: 'obs-chat', generation: 3 };

function tempLedger() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-mirror-')), 'ledger.json');
}

async function settled(mirror) {
  for (let i = 0; i < 30; i += 1) {
    if (!mirror.records().some((row) => row.state === 'pending' || row.state === 'sending')) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test('active externally-created broadcast receives at most two labeled posts', async () => {
  const calls = [];
  const mirror = createHermesYoutubeMirror({
    ledgerPath: tempLedger(),
    discovery: { invalidate() {}, async get() { return live; } },
    poster: { async post(input) {
      calls.push(input);
      return { ok: true, messageId: `yt-${calls.length}` };
    } },
  });
  await mirror.enqueueTurn({ conversationId: 'c', turnId: 'stable', userText: 'hello', assistantText: 'hi' });
  await settled(mirror);
  assert.deepEqual(calls.map((row) => row.text), ['Operator: hello', 'Cloudy: hi']);
  assert.equal(mirror.records().filter((row) => row.state === 'acknowledged').length, 2);
});

test('acknowledged records deduplicate the same turn after restart', async () => {
  const ledgerPath = tempLedger();
  let count = 0;
  const options = {
    ledgerPath,
    discovery: { invalidate() {}, async get() { return live; } },
    poster: { async post() { count += 1; return { ok: true, messageId: `id-${count}` }; } },
  };
  const first = createHermesYoutubeMirror(options);
  await first.enqueueTurn({ conversationId: 'c', turnId: 't', userText: 'u', assistantText: 'a' });
  await settled(first);
  const restarted = createHermesYoutubeMirror(options);
  await restarted.enqueueTurn({ conversationId: 'c', turnId: 't', userText: 'u', assistantText: 'a' });
  await settled(restarted);
  assert.equal(count, 2);
  assert.equal(restarted.isConfirmedMessageId('id-1'), true);
  assert.equal(restarted.isConfirmedMessageId('unrelated-owner-comment'), false);
});

test('restart dedupe survives a process-local generation change for same video and chat', async () => {
  const ledgerPath = tempLedger();
  let count = 0;
  const poster = { async post() { count += 1; return { ok: true, messageId: `id-${count}` }; } };
  const first = createHermesYoutubeMirror({
    ledgerPath,
    discovery: { invalidate() {}, async get() { return live; } },
    poster,
  });
  await first.enqueueTurn({ conversationId: 'c', turnId: 'same-turn', userText: 'u', assistantText: 'a' });
  await settled(first);
  const restarted = createHermesYoutubeMirror({
    ledgerPath,
    discovery: { invalidate() {}, async get() { return { ...live, generation: 99 }; } },
    poster,
  });
  await restarted.enqueueTurn({ conversationId: 'c', turnId: 'same-turn', userText: 'u', assistantText: 'a' });
  await settled(restarted);
  assert.equal(count, 2, 'the prior acknowledged user/assistant pair is not reposted');
});

test('ambiguous delivery becomes uncertain and is not retried', async () => {
  let count = 0;
  const mirror = createHermesYoutubeMirror({
    ledgerPath: tempLedger(),
    discovery: { invalidate() {}, async get() { return live; } },
    poster: { async post() {
      count += 1;
      return { ok: false, status: 'failed', ambiguous: true, reason: 'socket timeout' };
    } },
  });
  await mirror.enqueueTurn({ conversationId: 'c', turnId: 't', userText: 'u', assistantText: '' });
  await settled(mirror);
  await mirror.drain();
  assert.equal(count, 1);
  assert.equal(mirror.records()[0].state, 'uncertain');
});

test('revalidation cancels stale broadcast-bound work before insert', async () => {
  let discoveries = 0;
  let posts = 0;
  const mirror = createHermesYoutubeMirror({
    ledgerPath: tempLedger(),
    discovery: {
      invalidate() {},
      async get() {
        discoveries += 1;
        return discoveries === 1 ? live : { ...live, videoId: 'replacement', generation: 4 };
      },
    },
    poster: { async post() { posts += 1; return { ok: true, messageId: 'impossible' }; } },
  });
  await mirror.enqueueTurn({ conversationId: 'c', turnId: 't', userText: 'u', assistantText: 'a' });
  await settled(mirror);
  assert.equal(posts, 0);
  assert.ok(mirror.records().every((row) => row.state === 'uncertain'));
});

test('official homepage path suppresses only confirmed returned message IDs', async () => {
  const registered = [];
  const middleware = createYoutubeHomepageChatMiddleware({
    discoverActive: async () => live,
    listChat: async () => ({
      items: [
        { id: 'mirrored-id', snippet: { displayMessage: 'Operator: hidden' }, authorDetails: { displayName: 'Owner', isChatOwner: true } },
        { id: 'owner-normal', snippet: { displayMessage: '/help' }, authorDetails: { displayName: 'Owner', isChatOwner: true } },
      ],
    }),
    isMirroredMessageId: (id) => id === 'mirrored-id',
    commandRuntime: {
      async registerMessage(item) { registered.push(item.id); },
      async statuses() { return []; },
    },
  });
  let body = '';
  const res = {
    setHeader() {},
    end(value) { body = value; },
  };
  await middleware({ method: 'GET', url: '/' }, res);
  const payload = JSON.parse(body);
  assert.deepEqual(payload.items.map((item) => item.id), ['owner-normal']);
  assert.deepEqual(registered, ['owner-normal']);
});