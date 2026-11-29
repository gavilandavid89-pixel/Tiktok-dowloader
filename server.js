'use strict';

const express = require('express');
const compression = require('compression');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const publicDir = path.join(__dirname, 'public');

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://pagead2.googlesyndication.com https://www.googletagservices.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://pagead2.googlesyndication.com; frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  next();
});
app.use(compression({ threshold: 1024 }));
app.use(express.static(publicDir, {
  extensions: ['html'],
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'public, max-age=300');
    else res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}));

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'video-guide' }));
app.all(['/api/info', '/api/download'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(410).json({ error: 'La extracción de videos externos fue desactivada. Consulta la guía para usar las opciones oficiales de TikTok.' });
});
app.use((req, res) => {
  res.status(404).sendFile(path.join(publicDir, '404.html'));
});

if (require.main === module) {
  app.listen(PORT, () => console.log('Guía de videos activa en puerto ' + PORT));
}

module.exports = app;
