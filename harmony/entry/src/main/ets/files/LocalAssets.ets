import { common } from '@kit.AbilityKit';
import { LOCAL_ORIGIN } from './FilePolicy';
import { NETWORK_ENABLED } from './NetworkPolicy';

const appPath = (path: string): boolean =>
  path === 'index.html' ||
  (NETWORK_ENABLED && path === 'widget-sandbox.html') ||
  path === 'licenses/pi.txt' ||
  /^assets\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(path) ||
  /^art\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(path) ||
  ['icon.svg', 'icon.png', 'favicon.ico', 'manifest.webmanifest', 'startup.css', 'codesip-obsidian.zip'].includes(path);
function mime(path: string): string {
  if (path.endsWith('.html')) return 'text/html';
  if (path.endsWith('.js')) return 'text/javascript';
  if (path.endsWith('.css')) return 'text/css';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.txt')) return 'text/plain';
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  if (path.endsWith('.ico')) return 'image/x-icon';
  if (path.endsWith('.json') || path.endsWith('.webmanifest')) return 'application/manifest+json';
  if (path.endsWith('.zip')) return 'application/zip';
  if (path.endsWith('.woff2')) return 'font/woff2';
  if (path.endsWith('.woff')) return 'font/woff';
  if (path.endsWith('.ttf')) return 'font/ttf';
  return 'application/octet-stream';
}
export function localAsset(request: WebResourceRequest, context: common.UIAbilityContext, allowNetwork = false): WebResourceResponse | null {
  const url = request.getRequestUrl();
  if (!url.startsWith(LOCAL_ORIGIN + '/')) {
    if (NETWORK_ENABLED && allowNetwork) return null;
    const denied = new WebResourceResponse();
    denied.setResponseCode(404);
    denied.setReasonMessage('Not Found');
    denied.setResponseData('');
    return denied;
  }
  if (request.getRequestMethod() !== 'GET') {
    const denied = new WebResourceResponse();
    denied.setResponseCode(404);
    denied.setReasonMessage('Not Found');
    denied.setResponseData('');
    return denied;
  }
  const requested = url.slice(LOCAL_ORIGIN.length + 1).split(/[?#]/, 1)[0];
  const path = requested || 'index.html';
  const packagedApp = appPath(path);
  const packagedReader = path === 'local-reader.html';
  const widgetSandbox = NETWORK_ENABLED && path === 'widget-sandbox.html';
  const response = new WebResourceResponse();
  const policy = widgetSandbox
    ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
    : packagedReader
      ? "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'none'; connect-src 'none'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      : NETWORK_ENABLED
        ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: https:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-src 'self'; frame-ancestors 'none'"
        : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'none'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'";
  response.setResponseHeader([
    { headerKey: 'Content-Security-Policy', headerValue: policy },
    { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
    { headerKey: 'Cache-Control', headerValue: packagedApp ? 'no-cache' : 'no-store' }
  ]);
  if (!packagedApp && !packagedReader) {
    response.setResponseCode(404);
    response.setReasonMessage('Not Found');
    response.setResponseData('');
    return response;
  }
  try {
    const bytes = context.resourceManager.getRawFileContentSync('app/' + path);
    response.setResponseData(bytes.slice().buffer as ArrayBuffer);
    response.setResponseCode(200);
    response.setReasonMessage('OK');
    response.setResponseEncoding('utf-8');
    response.setResponseMimeType(mime(path));
  } catch (_) {
    response.setResponseCode(404);
    response.setReasonMessage('Not Found');
    response.setResponseData('');
  }
  return response;
}
