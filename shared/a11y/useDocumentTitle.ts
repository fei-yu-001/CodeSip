import { useEffect, useRef } from 'react';

export function formatDocumentTitle(
  parts: ReadonlyArray<string | null | undefined>,
  fallback: string,
): string {
  const cleaned = parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return cleaned.length > 0 ? cleaned.join(' · ') : fallback;
}

export function useDocumentTitle(title: string | null | undefined, fallback?: string): void {
  const initialTitle = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (initialTitle.current === null) {
      initialTitle.current = document.title;
    }
    if (title === null || title === undefined) return;
    const next = title.trim() || fallback || initialTitle.current;
    if (next) {
      document.title = next;
    }
  }, [title, fallback]);

  useEffect(() => {
    return () => {
      if (typeof document === 'undefined') return;
      const restore = fallback ?? initialTitle.current;
      if (restore) {
        document.title = restore;
      }
    };
  }, [fallback]);
}
