import test from 'node:test';
import assert from 'node:assert/strict';
import { createYoutubeLiveChatPoster } from './hermesYoutubeReply.js';
import {
  OWNER_CHAT_FLAG_KEY,
  OWNER_LIVECHAT_TAG,
  chunkOwnerChatText,
  classifyOwnerChatError,
  createOwnerLiveChatQueue,
  isOwnerChatChrome,
  isOwnerChatPostEnabled,
  ownerChatItemId,
  parseOwnerChatFlag,
  sanitizeOwnerChatText,
} from './ownerLiveChatQueue.js';

test('GEV_OWNER_CHAT_POST defaults on and dies on 0/false/off', () => {
  assert.equal(parseOwnerChatFlag(undefined), true);
  assert.equal(parseOwnerChatFlag(''), true);
  assert.equal(parseOwnerChatFlag('1'), true);
  assert.equal(isOwnerChatPostEnabled({ env: {} }), true);
  assert.equal(isOwnerChatPostEnabled({ env: { [OWNER_CHAT_FLAG_KEY]: '1' } }), true);
  for (const off of ['0', 'false', 'off', 'OFF', 'no']) {
    assert.equal(parseOwnerChatFlag(off), false, off);
    assert.equal(isOwnerChatPostEnabled({ env: { [OWNER_CHAT_FLAG_KEY]: off } }), false, off);
  }
  assert.equal(
    isOwnerChatPostEnabled({
      env: { [OWNER_CHAT_FLAG_KEY]: '1' },
      storage: { getItem: () => 'off' },
    }),
    false,
    'localStorage kill wins',
  );
});

test('chunkOwnerChatText keeps the full bubble across ordered suffixes', () => {
  assert.deepEqual(chunkOwnerChatText('Short line'), ['Short line']);
  const body = 'A'.repeat(450);
  const chunks = chunkOwnerChatText(body);
  assert.ok(chunks.length >= 3);
  const rebuilt = chunks.map((chunk) => chunk.replace(/ \(\d+\/\d+\)$/, '')).join('');
  assert.equal(rebuilt, body);
  chunks.forEach((chunk, index) => {
    assert.ok(chunk.length <= 200, chunk.length);
    assert.ok(chunk.endsWith(` (${index + 1}/${chunks.length})`));
  });
  assert.equal(ownerChatItemId('bubble-1', 0, 3), 'bubble-1:1/3');
  assert.equal(ownerChatItemId('bubble-1', 0, 1), 'bubble-1');
});

test('chrome filters empty starters and Interpreting lines', () => {
  assert.equal(isOwnerChatChrome(''), true);
  assert.equal(isOwnerChatChrome('   '), true);
  assert.equal(isOwnerChatChrome('Interpreting request…'), true);
  assert.equal(isOwnerChatChrome('Interpreting request...'), true);
  assert.equal(isOwnerChatChrome('Framing Earth over Hawaii.'), false);
  assert.equal(sanitizeOwnerChatText('  hi\u0000there  '), 'hi there');
});

test('flag off enqueues nothing and never calls the poster', async () => {
  const calls = [];
  const queue = createOwnerLiveChatQueue({
    isEnabled: () => false,
    gapMs: 8_000,
    poster: createYoutubeLiveChatPoster({
      call: async (method, params, body) => { calls.push({ method, params, body }); },
    }),
  });
  queue.setBinding({ videoId: 'vid', liveChatId: 'CHAT', commandsEnabled: true, status: 'live' });
  const result = queue.enqueue({ id: 'b1', text: 'Cloudy speaking' });
  assert.equal(result.status, 'off');
  assert.equal(result.enqueued, 0);
  await queue.flushForTest();
  assert.equal(calls.length, 0);
  assert.equal(queue.getStatus(), 'off');
});

