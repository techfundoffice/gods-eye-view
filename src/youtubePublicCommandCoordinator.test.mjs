import test from 'node:test';
import assert from 'node:assert/strict';
import { createYoutubePublicCommandCoordinator } from './youtubePublicCommandCoordinator.js';
import { createInMemoryPublicCommandLedger } from './youtubePublicCommandLedger.js';
import { PUBLIC_HELP_REPLY } from './youtubePublicCommandPolicy.js';

const binding = {
  videoId: 'video',
  generation: 4,
  commandsEnabled: true,
  captureExecutorId: 'capture',
  captureEpoch: 'epoch',
};
const comment = (id, text) => ({ commentId: id, text, author: { displayName: 'Viewer' } });

test('recognized commands always invoke AI before persisting executable work', async () => {
  const ledger = createInMemoryPublicCommandLedger({ now: () => 100 });
  let calls = 0;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger, now: () => 100, id: (() => { let n = 0; return () => `id-${++n}`; })(),
    interpret: async () => {
      calls += 1;
      assert.equal((await ledger.list())[0].state, 'interpreting');
      return { ok: true, kind: 'tool-call', call: { responseId: 'r', callId: 'c', name: 'zoom_to_globe', arguments: {} } };
    },
  });
  const result = await coordinator.register(comment('c1', '/gods-eye-view'), binding);
  assert.equal(calls, 1);
  assert.equal(result.record.state, 'awaiting-execution');
  assert.equal(result.record.validatedTool.name, 'zoom_to_globe');
  assert.ok(result.record.nonce);
});

test('duplicates, malformed and ordinary comments never invoke AI', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let calls = 0;
  const coordinator = createYoutubePublicCommandCoordinator({ ledger, interpret: async () => { calls += 1; } });
  assert.equal((await coordinator.register(comment('a', 'ordinary'), binding)).recognized, false);
  assert.equal((await coordinator.register(comment('b', '/y'), binding)).record.state, 'rejected');
  await coordinator.register(comment('c', '/gods-eye-view'), binding);
  await coordinator.register(comment('c', '/gods-eye-view'), binding);
  assert.equal(calls, 1);
});

test('safe natural-language view requests can start the execute agent mode', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let received;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async (input) => {
      received = input;
      return {
        ok: true,
        kind: 'tool-call',
        call: {
          responseId: 'response',
          callId: 'call',
          name: 'fly_to_location',
          arguments: { query: 'Paris', viewMode: 'close' },
        },
      };
    },
  });
  const result = await coordinator.register({
    commentId: 'natural-1',
    text: 'Show me Paris',
    author: { displayName: 'Viewer' },
    agentMode: 'execute',
  }, binding);
  assert.equal(received.comment, 'Show me Paris');
  assert.equal(received.mode, 'execute');
  assert.equal(result.record.command, 'viewer-request');
  assert.equal(result.record.state, 'awaiting-execution');
  assert.equal(result.record.validatedTool.name, 'fly_to_location');
});

test('final replies use a real handle and preserve immutable channel identity', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let received;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async (input) => {
      received = input;
      return { ok: true, kind: 'complete', text: 'I can help with that.' };
    },
  });
  const result = await coordinator.register({
    commentId: 'address-1',
    text: 'hello cloudy',
    author: {
      displayName: 'Marcus Management',
      handle: '@marcusmanagementservices488',
      channelId: 'UC-IMMUTABLE',
    },
    authorHandle: '@marcusmanagementservices488',
    authorChannelId: 'UC-IMMUTABLE',
    agentMode: 'execute',
  }, binding);
  assert.equal(received.addressingLabel, '@marcusmanagementservices488');
  assert.equal(received.authorChannelId, 'UC-IMMUTABLE');
  assert.equal(
    result.record.answer,
    '@marcusmanagementservices488, I can help with that. You have 30 seconds to reply and continue this conversation.',
  );
  assert.match(received.conversationId, /^gev-youtube-/);
});

test('display-name fallback is honest and never fabricates an at-handle', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let received;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async (input) => {
      received = input;
      return { ok: true, kind: 'complete', text: 'Hello.' };
    },
  });
  const result = await coordinator.register({
    commentId: 'address-2',
    text: 'hello cloudy',
    author: { displayName: 'Jane Doe', channelId: 'UC-JANE' },
    authorChannelId: 'UC-JANE',
    agentMode: 'execute',
  }, binding);
  assert.equal(received.authorHandle, '');
  assert.equal(received.addressingLabel, 'Jane Doe');
  assert.equal(
    result.record.answer,
    'Jane Doe, Hello. You have 30 seconds to reply and continue this conversation.',
  );
  assert.doesNotMatch(result.record.answer, /@Jane Doe/);
});

