# Vigía — control de vencimientos

Aplicación web progresiva para tiendas de conveniencia, minimarkets y bodegas.
Escanea códigos de barras, registra la fecha de caducidad y recibe avisos antes
de que el producto se venza. Todo se guarda en el dispositivo (IndexedDB).

## Cómo usarla

1. Abre la app en el celular (Chrome o Safari).
2. Sigue el tour de un minuto.
3. Pulsa el botón central para escanear. Si la cámara no está disponible, escribe el código o usa un ejemplo.
4. Completa la fecha de vencimiento y guarda.
5. En **Ajustes** elige con cuántos días de anticipación quieres el aviso.

## Despliegue

Es un proyecto TanStack Start. Tras `npm install`:

```bash
npm run dev      # desarrollo
npm run build    # producción
```

Publica el resultado en Vercel / Netlify. No hace falta base de datos ni
backend propio: las consultas a Open Food Facts y UPCitemdb salen de una
función de servidor incluida.

## Vigía para Android

El APK de producción se descarga de la última publicación de GitHub Releases.
Vigía abre el sitio de producción usando Chrome cuando está disponible y conserva el acceso
a la cuenta y a los datos del sitio en ese navegador.

GitHub Actions publica el APK firmado y sus manifiestos después de un despliegue
exitoso de `main`. Vigía conserva la misma dirección de producción. Los cambios web
se cargan al abrir la app. La app también avisa de nuevas versiones sin bloquear
la sesión. El lanzamiento de Android no consulta GitHub para decidir si abre.

El manifiesto antiguo ya no incrementa la versión mínima. Si una copia antigua
guardó el bloqueo antes de este cambio, abre el sitio de producción o instala
encima el APK firmado actual, sin desinstalar la versión instalada.

El flujo usa el secreto de repositorio `VIGIA_ANDROID_SIGNING` con las propiedades
`keystore` (archivo PKCS#12 en base64) y `password`. Mantén la misma clave y el alias
`vigia` en las siguientes publicaciones. El certificado público del APK debe coincidir
con `public/.well-known/assetlinks.json`.

Para compilar un APK de prueba con el SDK 35 y Java 17 o posterior, ejecuta
`bash android-vigia/build.sh preview`. Este APK tiene un identificador propio para
instalarlo junto a la versión de producción.

## Añadir otra API de productos

Edita `src/lib/vigia/barcode-api.ts`. Agrega un `fetchTuApi(barcode)` y
súmalo al `Promise.allSettled`. La fusión en `src/lib/vigia/lookup.ts` da
prioridad a Open Food Facts, luego UPCitemdb, luego el catálogo local.

## Limitación de notificaciones

Los navegadores no permiten programar avisos con la pestaña cerrada sin un
servicio de push. Vigía:

- muestra un banner al abrir
- pide permiso de Notification API
- registra un service worker (`public/sw-vigia.js`) con Periodic Background Sync cuando el sistema lo permite
- ofrece un resumen listo para WhatsApp o correo

## Archivos clave

| Ruta | Rol |
| --- | --- |
| `src/lib/vigia/barcode-api.ts` | consulta paralela a catálogos |
| `src/lib/vigia/db.ts` | IndexedDB (Dexie) |
| `src/lib/vigia/notifications.ts` | alertas |
| `src/components/scanner.tsx` | cámara html5-qrcode |
| `public/sw-vigia.js` | worker de avisos |

### OpenAI Cedar para la voz de Sôm (opcional)

- Sôm usa Puck de Gemini si no hay una clave Cedar configurada o si Cedar falla.
  Para activar Cedar, tras confirmar el costo de la API, configurar
  `VIGIA_CEDAR_OPENAI_API_KEY` como variable **solo del servidor** en Vercel
  y publicar de nuevo. No usar una variable prefijada con `VITE_` ni guardar
  la clave en el repositorio. La facturación de la API es independiente de
  ChatGPT Plus. No se necesita una suscripción de ChatGPT para el audio.
- Probar primero con una clave de proyecto restringida y límites en la API.
  Hacer una lectura normal y verificar la voz, las cifras, la latencia y el respaldo
  con la clave desactivada. Si el texto no coincide con la transcripción, se usa
  Puck en vez del audio de Cedar.
- Los avisos de Workspace y horarios de RITMO conservan sus opciones ya
  autorizadas: Puck de Gemini o voz local. No pasan por Cedar.
- Si fallan los servicios, el chat normal puede usar una voz local masculina
  en español reconocida. Esta opción depende de las voces instaladas.

### Llama 3.2 Vision en los recuentos (opcional)

La segunda lectura en línea conserva Gemini con `GEMINI_API_KEY`. Para añadir
Llama, el titular de la cuenta debe aceptar la licencia del modelo en Cloudflare
Workers AI y configurar `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_WORKERS_AI_TOKEN`
como variables del servidor en Vercel. Usá un token con permiso de Workers AI y
publicá de nuevo.

Activá **Segunda lectura con IA en línea** en el recuento. Después de escanear,
Vigía indica cuáles proveedores devolvieron una lectura. Si las cantidades de
sistema difieren, quedan pendientes para revisar con la foto.

[Modelo e instrucciones de Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/models/llama-3.2-11b-vision-instruct/)
