import type { MouseEvent } from 'react';

export interface SkipLinkProps {
  targetId?: string;
  label?: string;
  className?: string;
}

export function SkipLink({
  targetId = 'main-content',
  label = '跳到主要内容',
  className,
}: SkipLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (typeof document === 'undefined') return;
    const target = document.getElementById(targetId);
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
    }
    target.focus();
  };

  return (
    <a
      href={`#${targetId}`}
      className={className ? `skip-link ${className}` : 'skip-link'}
      onClick={handleClick}
    >
      {label}
    </a>
  );
}
