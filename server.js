'use strict';

const express = require('express');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const path = require('path');
const os = require('os');
const fs = require('fs');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const YTDLP = process.env.YTDLP_BINARY || '/usr/local/bin/yt-dlp';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_ACTIVE = Math.max(1, Math.min(3, Number(process.env.MAX_ACTIVE_DOWNLOADS) || 2));
let activeDownloads = 0;
const cache = new Map();
const CACHE_TTL = 90 * 1000;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const infoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 24, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiadas consultas. Espera unos minutos e inténtalo de nuevo.' }
});

function isTikTokHost(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  return h === 'tiktok.com' || h.endsWith('.tiktok.com');
}
function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const p = address.split('.').map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
  }
  if (family === 6) {
    const h = address.toLowerCase().split('%')[0];
    return h === '::' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') ||
      h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb') ||
      h.startsWith('::ffff:') || !/^[23]/.test(h);
  }
  return true;
}
async function validateTikTokUrl(value) {
  let parsed;
  try { parsed = new URL(String(value || '').trim()); }
  catch { throw new Error('Pega un enlace válido de TikTok.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !isTikTokHost(parsed.hostname)) {
    throw new Error('Por ahora solo aceptamos enlaces públicos de TikTok mediante HTTPS.');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (net.isIP(host)) throw new Error('El enlace no es válido.');
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(r => isPrivateAddress(r.address))) {
    throw new Error('El dominio del enlace no resolvió a una dirección pública.');
  }
  parsed.hash = '';
  return parsed.toString();
}
function runYtDlp(args, { timeoutMs = 90000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      fn(value);
    };
    const abort = () => {
      if (child.exitCode === null) child.kill('SIGTERM');
      setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 2500).unref?.();
    };
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
    timer.unref?.();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', chunk => { if (stdout.length < 12 * 1024 * 1024) stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { if (stderr.length < 512 * 1024) stderr += chunk.toString(); });
    child.on('error', err => finish(reject, err));
    child.on('close', code => {
      if (timedOut) return finish(reject, new Error('TikTok tardó demasiado en responder. Inténtalo otra vez.'));
      if (signal?.aborted) return finish(reject, new Error('La solicitud fue cancelada.'));
      if (code !== 0) return finish(reject, new Error(cleanError(stderr)));
      finish(resolve, { stdout, stderr });
    });
  });
}
function cleanError(detail) {
  const s = String(detail || '');
  if (/private|login|sign in|not available|unavailable|captcha|verify/i.test(s)) {
    return 'No pudimos acceder a ese video público. Puede ser privado, estar restringido o requerir verificación de TikTok.';
  }
  if (/unsupported url/i.test(s)) return 'Ese enlace de TikTok no es compatible. Copia el enlace directo del video.';
  return 'No se pudo procesar el video. Comprueba el enlace e inténtalo más tarde.';
}
function displayResolution(format) {
  const width = Number(format.width) || 0;
  const height = Number(format.height) || 0;
  // TikTok videos are usually portrait: 1080x1920 is conventionally 1080p, not 1920p.
  if (width > 0 && height > 0) return Math.min(width, height);
  return Math.max(width, height);
}
function formatLabel(format) {
  const resolution = displayResolution(format);
  return resolution ? resolution + 'p' : 'Calidad disponible';
}
function normalizeInfo(raw) {
  const formats = (Array.isArray(raw.formats) ? raw.formats : [])
    .filter(f => Number(f.height) > 0 && f.vcodec && f.vcodec !== 'none')
    .map(f => ({
      formatId: String(f.format_id || ''),
      height: Number(f.height),
      width: Number(f.width || 0),
      ext: String(f.ext || 'mp4'),
      hasAudio: Boolean(f.acodec && f.acodec !== 'none'),
      filesize: Number(f.filesize || f.filesize_approx || 0) || null,
      bitrate: Number(f.tbr || f.vbr || 0)
    }))
    .filter(f => /^[A-Za-z0-9._+-]{1,100}$/.test(f.formatId))
    .sort((a, b) => displayResolution(b) - displayResolution(a) || b.bitrate - a.bitrate);
  const unique = new Map();
  for (const f of formats) {
    // Keep genuinely different sources, including same-resolution variants with different bitrates.
    const key = [f.formatId, displayResolution(f), f.hasAudio, f.bitrate, f.ext].join(':');
    if (!unique.has(key)) unique.set(key, f);
  }
  return {
    title: String(raw.title || 'Video de TikTok').slice(0, 240),
    thumbnail: typeof raw.thumbnail === 'string' ? raw.thumbnail : '',
    uploader: String(raw.uploader || raw.channel || 'TikTok').slice(0, 100),
    duration: Number(raw.duration || 0),
    formats: [...unique.values()].map(f => ({
      ...f, quality: formatLabel(f), resolution: displayResolution(f)
    }))
  };
}
function compareFormatQuality(a, b) {
  return b.resolution - a.resolution || b.bitrate - a.bitrate ||
    (Number(b.filesize) || 0) - (Number(a.filesize) || 0);
}
function sameAspectRatio(a, b) {
  const aw = Number(a?.width) || 0;
  const ah = Number(a?.height) || 0;
  const bw = Number(b?.width) || 0;
  const bh = Number(b?.height) || 0;
  if (!aw || !ah || !bw || !bh) return false;
  const arA = aw / ah;
  const arB = bw / bh;
  return Math.abs(arA - arB) / Math.max(arA, arB) <= 0.01;
}
function selectQualityTiers(formats) {
  const ranked = [...(formats || [])].sort(compareFormatQuality);
  if (!ranked.length) return { free: null, premium: null };

  // The reward tier starts at 1080p exactly. 873p, 960p, etc. remain Free.
  const premium = ranked.find(format => Number(format.resolution) >= 1080) || null;
  const bestFreeSource = ranked.find(format => Number(format.resolution) < 1080) || null;

  // If a real sub-1080p source exists, Free uses the best one without
  // needlessly degrading it. If the source only offers 1080p+, create a
  // lower-resolution Free encode from the best source while preserving ratio.
  if (!premium) {
    return { free: { ...ranked[0], transcode: false }, premium: null };
  }
  if (bestFreeSource) {
    return {
      free: { ...bestFreeSource, transcode: false },
      premium: { ...premium, transcode: false }
    };
  }

  const scale = Math.min(0.74, 1280 / Math.max(premium.width || 0, premium.height || 0));
  const even = value => Math.max(2, Math.floor((Number(value) * scale) / 2) * 2);
  const width = premium.width ? even(premium.width) : 0;
  const height = premium.height ? even(premium.height) : 0;
  const resolution = width && height ? Math.min(width, height) : Math.floor(premium.resolution * 0.74);
  return {
    free: {
      ...premium,
      width,
      height,
      resolution,
      quality: resolution ? resolution + 'p' : premium.quality,
      transcode: true,
      scale
    },
    premium: { ...premium, transcode: false }
  };
}
function runFfmpeg(args, timeoutMs = 8 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const binary = process.env.FFMPEG_BINARY || 'ffmpeg';
    const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    timer.unref?.();
    child.stderr.on('data', chunk => { if (stderr.length < 128 * 1024) stderr += chunk.toString(); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(/not found/i.test(stderr) ? 'No está disponible el codificador de video.' : 'No se pudo optimizar la versión gratuita.'));
    });
  });
}
async function getVideoInfo(url) {
  const cached = cache.get(url);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  const result = await runYtDlp([
    '--no-warnings', '--no-playlist', '--skip-download', '--dump-single-json',
    '--socket-timeout', '20', '--retries', '1', '--user-agent', USER_AGENT,
    '--', url
  ]);
  let raw;
  try { raw = JSON.parse(result.stdout.trim().split('\n').pop()); }
  catch { throw new Error('TikTok no devolvió información válida para ese video.'); }
  if (raw._type === 'playlist' || raw.entries) throw new Error('Pega el enlace de un video individual, no de una lista.');
  const data = normalizeInfo(raw);
  if (!data.formats.length) throw new Error('No encontramos una calidad de video descargable.');
  cache.set(url, { time: Date.now(), data });
  for (const [key, item] of cache) if (Date.now() - item.time > CACHE_TTL) cache.delete(key);
  return data;
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'tiktok-downloader' }));
app.post('/api/info', infoLimiter, async (req, res) => {
  try {
    const url = await validateTikTokUrl(req.body?.url);
    const info = await getVideoInfo(url);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...info, qualityOptions: selectQualityTiers(info.formats), platform: 'tiktok' });
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo analizar el enlace.' });
  }
});

