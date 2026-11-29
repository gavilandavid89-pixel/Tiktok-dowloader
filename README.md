# Guía de videos

Sitio web independiente en español con instrucciones para guardar publicaciones propias y contenido que permite descarga mediante las funciones oficiales de TikTok.

## Alcance y límites

- Es una guía informativa; no recibe enlaces para extraer videos.
- No descarga archivos desde TikTok ni intenta saltarse los controles del creador.
- No solicita cuentas, contraseñas, cookies ni datos de acceso.
- Explica cómo guardar una copia propia antes de publicar y cómo usar «Guardar video» cuando el creador habilita esa opción.
- No concede licencias ni derechos sobre el contenido de terceros.

## Desarrollo

Requiere Node.js 20+.

```bash
npm install
npm start
npm test
```

Configurar `PORT` si el entorno de despliegue lo requiere.

## Despliegue

Incluye Dockerfile para Render. El servicio sirve contenido estático desde `public/` y expone `/api/health` para comprobaciones de estado. Las antiguas rutas de extracción responden HTTP 410 y no realizan descargas.

## Monetización y privacidad

El código de verificación de AdSense permanece en el HTML. La inclusión del código no significa que el sitio haya sido aprobado ni que se estén sirviendo anuncios. Revisar las políticas vigentes de Google antes de activar monetización.

La política de privacidad describe el funcionamiento del sitio y la posible carga de tecnologías publicitarias de Google. Completar y verificar los datos de contacto del responsable antes de solicitar revisión de monetización.

## Marca

TikTok es una marca de su respectivo titular. Este proyecto no está afiliado, patrocinado ni aprobado por TikTok.
