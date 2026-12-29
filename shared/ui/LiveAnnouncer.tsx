import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type LivePoliteness = 'polite' | 'assertive';

export interface LiveAnnouncerContextValue {
  announce: (message: string, politeness?: LivePoliteness) => void;
  clear: (politeness?: LivePoliteness) => void;
}

const NOOP_ANNOUNCER: LiveAnnouncerContextValue = {
  announce: () => {},
  clear: () => {},
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(NOOP_ANNOUNCER);

interface ChannelRef {
  current: string;
  timer: ReturnType<typeof setTimeout> | null;
  frame: number | null;
}

function cancelScheduled(channel: ChannelRef) {
  if (channel.timer !== null) {
    clearTimeout(channel.timer);
    channel.timer = null;
  }
  if (channel.frame !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(channel.frame);
    channel.frame = null;
  }
}

export interface LiveAnnouncerProviderProps {
  children: ReactNode;
}

/**
 * Mounts persistent visually-hidden polite (role="status") and assertive (role="alert")
 * live regions at the application root (WCAG 2.2 SC 4.1.3, Techniques ARIA22 & ARIA19).
 * Supports re-announcing identical consecutive messages by clearing and re-applying text
 * on a short animation frame / timer tick.
 */
export function LiveAnnouncerProvider({ children }: LiveAnnouncerProviderProps) {
  const [politeMessage, setPoliteMessage] = useState('');
  const [assertiveMessage, setAssertiveMessage] = useState('');

  const politeRef = useRef<ChannelRef>({ current: '', timer: null, frame: null });
  const assertiveRef = useRef<ChannelRef>({ current: '', timer: null, frame: null });

  const scheduleSet = useCallback(
    (
      channel: ChannelRef,
      setter: (value: string) => void,
      nextMessage: string,
    ) => {
      cancelScheduled(channel);
      if (typeof requestAnimationFrame === 'function') {
        channel.frame = requestAnimationFrame(() => {
          channel.frame = null;
          channel.timer = setTimeout(() => {
            channel.timer = null;
            channel.current = nextMessage;
            setter(nextMessage);
          }, 16);
        });
      } else {
        channel.timer = setTimeout(() => {
          channel.timer = null;
          channel.current = nextMessage;
          setter(nextMessage);
        }, 16);
      }
    },
    [],
  );

  const announce = useCallback(
    (rawMessage: string, politeness: LivePoliteness = 'polite') => {
      const message = rawMessage.trim();
      const channel = politeness === 'assertive' ? assertiveRef.current : politeRef.current;
      const setter = politeness === 'assertive' ? setAssertiveMessage : setPoliteMessage;

      cancelScheduled(channel);

      if (!message) {
        channel.current = '';
        setter('');
        return;
      }

      if (channel.current === message) {
        channel.current = '';
        setter('');
        scheduleSet(channel, setter, message);
        return;
      }

      channel.current = message;
      setter(message);
    },
    [scheduleSet],
  );

  const clear = useCallback((politeness?: LivePoliteness) => {
    if (!politeness || politeness === 'polite') {
      cancelScheduled(politeRef.current);
      politeRef.current.current = '';
      setPoliteMessage('');
    }
    if (!politeness || politeness === 'assertive') {
      cancelScheduled(assertiveRef.current);
      assertiveRef.current.current = '';
      setAssertiveMessage('');
    }
  }, []);

  useEffect(() => {
    const polite = politeRef.current;
    const assertive = assertiveRef.current;
    return () => {
      cancelScheduled(polite);
      cancelScheduled(assertive);
    };
  }, []);

  const value = useMemo(() => ({ announce, clear }), [announce, clear]);

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-live-announcer="polite"
      >
        {politeMessage}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        aria-hidden={!assertiveMessage || undefined}
        className="sr-only"
        data-live-announcer="assertive"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}

export function LiveAnnouncement({
  message,
  politeness = 'polite',
}: {
  message: string;
  politeness?: LivePoliteness;
}) {
  const { announce } = useLiveAnnouncer();

  useEffect(() => {
    if (message) announce(message, politeness);
  }, [announce, message, politeness]);

  return null;
}
