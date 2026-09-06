import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  SCREENSHOT_PLAYER_MAX_FILE_BYTES,
  createScreenshotPlayerServer,
  titleFromFilename,
} from './screenshotPlayerServer.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const ID = '11111111-2222-4333-8444-555555555555';

function multipart({
  filename = 'weather-channel.png',
  type = 'image/png',
  data = PNG,
  title = '',
} = {}) {
  const boundary = '----screenshot-test-boundary';
  const parts = [];
  if (title) {
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n${title}\r\n`);
  }
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
  );
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(parts.join('')),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

function invoke(
  middleware,
  {
    method = 'GET',
    url = '/api/screenshot-player',
    headers = {},
    body = Buffer.alloc(0),
  } = {},
) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { ...headers, 'content-length': String(body.length) };
    req.destroy = () => {};
    const res = {
      statusCode: 0,
      headers: {},
      setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
      end(raw = '') {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '');
        resolve({
          status: this.statusCode,
          headers: this.headers,
          body: text && this.headers['content-type']?.includes('json') ? JSON.parse(text) : raw,
        });
      },
    };
    Promise.resolve(middleware(req, res, () => resolve({ status: 404, body: {} }))).catch(reject);
    queueMicrotask(() => {
      if (body.length) req.emit('data', body);
      req.emit('end');
    });
  });
}

function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'screenshot-player-'));
  const directory = path.join(root, 'public', 'screenshot-player');
  const stateFile = path.join(root, '.gev-cache', 'screenshot-player.json');
  const server = createScreenshotPlayerServer({
    directory,
    stateFile,
    readToken: () => 'test-token',
    authorizeAdmin: () => ({ username: 'admin' }),
    uuid: () => ID,
    now: () => new Date('2026-09-06T12:00:00.000Z'),
    ...options,
  });
  return { root, directory, stateFile, server };
}

test('title derives from the uploaded filename', () => {
  assert.equal(titleFromFilename('Cloud_Computer-AI_Weather.png'), 'Cloud Computer AI Weather');
});

test('public GET is empty by default and timing survives restart', async () => {
  const { directory, stateFile, server } = fixture();
  const empty = await invoke(server.middleware);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.playlist, []);
  assert.equal(empty.body.secondsPerImage, 8);
  assert.equal(empty.headers['access-control-allow-origin'], '*');
  assert.equal(empty.headers['access-control-allow-methods'], 'GET, POST, DELETE, OPTIONS');
  assert.equal(empty.headers['access-control-allow-headers'], 'Authorization, Content-Type');

  const saved = await invoke(server.middleware, {
    method: 'PATCH',
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ secondsPerImage: 12 })),
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.secondsPerImage, 12);

  const restarted = createScreenshotPlayerServer({ directory, stateFile });
  assert.equal(restarted.state().secondsPerImage, 12);
});

test('OPTIONS preflight returns CORS headers without authentication', async () => {
  const { server } = fixture({ authorizeAdmin: () => null });
  const response = await invoke(server.middleware, {
    method: 'OPTIONS',
    url: '/api/screenshot-player/upload',
    headers: {
      origin: 'https://www.youtube.com',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers['access-control-allow-origin'], '*');
  assert.equal(response.headers['access-control-allow-methods'], 'GET, POST, DELETE, OPTIONS');
  assert.equal(response.headers['access-control-allow-headers'], 'Authorization, Content-Type');
});

test('one multipart upload appends, persists, and is publicly readable', async () => {
  const { directory, stateFile, server } = fixture();
  const upload = multipart({ title: 'Cloud Computer AI Weather Channel' });
  const result = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer test-token', 'content-type': upload.type },
    body: upload.body,
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.item.title, 'Cloud Computer AI Weather Channel');
  assert.equal(result.body.playlist.length, 1);
  assert.equal(result.body.item.url, `/screenshot-player/${ID}.png`);
  assert.deepEqual(fs.readFileSync(path.join(directory, `${ID}.png`)), PNG);

  const restarted = createScreenshotPlayerServer({ directory, stateFile });
  assert.equal(restarted.state().playlist[0].id, ID);
  const publicRead = await invoke(restarted.middleware);
  assert.equal(publicRead.body.playlist[0].uploadedAt, '2026-09-06T12:00:00.000Z');
});

test('stored images are served publicly', async () => {
  const { server } = fixture();
  const upload = multipart();
  await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer test-token', 'content-type': upload.type },
    body: upload.body,
  });
  const image = await invoke(server.middleware, {
    url: `/screenshot-player/${ID}.png`,
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.deepEqual(image.body, PNG);
});

test('mutations accept admin session auth and reject anonymous requests', async () => {
  const { server } = fixture();
  const upload = multipart();
  const denied = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { 'content-type': upload.type },
    body: upload.body,
  });
  assert.equal(denied.status, 401);
  assert.match(denied.headers['www-authenticate'], /Bearer/);

  const allowed = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { 'content-type': upload.type, 'x-gev-admin': '1' },
    body: upload.body,
  });
  assert.equal(allowed.status, 201);
});

test('bearer authentication reads the configured token for each request', async () => {
  let token = '';
  const { server } = fixture({
    readToken: () => token,
    authorizeAdmin: () => null,
  });
  const upload = multipart();
  const before = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer later-token', 'content-type': upload.type },
    body: upload.body,
  });
  assert.equal(before.status, 401);

  token = 'later-token';
  const after = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer later-token', 'content-type': upload.type },
    body: upload.body,
  });
  assert.equal(after.status, 201);
});

test('query token authorizes upload and delete while playlist URLs remain public', async () => {
  const { directory, server } = fixture({ authorizeAdmin: () => null });
  const upload = multipart({ title: 'External frame' });
  const created = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload?token=test-token',
    headers: { 'content-type': upload.type },
    body: upload.body,
  });
  assert.equal(created.status, 201);
  assert.deepEqual(
    {
      id: created.body.item.id,
      title: created.body.item.title,
      url: created.body.item.url,
    },
    {
      id: ID,
      title: 'External frame',
      url: `/screenshot-player/${ID}.png`,
    },
  );

  const publicRead = await invoke(server.middleware);
  assert.match(publicRead.body.playlist[0].url, /^\/screenshot-player\//);

  const removed = await invoke(server.middleware, {
    method: 'DELETE',
    url: `/api/screenshot-player/${ID}?token=test-token`,
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.playlist, []);
  assert.equal(fs.existsSync(path.join(directory, `${ID}.png`)), false);
});

test('invalid media and files over 10 MB are refused', async () => {
  const { server } = fixture();
  const fake = multipart({ type: 'image/png', data: Buffer.from('not png') });
  const invalid = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer test-token', 'content-type': fake.type },
    body: fake.body,
  });
  assert.equal(invalid.status, 415);

  const tooLarge = multipart({
    data: Buffer.concat([PNG, Buffer.alloc(SCREENSHOT_PLAYER_MAX_FILE_BYTES)]),
  });
  const oversized = await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer test-token', 'content-type': tooLarge.type },
    body: tooLarge.body,
  });
  assert.equal(oversized.status, 413);
});

test('DELETE removes the playlist entry and stored file', async () => {
  const { directory, server } = fixture();
  const upload = multipart();
  await invoke(server.middleware, {
    method: 'POST',
    url: '/api/screenshot-player/upload',
    headers: { authorization: 'Bearer test-token', 'content-type': upload.type },
    body: upload.body,
  });
  const removed = await invoke(server.middleware, {
    method: 'DELETE',
    url: `/api/screenshot-player/${ID}`,
    headers: { authorization: 'Bearer test-token' },
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.playlist, []);
  assert.equal(fs.existsSync(path.join(directory, `${ID}.png`)), false);
});