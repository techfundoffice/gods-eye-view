import test from 'node:test';
import assert from 'node:assert/strict';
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
