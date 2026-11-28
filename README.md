# TikTok Downloader

Sitio independiente para descargar videos **públicos** de TikTok, sin registro.

## Alcance inicial
- Solo enlaces públicos de TikTok.
- No se solicitan cuentas, contraseñas ni cookies.
- No se intenta acceder a videos privados, restringidos o que requieran iniciar sesión.
- La descarga gratuita debe seguir disponible; no se condiciona a hacer clic en anuncios.
- La calidad HD/recompensada se añadirá únicamente si el extractor confirma una pista de mayor calidad y existe un proveedor de anuncios recompensados compatible.

## Desarrollo
Requiere Node.js 20+, FFmpeg y yt-dlp.

```bash
npm install
npm start
```

Configurar `YTDLP_BINARY` si yt-dlp no está en `/usr/local/bin/yt-dlp`.

## Despliegue
Incluye Dockerfile para Render. Configurar el servicio como Docker y usar `PORT` proporcionado por Render. No guardar secretos en el repositorio.

## Estado
Proyecto inicial separado del descargador multiplaforma. Antes de producción se deben probar enlaces normales y cortos, calidades, audio, descargas en Android y límites de recursos del servicio.

## Aviso
Este proyecto no está afiliado, patrocinado ni aprobado por TikTok. El usuario debe tener derecho a descargar y reutilizar el contenido.
