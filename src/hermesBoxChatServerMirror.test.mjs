import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createHermesBoxChatMiddleware } from './hermesBoxChatServer.js';

function request(body) {
  const req = new EventEmitter();
  req.method = 'POST';
  req.url = '/box-chat';
  req.headers = {};
  queueMicrotask(() => {
    req.emit('data', Buffer.from(JSON.stringify(body)));
    req.emit('end');
  });
  return req;
}

async function invoke(options, body) {
  let payload = null;
  const res = {
    setHeader() {},
    end(value) { payload = JSON.parse(value); },
  };
  await createHermesBoxChatMiddleware({
    ...options,
    runChat: async ({ conversationId }) => ({
      ok: true, status: 200, reply: 'finalized local reply', source: 'test', conversationId,
    }),
  })(request(body), res);
  // Mirror work is explicitly out of band.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return payload;
}

const ordinary = { text: 'hello', conversationId: 'conversation-a', turnId: 'turn-1' };

test('disabled request does not authorize or enqueue and preserves local reply', async () => {
  let authorized = 0;
  let enqueued = 0;
  const result = await invoke({
    authorizeAdminRequest: async () => { authorized += 1; return { sub: 'admin' }; },
    youtubeMirror: { enqueueTurn: async () => { enqueued += 1; } },
  }, ordinary);
  assert.equal(authorized, 0);
  assert.equal(enqueued, 0);
  assert.equal(result.reply, 'finalized local reply');
  assert.equal(result.mirror.state, 'off');
});

test('unauthorized mirror request never enqueues and preserves local reply', async () => {
  let enqueued = 0;
  const result = await invoke({
    authorizeAdminRequest: async () => null,
    youtubeMirror: { enqueueTurn: async () => { enqueued += 1; } },
  }, { ...ordinary, mirrorYoutube: true });
  assert.equal(enqueued, 0);
  assert.equal(result.reply, 'finalized local reply');
  assert.equal(result.mirror.state, 'forbidden');
});

test('authorized mirror request enqueues one finalized pair with supplied stable turn id', async () => {
  const calls = [];
  const result = await invoke({
    authorizeAdminRequest: async () => ({ sub: 'admin' }),
    youtubeMirror: { enqueueTurn: async (input) => { calls.push(input); } },
  }, { ...ordinary, mirrorYoutube: true });
  assert.equal(result.reply, 'finalized local reply');
  assert.equal(result.mirror.state, 'pending');
  assert.deepEqual(calls, [{
    conversationId: 'conversation-a',
    turnId: 'turn-1',
    userText: 'hello',
    assistantText: 'finalized local reply',
  }]);
});

test('mirror enqueue rejection never fails the local Hermes response', async () => {
  const result = await invoke({
    authorizeAdminRequest: async () => ({ sub: 'admin' }),
    youtubeMirror: { enqueueTurn: async () => { throw new Error('disk unavailable'); } },
  }, { ...ordinary, mirrorYoutube: true });
  assert.equal(result.ok, true);
  assert.equal(result.reply, 'finalized local reply');
  assert.equal(result.mirror.state, 'pending');
});