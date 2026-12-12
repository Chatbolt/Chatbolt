'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import { 
  Bot, 
  Sparkles, 
  Clock, 
  Terminal as TerminalIcon, 
  Layers, 
  Eye, 
  Plus, 
  Search, 
  Settings2, 
  ChevronRight, 
  ChevronLeft,
  Users,
  User,
  PanelLeftClose,
  PanelLeft,
  PanelRightClose,
  PanelRight,
  Maximize2,
  RefreshCw,
  Compass,
  ArrowUpRight,
  CheckCircle2,
  AlertCircle,
  Loader2
} from 'lucide-react'
import { api, getSession, saveSession } from '@/lib/api'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { Panel, PanelHeader } from '@/components/ui/Panel'
import { StatusBadge, OperationalStatus } from '@/components/ui/StatusBadge'
import ChatThread from '@/components/terminal/ChatThread'
import InputBar from '@/components/terminal/InputBar'
import SuggestionChips from '@/components/terminal/SuggestionChips'
import TaskToast, { useTaskToast } from '@/components/terminal/TaskToast'
import { TERMINAL_STRINGS, sanitizeUserFacingText } from '@/components/terminal/strings'
import { MultimodalInput, MultimodalAttachment } from '@/components/ui/MultimodalInput'
import StreakBadge from '@/components/terminal/StreakBadge'
import { io } from 'socket.io-client'
import CommandPalette from '@/components/terminal/CommandPalette'
import TemplateLibrary from '@/components/terminal/TemplateLibrary'
import TaskSessionListPanel, { WorkflowRunItem } from '@/components/terminal/TaskSessionListPanel'
import AgentViewPanel from '@/components/terminal/AgentViewPanel'

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content?: string
  isTask?: boolean
  taskConfig?: any
  runId?: string | null
  workflowId?: string | null
  status?: string
  steps?: any[]
  logs?: string[]
  progress?: number
  isTyping?: boolean
  taskReceipt?: string
  templateCandidate?: boolean
}

