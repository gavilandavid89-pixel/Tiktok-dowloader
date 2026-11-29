'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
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

    const context = await browser.newContext({
      ...devices['Pixel 7'],
      acceptDownloads: true
    });
    const page = await context.newPage();
    await page.route('**/api/info', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          platform: 'tiktok',
          title: 'Video de prueba móvil',
          uploader: 'Cuenta de prueba',
          formats: [{
            formatId: 'mock-1080',
            quality: '1080p',
            resolution: 1080,
            hasAudio: true
          }]
        })
      });
    });
    await page.route('**/api/download', async route => {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'attachment; filename="tiktok-video-1080p.mp4"'
        },
        body: Buffer.from('mobile-browser-download-test')
      });
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    assert.match(await page.title(), /Descargar videos de TikTok/i);
    const dimensions = await page.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      inputWidth: document.querySelector('#video-url').getBoundingClientRect().width,
      buttonWidth: document.querySelector('#analyze-btn').getBoundingClientRect().width,
      buttonHeight: document.querySelector('#analyze-btn').getBoundingClientRect().height,
      direction: getComputedStyle(document.querySelector('.input-row')).flexDirection,
      stepColumns: getComputedStyle(document.querySelector('.steps')).gridTemplateColumns
    }));
    assert.ok(dimensions.documentWidth <= dimensions.width, `Horizontal overflow: ${JSON.stringify(dimensions)}`);
    assert.equal(dimensions.direction, 'column');
    assert.ok(dimensions.inputWidth >= 280, `Input too narrow: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.buttonHeight >= 44, `Tap target too small: ${JSON.stringify(dimensions)}`);
    assert.equal(dimensions.stepColumns.trim().split(/\\s+/).length, 1, `Mobile steps should stack: ${JSON.stringify(dimensions)}`);

    await page.locator('#video-url').fill('https://www.tiktok.com/@demo/video/123456789');
    await page.getByRole('button', { name: /Analizar video/ }).tap();
    await page.getByText('Video encontrado. Elige una de las calidades disponibles.').waitFor();
    assert.equal(await page.locator('#quality option').count(), 1);
    assert.match(await page.locator('#quality').inputValue(), /mock-1080/);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Descargar/ }).tap();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'tiktok-video-1080p.mp4');
    const output = path.join(os.tmpdir(), download.suggestedFilename());
    await download.saveAs(output);
    const stats = await fs.stat(output);
    assert.ok(stats.size > 0);
    await fs.rm(output, { force: true });
    await page.screenshot({ path: path.join(artifactsDir, 'mobile-pixel-7.png'), fullPage: true });

    const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const desktop = await desktopContext.newPage();
    await desktop.goto(baseUrl, { waitUntil: 'networkidle' });
    const desktopLayout = await desktop.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      cardWidth: document.querySelector('.download-card').getBoundingClientRect().width,
      stepColumns: getComputedStyle(document.querySelector('.steps')).gridTemplateColumns
    }));
    assert.ok(desktopLayout.documentWidth <= desktopLayout.width, `Desktop horizontal overflow: ${JSON.stringify(desktopLayout)}`);
    assert.ok(desktopLayout.cardWidth >= 650, `Desktop form too narrow: ${JSON.stringify(desktopLayout)}`);
    assert.equal(desktopLayout.stepColumns.trim().split(/\\s+/).length, 3, `Desktop steps should use three columns: ${JSON.stringify(desktopLayout)}`);
    await desktop.screenshot({ path: path.join(artifactsDir, 'desktop-1440.png'), fullPage: true });
    await desktopContext.close();

    console.log('PASS: Pixel 7 mobile layout has no horizontal overflow and the steps stack vertically.');
    console.log('PASS: Input and buttons are usable touch targets.');
    console.log('PASS: Analyze flow renders available quality.');
    console.log('PASS: Download flow creates an MP4 download with the expected filename.');
    console.log('PASS: Desktop layout has no overflow, a wide form and three step columns.');
    console.log(`Mobile viewport: ${dimensions.width}px; document: ${dimensions.documentWidth}px.`);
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
