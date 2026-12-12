import React from 'react'
import { cn } from '@/lib/utils'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'destructive' | 'ghost' | 'approve' | 'affirm'
  size?: 'sm' | 'md' | 'lg'
  isLoading?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', isLoading = false, children, disabled, ...props }, ref) => {
    const baseStyles = 'inline-flex items-center justify-center font-medium transition-colors select-none rounded-[6px] cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-focus disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed border'
    
    const variants: Record<string, string> = {
      primary: 'bg-action-primary hover:bg-action-primary-hover text-action-primary-text border-action-primary',
      secondary: 'bg-surface hover:bg-surface-elevated text-primary border-border active:bg-surface-subtle',
      outline: 'bg-transparent hover:bg-surface text-primary border-border hover:border-secondary',
      danger: 'bg-action-danger hover:bg-action-danger-hover text-white border-action-danger',
      destructive: 'bg-action-danger hover:bg-action-danger-hover text-white border-action-danger',
      approve: 'bg-action-affirm hover:bg-action-affirm-hover text-white border-action-affirm',
      affirm: 'bg-action-affirm hover:bg-action-affirm-hover text-white border-action-affirm',
      ghost: 'bg-transparent hover:bg-surface-subtle text-secondary hover:text-primary border-transparent',
    }

    const sizes = {
      sm: 'h-7 px-2.5 text-xs gap-1.5',
      md: 'h-8 px-3 text-xs font-semibold gap-2',
      lg: 'h-10 px-4 text-sm font-semibold gap-2.5',
    }

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={cn(baseStyles, variants[variant] || variants.primary, sizes[size], className)}
        {...props}
      >
        {isLoading && (
          <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
        )}
        {children}
      </button>
    )
  }
)

Button.displayName = 'Button'