test('matching display names keep separate conversations through channel ids', async () => {
  const clock = { t: 1_000 };
  const ledger = createInMemoryPublicCommandLedger({ now: () => clock.t });
  const conversations = [];
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    now: () => clock.t,
    interpret: async (input) => {
      conversations.push(input.conversationId);
      return { ok: true, kind: 'complete', text: 'Hello.' };
    },
  });
  for (const [commentId, channelId] of [['same-name-1', 'UC-ONE'], ['same-name-2', 'UC-TWO']]) {
    await coordinator.register({
      commentId,
      text: 'hello cloudy',
      author: { displayName: 'Alex', channelId },
      authorChannelId: channelId,
      agentMode: 'execute',
    }, binding);
    clock.t += 30_001;
    coordinator.tick();
  }
  assert.equal(conversations.length, 2);
  assert.notEqual(conversations[0], conversations[1]);
});

test('every answered comment opens a 30-second same-channel Hermes follow-up window', async () => {
  const clock = { t: 1_000 };
  const ledger = createInMemoryPublicCommandLedger({ now: () => clock.t });
  const turns = [];
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    now: () => clock.t,
    interpret: async (input) => {
      turns.push(input);
      return { ok: true, kind: 'complete', text: input.followup ? 'Welcome back.' : 'Hello.' };
    },
  });
  const viewer = {
    author: { displayName: 'Alex', handle: '@alex', channelId: 'UC-ALEX' },
    authorHandle: '@alex',
    authorChannelId: 'UC-ALEX',
    agentMode: 'execute',
  };
  const first = await coordinator.register({ ...viewer, commentId: 'alex-1', text: 'Hi Cloudy' }, binding);
  assert.equal(first.record.state, 'succeeded');
  assert.match(first.record.answer, /30 seconds to reply/);
  assert.equal(turns[0].followup, false);

  const blocked = await coordinator.register({
    commentId: 'other-1',
    text: 'Hi Cloudy',
    author: { displayName: 'Other', handle: '@other', channelId: 'UC-OTHER' },
    authorHandle: '@other',
    authorChannelId: 'UC-OTHER',
    agentMode: 'execute',
  }, binding);
  assert.equal(blocked.queued, true);
  assert.equal(turns.length, 1);

  const followup = await coordinator.register({
    ...viewer,
    commentId: 'alex-2',
    text: 'What about tomorrow?',
  }, binding);
  assert.equal(followup.record.state, 'succeeded');
  assert.equal(turns[1].followup, true);
  assert.equal(turns[1].conversationId, turns[0].conversationId);

  clock.t += 30_001;
  coordinator.tick();
  const later = await coordinator.register({
    commentId: 'other-2',
    text: 'Hi Cloudy',
    author: { displayName: 'Other', handle: '@other', channelId: 'UC-OTHER' },
    authorHandle: '@other',
    authorChannelId: 'UC-OTHER',
    agentMode: 'execute',
  }, binding);
  assert.equal(later.record.state, 'succeeded');
  assert.equal(turns.length, 3);
});

test('coordinator revalidates model calls and mode violations become rejected', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async () => ({
      ok: true, kind: 'tool-call',
      call: { responseId: 'r', callId: 'c', name: 'fly_to_location', arguments: { query: 'Paris' } },
    }),
  });
  const result = await coordinator.register(comment('c1', '/y where?'), binding);
  assert.equal(result.record.state, 'rejected');
  assert.match(result.record.reason, /not allowed/);
});

test('continuations require an exact verified binding', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  let turn = 0;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async () => (++turn === 1
      ? { ok: true, kind: 'tool-call', call: { responseId: 'r1', callId: 'call1', name: 'get_current_view_state', arguments: {} } }
      : { ok: true, kind: 'complete', text: 'There are 12.' }),
  });
  const first = await coordinator.register(comment('c1', '/y how many?'), binding);
  await ledger.compareAndSet(first.record.id, 'awaiting-execution', {
    state: 'executing',
    nonce: null,
    captureEpoch: 'epoch',
  });
  const done = await coordinator.acceptToolResult(first.record.id, binding, { ok: true, count: 12 });
  assert.equal(done.record.state, 'succeeded');
  assert.equal(done.record.answer, 'Viewer, There are 12. You have 30 seconds to reply and continue this conversation.');
  assert.equal(turn, 2);
});

