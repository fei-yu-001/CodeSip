import {
  useId,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
} from 'react';

export interface UseComboboxOptions<T> {
  items: readonly T[];
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: T, index: number) => void;
  idPrefix?: string;
  loop?: boolean;
  openOnArrowDown?: boolean;
  stopEscapePropagation?: boolean;
}

export type ComboboxListboxLabelProps =
  | { 'aria-label': string; 'aria-labelledby'?: string }
  | { 'aria-label'?: string; 'aria-labelledby': string };

export function useCombobox<T>({
  items,
  open,
  onOpenChange,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  idPrefix,
  loop = true,
  openOnArrowDown = true,
  stopEscapePropagation = true,
}: UseComboboxOptions<T>) {
  const reactId = useId();
  const baseId = idPrefix ?? `combobox-${reactId.replace(/:/g, '')}`;
  const listboxId = `${baseId}-listbox`;

  const getOptionId = (index: number) => `${baseId}-option-${index}`;

  const hasValidActive = open && items.length > 0 && activeIndex >= 0 && activeIndex < items.length;
  const activeOptionId = hasValidActive ? getOptionId(activeIndex) : undefined;

  const moveActive = (delta: 1 | -1) => {
    if (!items.length) return;
    if (activeIndex < 0 || activeIndex >= items.length) {
      onActiveIndexChange(delta === 1 ? 0 : items.length - 1);
      return;
    }
    const next = loop
      ? (activeIndex + delta + items.length) % items.length
      : Math.max(0, Math.min(items.length - 1, activeIndex + delta));
    onActiveIndexChange(next);
  };

  const getInputProps = (
    props: Omit<
      InputHTMLAttributes<HTMLInputElement>,
      'role' | 'aria-expanded' | 'aria-controls' | 'aria-autocomplete' | 'aria-activedescendant'
    > = {},
  ): InputHTMLAttributes<HTMLInputElement> => {
    const { onKeyDown, ...rest } = props;
    return {
      ...rest,
      role: 'combobox',
      'aria-expanded': open,
      'aria-controls': listboxId,
      'aria-autocomplete': 'list',
      'aria-activedescendant': activeOptionId,
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;

        if (event.key === 'ArrowDown') {
          if (!open) {
            if (openOnArrowDown && items.length > 0) {
              event.preventDefault();
              onOpenChange?.(true);
              if (activeIndex < 0 || activeIndex >= items.length) {
                onActiveIndexChange(0);
              }
            }
            return;
          }
          event.preventDefault();
          moveActive(1);
          return;
        }

        if (event.key === 'ArrowUp') {
          if (!open) {
            if (openOnArrowDown && items.length > 0) {
              event.preventDefault();
              onOpenChange?.(true);
              if (activeIndex < 0 || activeIndex >= items.length) {
                onActiveIndexChange(items.length - 1);
              }
            }
            return;
          }
          event.preventDefault();
          moveActive(-1);
          return;
        }

        if (event.key === 'Enter') {
          if (open && hasValidActive) {
            event.preventDefault();
            onSelect(items[activeIndex], activeIndex);
          }
          return;
        }

        if (event.key === 'Escape') {
          if (open && onOpenChange) {
            event.preventDefault();
            if (stopEscapePropagation) event.stopPropagation();
            onOpenChange(false);
          }
        }
      },
    };
  };

  const getListboxProps = (
    props: Omit<HTMLAttributes<HTMLDivElement>, 'id' | 'role'> & ComboboxListboxLabelProps,
  ): HTMLAttributes<HTMLDivElement> => ({
    ...props,
    id: listboxId,
    role: 'listbox',
  });

  const getOptionProps = (
    item: T,
    index: number,
    props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'id' | 'role' | 'aria-selected'> = {},
  ): ButtonHTMLAttributes<HTMLButtonElement> => {
    const { onMouseEnter, onMouseDown, onClick, type = 'button', ...rest } = props;
    return {
      ...rest,
      type,
      id: getOptionId(index),
      role: 'option',
      'aria-selected': index === activeIndex,
      tabIndex: -1,
      onMouseEnter: (event) => {
        onMouseEnter?.(event);
        if (!event.defaultPrevented) {
          onActiveIndexChange(index);
        }
      },
      onMouseDown: (event) => {
        onMouseDown?.(event);
        if (!event.defaultPrevented) {
          // Keep keyboard focus on the combobox input during pointer selection.
          event.preventDefault();
        }
      },
      onClick: (event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          onSelect(item, index);
        }
      },
    };
  };

  const getToggleProps = (
    props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-expanded' | 'aria-controls'> = {},
  ): ButtonHTMLAttributes<HTMLButtonElement> => {
    const { onClick, type = 'button', tabIndex = -1, ...rest } = props;
    return {
      ...rest,
      type,
      tabIndex,
      'aria-expanded': open,
      'aria-controls': listboxId,
      onClick: (event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          onOpenChange?.(!open);
        }
      },
    };
  };

  return {
    listboxId,
    activeOptionId,
    getOptionId,
    getInputProps,
    getListboxProps,
    getOptionProps,
    getToggleProps,
  };
}
