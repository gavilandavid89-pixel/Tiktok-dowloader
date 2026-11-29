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

test('Free stays lower quality than Premium using real sources or a real transcode', () => {
  const choose = app.locals.selectQualityTiers;
  const formats = [
    { formatId: '1080-high', resolution: 1080, width: 1080, height: 1920, bitrate: 4200 },
    { formatId: '720-low', resolution: 720, width: 720, height: 1280, bitrate: 1800 },
    { formatId: '720-high', resolution: 720, width: 720, height: 1280, bitrate: 2600 }
  ];
  const tiers = choose(formats);
  assert.equal(tiers.premium.formatId, '1080-high');
  assert.equal(tiers.premium.transcode, false);
  assert.equal(tiers.free.formatId, '720-high');
  assert.equal(tiers.free.transcode, false);

  const sameResolution = choose([
    { formatId: '720-high', resolution: 720, width: 720, height: 1280, bitrate: 3000 },
    { formatId: '720-low', resolution: 720, width: 720, height: 1280, bitrate: 1500 }
  ]);
  assert.equal(sameResolution.free.formatId, '720-low');
  assert.equal(sameResolution.free.transcode, false);

  const oneSource = choose([{ formatId: '720-only', resolution: 720, width: 720, height: 1280, bitrate: 2000 }]);
  assert.equal(oneSource.free.formatId, '720-only');
  assert.equal(oneSource.free.transcode, true);
  assert.equal(oneSource.premium.formatId, '720-only');
  assert.equal(oneSource.premium.transcode, false);

  const single1080 = choose([{ formatId: '1080-only', resolution: 1080, width: 1080, height: 1920, bitrate: 5000 }]);
  assert.equal(single1080.free.resolution, 720);
  assert.equal(single1080.free.quality, '720p');
  assert.equal(single1080.free.transcode, true);
  assert.equal(single1080.premium.resolution, 1080);

  const mismatchedAspectRatio = choose([
    { formatId: 'hd-720x1080', resolution: 720, width: 720, height: 1080, bitrate: 2500 },
    { formatId: 'free-608x528', resolution: 528, width: 608, height: 528, bitrate: 900 }
  ]);
  assert.equal(mismatchedAspectRatio.premium.formatId, 'hd-720x1080');
  assert.equal(mismatchedAspectRatio.free.formatId, 'hd-720x1080');
  assert.equal(mismatchedAspectRatio.free.transcode, true);
  assert.equal(mismatchedAspectRatio.free.width, 720);
  assert.equal(mismatchedAspectRatio.free.height, 1080);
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
