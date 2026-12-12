'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { 
  Plus, 
  Search, 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  RotateCcw, 
  Layers,
  ChevronLeft,
  ChevronRight,
  Filter,
  Sparkles,
  X
} from 'lucide-react'
import { Panel, PanelHeader } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusBadge, OperationalStatus } from '@/components/ui/StatusBadge'
import { api } from '@/lib/api'

export interface WorkflowRunItem {
  id: string
  workflow_id?: string
  workflow_name: string
  status: 'completed' | 'failed' | 'running' | 'executing' | 'planning' | 'queued' | string
  created_at: string
  completed_at?: string
  prompt?: string
  duration_ms?: number
  task_receipt?: string
  task_type?: string
}

interface TaskSessionListPanelProps {
  activeRunId: string | null
  onSelectRun: (run: WorkflowRunItem) => void
  onNewTask: () => void
  isExecuting?: boolean
  isOpen: boolean
  onClose: () => void
}

function timeAgo(dateStr: string): string {
  if (!dateStr) return '—'
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

export default function TaskSessionListPanel({
  activeRunId,
  onSelectRun,
  onNewTask,
  isExecuting = false,
  isOpen,
  onClose
}: TaskSessionListPanelProps) {
  const [runs, setRuns] = useState<WorkflowRunItem[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'active' | 'needs_input' | 'completed'>('all')

  const fetchRuns = useCallback(async () => {
    try {
      const res = await api.workflows.listRuns({ limit: 40 })
      setRuns(res.runs || [])
    } catch (err: any) {
      console.warn('Could not load session runs:', err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchRuns()
    const interval = setInterval(fetchRuns, 8000)
    return () => clearInterval(interval)
  }, [fetchRuns])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const bc = new BroadcastChannel('chatbolt-tasks')
      bc.onmessage = () => {
        fetchRuns()
      }
      return () => bc.close()
    } catch (e) {
      // BroadcastChannel unsupported in some test environments
    }
  }, [fetchRuns])

  // Keyboard shortcut: Escape closes the drawer
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Filtered runs
  const filteredRuns = runs.filter(run => {
    const matchesSearch = !searchQuery.trim() || 
      (run.workflow_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (run.prompt || '').toLowerCase().includes(searchQuery.toLowerCase())
    
    if (!matchesSearch) return false

    const normStatus = (run.status || '').toLowerCase()
    if (filter === 'active') {
      return ['running', 'executing', 'planning', 'in_progress'].includes(normStatus)
    }
    if (filter === 'needs_input') {
      return ['waiting', 'needs_input', 'gated', 'permission_required', 'paused'].includes(normStatus)
    }
    if (filter === 'completed') {
      return ['completed', 'success', 'done'].includes(normStatus)
    }
    return true
  })

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-40 flex">
      {/* Semi-transparent backdrop — clicking closes the drawer */}
      <div 
        onClick={onClose}
        className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity duration-200"
        aria-label="Close task history drawer"
      />

      {/* Slide-over Drawer */}
      <aside 
        className="relative z-50 w-full sm:w-[380px] h-full bg-surface border-r border-border flex flex-col shadow-2xl transition-transform duration-200 animate-in slide-in-from-left"
        role="dialog"
        aria-label="Tasks and Sessions Drawer"
      >
        {/* Header */}
        <div className="h-12 px-4 border-b border-border bg-surface-elevated flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Clock size={15} className="text-secondary" />
            <span className="text-xs font-bold text-primary tracking-tight">Tasks & Sessions</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-surface border border-border text-muted">
              {runs.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onNewTask()
                onClose()
              }}
              className="h-7 px-2.5 text-xs gap-1 font-semibold"
            >
              <Plus size={13} />
              <span>New Task</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-7 w-7 p-0 text-secondary hover:text-primary rounded"
              title="Close Sessions Drawer (Esc)"
              aria-label="Close drawer"
            >
              <X size={15} />
            </Button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="p-3 border-b border-border bg-surface-subtle space-y-2.5 shrink-0">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search past task runs, prompts, keywords..."
              className="w-full h-8 pl-8 pr-3 bg-surface border border-border rounded-[6px] text-xs text-primary placeholder:text-muted focus:outline-none focus:border-border-focus transition-all"
              autoFocus
            />
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1 overflow-x-auto custom-scrollbar pb-0.5">
            {(['all', 'active', 'needs_input', 'completed'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`px-2.5 py-1 rounded-[5px] text-[11px] font-medium transition-all whitespace-nowrap cursor-pointer border ${
                  filter === tab
                    ? 'bg-surface-elevated text-primary border-border-focus font-semibold shadow-2xs'
                    : 'bg-transparent text-secondary hover:text-primary hover:bg-surface border-transparent'
                }`}
              >
                {tab === 'needs_input' ? 'Needs input' : tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
            <div className="ml-auto flex items-center text-[10px] text-muted font-mono shrink-0 pl-1">
              {filteredRuns.length}
            </div>
          </div>
        </div>

        {/* Task Runs List */}
        <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-border-subtle">
          {loading && runs.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted flex items-center justify-center gap-2">
              <Loader2 size={14} className="animate-spin text-signal-blue" />
              <span>Loading task sessions...</span>
            </div>
          ) : filteredRuns.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-muted space-y-2">
              <Clock size={20} className="mx-auto text-muted/50" />
              <p className="font-semibold text-secondary">No matching sessions found</p>
              <p className="text-[11px]">Clear search filters or dispatch a new task.</p>
            </div>
          ) : (
            filteredRuns.map(run => {
              const isSelected = activeRunId === run.id
              const normStatus = (run.status || '').toLowerCase()
              const isNeedsInput = ['waiting', 'needs_input', 'gated', 'permission_required', 'paused'].includes(normStatus)
              const isDone = ['completed', 'success', 'done'].includes(normStatus)
              const isRunning = ['running', 'executing', 'planning', 'in_progress'].includes(normStatus)
              const isFailed = ['failed', 'error'].includes(normStatus)

              const badgeStatus: OperationalStatus = isNeedsInput
                ? 'escalated'
                : isRunning
                ? 'active'
                : isDone
                ? 'nominal'
                : isFailed
                ? 'fault'
                : 'idle'

              return (
                <div
                  key={run.id}
                  onClick={() => {
                    onSelectRun(run)
                    onClose()
                  }}
                  className={`p-3 transition-all cursor-pointer group text-left ${
                    isNeedsInput
                      ? 'bg-signal-orange/10 border-l-2 border-l-signal-orange hover:bg-signal-orange/15'
                      : isSelected
                      ? 'bg-surface-elevated border-l-2 border-l-signal-blue'
                      : 'hover:bg-surface-elevated/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <span className={`text-xs truncate font-medium ${
                      isNeedsInput ? 'text-signal-orange font-bold' : isSelected ? 'text-signal-blue font-bold' : 'text-primary'
                    }`}>
                      {run.workflow_name || run.prompt || 'Autonomous Task'}
                    </span>
                    <StatusBadge 
                      status={badgeStatus}
                      pulse={isRunning || isNeedsInput}
                      size="sm"
                      className="shrink-0 scale-90 origin-right"
                    />
                  </div>

                  {run.prompt && (
                    <p className="text-[11px] text-secondary truncate line-clamp-1 mb-1 font-normal">
                      {run.prompt}
                    </p>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-muted font-mono pt-1">
                    <span>{timeAgo(run.created_at)}</span>
                    {run.task_type && (
                      <span className="capitalize px-1.5 py-0.2 rounded bg-surface-subtle border border-border-subtle text-muted">
                        {run.task_type}
                      </span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-border bg-surface-subtle text-[11px] text-muted flex items-center justify-between shrink-0">
          <span>Click any session to restore chat & telemetry</span>
          <kbd className="px-1.5 py-0.5 text-[9px] font-mono bg-surface border border-border rounded text-muted">
            Esc
          </kbd>
        </div>
      </aside>
    </div>
  )
}
