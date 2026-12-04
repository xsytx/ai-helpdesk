import { cn } from "@/shared/lib/cn";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  /** A quiet note under the field (e.g. "Did you mean …?"); shown with or without an error. */
  hint?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, hint, id, ...props }, ref) => {
    const inputId = id ?? props.name;
    return (
      <div className="space-y-1.5">
        {label ? (
          <label htmlFor={inputId} className="text-sm font-medium text-label">
            {label}
          </label>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            "flex h-11 w-full rounded-xl border bg-surface px-3.5 text-sm text-primary placeholder:text-placeholder",
            "border-border focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20",
            error && "border-error focus-visible:ring-error/20",
            className,
          )}
          aria-invalid={Boolean(error)}
          aria-describedby={[error ? `${inputId}-error` : "", hint ? `${inputId}-hint` : ""].join(" ").trim() || undefined}
          {...props}
        />
        {error ? (
          <p id={`${inputId}-error`} className="text-xs text-error" role="alert">
            {error}
          </p>
        ) : null}
        <div aria-live="polite">
          {hint ? (
            <p id={`${inputId}-hint`} className="text-sm text-label">
              {hint}
            </p>
          ) : null}
        </div>
      </div>
    );
  },
);
Input.displayName = "Input";
