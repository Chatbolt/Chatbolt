'use client'

import React, { useEffect } from 'react'
import { AlertCircle, X } from 'lucide-react'
import { Button } from './Button'
import { Panel } from './Panel'
import { cn } from '@/lib/utils'

export interface ConfirmationDialogProps {
  isOpen: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'danger' | 'primary'
  isLoading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  isLoading = false,
  onConfirm,
  onCancel
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onCancel])

  if (!isOpen) return null

  return (
    <div 
      role="dialog" 
      aria-modal="true" 
      aria-labelledby="dialog-title" 
      aria-describedby="dialog-description"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="absolute inset-0" onClick={onCancel} aria-hidden="true" />
      <Panel className="relative z-10 max-w-md w-full bg-surface border border-border p-5 rounded-[6px] space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {variant === 'danger' && (
              <div className="w-8 h-8 rounded-[4px] bg-red-500/10 border border-red-500/30 flex items-center justify-center text-signal-red shrink-0">
                <AlertCircle size={16} />
              </div>
            )}
            <h2 id="dialog-title" className="text-sm font-semibold text-primary">
              {title}
            </h2>
          </div>
          <button
            onClick={onCancel}
            aria-label="Close dialog"
            className="text-muted hover:text-primary transition-colors p-1 rounded-[4px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-focus"
          >
            <X size={15} />
          </button>
        </div>

        <p id="dialog-description" className="text-xs text-secondary leading-relaxed">
          {description}
        </p>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCancel}
            disabled={isLoading}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={variant === 'danger' ? 'danger' : 'primary'}
            size="sm"
            isLoading={isLoading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </Panel>
    </div>
  )
}

