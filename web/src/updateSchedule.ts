// Public app metadata only. Persist across reloads and tabs; never poll while reading.
export const UPDATE_CHECK_KEY = 'codesip:update-check:v1';
export const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
export const UPDATE_RETRY_INTERVAL = 15 * 60 * 1000;
export interface UpdateCheckStamp {
  at: number;
  failed?: boolean;
}
export function updateCheckDue(stamp: UpdateCheckStamp | undefined, now = Date.now()): boolean {
  if (!stamp || !Number.isFinite(stamp.at) || stamp.at <= 0 || stamp.at > now) return true;
  return now - stamp.at >= (stamp.failed ? UPDATE_RETRY_INTERVAL : UPDATE_CHECK_INTERVAL);
}