test('queue rate-limits inserts, chunks long text, and is idempotent', async () => {
  const calls = [];
  let now = 1_000;
  const timers = [];
  const queue = createOwnerLiveChatQueue({
    now: () => now,
    gapMs: 8_000,
    clock: {
      setTimeout(fn) {
        timers.push(fn);
        return timers.length;
      },
      clearTimeout() {},
    },
    poster: createYoutubeLiveChatPoster({
      call: async (method, params, body) => {
        calls.push({ method, params, body });
        return { id: `yt-${calls.length}` };
      },
    }),
  });
  queue.setBinding({ videoId: 'vid', liveChatId: 'CHAT', commandsEnabled: true, status: 'live' });
  const long = 'B'.repeat(350);
  assert.equal(queue.enqueue({ id: 'cmd-9', text: long, videoId: 'vid' }).enqueued, 2);
  assert.equal(queue.enqueue({ id: 'cmd-9', text: long, videoId: 'vid' }).enqueued, 0);
  await queue.flushForTest({ ignoreGap: false });
  assert.equal(calls.length, 1);
  now += 8_000;
  await queue.flushForTest({ ignoreGap: false });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'liveChatMessages.insert');
  assert.match(calls[0].body.snippet.textMessageDetails.messageText, /\(1\/2\)$/);
  assert.match(calls[1].body.snippet.textMessageDetails.messageText, /\(2\/2\)$/);
  assert.equal(queue.getStatus(), 'posted');
  assert.equal(queue.wasPosted('cmd-9:1/2'), true);
  assert.equal(queue.tag, OWNER_LIVECHAT_TAG);
});

function immediateClock() {
  return {
    setTimeout(fn) {
      fn();
      return 1;
    },
    clearTimeout() {},
  };
}

test('no liveChatId holds the backlog and stream end drops it', async () => {
  const calls = [];
  const queue = createOwnerLiveChatQueue({
    gapMs: 8_000,
    clock: immediateClock(),
    poster: createYoutubeLiveChatPoster({
      call: async (_method, _params, body) => { calls.push(body); return { id: 'yt-1' }; },
    }),
  });
  const held = queue.enqueue({ id: 'hold-1', text: 'Waiting for live' });
  assert.equal(held.enqueued, 1);
  await queue.flushForTest();
  assert.equal(calls.length, 0);
  assert.equal(queue.getStatus(), 'no-live');
  assert.equal(queue.pendingCount(), 1);
  queue.setBinding({ videoId: 'vid', liveChatId: 'CHAT', status: 'live' });
  await queue.flushForTest();
  assert.equal(calls.length, 1);
  queue.enqueue({ id: 'hold-2', text: 'Still talking' });
  queue.setBinding({ videoId: 'vid', liveChatId: '', status: 'ended', ended: true });
  assert.equal(queue.getStatus(), 'no-live');
  assert.equal(queue.pendingCount(), 0);
});

test('quota pauses the queue without dropping later bubbles', async () => {
  let fail = true;
  const queue = createOwnerLiveChatQueue({
    gapMs: 8_000,
    clock: immediateClock(),
    poster: {
      async post() {
        if (fail) {
          const error = { ok: false, status: 'failed', kind: 'quota', reason: 'quotaExceeded' };
          throw Object.assign(new Error('quotaExceeded'), error);
        }
        return { ok: true, status: 'sent' };
      },
    },
  });
  queue.setBinding({ videoId: 'vid', liveChatId: 'CHAT', status: 'live' });
  queue.enqueue({ id: 'q1', text: 'First' });
  await queue.flushForTest();
  assert.equal(queue.getStatus(), 'quota');
  assert.equal(queue.pendingCount(), 1);
  fail = false;
});

test('classifyOwnerChatError maps quota and ended chats', () => {
  assert.equal(classifyOwnerChatError({ kind: 'quota' }), 'quota');
  assert.equal(classifyOwnerChatError({ status: 404, reason: 'liveChatEnded' }), 'no-live');
  assert.equal(classifyOwnerChatError({ message: 'nope' }), 'error');
});
