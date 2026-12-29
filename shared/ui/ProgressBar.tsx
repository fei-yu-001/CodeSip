import type { HTMLAttributes } from 'react';

type ProgressBarLabelProps =
  | { 'aria-label': string; 'aria-labelledby'?: string }
  | { 'aria-label'?: string; 'aria-labelledby': string };

export type ProgressBarProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'aria-valuenow' | 'aria-valuemin' | 'aria-valuemax'
> &
  ProgressBarLabelProps & {
    value: number;
    min?: number;
    max?: number;
    indicatorClassName?: string;
  };

export function ProgressBar({
  value,
  min = 0,
  max = 100,
  indicatorClassName,
  ...rest
}: ProgressBarProps) {
  const safeMax = max > min ? max : min + 100;
  const clamped = Math.max(min, Math.min(safeMax, value));
  const percent = ((clamped - min) / (safeMax - min)) * 100;

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={min}
      aria-valuemax={safeMax}
      {...rest}
    >
      <span className={indicatorClassName} style={{ width: `${percent}%` }} />
    </div>
  );
}
