'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server;
let baseUrl;

test('start isolated HTTP server for API smoke tests', async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('health endpoint reports the TikTok service', async () => {
  const response = await fetch(baseUrl + '/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'tiktok-downloader' });
});

test('info endpoint rejects non-TikTok hosts before invoking yt-dlp', async () => {
  const response = await fetch(baseUrl + '/api/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/video/123' })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /TikTok/);
});

test('info endpoint rejects malformed and empty URLs', async () => {
  for (const url of ['', 'not-a-url', 'javascript:alert(1)']) {
    const response = await fetch(baseUrl + '/api/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url })
    });
    assert.equal(response.status, 400);
  }
});

test('unknown API routes return JSON 404', async () => {
  const response = await fetch(baseUrl + '/api/not-found');
  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type'), /application\/json/);
});

test('the branded banner is served as a static asset', async () => {
  const response = await fetch(baseUrl + '/banner.svg');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /image\/svg\+xml/);
  assert.match(await response.text(), /TikTok Downloader/);
});
