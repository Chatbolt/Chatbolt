'use client'

import React, { useState, useEffect } from 'react'
import { 
  Bot, 
  Terminal as TerminalIcon, 
  Layers, 
  Eye, 
  FileText, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  Download, 
  Copy, 
  Check, 
  ExternalLink, 
  ChevronRight,
  Maximize2,
  RefreshCw,
  Sparkles,
  Compass,
  ArrowUpRight
} from 'lucide-react'
import { Panel, PanelHeader } from '@/components/ui/Panel'
import { StatusBadge, OperationalStatus } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/Button'
import { DataTable, DataTableHeader, DataTableHead, DataTableBody, DataTableRow, DataTableCell } from '@/components/ui/DataTable'
import { sanitizeUserFacingText } from './strings'

export interface AgentViewProps {
  isExecuting: boolean
  currentStatus: string
  progress?: number
  logs?: string[]
  steps?: Array<{
    id?: string
    position: number
    name: string
    role: string
    status: 'pending' | 'running' | 'completed' | 'failed' | 'waiting'
  }>
  activeArtifact?: {
    id: string
    name: string
    type: string
    content?: string
    downloadUrl?: string
  } | null
  browserScreenshot?: string | null
  currentTaskTitle?: string
  onClose?: () => void
  onSelectArtifact?: (art: any) => void
}

