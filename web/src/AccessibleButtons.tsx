import {
  Children,
  cloneElement,
  isValidElement,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';

export type NonEmptyLabel<T extends string = string> = '' extends T
  ? string extends T
    ? T
    : never
  : T;

type BaseButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed' | 'aria-expanded'
> & {
  ref?: Ref<HTMLButtonElement>;
};

export type ToggleStateProps =
  { pressed: boolean; expanded?: boolean } | { expanded: boolean; pressed?: boolean };

export type ToggleButtonProps = BaseButtonProps & ToggleStateProps;

export type IconButtonProps<Label extends string = string> = Omit<BaseButtonProps, 'aria-label'> & {
  'aria-label': NonEmptyLabel<Label>;
  pressed?: boolean;
  expanded?: boolean;
};

function joinClassNames(base: string, extra?: string) {
  return extra ? `${base} ${extra}` : base;
}

function markDecorativeIcons(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (isValidElement<{ 'aria-hidden'?: boolean | 'true' | 'false' }>(child)) {
      return cloneElement(child, { 'aria-hidden': true });
    }
    return child;
  });
}

export function ToggleButton({
  ref,
  pressed,
  expanded,
  className,
  children,
  ...rest
}: ToggleButtonProps) {
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      className={joinClassNames('a11y-toggle-btn', className)}
      aria-pressed={pressed}
      aria-expanded={expanded}
    >
      {children}
    </button>
  );
}

export function IconButton<Label extends string = string>({
  ref,
  pressed,
  expanded,
  className,
  children,
  'aria-label': ariaLabel,
  ...rest
}: IconButtonProps<Label>) {
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      className={joinClassNames('a11y-icon-btn', className)}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      aria-expanded={expanded}
    >
      {markDecorativeIcons(children)}
    </button>
  );
}
