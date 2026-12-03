import { isAppActive, onAppActivity } from '../appActivity';
import type { NativeFiles } from './nativeFiles';

// New shells send payload-free notifications. Older installations still receive
// files on focus/resume, with a visible-only fallback for WebViews that omit those
// events. Do not keep crossing the JS/native bridge every second while reading.
export function observeNativeFiles(bridge: NativeFiles, changed: () => void | Promise<void>) {
  let stopped = false;
  let running = false;
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let events = false;
  try {
    events = bridge.events?.() === true;
  } catch {
    // The optional method is absent from the 0.1.6 native bridge.
  }
  const schedule = () => {
    if (!stopped && !events && isAppActive()) timer = setTimeout(() => void check(), 15000);
  };
  const check = async () => {
    clearTimeout(timer);
    if (stopped || !isAppActive()) return;
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await changed();
    } finally {
      running = false;
      if (queued) {
        queued = false;
        void check();
      } else schedule();
    }
  };
  const signal = () => void check();
  const activity = onAppActivity(signal);
  window.addEventListener('codesip:files-changed', signal);
  signal();
  return () => {
    stopped = true;
    clearTimeout(timer);
    activity();
    window.removeEventListener('codesip:files-changed', signal);
  };
}
