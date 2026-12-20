import { useEffect, useState } from 'react';

const NAVIGATE_EVENT = 'workbench:navigate';

export function currentPath(): string {
  const path = window.location.pathname;
  return path === '/' ? '/overview' : path;
}

export function navigate(path: string): void {
  if (currentPath() === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

export function useRoute(): string {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const update = () => setPath(currentPath());
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
  return path;
}
