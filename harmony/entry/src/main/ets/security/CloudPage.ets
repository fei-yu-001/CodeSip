export const CLOUD_ORIGIN = 'https://codesip.ddyu.online';
export function trustedCloud(value: string): boolean {
  return value === CLOUD_ORIGIN || value === CLOUD_ORIGIN + '/' ||
    value.startsWith(CLOUD_ORIGIN + '/#') || value === CLOUD_ORIGIN + '/index.html' ||
    value.startsWith(CLOUD_ORIGIN + '/index.html#');
}
