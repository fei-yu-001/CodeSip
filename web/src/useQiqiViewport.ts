import { useLayoutEffect, useState, type CSSProperties } from 'react';

// ArkWeb and mobile Safari may resize only the visual viewport for the keyboard.
// Listen while chat is present; there is no timer or continuous measurement loop.
export function useQiqiViewport(active: boolean) {
  const [viewport, setViewport] = useState<{
    top: number;
    height: number;
    keyboardOpen: boolean;
  }>();
  useLayoutEffect(() => {
    const visual = window.visualViewport;
    if (!active || !visual) {
      setViewport(undefined);
      return;
    }
    let frame = 0;
    const update = () => {
      if (visual.height <= 0) return;
      const next = {
        top: Math.max(0, visual.offsetTop),
        height: visual.height,
        keyboardOpen: visual.scale === 1 && visual.height < window.innerHeight * 0.78,
      };
      setViewport((previous) =>
        previous?.top === next.top &&
        previous.height === next.height &&
        previous.keyboardOpen === next.keyboardOpen
          ? previous
          : next,
      );
    };
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('resize', measure);
    visual.addEventListener('resize', measure);
    visual.addEventListener('scroll', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      visual.removeEventListener('resize', measure);
      visual.removeEventListener('scroll', measure);
    };
  }, [active]);
  return {
    style: viewport ? ({ top: viewport.top, height: viewport.height } as CSSProperties) : undefined,
    keyboardOpen: viewport?.keyboardOpen || false,
  };
}
