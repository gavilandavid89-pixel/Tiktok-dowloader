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

test('info endpoint rejects deceptive hosts, credentials, IP literals and non-HTTPS URLs', async () => {
  const hostileUrls = [
    'https://tiktok.com.evil.example/video/123',
    'https://not-tiktok.com/video/123',
    'https://tiktok.com@evil.example/video/123',
    'https://user:pass@www.tiktok.com/@demo/video/123',
    'https://127.0.0.1/video/123',
    'https://[::1]/video/123',
    'http://www.tiktok.com/@demo/video/123',
    'ftp://www.tiktok.com/@demo/video/123'
  ];

  for (const url of hostileUrls) {
    const response = await fetch(baseUrl + '/api/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url })
    });
    assert.equal(response.status, 400, 'Expected rejection for ' + url);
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

test('portrait video dimensions are labeled by their short edge', () => {
  const info = app.locals.normalizeInfo({
    title: 'Portrait sample',
    formats: [{
      format_id: 'portrait-1080',
      width: 1080,
      height: 1920,
      ext: 'mp4',
      vcodec: 'h264',
      acodec: 'aac',
      tbr: 2500
    }]
  });
  assert.equal(info.formats.length, 1);
  assert.equal(info.formats[0].resolution, 1080);
  assert.equal(info.formats[0].quality, '1080p');
});

test('Free always transcodes the best source to at least 40% fewer pixels', () => {
  const choose = app.locals.selectQualityTiers;
  const cases = [
    { formatId: 'portrait-hd', resolution: 1080, width: 1080, height: 1920, bitrate: 4200 },
    { formatId: 'landscape-hd', resolution: 1920, width: 1920, height: 1080, bitrate: 4200 },
    { formatId: 'low-hd', resolution: 480, width: 480, height: 854, bitrate: 900 }
  ];
  for (const source of cases) {
    const tiers = choose([source, {
      formatId: 'alternate-incompatible', resolution: 200,
      width: 300, height: 200, bitrate: 300
    }]);
    assert.equal(tiers.premium.formatId, source.formatId);
    assert.equal(tiers.premium.transcode, false);
    assert.equal(tiers.free.formatId, source.formatId);
    assert.equal(tiers.free.transcode, true);
    assert.equal(tiers.free.width % 2, 0);
    assert.equal(tiers.free.height % 2, 0);
    const sourcePixels = source.width * source.height;
    const freePixels = tiers.free.width * tiers.free.height;
    assert.ok(freePixels <= sourcePixels * 0.56,
      'Free must retain no more than 56% of HD pixels');
    const sourceRatio = source.width / source.height;
    const freeRatio = tiers.free.width / tiers.free.height;
    assert.ok(Math.abs(sourceRatio - freeRatio) / sourceRatio < 0.01,
      'Free must preserve the source aspect ratio');
  }
});
test('download endpoint rate-limits repeated requests', async () => {
  let lastResponse;
  for (let i = 0; i < 9; i++) {
    lastResponse = await fetch(baseUrl + '/api/download/free', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/not-tiktok', formatId: 'best' })
    });
    if (i < 8) assert.equal(lastResponse.status, 400);
  }
  assert.equal(lastResponse.status, 429);
  assert.match((await lastResponse.json()).error, /límite temporal/i);
});
