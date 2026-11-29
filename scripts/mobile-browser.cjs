'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');

const port = 3100 + Math.floor(Math.random() * 500);
const baseUrl = `http://127.0.0.1:${port}`;
const artifactsDir = path.join(process.cwd(), 'artifacts');
const server = spawn(process.execPath, ['server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverOutput = '';
server.stdout.on('data', chunk => { serverOutput += chunk.toString(); });
server.stderr.on('data', chunk => { serverOutput += chunk.toString(); });

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (server.exitCode !== null) throw new Error(`App exited early:\n${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`App did not become ready:\n${serverOutput}`);
}

(async () => {
  let browser;
  try {
    await fs.mkdir(artifactsDir, { recursive: true });
    await waitForServer();
    browser = await chromium.launch({ headless: true });

    const context = await browser.newContext({ ...devices['Pixel 7'] });
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    assert.match(await page.title(), /Descargar videos de TikTok/i);
    assert.equal(await page.getByRole('heading', { name: /Descargar videos de TikTok/i }).count(), 1);
    assert.equal(await page.locator('#download-form').count(), 1);
    assert.equal(await page.locator('#video-url').isVisible(), true);
    assert.equal(await page.locator('#analyze-btn').isVisible(), true);

    const mobileLayout = await page.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      formWidth: document.querySelector('#download-form').getBoundingClientRect().width,
      headingWidth: document.querySelector('h1').getBoundingClientRect().width,
      steps: document.querySelectorAll('.steps .step-card').length
    }));
    assert.ok(mobileLayout.documentWidth <= mobileLayout.width, `Mobile horizontal overflow: ${JSON.stringify(mobileLayout)}`);
    assert.ok(mobileLayout.formWidth > 250);
    assert.equal(mobileLayout.steps, 3);
    assert.ok(mobileLayout.headingWidth > 250);
    await page.screenshot({ path: path.join(artifactsDir, 'mobile-pixel-7.png'), fullPage: true });

    for (const route of ['/acerca.html', '/privacidad.html', '/terminos.html', '/contacto.html', '/guardar-tus-videos.html', '/controlar-descargas.html', '/derechos-de-autor.html']) {
      const response = await page.request.get(baseUrl + route);
      assert.equal(response.status(), 200, route);
    }
    const oldApi = await page.request.post(baseUrl + '/api/download', { data: { url: 'https://example.com/not-tiktok', formatId: 'best' } });
    assert.equal(oldApi.status(), 400);

    const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const desktop = await desktopContext.newPage();
    await desktop.goto(baseUrl, { waitUntil: 'networkidle' });
    const desktopLayout = await desktop.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      formWidth: document.querySelector('#download-form').getBoundingClientRect().width
    }));
    assert.ok(desktopLayout.documentWidth <= desktopLayout.width, `Desktop horizontal overflow: ${JSON.stringify(desktopLayout)}`);
    assert.equal(desktopLayout.creatorColumns.trim().split(/\s+/).length, 3, `Desktop guide cards should use three columns: ${JSON.stringify(desktopLayout)}`);
    await desktop.screenshot({ path: path.join(artifactsDir, 'desktop-1440.png'), fullPage: true });
    await desktopContext.close();

    console.log('PASS: Pixel 7 downloader interface has no horizontal overflow.');
    console.log('PASS: Link input and analyze control are visible.');
    console.log('PASS: Download form is usable on mobile and desktop.');
    console.log('PASS: Legal pages are accessible and API rejects unsupported hosts.');
    console.log(`Mobile viewport: ${mobileLayout.width}px; document: ${mobileLayout.documentWidth}px.`);
    console.log(`Desktop viewport: ${desktopLayout.width}px; document: ${desktopLayout.documentWidth}px.`);
    console.log('Screenshots saved in artifacts/.');
    await context.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    await once(server, 'exit').catch(() => {});
  }
})();
