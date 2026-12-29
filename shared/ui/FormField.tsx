import { useId, type ReactNode } from 'react';

export interface FormFieldControlProps {
  id: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string | undefined;
}

export interface FormFieldProps {
  /** Optional explicit control id; defaults to a stable React useId(). */
  id?: string;
  /** Visible or visually-hidden label text bound via htmlFor. Omit if children renders its own <label htmlFor={id}>. */
  label?: ReactNode;
  /** Optional supplemental hint text linked via aria-describedby. */
  hint?: ReactNode;
  /** Optional inline validation error text linked via aria-describedby and announced via role="alert". */
  error?: string | null;
  /** Optional wrapper class name. */
  className?: string;
  /** Optional label class name (e.g. "field-label" or "sr-only"). */
  labelClassName?: string;
  /** Optional hint element class name (defaults to "form-hint"). */
  hintClassName?: string;
  /** Optional error element class name (defaults to "form-error"). */
  errorClassName?: string;
  /** Render function receiving id, aria-invalid, and aria-describedby for the wrapped control. */
  children: (controlProps: FormFieldControlProps) => ReactNode;
}

/**
 * Accessible form field wrapper (WCAG 2.2 SC 3.3.1, Techniques ARIA21, ARIA19, and G83).
 * Generates stable IDs with useId(), binds <label htmlFor>, passes aria-invalid and
 * aria-describedby to the control, and renders inline error text with role="alert".
 */
export function FormField({
  id,
  label,
  hint,
  error,
  className,
  labelClassName,
  hintClassName = 'form-hint',
  errorClassName = 'form-error',
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const trimmedError = error?.trim() ? error : '';
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = trimmedError ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const controlProps: FormFieldControlProps = {
    id: controlId,
    'aria-invalid': trimmedError ? true : undefined,
    'aria-describedby': describedBy,
  };

  return (
    <div className={className}>
      {label != null && (
        <label htmlFor={controlId} className={labelClassName}>
          {label}
        </label>
      )}
      {children(controlProps)}
      {hint && (
        <p id={hintId} className={hintClassName}>
          {hint}
        </p>
      )}
      {trimmedError && (
        <p id={errorId} role="alert" className={errorClassName}>
          {trimmedError}
        </p>
      )}
    </div>
  );
}
