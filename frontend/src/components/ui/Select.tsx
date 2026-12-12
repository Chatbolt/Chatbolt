import React from 'react'
import { cn } from '@/lib/utils'

export interface SelectOption {
  value: string
  label: string
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  helperText?: string
  error?: string
  options?: SelectOption[]
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, helperText, error, id, options, children, disabled, ...props }, ref) => {
    const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)

    return (
      <div className="w-full space-y-1">
        {label && (
          <label
            htmlFor={selectId}
            className="block text-xs font-medium text-primary select-none"
          >
            {label}
          </label>
        )}
        <select
          id={selectId}
          ref={ref}
          disabled={disabled}
          className={cn(
            'w-full h-8 px-2.5 bg-surface border border-border rounded-[6px] text-xs text-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:border-border-focus focus-visible:ring-1 focus-visible:ring-border-focus',
            'disabled:opacity-50 disabled:bg-surface-subtle disabled:cursor-not-allowed',
            error && 'border-signal-red focus-visible:border-signal-red focus-visible:ring-signal-red',
            className
          )}
          {...props}
        >
          {options
            ? options.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-surface text-primary">
                  {opt.label}
                </option>
              ))
            : children}
        </select>
        {error ? (
          <p className="text-[11px] text-signal-red font-normal">{error}</p>
        ) : helperText ? (
          <p className="text-[11px] text-secondary">{helperText}</p>
        ) : null}
      </div>
    )
  }
)
Select.displayName = 'Select'
