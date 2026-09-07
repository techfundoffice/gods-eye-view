import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplitYoutubeApiCaller } from './replitYoutubeConnector.js';

test('Replit YouTube connector caller builds Data API reads and writes', async () => {
  const requests = [];
  const call = createReplitYoutubeApiCaller({
    connectors: {
      proxy: async (...args) => {
        requests.push(args);
        return { ok: true, status: 200, json: async () => ({}) };
      },
    },
  });
  await call('liveBroadcasts', {
    params: { part: 'snippet,status', mine: true, omitted: undefined },
  });
  await call('liveChatMessages', {
    method: 'POST',
    params: { part: 'snippet' },
    body: { snippet: { liveChatId: 'CHAT' } },
  });
  assert.deepEqual(requests[0], [
    'youtube',
    '/youtube/v3/liveBroadcasts?part=snippet%2Cstatus&mine=true',
    { method: 'GET' },
  ]);
  assert.equal(requests[1][0], 'youtube');
  assert.equal(requests[1][1], '/youtube/v3/liveChatMessages?part=snippet');
  assert.equal(requests[1][2].method, 'POST');
  assert.equal(requests[1][2].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(requests[1][2].body), {
    snippet: { liveChatId: 'CHAT' },
  });
});