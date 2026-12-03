// The native shell reports which WebView is actually visible. Browser tabs
// continue to use the platform visibility signal; neither path polls.
declare global {
  interface Window {
    __codesipActive?: boolean;
  }
}
export function isAppActive() {
  return document.visibilityState !== 'hidden' && window.__codesipActive !== false;
}
export function onAppActivity(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  window.addEventListener('codesip:activity', listener);
  window.addEventListener('focus', listener);
  window.addEventListener('pageshow', listener);
  return () => {
    document.removeEventListener('visibilitychange', listener);
    window.removeEventListener('codesip:activity', listener);
    window.removeEventListener('focus', listener);
    window.removeEventListener('pageshow', listener);
  };
}