export default function TerminalPage() {
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast()
  const { toasts, addToast, dismissToast } = useTaskToast()
  
  // Theme sync with dark mode
  const [isDark, setIsDark] = useState(false)
  useEffect(() => {
    const checkDark = () => {
      setIsDark(document.documentElement.classList.contains('dark'))
    }
    checkDark()
    const observer = new MutationObserver(checkDark)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  // Mode Separation (Requirement 5): 'assistant' (Direct Personal Assistant) vs 'swarm' (Advanced Multi-Agent Teams)
  const [interactionMode, setInteractionMode] = useState<'assistant' | 'swarm'>('assistant')

  const [session, setSession] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputText, setInputText] = useState('')
  
  // Active artifact for deliverables view
  const [activeArtifact, setActiveArtifact] = useState<any | null>(null)
  const [browserScreenshot, setBrowserScreenshot] = useState<string | null>(null)
  
  const [currentRunId, setCurrentRunId] = useState<string | null>(null)
  const [currentWorkflowId, setCurrentWorkflowId] = useState<string | null>(null)

  // Layout Panel Visibility Toggles & Mobile Responsive Tab
  const [isSessionsDrawerOpen, setIsSessionsDrawerOpen] = useState(false)
  const [isRightPanelCollapsed, setIsRightPanelCollapsed] = useState(false)
  const [mobileTab, setMobileTab] = useState<'chat' | 'agent'>('chat')

  const currentRunIdRef = useRef<string | null>(null)
  const currentWorkflowIdRef = useRef<string | null>(null)

  useEffect(() => {
    currentRunIdRef.current = currentRunId
  }, [currentRunId])

  useEffect(() => {
    currentWorkflowIdRef.current = currentWorkflowId
  }, [currentWorkflowId])

  const socketRef = useRef<any>(null)

  // Auto-loading created files upon workflow complete
  const loadArtifactsForRun = useCallback(async (runId: string) => {
    try {
      const wsRes = await api.workspaces.list()
      const wsList = wsRes.workspaces || []
      if (!wsList.length) return

      const projRes = await api.workspaces.listProjects(wsList[0].id)
      const projects = projRes.projects || []
      if (!projects.length) return

      const artRes = await api.artifacts.list(projects[0].id)
      const list = artRes.artifacts || []

      const match = list.find((a: any) => {
        const meta = typeof a.metadata === 'string' ? JSON.parse(a.metadata) : (a.metadata || {})
        return meta.source_task === runId || meta.source_run_id === runId || meta.source_workflow === currentWorkflowIdRef.current
      })

      if (match) {
        setActiveArtifact(match)
        toastSuccess('Deliverable Ready', `Generated file "${match.name}" loaded into Agent View.`)
      }
    } catch (err: any) {
      console.warn('Failed to load output artifact:', err.message)
    }
  }, [toastSuccess])

  const handleSocketConnect = useCallback(() => {
    if (socketRef.current && currentRunIdRef.current) {
      socketRef.current.emit('subscribe:run', { runId: currentRunIdRef.current })
    }
  }, [])

  const handleSocketTaskStart = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'planning',
        logs: ['⚡ Task execution pipeline initialized...']
      }
    }))
  }, [])

  const handleSocketTaskStep = useCallback((payload: any) => {
    const agentId = payload.agentId || payload.data?.agentId
    const role = payload.data?.role
    const stepName = payload.name || payload.data?.name || payload.title || payload.stepName || role || agentId || 'Autonomous Action'
    const msg = payload.data?.message
    const summary = payload.data?.summary
    const errorMsg = payload.data?.error

    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m

      const updatedLogs = [...(m.logs || [])]
      let updatedStatus = m.status || 'executing'
      let updatedSteps = [...(m.steps || [])]

      if (msg) {
        updatedLogs.push(`   ${msg}`)
      } else if (summary) {
        updatedSteps = updatedSteps.map(s => 
          s.id === agentId || s.role === role || s.name === stepName
            ? { ...s, status: 'completed' }
            : s
        )
        updatedLogs.push(`✔ Completed: ${stepName}`)
      } else if (errorMsg) {
        updatedSteps = updatedSteps.map(s => 
          s.id === agentId || s.role === role || s.name === stepName
            ? { ...s, status: 'failed' }
            : s
        )
        updatedLogs.push(`✗ Error: ${errorMsg}`)
      } else {
        const stepExists = updatedSteps.some(s => s.id === agentId || s.role === role || s.name === stepName)
        if (stepExists) {
          updatedSteps = updatedSteps.map(s => 
            s.id === agentId || s.role === role || s.name === stepName
              ? { ...s, status: 'running' }
              : s
          )
        } else {
          updatedSteps.push({
            id: agentId,
            position: updatedSteps.length + 1,
            name: stepName,
            role: role || 'Agent',
            status: 'running'
          })
        }
        updatedLogs.push(`▶ Starting step: ${stepName}`)
      }

      return {
        ...m,
        status: updatedStatus,
        steps: updatedSteps,
        logs: updatedLogs
      }
    }))
  }, [])

  const handleSocketTaskProgress = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        progress: payload.data?.progress
      }
    }))
  }, [])

  const handleSocketTaskCompleted = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'completed',
        progress: 100,
        taskReceipt: payload.data?.task_receipt,
        templateCandidate: payload.data?.template_candidate,
        logs: [...(m.logs || []), '🎉 Goal outcome completed successfully.']
      }
    }))
    if (payload.runId) {
      loadArtifactsForRun(payload.runId)
    }
  }, [loadArtifactsForRun])

  const handleSocketTaskFailed = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'failed',
        logs: [...(m.logs || []), `✗ Pipeline failed: ${payload.data?.error || 'Unknown failure'}`]
      }
    }))
  }, [])

  const handleSocketPermissionRequired = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'waiting',
        logs: [...(m.logs || []), '⏳ Execution paused — awaiting client permission']
      }
    }))
  }, [])

  const handleSocketArtifactCreated = useCallback((payload: any) => {
    if (payload.runId) {
      loadArtifactsForRun(payload.runId)
    }
  }, [loadArtifactsForRun])

  const handleSocketActionJournaled = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        logs: [...(m.logs || []), `↩ Reversible action logged. Undo available for 120s.`]
      }
    }))
  }, [])

  const handleSocketBrowserScreenshot = useCallback((payload: any) => {
    if (payload.data?.screenshot) {
      setBrowserScreenshot(payload.data.screenshot)
      setActiveArtifact({
        id: `screenshot-${payload.runId}`,
        name: 'Live Browser View',
        type: 'screenshot',
        content: payload.data.screenshot
      })
    }
  }, [])

  const handleSocketIntegrationRequired = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'integration_required',
        taskConfig: {
          service: payload.data?.service,
          userMessage: payload.data?.userMessage,
          actionUrl: payload.data?.actionUrl || '/dashboard/plugins'
        }
      }
    }))
  }, [])

  const handleSocketBackgroundModeStarted = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        logs: [...(m.logs || []), '⏳ Pipeline running in background mode...']
      }
    }))
  }, [])

  const handleSocketBillingRequired = useCallback((payload: any) => {
    setMessages(prev => prev.map(m => {
      if (m.runId !== payload.runId) return m
      return {
        ...m,
        status: 'billing_required',
        taskConfig: {
          userMessage: payload.data?.personalised_message || payload.data?.userMessage,
          actionUrl: payload.data?.upgrade_url || '/dashboard/settings/billing',
          taskType: payload.data?.task_type
        }
      }
    }))
  }, [])

  useEffect(() => {
    if (!session?.token) {
      if (socketRef.current) {
        socketRef.current.disconnect()
        socketRef.current = null
      }
      return
    }

    const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:4000'
    const socket = io(socketUrl, {
      auth: { token: session.token },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10
    })

    socketRef.current = socket

    socket.on('connect', handleSocketConnect)
    socket.on('task:start', handleSocketTaskStart)
    socket.on('task:step', handleSocketTaskStep)
    socket.on('task:progress', handleSocketTaskProgress)
    socket.on('task:completed', handleSocketTaskCompleted)
    socket.on('task:failed', handleSocketTaskFailed)
    socket.on('permission:required', handleSocketPermissionRequired)
    socket.on('artifact:created', handleSocketArtifactCreated)
    socket.on('action:journaled', handleSocketActionJournaled)
    socket.on('browser:screenshot', handleSocketBrowserScreenshot)
    socket.on('integration_required', handleSocketIntegrationRequired)
    socket.on('background_mode_started', handleSocketBackgroundModeStarted)
    socket.on('billing_required', handleSocketBillingRequired)

    return () => {
      socket.disconnect()
      socketRef.current = null
    }
  }, [
    session?.token,
    handleSocketConnect,
    handleSocketTaskStart,
    handleSocketTaskStep,
    handleSocketTaskProgress,
    handleSocketTaskCompleted,
    handleSocketTaskFailed,
    handleSocketPermissionRequired,
    handleSocketArtifactCreated,
    handleSocketActionJournaled,
    handleSocketBrowserScreenshot,
    handleSocketIntegrationRequired,
    handleSocketBackgroundModeStarted,
    handleSocketBillingRequired
  ])

  useEffect(() => {
    if (socketRef.current && currentRunId) {
      socketRef.current.emit('subscribe:run', { runId: currentRunId })
    }
  }, [currentRunId])

  // UI state
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false)
  const [isInputFocused, setIsInputFocused] = useState(false)
  const [attachment, setAttachment] = useState<MultimodalAttachment | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const inputBarRef = useRef<any>(null)

  // Subtitle rotation for friendly assistant placeholder
  const [subtitleIndex, setSubtitleIndex] = useState(0)
  const PLACEHOLDER_ROTATION = [
    "Upload a spreadsheet to analyse or start one from scratch",
    "What emails need your attention today?",
    "Tell me what to build, research, or send",
    "What should I handle first?",
    "Summarise the top stories from Hacker News",
  ]

  type ModeChip = 'web' | 'spreadsheet' | 'code' | 'email' | 'calendar' | null
  const [activeMode, setActiveMode] = useState<ModeChip>(null)

  const MODE_CHIPS: { id: ModeChip; label: string; placeholder: string }[] = [
    { id: 'web', label: '🌐 Web Research', placeholder: 'Research the market for...' },
    { id: 'spreadsheet', label: '📊 Spreadsheet', placeholder: 'Build a spreadsheet that...' },
    { id: 'code', label: '💻 Code & Script', placeholder: 'Write a script that...' },
    { id: 'email', label: '✉️ Draft Email', placeholder: 'Draft an email to...' },
    { id: 'calendar', label: '📅 Plan Schedule', placeholder: 'Plan a schedule for...' },
  ]

  useEffect(() => {
    const interval = setInterval(() => {
      setSubtitleIndex(prev => (prev + 1) % PLACEHOLDER_ROTATION.length)
    }, 4500)
    return () => clearInterval(interval)
  }, [PLACEHOLDER_ROTATION.length])

  // Mount session resolver
  useEffect(() => {
    getSession().then(s => {
      if (s) setSession(s)
    })
  }, [])

  // Auto-scroll when messages update
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // SSE Stream processor
  const processSSEStream = useCallback(async (
    response: Response,
    assistantMsgId: string,
    onSuccessCallback?: (runId: string) => void
  ) => {
    const reader = response.body?.getReader()
    if (!reader) return

    const decoder = new TextDecoder()
    let buffer = ''
    let runId: string | null = null

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const rawJson = line.slice(6).trim()
        if (!rawJson) continue

        try {
          const parsed = JSON.parse(rawJson)

          switch (parsed.type) {
            case 'token': {
              setMessages(prev => prev.map(m =>
                m.id === assistantMsgId
                  ? { ...m, content: (m.content || '') + parsed.token, isTyping: true }
                  : m
              ))
              break
            }
            case 'done': {
              setMessages(prev => prev.map(m =>
                m.id === assistantMsgId
                  ? { ...m, isTyping: false }
                  : m
              ))
              break
            }
            case 'task_launched': {
              runId = parsed.run_id
              setCurrentRunId(runId)
              setCurrentWorkflowId(parsed.workflow_id)

              if (socketRef.current && runId) {
                socketRef.current.emit('subscribe:run', { runId })
              }

              const initialSteps = (parsed.agents || []).map((a: any, idx: number) => ({
                id: a.id,
                position: a.position || idx + 1,
                name: a.name || `Phase ${idx + 1}`,
                role: a.role || 'Specialist',
                status: 'pending' as const
              }))

              setMessages(prev => prev.map(m =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      runId,
                      workflowId: parsed.workflow_id,
                      status: 'planning',
                      steps: initialSteps,
                      progress: 5,
                      logs: ['⚡ Workflow run enqueued in execution queue...'],
                      isTyping: false
                    }
                  : m
              ))
              break
            }
            case 'task_event': {
              const event = parsed.event || {}
              const evType = event.type
              const payload = event.data || {}
              const stepName = payload.name || payload.title || payload.stepName || payload.role || event.agentId || 'Autonomous Action'

              if (payload.screenshot) {
                setBrowserScreenshot(payload.screenshot)
                setActiveArtifact({
                  id: `screenshot-${runId}`,
                  name: 'Live Browser View',
                  type: 'screenshot',
                  content: payload.screenshot
                })
              }

              setMessages(prev => prev.map(m => {
                if (m.runId !== runId) return m

                const updatedLogs = [...(m.logs || [])]
                let updatedStatus = m.status
                let updatedSteps = [...(m.steps || [])]
                let updatedProgress = m.progress
                let taskReceipt = m.taskReceipt
                let templateCandidate = m.templateCandidate

                if (evType === 'workflow_progress') {
                  updatedProgress = payload.progress
                } else if (evType === 'agent_start') {
                  updatedStatus = 'executing'
                  updatedSteps = updatedSteps.map(s =>
                    s.id === event.agentId || s.role === payload.role || s.name === stepName
                      ? { ...s, status: 'running' }
                      : s
                  )
                  updatedLogs.push(`▶ Starting step: ${stepName}`)
                } else if (evType === 'agent_progress') {
                  if (payload.message) updatedLogs.push(`   ${payload.message}`)
                } else if (evType === 'agent_waiting') {
                  updatedStatus = 'waiting'
                  updatedSteps = updatedSteps.map(s =>
                    s.id === event.agentId ? { ...s, status: 'waiting' } : s
                  )
                  updatedLogs.push(`⏳ Execution paused — awaiting client approval`)
                } else if (evType === 'agent_done') {
                  updatedSteps = updatedSteps.map(s =>
                    s.id === event.agentId || s.role === payload.role || s.name === stepName
                      ? { ...s, status: 'completed' }
                      : s
                  )
                  updatedLogs.push(`✔ Completed step: ${stepName}`)
                } else if (evType === 'agent_error') {
                  updatedSteps = updatedSteps.map(s =>
                    s.id === event.agentId || s.role === payload.role || s.name === stepName
                      ? { ...s, status: 'failed' }
                      : s
                  )
                  updatedLogs.push(`✗ Error: ${payload.message || 'unknown failure'}`)
                } else if (evType === 'workflow_done') {
                  updatedStatus = 'completed'
                  updatedProgress = 100
                  updatedLogs.push(`🎉 Goal outcome completed successfully.`)
                  taskReceipt = payload.task_receipt
                  templateCandidate = payload.template_candidate
                  onSuccessCallback?.(runId!)
                  
                  if (typeof window !== 'undefined') {
                    const bc = new BroadcastChannel('chatbolt-tasks')
                    bc.postMessage({ type: 'task:completed', runId })
                    bc.close()
                  }

                  addToast({
                    title: 'Task Completed',
                    description: 'Workflow finished successfully.',
                    runId: runId || undefined,
                    type: 'success'
                  })
                } else if (evType === 'workflow_error') {
                  updatedStatus = 'failed'
                  updatedLogs.push(`✗ Pipeline failed to complete.`)
                }

                return { 
                  ...m, 
                  status: updatedStatus, 
                  steps: updatedSteps, 
                  logs: updatedLogs, 
                  progress: updatedProgress,
                  taskReceipt,
                  templateCandidate
                }
              }))
              break
            }
          }
        } catch {}
      }
    }
  }, [addToast])

  // Unified execution sender
  const handleExecute = async (promptText: string, extraInputs: Record<string, any> = {}) => {
    if (loading || !promptText.trim()) return

    let finalPrompt = promptText
    if (attachment) {
      const prefix = attachment.type === 'url'
        ? `[Context from ${attachment.label}]:\n${attachment.content}\n\n---\n\n`
        : attachment.type === 'image'
        ? `[Image description — ${attachment.label}]:\n${attachment.content}\n\n---\n\n`
        : attachment.type === 'transcript'
        ? `[Voice input]:\n${attachment.content}\n\n---\n\n`
        : `[File context: ${attachment.label}]:\n${attachment.content}\n\n---\n\n`
      finalPrompt = prefix + promptText
      setAttachment(null)
    }

    setLoading(true)
    const userMsgId = crypto.randomUUID()
    const assistantMsgId = crypto.randomUUID()

    setMessages(prev => [
      ...prev,
      { id: userMsgId, role: 'user', content: promptText },
      { id: assistantMsgId, role: 'assistant', content: '', isTyping: true }
    ])

    abortRef.current?.abort()
    abortRef.current = new AbortController()

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'
      const response = await fetch(`${baseUrl}/chat/api/v2/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.token || ''}`
        },
        body: JSON.stringify({
          prompt: finalPrompt,
          session_id: 'terminal-session-' + (session?.user?.id || 'default'),
          inputs: {
            ...extraInputs,
            mode: interactionMode
          }
        }),
        signal: abortRef.current.signal
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => null)
        throw new Error(errorData?.error || errorData?.message || `Execution request failed (${response.status})`)
      }

      await processSSEStream(response, assistantMsgId, (rId) => {
        loadArtifactsForRun(rId)
      })
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setMessages(prev => prev.map(m =>
          m.id === assistantMsgId
            ? { ...m, content: `Error executing task: ${err.message}`, isTyping: false }
            : m
        ))
      }
    } finally {
      setLoading(false)
    }
  }

  // Handle selecting a run from the Left Panel
  const handleSelectRun = useCallback(async (run: WorkflowRunItem) => {
    setCurrentRunId(run.id)
    setCurrentWorkflowId(run.workflow_id || null)

    // Load artifact for run
    loadArtifactsForRun(run.id)

    // Reconstruct message thread for this run
    setMessages([
      {
        id: `u-${run.id}`,
        role: 'user',
        content: run.prompt || run.workflow_name
      },
      {
        id: `a-${run.id}`,
        role: 'assistant',
        content: run.task_receipt || `Task status: ${run.status}`,
        runId: run.id,
        workflowId: run.workflow_id,
        status: run.status,
        taskReceipt: run.task_receipt,
        progress: run.status === 'completed' ? 100 : undefined,
        logs: [`Task "${run.workflow_name}" loaded from history.`]
      }
    ])

    // Auto-switch to chat on mobile
    setMobileTab('chat')

    toastInfo('Session Loaded', `Loaded "${run.workflow_name}"`)
  }, [loadArtifactsForRun, toastInfo])

  // Start fresh task
  const handleNewTask = () => {
    setCurrentRunId(null)
    setCurrentWorkflowId(null)
    setActiveArtifact(null)
    setBrowserScreenshot(null)
    setMessages([])
    setInputText('')
    setTimeout(() => {
      inputBarRef.current?.focus()
    }, 50)
  }

  // Sync URL query params (?runId=... or ?view=sessions / ?drawer=sessions)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const runId = params.get('runId')
    const view = params.get('view') || params.get('drawer')

    if (view === 'sessions') {
      setIsSessionsDrawerOpen(true)
    }

    if (runId) {
      api.workflows.listRuns({ limit: 50 }).then(res => {
        const found = (res.runs || []).find((r: any) => r.id === runId)
        if (found) {
          handleSelectRun(found)
        }
      }).catch(err => {
        console.warn('Could not auto-load run from query param:', err)
      })
    }
  }, [handleSelectRun])

  // Current active executing message
  const activeMessage = messages[messages.length - 1]
  const isExecuting = loading || activeMessage?.status === 'executing' || activeMessage?.status === 'planning'
  const currentLogs = activeMessage?.logs || []
  const currentSteps = activeMessage?.steps || []
  const currentProgress = activeMessage?.progress || (isExecuting ? 30 : 0)

  // Overall operational status
  const currentOperationalStatus: OperationalStatus = isExecuting 
    ? 'active' 
    : activeMessage?.status === 'completed' 
    ? 'nominal' 
    : activeMessage?.status === 'failed' 
    ? 'fault' 
    : 'idle'

  return (
    <div className="flex flex-col md:flex-row h-full w-full overflow-hidden bg-background text-primary">
      {/* Mobile Top Navigation Tabs (< 768px) */}
      <div className="flex md:hidden items-center justify-around border-b border-border bg-surface px-2 py-1.5 shrink-0 z-20">
        <button
          onClick={() => setIsSessionsDrawerOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] text-xs font-semibold text-secondary hover:text-primary transition-colors cursor-pointer"
          aria-label="Open Tasks and Sessions Drawer"
        >
          <Clock size={13} />
          <span>Sessions</span>
        </button>
        <button
          onClick={() => setMobileTab('chat')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] text-xs font-semibold transition-colors cursor-pointer ${
            mobileTab === 'chat' ? 'bg-surface-elevated text-primary' : 'text-secondary'
          }`}
          aria-label="View Conversation Thread"
        >
          <Bot size={13} />
          <span>Chat</span>
        </button>
        <button
          onClick={() => setMobileTab('agent')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] text-xs font-semibold transition-colors cursor-pointer ${
            mobileTab === 'agent' ? 'bg-surface-elevated text-primary' : 'text-secondary'
          }`}
          aria-label="View Live Agent Telemetry"
        >
          <Eye size={13} className={isExecuting ? 'text-signal-blue' : ''} />
          <span>Agent View</span>
          {isExecuting && <span className="w-1.5 h-1.5 rounded-full bg-signal-blue animate-pulse" />}
        </button>
      </div>

      {/* Slide-over Drawer for Tasks & Sessions */}
      <TaskSessionListPanel
        activeRunId={currentRunId}
        onSelectRun={handleSelectRun}
        onNewTask={handleNewTask}
        isExecuting={isExecuting}
        isOpen={isSessionsDrawerOpen}
        onClose={() => setIsSessionsDrawerOpen(false)}
      />

      {/* ================= PRIMARY CENTER PANEL: CONVERSATION THREAD ================= */}
      <div className={`${
        mobileTab === 'chat' ? 'flex flex-1 flex-col min-w-0 h-full relative border-r border-border bg-background' : 'hidden md:flex flex-1 flex-col min-w-0 h-full relative border-r border-border bg-background'
      }`}>
        {/* Top Control Bar with Mode Separation */}
        <header className="h-12 px-4 border-b border-border bg-surface flex items-center justify-between shrink-0 z-10">
          <div className="flex items-center gap-2.5">
            {/* Slide-out Sessions Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSessionsDrawerOpen(true)}
              className="h-7 px-2.5 text-xs gap-1.5 font-medium text-secondary hover:text-primary"
              title="Open Tasks & Sessions Drawer"
              aria-label="Open sessions drawer"
            >
              <Clock size={13} className="text-secondary" />
              <span>Sessions</span>
            </Button>

            {/* Mode Switcher (Requirement 5) */}
            <div className="flex items-center p-0.5 bg-surface-subtle border border-border-subtle rounded-[6px] text-xs">
              <button
                onClick={() => {
                  setInteractionMode('assistant')
                  toastInfo('Mode Switched', 'Single Assistant Mode: Clean, direct responses without swarm overhead.')
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] font-semibold transition-all cursor-pointer ${
                  interactionMode === 'assistant'
                    ? 'bg-surface text-primary shadow-xs'
                    : 'text-secondary hover:text-primary'
                }`}
                aria-label="Switch to Personal Assistant Mode"
              >
                <User size={13} className={interactionMode === 'assistant' ? 'text-signal-blue' : ''} />
                <span>Personal Assistant</span>
              </button>

              <button
                onClick={() => {
                  setInteractionMode('swarm')
                  toastInfo('Mode Switched', 'Advanced Swarm Mode: Multi-agent team orchestration pipeline.')
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] font-semibold transition-all cursor-pointer ${
                  interactionMode === 'swarm'
                    ? 'bg-surface text-primary shadow-xs'
                    : 'text-secondary hover:text-primary'
                }`}
                aria-label="Switch to Advanced Swarm Mode"
              >
                <Users size={13} className={interactionMode === 'swarm' ? 'text-signal-blue' : ''} />
                <span>Advanced Swarm</span>
              </button>
            </div>

            <StatusBadge 
              status={currentOperationalStatus}
              pulse={isExecuting}
              size="sm"
            />
          </div>

          {/* Right Bar Controls */}
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleNewTask}
              className="h-7 px-2.5 text-xs gap-1 font-semibold"
              aria-label="Start new task"
            >
              <Plus size={13} />
              <span>New Task</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsCommandPaletteOpen(true)}
              className="h-7 px-2 text-xs text-muted hover:text-primary hidden sm:flex items-center gap-1"
              title="Command Palette (Ctrl+K)"
              aria-label="Open command palette"
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-surface-subtle border border-border-subtle rounded text-muted">
                ⌘K
              </kbd>
            </Button>

            {/* Toggle Right Agent View */}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsRightPanelCollapsed(!isRightPanelCollapsed)}
              className="h-7 w-7 p-0 text-secondary hover:text-primary hidden md:inline-flex"
              title={isRightPanelCollapsed ? "Show Agent View" : "Hide Agent View"}
              aria-label={isRightPanelCollapsed ? "Show Agent View" : "Hide Agent View"}
            >
              {isRightPanelCollapsed ? <PanelRight size={15} /> : <PanelRightClose size={15} />}
            </Button>
          </div>
        </header>

        {/* Chat Stream / Empty State */}
        <div 
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 space-y-6"
        >
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto text-center py-12 md:py-20 space-y-6 animate-in fade-in duration-300">
              <div className="space-y-3">
                <div className="w-12 h-12 rounded-xl bg-signal-blue/10 border border-signal-blue/30 mx-auto flex items-center justify-center text-signal-blue shadow-sm">
                  {interactionMode === 'assistant' ? <Bot size={24} /> : <Users size={24} />}
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-primary">
                  {interactionMode === 'assistant' 
                    ? 'How can your assistant help today?' 
                    : 'Dispatch an Autonomous Multi-Agent Swarm'}
                </h1>
                <p className="text-xs text-secondary max-w-md mx-auto leading-relaxed">
                  {interactionMode === 'assistant'
                    ? PLACEHOLDER_ROTATION[subtitleIndex]
                    : 'State your complex goal. The orchestrator will assemble specialized agents, execute tools deterministically, and deliver verifiable outcomes.'}
                </p>
              </div>

              {/* Dynamic Suggestions */}
              <div className="flex flex-col gap-2 max-w-lg mx-auto pt-2">
                {[
                  "Draft an outreach email to a venture founder regarding our seed round",
                  "Research top open-source autonomous agent architectures in 2026",
                  "Create a quarterly budget model with revenue and headcount projections",
                  "Audit our repository for exposed API keys and security weaknesses"
                ].map((sug, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setInputText(sug)
                      handleExecute(sug)
                    }}
                    className="p-3 rounded-[6px] border border-border-subtle bg-surface hover:bg-surface-elevated text-left text-xs text-primary transition-all flex items-center justify-between group cursor-pointer shadow-2xs hover:border-border"
                  >
                    <span className="font-medium truncate pr-2">{sug}</span>
                    <ArrowUpRight size={14} className="text-muted group-hover:text-signal-blue shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl w-full mx-auto">
              <ChatThread
                messages={messages as any}
                onApprovePermission={(idx) => {}}
                onRejectPermission={(idx) => {}}
                onSubmitCalibration={(idx, vals) => {}}
                onCancelRun={() => {
                  abortRef.current?.abort()
                  setLoading(false)
                }}
              />
              <div ref={scrollRef} />
            </div>
          )}
        </div>

        {/* Input Footer Area */}
        <footer className="p-4 border-t border-border bg-surface shrink-0">
          <div className="max-w-3xl mx-auto space-y-2.5">
            <InputBar
              ref={inputBarRef}
              value={inputText}
              onChange={setInputText}
              onSend={(txt) => handleExecute(txt)}
              disabled={loading}
              placeholder={
                activeMode
                  ? MODE_CHIPS.find(c => c.id === activeMode)?.placeholder
                  : interactionMode === 'assistant'
                  ? 'Ask anything or instruct a task...'
                  : 'Describe multi-agent goal...'
              }
              onFocus={() => setIsInputFocused(true)}
              onBlur={() => setTimeout(() => setIsInputFocused(false), 200)}
            />

            {/* Quick Capability Chips */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {MODE_CHIPS.map(chip => (
                <button
                  key={chip.id}
                  onClick={() => setActiveMode(prev => prev === chip.id ? null : chip.id)}
                  className={`px-2.5 py-1 rounded-[5px] text-[11px] font-medium border transition-all cursor-pointer ${
                    activeMode === chip.id
                      ? 'bg-signal-blue text-white border-signal-blue'
                      : 'bg-surface-subtle border-border-subtle text-secondary hover:text-primary hover:bg-surface-elevated'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Multimodal Attachment Bar */}
            <MultimodalInput
              attachment={attachment}
              onAttach={setAttachment}
              onRemove={() => setAttachment(null)}
              disabled={loading}
            />

            <TemplateLibrary
              visible={isInputFocused && messages.length === 0 && !inputText}
              onSelectTemplate={(tmpl) => {
                setInputText(tmpl)
                setTimeout(() => inputBarRef.current?.focus(), 50)
              }}
            />
          </div>
        </footer>
      </div>

      {/* ================= 3. RIGHT PANEL: LIVE AGENT VIEW ================= */}
      {!isRightPanelCollapsed && (
        <div className={`${
          mobileTab === 'agent' ? 'flex w-full h-full' : 'hidden md:block w-[380px] lg:w-[420px] h-full shrink-0 border-l border-border bg-surface transition-all duration-300'
        }`}>
          <AgentViewPanel
            isExecuting={isExecuting}
            currentStatus={activeMessage?.status || 'idle'}
            progress={currentProgress}
            logs={currentLogs}
            steps={currentSteps}
            activeArtifact={activeArtifact}
            browserScreenshot={browserScreenshot}
            currentTaskTitle={activeMessage?.content || 'Current Task'}
            onClose={() => setIsRightPanelCollapsed(true)}
            onSelectArtifact={(art) => setActiveArtifact(art)}
          />
        </div>
      )}

      {/* Overlays */}
      <TaskToast
        tasks={toasts}
        onDismiss={dismissToast}
        onViewTask={(runId) => loadArtifactsForRun(runId)}
      />

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onOpenHistory={() => setIsSessionsDrawerOpen(true)}
        onSelectShortcut={(prompt, autoSubmit) => {
          setInputText(prompt)
          if (autoSubmit && prompt) {
            handleExecute(prompt)
          } else {
            setTimeout(() => inputBarRef.current?.focus(), 50)
          }
        }}
      />
    </div>
  )
}
