import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  chunkOwnerLiveChatText,
  createOwnerLiveChatQueue,
  ownerLiveChatPostingEnabled,
} from './ownerLiveChatQueue.js';

test('owner live chat flag defaults on and accepts kill values', () => {
  assert.equal(ownerLiveChatPostingEnabled({}), true);
  assert.equal(ownerLiveChatPostingEnabled({ GEV_OWNER_CHAT_POST: '0' }), false);
  assert.equal(ownerLiveChatPostingEnabled({ GEV_OWNER_CHAT_POST: 'false' }), false);
  assert.equal(ownerLiveChatPostingEnabled({ GEV_OWNER_CHAT_POST: 'off' }), false);
});

test('owner live chat chunks finalized text at 200 characters', () => {
  const chunks = chunkOwnerLiveChatText('a'.repeat(401));
  assert.deepEqual(chunks.map((part) => part.length), [200, 200, 1]);
});

test('owner live chat posts paced queue rows through the supplied poster', async () => {
  const posted = [];
  const queue = createOwnerLiveChatQueue({
    rateMs: 1_000,
    getBinding: () => ({ commandsEnabled: true, videoId: 'VIDEO', liveChatId: 'CHAT' }),
    poster: { post: async (payload) => { posted.push(payload); return { ok: true, status: 'sent' }; } },
  });
  queue.enqueue({ text: 'a'.repeat(201), source: 'auto-pilot' });
  while (queue.snapshot().queued) await queue.pump();
  assert.deepEqual(posted.map((row) => row.text.length), [200, 1]);
  assert.equal(posted[0].liveChatId, 'CHAT');
  assert.equal(queue.snapshot().status, 'posted');
  queue.stop();
});

test('owner live chat remains no-live without a verified Data API binding', () => {
  const queue = createOwnerLiveChatQueue({
    getBinding: () => ({ commandsEnabled: true, videoId: 'VIDEO', liveChatId: 'innertube' }),
    poster: { post: async () => ({ ok: true }) },
  });
  const result = queue.enqueue({ text: 'hello' });
  assert.equal(result.status, 'no-live');
  assert.equal(queue.snapshot().status, 'no-live');
  queue.stop();
});

test('owner live chat persists pending rows and never retries an ambiguous delivery', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'owner-queue-'));
  t.after(() => rm(dir, { recursive: true }));
  const filePath = path.join(dir, 'queue.json');
  const binding = () => ({ commandsEnabled: true, videoId: 'VIDEO', liveChatId: 'CHAT' });
  const first = createOwnerLiveChatQueue({ filePath, getBinding: binding, poster: null });
  first.enqueue({ text: 'durable reply', messageId: 'reply-1' });
  first.stop();
  let calls = 0;
  const restarted = createOwnerLiveChatQueue({
    filePath,
    getBinding: binding,
    poster: { post: async () => { calls += 1; throw new Error('socket closed after send'); } },
  });
  await restarted.pump();
  await restarted.pump();
  assert.equal(calls, 1);
  assert.equal(restarted.snapshot().queued, 0);
  assert.equal(restarted.enqueue({ text: 'durable reply', messageId: 'reply-1' }).status, 'duplicate');
  restarted.stop();
});

test('legacy unbound replies are quarantined instead of posted to a later live chat', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'owner-queue-legacy-'));
  t.after(() => rm(dir, { recursive: true }));
  const filePath = path.join(dir, 'queue.json');
  await writeFile(filePath, JSON.stringify({
    version: 1,
    rows: [{ id: 'old', index: 0, text: 'HTTP 401: User not found.' }],
    delivered: [],
  }));
  let posts = 0;
  const queue = createOwnerLiveChatQueue({
    filePath,
    rateMs: 1_000,
    getBinding: () => ({
      commandsEnabled: true,
      videoId: 'NEW-VIDEO',
      liveChatId: 'NEW-CHAT',
    }),
    poster: { post: async () => { posts += 1; return { ok: true }; } },
  });
  await queue.pump();
  assert.equal(posts, 0);
  assert.equal(queue.snapshot().queued, 0);
  assert.equal(queue.snapshot().discarded, 1);
  queue.stop();
});
