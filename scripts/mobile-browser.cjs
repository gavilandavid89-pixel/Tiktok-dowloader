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
    assert.match(await page.title(), /Cómo guardar videos de TikTok/i);
    assert.equal(await page.getByRole('heading', { name: /Guarda videos de TikTok/i }).count(), 1);
    assert.equal(await page.getByRole('link', { name: /Consultar las instrucciones oficiales de TikTok/i }).count(), 1);

    const mobileLayout = await page.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      navLinks: [...document.querySelectorAll('.top-nav a')].length,
      creatorColumns: getComputedStyle(document.querySelector('.creator-grid')).gridTemplateColumns,
      guideSteps: document.querySelectorAll('.guide-steps li').length,
      headingWidth: document.querySelector('h1').getBoundingClientRect().width
    }));
    assert.ok(mobileLayout.documentWidth <= mobileLayout.width, `Mobile horizontal overflow: ${JSON.stringify(mobileLayout)}`);
    assert.equal(mobileLayout.navLinks, 4);
    assert.equal(mobileLayout.creatorColumns.trim().split(/\s+/).length, 1, `Mobile cards should stack: ${JSON.stringify(mobileLayout)}`);
    assert.equal(mobileLayout.guideSteps, 3);
    assert.ok(mobileLayout.headingWidth > 250);

    await page.getByRole('link', { name: /Ver cómo se hace/i }).tap();
    await page.locator('#guia').waitFor();
    await page.screenshot({ path: path.join(artifactsDir, 'mobile-pixel-7.png'), fullPage: true });

    for (const route of ['/acerca.html', '/privacidad.html', '/terminos.html', '/contacto.html', '/guardar-tus-videos.html', '/controlar-descargas.html', '/derechos-de-autor.html']) {
      const response = await page.request.get(baseUrl + route);
      assert.equal(response.status(), 200, route);
    }
    const oldApi = await page.request.post(baseUrl + '/api/download', { data: { url: 'https://www.tiktok.com/example' } });
    assert.equal(oldApi.status(), 410);

    const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const desktop = await desktopContext.newPage();
    await desktop.goto(baseUrl, { waitUntil: 'networkidle' });
    const desktopLayout = await desktop.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      creatorColumns: getComputedStyle(document.querySelector('.creator-grid')).gridTemplateColumns
    }));
    assert.ok(desktopLayout.documentWidth <= desktopLayout.width, `Desktop horizontal overflow: ${JSON.stringify(desktopLayout)}`);
    assert.equal(desktopLayout.creatorColumns.trim().split(/\s+/).length, 3, `Desktop guide cards should use three columns: ${JSON.stringify(desktopLayout)}`);
    await desktop.screenshot({ path: path.join(artifactsDir, 'desktop-1440.png'), fullPage: true });
    await desktopContext.close();

    console.log('PASS: Pixel 7 mobile guide has no horizontal overflow.');
    console.log('PASS: Guide navigation and official TikTok reference are visible.');
    console.log('PASS: Mobile editorial cards stack and desktop cards use three columns.');
    console.log('PASS: Legal pages are accessible and old extraction API returns HTTP 410.');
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
