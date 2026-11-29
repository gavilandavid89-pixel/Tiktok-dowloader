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

test('both download paths select the best original source; HD only appears at 1080p+', () => {
  const choose = app.locals.selectQualityTiers;
  const source = (formatId, resolution, width, height, bitrate = 1000) =>
    ({ formatId, resolution, width, height, bitrate, quality: resolution + 'p', transcode: false });

  const belowLimit = choose([
    source('873p', 873, 873, 1552, 1800),
    source('720p', 720, 720, 1280, 1200),
    source('480p', 480, 480, 854, 700)
  ]);
  assert.equal(belowLimit.free.formatId, '873p');
  assert.equal(belowLimit.free.resolution, 873);
  assert.equal(belowLimit.free.transcode, false);
  assert.equal(belowLimit.premium, null);

  const atLimit = choose([
    source('1080p', 1080, 1080, 1920, 3000),
    source('720p', 720, 720, 1280, 1200)
  ]);
  assert.equal(atLimit.free.formatId, '1080p');
  assert.equal(atLimit.premium.formatId, '1080p');
  assert.equal(atLimit.free.resolution, 1080);
  assert.equal(atLimit.free.transcode, false);
  assert.equal(atLimit.premium.transcode, false);

  const aboveLimit = choose([
    source('2160p', 2160, 2160, 3840, 9000),
    source('1440p', 1440, 1440, 2560, 5000),
    source('1080p', 1080, 1080, 1920, 3000),
    source('720p', 720, 720, 1280, 1200)
  ]);
  assert.equal(aboveLimit.free.formatId, '2160p');
  assert.equal(aboveLimit.premium.formatId, '2160p');
  assert.equal(aboveLimit.free.resolution, 2160);

  const onlyHdSource = choose([source('only-1080p', 1080, 1080, 1920, 3000)]);
  assert.equal(onlyHdSource.free.formatId, 'only-1080p');
  assert.equal(onlyHdSource.premium.formatId, 'only-1080p');
  assert.equal(onlyHdSource.free.transcode, false);
  assert.equal(onlyHdSource.premium.transcode, false);
});

test('formats without both dimensions cannot falsely unlock HD', () => {
  const info = app.locals.normalizeInfo({
    title: 'Incomplete dimensions',
    formats: [{
      format_id: 'unknown-width',
      width: 0,
      height: 1920,
      ext: 'mp4',
      vcodec: 'h264',
      acodec: 'aac',
      tbr: 2500
    }]
  });
  assert.equal(info.formats.length, 0);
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
