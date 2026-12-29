import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';

type InitialFocusTarget = 'first' | 'last';

interface MenuContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  menuId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  openWithFocus: (target: InitialFocusTarget) => void;
  closeAndFocusTrigger: () => void;
  pendingFocusRef: RefObject<InitialFocusTarget>;
}

const MenuContext = createContext<MenuContextValue | null>(null);

function useMenuContext(componentName: string): MenuContextValue {
  const ctx = useContext(MenuContext);
  if (!ctx) throw new Error(`${componentName} must be used within <Menu>`);
  return ctx;
}

function getEnabledMenuItems(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])',
    ),
  );
}

export interface MenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  containerRef?: RefObject<HTMLElement | null>;
  idPrefix?: string;
  children: ReactNode;
}

export function Menu({ open, onOpenChange, containerRef, idPrefix, children }: MenuProps) {
  const reactId = useId();
  const menuId = idPrefix ?? `menu-${reactId.replace(/:/g, '')}`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<InitialFocusTarget>('first');

  const openWithFocus = useCallback(
    (target: InitialFocusTarget) => {
      pendingFocusRef.current = target;
      onOpenChange(true);
    },
    [onOpenChange],
  );

  const closeAndFocusTrigger = useCallback(() => {
    onOpenChange(false);
    triggerRef.current?.focus();
  }, [onOpenChange]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef?.current?.contains(target)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onOpenChange(false);
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeAndFocusTrigger();
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onOpenChange, containerRef, closeAndFocusTrigger]);

  const ctx = useMemo<MenuContextValue>(
    () => ({
      open,
      setOpen: onOpenChange,
      menuId,
      triggerRef,
      menuRef,
      openWithFocus,
      closeAndFocusTrigger,
      pendingFocusRef,
    }),
    [open, onOpenChange, menuId, openWithFocus, closeAndFocusTrigger],
  );

  return <MenuContext.Provider value={ctx}>{children}</MenuContext.Provider>;
}

export type MenuTriggerProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-haspopup' | 'aria-expanded' | 'aria-controls'
>;

export function MenuTrigger({ onClick, onKeyDown, disabled, ...rest }: MenuTriggerProps) {
  const { open, setOpen, menuId, triggerRef, openWithFocus } = useMenuContext('MenuTrigger');

  return (
    <button
      ref={triggerRef}
      type="button"
      disabled={disabled}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={menuId}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || disabled) return;
        if (open) setOpen(false);
        else openWithFocus('first');
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || disabled) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          openWithFocus('first');
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          openWithFocus('last');
        }
      }}
      {...rest}
    />
  );
}

export interface MenuContentProps extends Omit<HTMLAttributes<HTMLDivElement>, 'id' | 'role'> {
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function MenuContent({ onKeyDown, children, ...rest }: MenuContentProps) {
  const { open, setOpen, menuId, menuRef, closeAndFocusTrigger, pendingFocusRef } =
    useMenuContext('MenuContent');

  useEffect(() => {
    if (!open) return;
    const items = getEnabledMenuItems(menuRef.current);
    if (!items.length) return;
    const target = pendingFocusRef.current === 'last' ? items[items.length - 1] : items[0];
    pendingFocusRef.current = 'first';
    target.focus();
  }, [open, menuRef, pendingFocusRef]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndFocusTrigger();
      return;
    }

    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }

    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }

    const items = getEnabledMenuItems(menuRef.current);
    if (!items.length) return;

    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = 0;
    if (event.key === 'ArrowDown') {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
    } else if (event.key === 'ArrowUp') {
      nextIndex = currentIndex === -1 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }
    items[nextIndex]?.focus();
  };

  return (
    <div ref={menuRef} id={menuId} role="menu" onKeyDown={handleKeyDown} {...rest}>
      {children}
    </div>
  );
}

export interface MenuItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'role'> {
  closeOnSelect?: boolean;
}

export function MenuItem({
  onClick,
  disabled,
  closeOnSelect = true,
  tabIndex = -1,
  ...rest
}: MenuItemProps) {
  const { setOpen } = useMenuContext('MenuItem');

  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={tabIndex}
      disabled={disabled}
      onClick={(event) => {
        if (disabled) return;
        if (closeOnSelect) setOpen(false);
        onClick?.(event);
      }}
      {...rest}
    />
  );
}