const REWARD_VERIFY_URL = 'https://robinsads.com/api/ads/reward/verify';
const REWARD_WEBSITE_ID = '6b0bce84b3761ea51e75a590';
const rewardSessions = new Map();
const preparedDownloads = new Map();
const PREPARED_TTL = 5 * 60 * 1000;
const rewardLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Has solicitado demasiados anuncios. Inténtalo más tarde.' }
});
function videoFingerprint(url) {
  return crypto.createHash('sha256').update(url).digest('hex');
}
app.post('/api/rewards/verify', rewardLimiter, async (req, res) => {
  try {
    const url = await validateTikTokUrl(req.body?.url);
    const info = await getVideoInfo(url);
    if (!selectQualityTiers(info.formats).premium) {
      return res.status(400).json({ verified: false, error: 'Este video no tiene una fuente de 1080p o superior para desbloquear HD.' });
    }
    const rewardId = String(req.body?.rewardId || '');
    const token = String(req.body?.token || '');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(rewardId) || token.length < 16 || token.length > 4096) {
      return res.status(400).json({ error: 'La confirmación del anuncio no es válida.' });
    }
    if (rewardSessions.has(rewardId)) {
      return res.status(409).json({ error: 'Esta recompensa ya fue utilizada.' });
    }
    const response = await fetch(REWARD_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ impressionId: rewardId, token })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.verified !== true) {
      return res.status(403).json({ verified: false, error: 'Robins Ads no confirmó la visualización completa.' });
    }
    rewardSessions.set(rewardId, {
      videoHash: videoFingerprint(url),
      verifiedAt: Date.now(),
      expiresAt: Date.now() + 15 * 60 * 1000
    });
    for (const [id, session] of rewardSessions) {
      if (session.expiresAt < Date.now()) rewardSessions.delete(id);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ verified: true });
  } catch (error) {
    res.status(502).json({ verified: false, error: 'No pudimos verificar la recompensa con Robins Ads. Inténtalo nuevamente.' });
  }
});

const downloadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Alcanzaste el límite temporal de descargas. Espera unos minutos e inténtalo de nuevo.' }
});

const prepareLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 4, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Has preparado demasiados videos. Espera unos minutos e inténtalo de nuevo.' }
});
app.post('/api/prepare', prepareLimiter, async (req, res) => {
  let tempDir;
  let counted = false;
  try {
    const url = await validateTikTokUrl(req.body?.url);
    const requested = String(req.body?.formatId || '');
    if (!/^[A-Za-z0-9._+-]{1,100}$/.test(requested)) {
      return res.status(400).json({ error: 'Selecciona una calidad válida.' });
    }
    const info = await getVideoInfo(url);
    const selected = info.formats.find(f => f.formatId === requested);
    const tiers = selectQualityTiers(info.formats);
    if (!selected || !tiers.premium || selected.formatId !== tiers.premium.formatId) {
      return res.status(400).json({ error: 'La preparación anticipada solo está disponible para la mejor fuente real de este video.' });
    }
    if (activeDownloads >= MAX_ACTIVE) {
      return res.status(503).json({ error: 'El servidor está ocupado. Inténtalo nuevamente en unos segundos.' });
    }
    activeDownloads++;
    counted = true;
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tiktok-prepared-'));
    const output = path.join(tempDir, 'video.%(ext)s');
    const selector = selected.hasAudio ? selected.formatId : selected.formatId + '+bestaudio';
    await runYtDlp([
      '--no-warnings', '--no-playlist', '--no-part', '--no-overwrites',
      '--retries', '2', '--fragment-retries', '2', '--merge-output-format', 'mp4', '--remux-video', 'mp4',
      '--format', selector, '--output', output, '--user-agent', USER_AGENT,
      '--socket-timeout', '30', '--', url
    ], { timeoutMs: 12 * 60 * 1000 });
    const names = await fs.promises.readdir(tempDir);
    const file = names.find(n => /\.(mp4|mkv|webm|mov)$/i.test(n) && !n.endsWith('.part'));
    if (!file) throw new Error('No se pudo preparar el archivo de video.');
    const fullPath = path.join(tempDir, file);
    const stat = await fs.promises.stat(fullPath);
    if (!stat.size) throw new Error('El archivo preparado está vacío.');
    const preparationId = crypto.randomBytes(24).toString('hex');
    preparedDownloads.set(preparationId, {
      tempDir, file, urlHash: videoFingerprint(url), formatId: selected.formatId,
      resolution: selected.resolution, expiresAt: Date.now() + PREPARED_TTL
    });
    tempDir = null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ready: true, preparationId, expiresIn: PREPARED_TTL });
  } catch (error) {
    res.status(502).json({ error: error.message || 'No se pudo preparar el video.' });
  } finally {
    if (counted) activeDownloads = Math.max(0, activeDownloads - 1);
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.delete('/api/prepare/:id', (req, res) => {
  const prepared = preparedDownloads.get(String(req.params.id || ''));
  if (prepared) {
    preparedDownloads.delete(String(req.params.id));
    fs.promises.rm(prepared.tempDir, { recursive: true, force: true }).catch(() => {});
  }
  res.status(204).end();
});

setInterval(() => {
  const now = Date.now();
  for (const [id, prepared] of preparedDownloads) {
    if (prepared.expiresAt <= now) {
      preparedDownloads.delete(id);
      fs.promises.rm(prepared.tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}, 60 * 1000).unref();

async function handleDownload(req, res, tier) {
  if (activeDownloads >= MAX_ACTIVE) return res.status(503).json({ error: 'El servidor está ocupado. Espera unos segundos y vuelve a intentarlo.' });
  let tempDir;
  let streaming = false;
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  activeDownloads++;
  try {
    let url;
    try {
      url = await validateTikTokUrl(req.body?.url);
    } catch (validationError) {
      return res.status(400).json({ error: validationError.message || 'Pega un enlace válido de TikTok.' });
    }
    const requested = String(req.body?.formatId || '');
    if (!/^[A-Za-z0-9._+-]{1,100}$/.test(requested)) return res.status(400).json({ error: 'Selecciona una calidad válida y vuelve a intentarlo.' });
    const info = await getVideoInfo(url);
    const tiers = selectQualityTiers(info.formats);
    const expected = tier === 'free' ? tiers.free : tiers.premium;
    const selected = info.formats.find(f => f.formatId === requested);
    if (!selected || !expected || expected.formatId !== requested) {
      return res.status(400).json({ error: 'La fuente seleccionada ya no coincide con la calidad disponible. Analiza el video otra vez.' });
    }
    if (tier === 'premium') {
      const rewardId = String(req.body?.rewardId || '');
      const session = rewardSessions.get(rewardId);
      if (!session || session.expiresAt < Date.now() || session.videoHash !== videoFingerprint(url)) {
        return res.status(403).json({ error: 'Desbloquea HD viendo un anuncio para este video.' });
      }
      if (session.expiresAt <= Date.now() || !session.verifiedAt) {
        return res.status(403).json({ error: 'La recompensa no es válida. Vuelve a ver el anuncio.' });
      }
    }
    const preparationId = tier === 'premium' ? String(req.body?.preparationId || '') : '';
    if (preparationId) {
      const prepared = preparedDownloads.get(preparationId);
      if (!prepared || prepared.expiresAt <= Date.now() ||
          prepared.urlHash !== videoFingerprint(url) || prepared.formatId !== selected.formatId) {
        return res.status(409).json({ error: 'El video preparado ya no está disponible. Vuelve a intentarlo.' });
      }
      preparedDownloads.delete(preparationId);
      tempDir = prepared.tempDir;
    } else {
      tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tiktok-download-'));
      const output = path.join(tempDir, 'video.%(ext)s');
      const selector = selected.hasAudio ? selected.formatId : selected.formatId + '+bestaudio';
      await runYtDlp([
        '--no-warnings', '--no-playlist', '--no-part', '--no-overwrites',
        '--retries', '2', '--fragment-retries', '2', '--merge-output-format', 'mp4', '--remux-video', 'mp4',
        '--format', selector, '--output', output, '--user-agent', USER_AGENT,
        '--socket-timeout', '30', '--', url
      ], { timeoutMs: 12 * 60 * 1000, signal: controller.signal });
    }
    const names = await fs.promises.readdir(tempDir);
    const file = names.find(n => /\.(mp4|mkv|webm|mov)$/i.test(n) && !n.endsWith('.part'));
    if (!file) throw new Error('La descarga no produjo un archivo de video válido.');
    let fullPath = path.join(tempDir, file);
    if (tier === 'free' && tiers.free.transcode) {
      const optimizedPath = path.join(tempDir, 'video-free.mp4');
      const args = ['-y', '-i', fullPath, '-map', '0:v:0', '-map', '0:a?', '-vf',
        "scale='trunc(iw*min(0.74,1280/max(iw,ih))/2)*2':'trunc(ih*min(0.74,1280/max(iw,ih))/2)*2'",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '34'];
      if (selected.bitrate > 0) {
        const targetKbps = Math.max(100, Math.floor(selected.bitrate * 0.5));
        args.push('-b:v', targetKbps + 'k', '-maxrate', targetKbps + 'k', '-bufsize', (targetKbps * 2) + 'k');
      }
      args.push('-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', optimizedPath);
      await runFfmpeg(args);
      await fs.promises.rm(fullPath, { force: true });
      fullPath = optimizedPath;
    }
    const stat = await fs.promises.stat(fullPath);
    if (!stat.size) throw new Error('El archivo descargado está vacío.');
    const outputResolution = tier === 'free' ? tiers.free.resolution : selected.resolution;
    const asciiName = 'tiktok-video-' + outputResolution + 'p-' + tier + '.mp4';
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition', 'attachment; filename="' + asciiName + '"');
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(fullPath);
    streaming = true;
    const cleanupDir = tempDir;
    stream.on('error', () => res.destroy());
    stream.on('close', () => {
      activeDownloads = Math.max(0, activeDownloads - 1);
      fs.promises.rm(cleanupDir, { recursive: true, force: true }).catch(() => {});
    });
    tempDir = null;
    stream.pipe(res);
  } catch (err) {
    if (!res.headersSent) res.status(502).json({ error: err.message || 'No se pudo descargar el video.' });
    else res.destroy();
  } finally {
    if (!streaming) activeDownloads = Math.max(0, activeDownloads - 1);
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
// Legacy endpoint remains free-only; it cannot unlock premium downloads.
app.post('/api/download', downloadLimiter, (req, res) => handleDownload(req, res, 'free'));
app.post('/api/download/free', downloadLimiter, (req, res) => handleDownload(req, res, 'free'));
app.post('/api/download/premium', downloadLimiter, (req, res) => handleDownload(req, res, 'premium'));
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Ruta API no encontrada.' });
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});
if (require.main === module) {
  app.listen(PORT, () => console.log('TikTok Downloader activo en puerto ' + PORT));
}

app.locals.normalizeInfo = normalizeInfo;
app.locals.selectQualityTiers = selectQualityTiers;

module.exports = app;
