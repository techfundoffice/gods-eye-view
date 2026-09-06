import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createInMemoryPublicCommandLedger } from './youtubePublicCommandLedger.js';
import {
  createYoutubePublicCommandRuntime,
  PUBLIC_EXECUTOR_HEADER,
} from './youtubePublicCommandRuntime.js';
import { createOwnerLiveChatQueue } from './ownerLiveChatQueue.js';

function executorRequest({ method = 'GET', url = '/executor/lease', credential, remoteAddress = '127.0.0.1', host = '127.0.0.1:5000', headers = {}, body = null } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.socket = { remoteAddress };
  req.headers = { host, ...headers, ...(credential ? { [PUBLIC_EXECUTOR_HEADER]: credential } : {}) };
  const res = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = JSON.parse(value); },
  };
  return { req, res, body };
}

async function invoke(middleware, options) {
  const { req, res, body } = executorRequest(options);
  const pending = middleware(req, res);
  if (body != null) req.emit('data', Buffer.from(JSON.stringify(body)));
  req.emit('end');
  await pending;
  return res;
}

test('executor middleware only authorizes exact loopback connections and rejects forwarded or invalid hosts', async () => {
  const runtime = createYoutubePublicCommandRuntime({ ledger: createInMemoryPublicCommandLedger() });
  const session = await runtime.rotateExecutor();
  const middleware = runtime.middleware();
  for (const options of [
    { credential: session.credential, remoteAddress: '127.0.0.1', host: '127.0.0.1:5000' },
    { credential: session.credential, remoteAddress: '::1', host: '[::1]:5000' },
  ]) {
    const res = await invoke(middleware, options);
    assert.equal(res.statusCode, 200);
  }
  for (const options of [
    { credential: session.credential, remoteAddress: '10.0.0.5', host: '127.0.0.1:5000' },
    { credential: session.credential, remoteAddress: '127.0.0.1', host: 'app.example.replit.dev' },
    { credential: session.credential, remoteAddress: '127.0.0.1', host: 'localhost.evil:5000' },
    { credential: session.credential, remoteAddress: '127.0.0.1', host: '127.0.0.1:5000', headers: { 'x-forwarded-for': '127.0.0.1' } },
  ]) {
    const res = await invoke(middleware, options);
    assert.equal(res.statusCode, 403);
  }
});

test('executor lease is redeemed only once by compare-and-set', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => ({
      ok: true,
      kind: 'tool',
      call: { name: 'zoom_to_globe', arguments: {}, responseId: 'response', callId: 'call' },
    }),
  });
  const session = await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1 };
  await runtime.registerMessage({ id: 'comment', text: '/gods-eye-view', author: 'viewer' }, binding);
  const middleware = runtime.middleware({ getBinding: () => binding });
  const [one, two] = await Promise.all([
    invoke(middleware, { credential: session.credential }),
    invoke(middleware, { credential: session.credential }),
  ]);
  assert.equal([one.body.lease, two.body.lease].filter(Boolean).length, 1);
  assert.equal((await ledger.list())[0].state, 'executing');
});

test('visible viewer lease runs the AI tool and continues to a final reply', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const interpreted = [];
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async (input) => {
      interpreted.push(input);
      return input.toolResult
        ? { ok: true, kind: 'complete', text: 'Live Contacts is active. What next?' }
        : {
        ok: true,
        kind: 'tool',
        call: {
          name: 'run_view_preset',
          arguments: { preset: '/live-contacts' },
          responseId: 'response',
          callId: 'call',
        },
      };
    },
  });
  await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1 };
  await runtime.registerMessage({
    id: 'comment',
    text: '/live-contacts',
    author: 'viewer',
    agentMode: 'execute',
    deferAgent: true,
  }, binding);
  assert.equal(interpreted.length, 0);
  const middleware = runtime.middleware({ getBinding: () => binding });

  const lease = await invoke(middleware, {
    method: 'POST',
    url: '/agent/lease',
    remoteAddress: '10.0.0.5',
    host: 'app.example.replit.dev',
    body: { viewContext: { camera: { heading: 90 }, layers: ['aircraft'] } },
  });
  assert.equal(lease.statusCode, 200);
  assert.equal(lease.body.lease.tool.name, 'run_view_preset');
  assert.deepEqual(interpreted[0].viewContext, {
    camera: { heading: 90 },
    layers: ['aircraft'],
  });

  const result = await invoke(middleware, {
    method: 'POST',
    url: '/agent/result',
    remoteAddress: '10.0.0.5',
    host: 'app.example.replit.dev',
    body: {
      commandId: lease.body.lease.commandId,
      nonce: lease.body.lease.nonce,
      result: { ok: true, action: 'run_view_preset', preset: '/live-contacts' },
      viewContext: { camera: { heading: 120 }, layers: ['aircraft', 'flights'] },
    },
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.record.state, 'succeeded');
  assert.equal(result.body.record.answer, 'Live Contacts is active. What next?');
  assert.deepEqual(interpreted[1].viewContext, {
    camera: { heading: 120 },
    layers: ['aircraft', 'flights'],
  });
});

