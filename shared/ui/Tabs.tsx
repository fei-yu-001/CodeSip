import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
  orientation: 'horizontal' | 'vertical';
  getTabId: (value: string) => string;
  getPanelId: (value: string) => string;
  tablistRef: RefObject<HTMLDivElement | null>;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(componentName: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error(`${componentName} must be used within <Tabs>`);
  return ctx;
}

function encodeIdSegment(raw: string): string {
  return Array.from(raw, (ch) =>
    /[A-Za-z0-9_-]/.test(ch) ? ch : `_${ch.codePointAt(0)?.toString(16) ?? '0'}_`,
  ).join('');
}

export interface TabsProps {
  value: string;
  onValueChange: (value: string) => void;
  orientation?: 'horizontal' | 'vertical';
  idPrefix?: string;
  children: ReactNode;
}

export function Tabs({
  value,
  onValueChange,
  orientation = 'horizontal',
  idPrefix,
  children,
}: TabsProps) {
  const reactId = useId();
  const baseId = idPrefix ?? `tabs-${reactId.replace(/:/g, '')}`;
  const tablistRef = useRef<HTMLDivElement | null>(null);

  const ctx = useMemo<TabsContextValue>(
    () => ({
      value,
      onValueChange,
      orientation,
      getTabId: (tabValue: string) => `${baseId}-tab-${encodeIdSegment(tabValue)}`,
      getPanelId: (tabValue: string) => `${baseId}-panel-${encodeIdSegment(tabValue)}`,
      tablistRef,
    }),
    [value, onValueChange, orientation, baseId],
  );

  return <TabsContext.Provider value={ctx}>{children}</TabsContext.Provider>;
}

export interface TabListProps extends HTMLAttributes<HTMLDivElement> {
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function TabList({ children, ...rest }: TabListProps) {
  const { orientation, tablistRef } = useTabsContext('TabList');
  return (
    <div
      ref={tablistRef}
      role="tablist"
      aria-orientation={orientation === 'vertical' ? 'vertical' : undefined}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface TabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  value: string;
}

export function Tab({ value, onClick, onKeyDown, disabled, ...rest }: TabProps) {
  const {
    value: activeValue,
    onValueChange,
    orientation,
    getTabId,
    getPanelId,
    tablistRef,
  } = useTabsContext('Tab');

  const selected = value === activeValue;

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    const nextKey = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    const prevKey = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';

    if (
      event.key !== nextKey &&
      event.key !== prevKey &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }

    const tabs = Array.from(
      tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)') ?? [],
    );
    if (!tabs.length) return;

    const currentIndex = tabs.indexOf(event.currentTarget);
    if (currentIndex === -1) return;

    let targetIndex = currentIndex;
    if (event.key === nextKey) targetIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === prevKey) targetIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = tabs.length - 1;

    event.preventDefault();
    const targetTab = tabs[targetIndex];
    const targetValue = targetTab?.dataset.tabValue;
    if (targetValue !== undefined) {
      onValueChange(targetValue);
    }
    targetTab?.focus();
  };

  return (
    <button
      type="button"
      role="tab"
      id={getTabId(value)}
      aria-selected={selected}
      aria-controls={getPanelId(value)}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      data-tab-value={value}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && !disabled) {
          onValueChange(value);
        }
      }}
      onKeyDown={handleKeyDown}
      {...rest}
    />
  );
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
}

export function TabPanel({ value, hidden, ...rest }: TabPanelProps) {
  const { value: activeValue, getTabId, getPanelId } = useTabsContext('TabPanel');
  const isActive = value === activeValue;

  return (
    <div
      role="tabpanel"
      id={getPanelId(value)}
      aria-labelledby={getTabId(value)}
      hidden={hidden ?? !isActive}
      {...rest}
    />
  );
}
