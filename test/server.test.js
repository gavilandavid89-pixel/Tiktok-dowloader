'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server;
let baseUrl;

test('start isolated HTTP server', async () => {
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

test('health endpoint identifies the informational service', async () => {
  const response = await fetch(baseUrl + '/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'video-guide' });
});

test('legacy extraction endpoints are permanently disabled', async () => {
  for (const route of ['/api/info', '/api/download']) {
    const response = await fetch(baseUrl + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.tiktok.com/@example/video/123' })
    });
    assert.equal(response.status, 410);
    assert.match((await response.json()).error, /desactivada/i);
  }
});

test('unknown API routes return JSON 404', async () => {
  const response = await fetch(baseUrl + '/api/not-found');
  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type'), /application\/json/);
});

test('homepage is served with the new editorial guide', async () => {
  const response = await fetch(baseUrl + '/');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Guarda videos de/);
  assert.match(html, /Guardar video/);
  assert.doesNotMatch(html, /download-form|download-btn|yt-dlp/i);
});

test('legal and editorial pages are publicly accessible', async () => {
  for (const route of ['/acerca.html', '/privacidad.html', '/terminos.html', '/contacto.html', '/guardar-tus-videos.html', '/controlar-descargas.html', '/derechos-de-autor.html', '/ads.txt', '/sitemap.xml']) {
    const response = await fetch(baseUrl + route);
    assert.equal(response.status, 200, route + ' should be accessible');
  }
});

test('old static extraction client is not present', async () => {
  const response = await fetch(baseUrl + '/app.js');
  assert.equal(response.status, 404);
});

test('security headers are set', async () => {
  const response = await fetch(baseUrl + '/');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});