test('visible viewer result rejects a stale nonce without changing the lease', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => ({
      ok: true,
      kind: 'tool',
      call: { name: 'zoom_to_globe', arguments: {}, responseId: 'response', callId: 'call' },
    }),
  });
  await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1 };
  await runtime.registerMessage({ id: 'comment', text: '/gods-eye-view', author: 'viewer' }, binding);
  const middleware = runtime.middleware({ getBinding: () => binding });
  const lease = await invoke(middleware, { url: '/agent/lease' });
  const result = await invoke(middleware, {
    method: 'POST',
    url: '/agent/result',
    body: {
      commandId: lease.body.lease.commandId,
      nonce: 'wrong',
      result: { ok: true },
    },
  });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.reason, 'nonce');
  assert.equal((await ledger.list())[0].state, 'executing');
});

test('executor rejects a result from an old capture epoch', async () => {
  const runtime = createYoutubePublicCommandRuntime({ ledger: createInMemoryPublicCommandLedger() });
  const old = await runtime.rotateExecutor();
  const current = await runtime.rotateExecutor();
  const res = await invoke(runtime.middleware(), {
    method: 'POST',
    url: '/executor/result',
    credential: current.credential,
    body: { commandId: 'anything', captureEpoch: old.captureEpoch, result: { ok: true } },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.kind, 'stale-executor');
});

test('verified to unverified transition cancels queued work before lease issue', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => ({
      ok: true,
      kind: 'tool',
      call: { name: 'zoom_to_globe', arguments: {}, responseId: 'response', callId: 'call' },
    }),
  });
  const session = await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1 };
  await runtime.registerMessage({ id: 'comment', text: '/gods-eye-view', author: 'viewer' }, binding);
  binding.commandsEnabled = false;
  const response = await invoke(runtime.middleware({ getBinding: () => binding }), {
    credential: session.credential,
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.lease, null);
  assert.equal((await ledger.list())[0].state, 'cancelled');
});

test('unverified result submission cancels an already redeemed lease', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => ({
      ok: true,
      kind: 'tool',
      call: { name: 'zoom_to_globe', arguments: {}, responseId: 'response', callId: 'call' },
    }),
  });
  const session = await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1 };
  await runtime.registerMessage({ id: 'comment', text: '/gods-eye-view', author: 'viewer' }, binding);
  const middleware = runtime.middleware({ getBinding: () => binding });
  const leased = await invoke(middleware, { credential: session.credential });
  assert.ok(leased.body.lease);
  binding.commandsEnabled = false;
  const result = await invoke(middleware, {
    method: 'POST',
    url: '/executor/result',
    credential: session.credential,
    body: {
      commandId: leased.body.lease.commandId,
      captureEpoch: leased.body.lease.captureEpoch,
      result: { ok: true },
    },
  });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.error.kind, 'not-verified-live');
  assert.equal((await ledger.list())[0].state, 'cancelled');
});

test('video or generation changes cancel old nonterminal records', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => ({
      ok: true,
      kind: 'tool',
      call: { name: 'zoom_to_globe', arguments: {}, responseId: 'response', callId: 'call' },
    }),
  });
  await runtime.rotateExecutor();
  await runtime.registerMessage(
    { id: 'comment', text: '/gods-eye-view', author: 'viewer' },
    { commandsEnabled: true, videoId: 'video-a', generation: 1 },
  );
  await runtime.statuses({ commandsEnabled: true, videoId: 'video-b', generation: 2 });
  assert.equal((await ledger.list())[0].state, 'cancelled');
});

test('same YouTube message id is deduplicated across replacement broadcasts', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let calls = 0;
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    interpret: async () => {
      calls += 1;
      return { ok: true, kind: 'complete', text: 'Handled once.' };
    },
  });
  await runtime.rotateExecutor();
  await runtime.registerMessage(
    { id: 'globally-unique-comment', text: 'Show me Hawaii', author: 'viewer', agentMode: 'execute' },
    { commandsEnabled: true, videoId: 'video-a', generation: 1 },
  );
  await runtime.registerMessage(
    { id: 'globally-unique-comment', text: 'Show me Hawaii', author: 'viewer', agentMode: 'execute' },
    { commandsEnabled: true, videoId: 'video-b', generation: 2 },
  );
  assert.equal(calls, 1);
  assert.equal((await ledger.list()).length, 1);
});

test('deliverReplies shares the owner-chat queue and is idempotent', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const calls = [];
  const queue = createOwnerLiveChatQueue({
    gapMs: 8_000,
    poster: {
      async post(job) {
        calls.push(job);
        return { ok: true, status: 'sent', messageId: `yt-${calls.length}` };
      },
    },
  });
  const runtime = createYoutubePublicCommandRuntime({
    ledger,
    ownerChatQueue: queue,
    interpret: async () => ({ ok: true, kind: 'complete', text: 'Hawaii is now in view.' }),
  });
  await runtime.rotateExecutor();
  const binding = { commandsEnabled: true, videoId: 'video', generation: 1, liveChatId: 'CHAT' };
  await ledger.insert({
    id: 'cmd-answer',
    videoId: 'video',
    commentId: 'comment-hawaii',
    generation: 1,
    state: 'succeeded',
    answer: 'Hawaii is now in view.',
  });
  const first = await runtime.deliverReplies(binding);
  assert.equal(first.enqueued, 1);
  await queue.flushForTest();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].commandId, 'cmd:cmd-answer');
  assert.equal(calls[0].text, 'Hawaii is now in view.');
  const again = await runtime.deliverReplies(binding);
  assert.equal(again.enqueued, 0);
  await queue.flushForTest();
  assert.equal(calls.length, 1);
  assert.equal(runtime.getOwnerChatStatus().status, 'posted');
});