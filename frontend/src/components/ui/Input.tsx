import React from 'react'
import { cn } from '@/lib/utils'

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  helperText?: string
  error?: string
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, helperText, error, id, disabled, ...props }, ref) => {
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)

    return (
      <div className="w-full space-y-1">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-medium text-primary select-none"
          >
            {label}
          </label>
        )}
        <input
          id={inputId}
          ref={ref}
          disabled={disabled}
          className={cn(
            'w-full h-8 px-3 bg-surface border border-border rounded-[6px] text-xs text-primary placeholder:text-muted transition-colors',
            'focus-visible:outline-none focus-visible:border-border-focus focus-visible:ring-1 focus-visible:ring-border-focus',
            'disabled:opacity-50 disabled:bg-surface-subtle disabled:cursor-not-allowed',
            error && 'border-signal-red focus-visible:border-signal-red focus-visible:ring-signal-red',
            className
          )}
          {...props}
        />
        {error ? (
          <p className="text-[11px] text-signal-red font-normal">{error}</p>
        ) : helperText ? (
          <p className="text-[11px] text-secondary">{helperText}</p>
        ) : null}
      </div>
    )
  }
)
Input.displayName = 'Input'
