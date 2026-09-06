import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachHermesBoxChat,
  cloudyBubbleId,
  isFinalizedCloudyBubble,
} from './hermesBoxChat.js';
import { OWNER_LIVECHAT_TAG } from './ownerLiveChatQueue.js';
import { createNextchatStore } from './voice/nextchat.js';

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
  };
}

test('only finalized Cloudy assistant text is eligible — not You or viewers', () => {
  assert.equal(isFinalizedCloudyBubble({
    role: 'assistant',
    content: 'Framing Earth.',
    streaming: false,
  }), true);
  assert.equal(isFinalizedCloudyBubble({
    role: 'assistant',
    content: 'Framing Earth.',
    streaming: true,
  }), false);
  assert.equal(isFinalizedCloudyBubble({
    role: 'user',
    content: 'zoom in',
    streaming: false,
  }), false);
  assert.equal(isFinalizedCloudyBubble({
    role: 'viewer',
    author: 'Ada',
    content: 'hi from chat',
    streaming: false,
    metadata: { source: 'youtube' },
  }), false);
  assert.equal(isFinalizedCloudyBubble({
    role: 'assistant',
    content: 'I can help you if you type /live-contacts',
    streaming: false,
    metadata: { source: 'youtube-command' },
  }), false);
  assert.equal(isFinalizedCloudyBubble({
    role: 'assistant',
    content: 'Interpreting request…',
    streaming: false,
  }), false);
  assert.equal(isFinalizedCloudyBubble({
    role: 'assistant',
    content: '',
    streaming: false,
  }), false);
  assert.equal(cloudyBubbleId({ id: 'nc_1' }), 'bubble:nc_1');
});

test('attachHermesBoxChat posts each new finalized bubble once and ignores history', async () => {
  const storage = memoryStorage();
  const store = createNextchatStore(storage);
  store.applyAssistantTranscriptDelta('Old narration.');
  store.finishAssistantStreaming();
  const posted = [];
  const hook = attachHermesBoxChat(store, {
    storage,
    post: (payload) => { posted.push(payload); },
  });
  assert.equal(posted.length, 0);
  store.applyAssistantTranscriptDelta('Now over Tokyo.');
  assert.equal(posted.length, 0);
  store.finishAssistantStreaming();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].text, 'Now over Tokyo.');
  assert.equal(posted[0].source, 'hermes-box');
  assert.equal(posted[0].tag, OWNER_LIVECHAT_TAG);
  store.finishAssistantStreaming();
  assert.equal(posted.length, 1);
  hook.stop();
});

test('flag off skips inserts from the Cloudy box', () => {
  const store = createNextchatStore(memoryStorage());
  const posted = [];
  attachHermesBoxChat(store, {
    isEnabled: () => false,
    post: (payload) => { posted.push(payload); },
  });
  store.applyAssistantTranscriptDelta('This would flood YouTube.');
  store.finishAssistantStreaming();
  assert.equal(posted.length, 0);
});
