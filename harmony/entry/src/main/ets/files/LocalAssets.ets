import { common } from '@kit.AbilityKit';
import { LOCAL_ORIGIN } from './FilePolicy';
export function localAsset(request: WebResourceRequest, context: common.UIAbilityContext): WebResourceResponse {
  const url = request.getRequestUrl();
  const path = url.slice(LOCAL_ORIGIN.length + 1);
  const response = new WebResourceResponse();
  response.setResponseHeader([
    { headerKey: 'Content-Security-Policy', headerValue: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'none'; connect-src 'none'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
    { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
    { headerKey: 'Cache-Control', headerValue: 'no-store' }
  ]);
  if (!url.startsWith(LOCAL_ORIGIN + '/') || request.getRequestMethod() !== 'GET' || !(path === 'local-reader.html' || /^assets\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(js|css|woff|woff2|ttf)$/.test(path))) {
    response.setResponseCode(404); response.setReasonMessage('Not Found'); response.setResponseData(''); return response;
  }
  try {
    const bytes = context.resourceManager.getRawFileContentSync('local-reader/' + path);
    response.setResponseData(bytes.slice().buffer as ArrayBuffer);
    response.setResponseCode(200); response.setReasonMessage('OK'); response.setResponseEncoding('utf-8');
    response.setResponseMimeType(path.endsWith('.html') ? 'text/html' : path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.ttf') ? 'font/ttf' : path.endsWith('.woff2') ? 'font/woff2' : 'font/woff');
  } catch (_) { response.setResponseCode(404); response.setReasonMessage('Not Found'); response.setResponseData(''); }
  return response;
}
