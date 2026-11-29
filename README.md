# TikTok Downloader

Herramienta web independiente en español para analizar enlaces de TikTok y descargar archivos MP4 en las calidades que el extractor detecta. El uso está limitado a contenido propio o para el que la persona tenga autorización.

## Funciones

- Pegar un enlace HTTPS de TikTok.
- Consultar metadatos y formatos disponibles con yt-dlp.
- Elegir la calidad detectada.
- Descargar el archivo MP4, combinando audio y video con FFmpeg cuando corresponde.
- Sin cuentas, registro ni contraseñas de TikTok.
- Límites de solicitudes y validación de enlaces para reducir abuso.

## Límites de uso

- No admite videos privados ni contenido que requiera iniciar sesión.
- No debe utilizarse para eludir restricciones de descarga, DRM o controles de acceso.
- Descargar un archivo no transfiere derechos de autor. El usuario debe tener autorización para guardar y reutilizar el contenido.
- La disponibilidad de extracción puede cambiar cuando TikTok modifica su plataforma.

## Desarrollo local

Requiere Node.js 20+, Python 3.11+, yt-dlp y FFmpeg.

```bash
npm install
npm start
npm test
```

Configurar `PORT` si el entorno lo requiere. El Dockerfile instala FFmpeg y yt-dlp.

## API

- `GET /api/health` — estado del servicio.
- `POST /api/info` — analiza un enlace de TikTok y devuelve metadatos y formatos.
- `POST /api/download` — recibe `url` y `formatId`, y responde con el MP4.

## Despliegue

Incluye Dockerfile y configuración para Render. El servicio usa `/api/health` como comprobación de estado y limita las descargas simultáneas.

## Monetización

No hay una red publicitaria activa en este momento. Se evaluarán proveedores y sus políticas antes de incorporar scripts o formatos publicitarios.

## Marca

TikTok es una marca de su respectivo titular. Este proyecto no está afiliado, patrocinado ni aprobado por TikTok.
