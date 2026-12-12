import React from 'react'
import { cn } from '@/lib/utils'

export type OperationalStatus = 'idle' | 'active' | 'gated' | 'escalated' | 'fault' | 'nominal'

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: OperationalStatus
  label?: string
  pulse?: boolean
  size?: 'sm' | 'md'
}

const statusConfig: Record<
  OperationalStatus,
  { defaultLabel: string; dotClass: string; badgeClass: string }
> = {
  idle: {
    defaultLabel: 'Idle',
    dotClass: 'bg-zinc-500',
    badgeClass: 'bg-surface-subtle text-muted border-border',
  },
  active: {
    defaultLabel: 'Working',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
  },
  gated: {
    defaultLabel: 'Awaiting approval',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  },
  escalated: {
    defaultLabel: 'Needs your input',
    dotClass: 'bg-orange-400',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  },
  fault: {
    defaultLabel: 'Fault',
    dotClass: 'bg-red-400',
    badgeClass: 'bg-red-500/10 text-red-300 border-red-500/30',
  },
  nominal: {
    defaultLabel: 'Completed',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  },
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  label,
  pulse = false,
  size = 'md',
  className,
  ...props
}) => {
  const config = statusConfig[status] || statusConfig.idle
  const displayLabel = label || config.defaultLabel
  const shouldPulse = pulse || status === 'active' || status === 'escalated'

  const sizes = {
    sm: 'h-5 px-2 text-[11px] gap-1.5',
    md: 'h-6 px-2.5 text-xs gap-2',
  }

  return (
    <span
      className={cn(
        'inline-flex items-center font-medium rounded-[4px] border select-none transition-colors leading-none',
        sizes[size],
        config.badgeClass,
        className
      )}
      {...props}
    >
      <span
        className={cn(
          'w-1.5 h-1.5 rounded-full flex-shrink-0',
          config.dotClass,
          shouldPulse && 'animate-pulse'
        )}
      />
      <span className="truncate">{displayLabel}</span>
    </span>
  )
}
