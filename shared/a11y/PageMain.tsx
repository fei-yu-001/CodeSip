import type { ComponentPropsWithRef } from 'react';

export interface PageMainProps extends ComponentPropsWithRef<'main'> {
  scrollable?: boolean;
}

export function PageMain({
  id = 'main-content',
  scrollable = false,
  tabIndex,
  children,
  ...rest
}: PageMainProps) {
  return (
    <main id={id} tabIndex={tabIndex ?? (scrollable ? 0 : -1)} {...rest}>
      {children}
    </main>
  );
}
