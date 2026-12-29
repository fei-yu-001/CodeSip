import {
  forwardRef,
  useCallback,
  useRef,
  type HTMLAttributes,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from 'react';
import { useFocusLayer } from './focusLayer';

export interface FocusDialogProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'aside';
  open?: boolean;
  modal?: boolean;
  inertBackground?: boolean;
  onEscape?: () => void;
  initialFocus?: 'first' | 'container' | 'none';
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocus?: boolean;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  excludeFromInertRefs?: Array<RefObject<HTMLElement | null>>;
  children?: ReactNode;
}

export const FocusDialog = forwardRef<HTMLElement, FocusDialogProps>(function FocusDialog(
  {
    as = 'section',
    open = true,
    modal = true,
    inertBackground = true,
    onEscape,
    initialFocus = 'first',
    initialFocusRef,
    restoreFocus = true,
    fallbackFocusRef,
    excludeFromInertRefs,
    tabIndex,
    children,
    ...rest
  },
  forwardedRef,
) {
  const innerRef = useRef<HTMLElement | null>(null);
  const setRef = useCallback(
    (node: HTMLElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        (forwardedRef as MutableRefObject<HTMLElement | null>).current = node;
      }
    },
    [forwardedRef],
  );

  useFocusLayer({
    active: open,
    containerRef: innerRef,
    modal,
    inertBackground,
    onEscape,
    initialFocus,
    initialFocusRef,
    restoreFocus,
    fallbackFocusRef,
    excludeFromInertRefs,
  });

  const sharedProps = {
    role: open ? ('dialog' as const) : undefined,
    'aria-modal': open ? modal : undefined,
    tabIndex: tabIndex ?? (open ? -1 : undefined),
    ...rest,
  };

  if (as === 'div') {
    return (
      <div ref={setRef} {...sharedProps}>
        {children}
      </div>
    );
  }
  if (as === 'aside') {
    return (
      <aside ref={setRef} {...sharedProps}>
        {children}
      </aside>
    );
  }
  return (
    <section ref={setRef} {...sharedProps}>
      {children}
    </section>
  );
});