test('camera tool results return to Hermes before the terminal reply', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const turns = [];
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async (input) => {
      turns.push(input);
      return input.toolResult
        ? { ok: true, kind: 'complete', text: 'Hawaii is now in view.' }
        : { ok: true, kind: 'tool-call', call: { responseId: 'r', callId: 'c', name: 'fly_to_location', arguments: { query: 'Hawaii', viewMode: 'overview' } } };
    },
  });
  const first = await coordinator.register({
    ...comment('hawaii-1', 'Navigate to Hawaii'),
    agentMode: 'execute',
  }, binding);
  await ledger.compareAndSet(first.record.id, 'awaiting-execution', {
    state: 'executing', nonce: null, captureEpoch: 'epoch',
  });
  const done = await coordinator.acceptToolResult(first.record.id, binding, {
    ok: true, action: 'fly_to_location', query: 'Hawaii',
  });
  assert.equal(turns.length, 2);
  assert.equal(turns[1].toolResult.query, 'Hawaii');
  assert.match(turns[0].conversationId, /^gev-youtube-/);
  assert.equal(turns[1].conversationId, turns[0].conversationId);
  assert.equal(done.record.answer, 'Viewer, Hawaii is now in view. You have 30 seconds to reply and continue this conversation.');
});

test('a stale tool result atomically cancels executing work', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  await ledger.insert({
    id: 'stale', videoId: 'video', commentId: 'c-stale', generation: 4,
    captureExecutorId: 'capture', captureEpoch: 'epoch', state: 'executing',
    mode: 'global-reset', command: '/gods-eye-view', comment: '/gods-eye-view',
    viewer: 'v', validatedTool: { name: 'zoom_to_globe', arguments: {} },
  });
  const result = await createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async () => ({ ok: true, kind: 'complete', text: 'unused' }),
  }).acceptToolResult('stale', { ...binding, commandsEnabled: false }, { ok: true });
  assert.equal(result.reason, 'stale-or-invalid');
  assert.equal((await ledger.get('stale')).state, 'cancelled');
});

test('generation changes cancel work without late execution', async () => {
  const ledger = createInMemoryPublicCommandLedger();
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger,
    interpret: async () => ({ ok: true, kind: 'complete', text: 'done' }),
  });
  await ledger.insert({
    id: 'id', videoId: 'video', commentId: 'c', generation: 4, state: 'interpreting',
    mode: 'analyze', command: '/y', comment: '/y q', viewer: 'v', expiresAt: Date.now() + 10_000,
  });
  assert.equal((await coordinator.advance('id', { ...binding, generation: 5 })).reason, 'stale');
  assert.equal((await ledger.get('id')).state, 'cancelled');
});

test('/help invokes AI and preserves the shipped reply', async () => {
  const ledger = createInMemoryPublicCommandLedger({ now: () => 100 });
  let calls = 0;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger, now: () => 100, id: (() => { let n = 0; return () => `help-${++n}`; })(),
    interpret: async () => { calls += 1; return { ok: true, kind: 'complete', text: PUBLIC_HELP_REPLY }; },
  });
  const result = await coordinator.register(comment('help-1', '/help'), binding);
  assert.equal(calls, 1);
  assert.equal(result.record.state, 'succeeded');
  assert.equal(result.record.answer, PUBLIC_HELP_REPLY);
  assert.equal(result.record.command, '/help');
});

test('/live-contacts and /explore-manually start the AI before choosing run_view_preset', async () => {
  const ledger = createInMemoryPublicCommandLedger({ now: () => 100 });
  let calls = 0;
  const coordinator = createYoutubePublicCommandCoordinator({
    ledger, now: () => 100, id: (() => { let n = 0; return () => `view-${++n}`; })(),
    interpret: async (input) => {
      calls += 1;
      return input.toolResult
        ? { ok: true, kind: 'complete', text: 'Live Contacts is active. What next?' }
        : {
          ok: true,
          kind: 'tool',
          call: {
            name: 'run_view_preset',
            arguments: { preset: input.comment },
            responseId: `response-${calls}`,
            callId: `call-${calls}`,
          },
        };
    },
  });
  const contacts = await coordinator.register(comment('view-1', '/live-contacts'), binding);
  assert.equal(calls, 1);
  assert.equal(contacts.record.state, 'awaiting-execution');
  assert.equal(contacts.record.validatedTool.name, 'run_view_preset');
  assert.equal(contacts.record.validatedTool.arguments.preset, '/live-contacts');

  const explore = await coordinator.register(comment('view-2', '/explore-manually'), binding);
  assert.equal(calls, 2);
  assert.equal(explore.record.state, 'awaiting-execution');
  assert.equal(explore.record.validatedTool.name, 'run_view_preset');
  assert.equal(explore.record.validatedTool.arguments.preset, '/explore-manually');

  await ledger.compareAndSet(explore.record.id, 'awaiting-execution', {
    state: 'executing',
    captureEpoch: 'epoch',
  });
  const done = await coordinator.acceptToolResult(explore.record.id, binding, { ok: true, choice: 'explore' });
  assert.equal(calls, 3);
  assert.equal(done.record.state, 'succeeded');
  assert.equal(done.record.answer, 'Viewer, Live Contacts is active. What next? You have 30 seconds to reply and continue this conversation.');
});