export default function AgentViewPanel({
  isExecuting,
  currentStatus,
  progress = 0,
  logs = [],
  steps = [],
  activeArtifact,
  browserScreenshot,
  currentTaskTitle,
  onClose,
  onSelectArtifact
}: AgentViewProps) {
  // Tabs: 'replay' (Session Timeline), 'stream' (Live Environment / Console), 'deliverables' (Generated Output)
  const [activeTab, setActiveTab] = useState<'replay' | 'stream' | 'deliverables'>('replay')
  const [copied, setCopied] = useState(false)
  const [csvRows, setCsvRows] = useState<string[][]>([])

  // Automatically switch tab based on context
  useEffect(() => {
    if (browserScreenshot) {
      setActiveTab('stream')
    } else if (activeArtifact && !isExecuting) {
      setActiveTab('deliverables')
    }
  }, [browserScreenshot, activeArtifact, isExecuting])

  // Parse CSV if artifact is tabular data
  useEffect(() => {
    if (activeArtifact?.type === 'csv' && activeArtifact.content) {
      const rows = activeArtifact.content
        .split('\n')
        .map(row => row.split(',').map(cell => cell.replace(/^["']|["']$/g, '').trim()))
        .filter(row => row.some(cell => cell.length > 0))
      setCsvRows(rows)
    }
  }, [activeArtifact])

  const handleCopy = () => {
    if (!activeArtifact?.content) return
    navigator.clipboard.writeText(activeArtifact.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // Derive operational status badge
  const operationalStatus: OperationalStatus = isExecuting 
    ? 'active' 
    : currentStatus === 'completed' 
    ? 'nominal' 
    : currentStatus === 'failed' 
    ? 'fault' 
    : currentStatus === 'waiting'
    ? 'gated'
    : 'idle'

  return (
    <Panel 
      variant="default"
      className={`h-full flex flex-col overflow-hidden transition-all duration-300 ${
        isExecuting ? 'agent-thinking-active' : ''
      }`}
    >
      {/* Panel Header */}
      <PanelHeader
        title="Agent View"
        description={isExecuting ? "Live telemetry & environment streaming" : "Task outcome & activity replay"}
        action={
          <div className="flex items-center gap-2">
            <StatusBadge 
              status={operationalStatus} 
              pulse={isExecuting}
              size="sm"
            />
            {onClose && (
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={onClose}
                className="h-6 w-6 p-0 text-muted hover:text-primary"
                title="Collapse Agent View"
              >
                ✕
              </Button>
            )}
          </div>
        }
      />

      {/* View Tabs */}
      <div className="flex items-center border-b border-border bg-surface-subtle px-3 shrink-0 gap-1 pt-1">
        <button
          onClick={() => setActiveTab('replay')}
          className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
            activeTab === 'replay'
              ? 'border-signal-blue text-primary font-bold bg-surface rounded-t-[4px]'
              : 'border-transparent text-secondary hover:text-primary hover:bg-surface/50'
          }`}
        >
          <Layers size={13} className={activeTab === 'replay' ? 'text-signal-blue' : ''} />
          <span>Timeline Replay</span>
          {steps.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-surface-elevated font-mono text-secondary">
              {steps.filter(s => s.status === 'completed').length}/{steps.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('stream')}
          className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
            activeTab === 'stream'
              ? 'border-signal-blue text-primary font-bold bg-surface rounded-t-[4px]'
              : 'border-transparent text-secondary hover:text-primary hover:bg-surface/50'
          }`}
        >
          <Eye size={13} className={activeTab === 'stream' ? 'text-signal-blue' : ''} />
          <span>Environment Stream</span>
          {browserScreenshot && (
            <span className="w-1.5 h-1.5 rounded-full bg-signal-blue animate-pulse" />
          )}
        </button>

        <button
          onClick={() => setActiveTab('deliverables')}
          className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
            activeTab === 'deliverables'
              ? 'border-signal-blue text-primary font-bold bg-surface rounded-t-[4px]'
              : 'border-transparent text-secondary hover:text-primary hover:bg-surface/50'
          }`}
        >
          <FileText size={13} className={activeTab === 'deliverables' ? 'text-signal-blue' : ''} />
          <span>Deliverables</span>
          {activeArtifact && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          )}
        </button>
      </div>

      {/* Main Tab Content */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3.5 space-y-4">
        {/* ================= TAB 1: REPLAY TIMELINE ================= */}
        {activeTab === 'replay' && (
          <div className="space-y-4">
            {/* Overall Progress Meter */}
            {progress !== undefined && progress > 0 && (
              <div className="p-3 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-secondary">Execution Progress</span>
                  <span className="tabular-nums font-mono text-signal-blue">{progress}%</span>
                </div>
                <div className="w-full h-1.5 bg-console border border-border-subtle rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-signal-blue transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Steps & Agent Pipeline Breakdown */}
            {steps.length > 0 && (
              <div className="space-y-2">
                <span className="text-[11px] font-semibold text-secondary uppercase tracking-wider block">
                  Workflow Steps & Pipeline
                </span>
                <div className="space-y-2">
                  {steps.map((s, idx) => {
                    const isDone = s.status === 'completed'
                    const isRunning = s.status === 'running'
                    const isFailed = s.status === 'failed'
                    return (
                      <div 
                        key={idx}
                        className={`p-2.5 rounded-[6px] border text-xs transition-all flex items-start gap-2.5 ${
                          isRunning
                            ? 'bg-signal-blue/10 border-signal-blue/50 text-primary'
                            : isDone
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-primary'
                            : isFailed
                            ? 'bg-red-500/10 border-red-500/30 text-primary'
                            : 'bg-surface-subtle border-border-subtle text-secondary'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isDone ? (
                            <CheckCircle2 size={14} className="text-emerald-500" />
                          ) : isRunning ? (
                            <div className="w-3.5 h-3.5 border-2 border-signal-blue border-t-transparent rounded-full animate-spin" />
                          ) : isFailed ? (
                            <AlertCircle size={14} className="text-signal-red" />
                          ) : (
                            <Clock size={14} className="text-muted" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold truncate">
                              {sanitizeUserFacingText(s.name || `Phase ${s.position}`)}
                            </span>
                            <span className="text-[10px] font-mono text-muted uppercase">
                              {s.role || 'Agent'}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted truncate">
                            {isRunning ? 'Currently reasoning & executing tools...' : isDone ? 'Finished' : 'Queued'}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Execution Log Stream */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-secondary uppercase tracking-wider block">
                  Live Action Log
                </span>
                <span className="text-[10px] font-mono text-muted">{logs.length} entries</span>
              </div>
              <div className="telemetry-well p-3 rounded-[6px] font-mono text-xs space-y-1.5 max-h-[380px] overflow-y-auto custom-scrollbar">
                {logs.length === 0 ? (
                  <div className="text-muted italic py-4 text-center">
                    Awaiting agent tool executions...
                  </div>
                ) : (
                  logs.map((log, idx) => (
                    <div key={idx} className="leading-relaxed whitespace-pre-wrap break-all flex items-start gap-2">
                      <span className="text-muted select-none">{idx + 1}.</span>
                      <span>{sanitizeUserFacingText(log)}</span>
                    </div>
                  ))
                )}
                {isExecuting && (
                  <div className="flex items-center gap-2 pt-1 text-signal-blue">
                    <span className="w-2 h-2 rounded-full bg-signal-blue animate-pulse" />
                    <span className="text-[11px] font-semibold">Executing next step...</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: ENVIRONMENT STREAM ================= */}
        {activeTab === 'stream' && (
          <div className="space-y-3">
            {browserScreenshot ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-primary">Live Browser View</span>
                  <StatusBadge status="active" label="Live View" pulse size="sm" />
                </div>
                <div className="border border-border rounded-[6px] overflow-hidden bg-console shadow-sm relative group">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img 
                    src={browserScreenshot.startsWith('data:') ? browserScreenshot : `data:image/png;base64,${browserScreenshot}`}
                    alt="Agent Live Screen"
                    className="w-full object-contain max-h-[480px]"
                  />
                  <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <a 
                      href={browserScreenshot.startsWith('data:') ? browserScreenshot : `data:image/png;base64,${browserScreenshot}`}
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="p-1.5 bg-black/70 hover:bg-black text-white rounded text-xs flex items-center gap-1 shadow-md"
                    >
                      <Maximize2 size={12} />
                      <span>Full view</span>
                    </a>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3 border border-border-subtle bg-surface-subtle rounded-[6px] space-y-2">
                  <div className="flex items-center gap-2">
                    <TerminalIcon size={14} className="text-signal-blue" />
                    <span className="text-xs font-semibold text-primary">Terminal Execution Runtime</span>
                  </div>
                  <p className="text-[11px] text-secondary leading-relaxed">
                    Browser viewport is idle. Displaying active telemetry runtime stream for local agents and scripts.
                  </p>
                </div>

                <div className="telemetry-well p-3 rounded-[6px] font-mono text-xs space-y-1.5 min-h-[300px] max-h-[500px] overflow-y-auto custom-scrollbar">
                  <div className="text-muted text-[11px] pb-1 border-b border-telemetry-border">
                    # Chatbolt Sandboxed Runtime • Environment Stream
                  </div>
                  {logs.length === 0 ? (
                    <div className="text-muted italic py-8 text-center">
                      No active environment commands logged.
                    </div>
                  ) : (
                    logs.map((log, idx) => (
                      <div key={idx} className="leading-relaxed break-all">
                        <span className="text-signal-blue">$ </span>
                        <span>{sanitizeUserFacingText(log)}</span>
                      </div>
                    ))
                  )}
                  {isExecuting && (
                    <div className="flex items-center gap-2 pt-2 text-signal-blue">
                      <span className="w-1.5 h-1.5 rounded-full bg-signal-blue animate-ping" />
                      <span className="text-[11px]">Runtime stream listening...</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: DELIVERABLES ================= */}
        {activeTab === 'deliverables' && (
          <div className="space-y-3">
            {activeArtifact ? (
              <div className="space-y-3">
                {/* Deliverable Header */}
                <div className="flex items-center justify-between p-2.5 bg-surface-subtle border border-border-subtle rounded-[6px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText size={15} className="text-signal-blue shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-primary truncate" title={activeArtifact.name}>
                        {activeArtifact.name}
                      </p>
                      <span className="text-[10px] text-muted font-mono uppercase">
                        {activeArtifact.type || 'Document'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button 
                      variant="outline" 
                      size="sm" 
                      onClick={handleCopy}
                      className="h-7 px-2 text-xs"
                      title="Copy content"
                    >
                      {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                      <span className="ml-1">{copied ? 'Copied' : 'Copy'}</span>
                    </Button>
                    {activeArtifact.downloadUrl && (
                      <a 
                        href={activeArtifact.downloadUrl} 
                        download
                        className="inline-flex items-center justify-center h-7 px-2 text-xs font-medium bg-action-primary text-action-primary-text rounded-[6px] hover:bg-action-primary-hover transition-colors"
                      >
                        <Download size={12} className="mr-1" />
                        Download
                      </a>
                    )}
                  </div>
                </div>

                {/* Content Renderer */}
                {csvRows.length > 0 ? (
                  <div className="space-y-2">
                    <span className="text-[11px] font-semibold text-secondary uppercase tracking-wider block">
                      Parsed Table Data
                    </span>
                    <DataTable>
                      <DataTableHeader>
                        <tr>
                          {csvRows[0].map((header, idx) => (
                            <DataTableHead key={idx}>{header}</DataTableHead>
                          ))}
                        </tr>
                      </DataTableHeader>
                      <DataTableBody>
                        {csvRows.slice(1, 20).map((row, rIdx) => (
                          <DataTableRow key={rIdx}>
                            {row.map((cell, cIdx) => (
                              <DataTableCell key={cIdx}>{cell}</DataTableCell>
                            ))}
                          </DataTableRow>
                        ))}
                      </DataTableBody>
                    </DataTable>
                    {csvRows.length > 20 && (
                      <p className="text-[11px] text-muted italic text-center">
                        Showing first 20 of {csvRows.length - 1} rows.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 bg-console border border-border-subtle rounded-[6px] max-h-[460px] overflow-y-auto custom-scrollbar font-mono text-xs whitespace-pre-wrap leading-relaxed text-primary">
                    {activeArtifact.content || 'Artifact loaded with empty content.'}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-12 px-4 space-y-2">
                <FileText size={24} className="mx-auto text-muted" />
                <p className="text-xs font-semibold text-primary">No Deliverables Generated Yet</p>
                <p className="text-[11px] text-secondary leading-normal max-w-xs mx-auto">
                  When the agent writes an email draft, produces a spreadsheet, or creates project files, they will render here immediately.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  )
}

