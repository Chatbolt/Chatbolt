'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { 
  Bot, 
  ArrowRight, 
  ArrowLeft, 
  Check, 
  Sparkles, 
  Key, 
  Zap, 
  CheckCircle2, 
  ShieldCheck, 
  Compass, 
  Layers, 
  Sliders
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel } from '@/components/ui/Panel'
import { Input } from '@/components/ui/Input'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { api } from '@/lib/api'

export default function OnboardingPage() {
  const router = useRouter()
  const { success: toastSuccess, error: toastError } = useToast()

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [loading, setLoading] = useState(false)

  // Step 1: Name & Role
  const [assistantName, setAssistantName] = useState('Aria')
  const [userRole, setUserRole] = useState('')

  // Step 2: Quick Context
  const [contextAnswers, setContextAnswers] = useState<string[]>([
    'Software Architecture & Engineering'
  ])
  const [customContext, setCustomContext] = useState('')

  // Step 3: Provider Choice (No-Setup vs BYOK)
  const [providerMode, setProviderMode] = useState<'default' | 'byok'>('default')
  const [selectedProvider, setSelectedProvider] = useState<'openai' | 'anthropic' | 'ollama'>('openai')
  const [apiKey, setApiKey] = useState('')

  // Step 4: First Real Task
  const [firstTask, setFirstTask] = useState('Draft an outreach email to a venture founder regarding our seed round')

  const toggleContextAnswer = (item: string) => {
    setContextAnswers(prev => 
      prev.includes(item) ? prev.filter(i => i !== item) : [...prev, item]
    )
  }

  const handleFinish = async () => {
    setLoading(true)
    try {
      // 1. Save assistant onboarding profile
      await api.personalAgent.completeOnboarding({
        name: assistantName.trim() || 'Aria',
        userRole: userRole.trim() || 'Lead Engineer',
        primaryGoals: contextAnswers,
        preferredTone: 'concise',
        initialNote: customContext.trim(),
        connectedIntegrations: []
      }).catch(err => {
        console.warn('Personal agent onboarding call skipped/fallback:', err.message)
      })

      // 2. If user entered a BYOK key, save it
      if (providerMode === 'byok' && apiKey.trim()) {
        await (api as any).vault?.setKey?.(selectedProvider, apiKey.trim()).catch(() => {})
      }

      toastSuccess('Assistant Activated', `${assistantName} is ready for action.`)
      
      // 3. Redirect to dashboard terminal with the first task in storage to auto-populate
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('chatbolt_pending_first_task', firstTask.trim())
      }
      router.push('/dashboard/terminal')
    } catch (err: any) {
      toastError('Setup encountered an issue', err.message || 'Continuing to dashboard...')
      router.push('/dashboard/terminal')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen w-full bg-background text-primary flex flex-col justify-between p-4 sm:p-8">
      {/* Top Header */}
      <header className="max-w-xl w-full mx-auto flex items-center justify-between pb-6 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-[4px] bg-action-primary text-action-primary-text flex items-center justify-center font-bold text-xs">
            ⚡
          </div>
          <span className="font-semibold text-xs tracking-tight">Chatbolt Setup</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-secondary font-mono">
          <span>Step {step} of 4</span>
          <span className="text-border">|</span>
          <StatusBadge status="nominal" label="Ready" size="sm" />
        </div>
      </header>

      {/* Main Multi-Step Container */}
      <div className="max-w-xl w-full mx-auto my-auto py-8">
        <Panel className="p-6 sm:p-8 bg-surface border border-border rounded-[6px] space-y-6">
          {/* STEP 1: Name Your Assistant */}
          {step === 1 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-signal-blue uppercase tracking-wider block">
                  01 / Identity
                </span>
                <h1 className="text-lg font-semibold text-primary">
                  Name your personal AI assistant
                </h1>
                <p className="text-xs text-secondary leading-relaxed">
                  Your assistant coordinates autonomous tasks, inspects repositories, drafts deliverables, and executes tools on your behalf.
                </p>
              </div>

              <div className="space-y-4">
                <Input
                  label="Assistant Name"
                  value={assistantName}
                  onChange={e => setAssistantName(e.target.value)}
                  placeholder="e.g. Aria, Atlas, Nova"
                  autoFocus
                />

                <div className="space-y-1.5">
                  <span className="text-[11px] text-secondary font-medium">Quick Suggestions</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {['Aria', 'Atlas', 'Nova', 'Jarvis', 'Echo'].map(name => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setAssistantName(name)}
                        className={`px-2.5 py-1 text-xs rounded-[4px] border transition-colors cursor-pointer ${
                          assistantName === name
                            ? 'bg-primary text-white border-primary'
                            : 'bg-surface-subtle border-border text-secondary hover:text-primary'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>

                <Input
                  label="Your Role or Objective (Optional)"
                  value={userRole}
                  onChange={e => setUserRole(e.target.value)}
                  placeholder="e.g. Founder, System Architect, Operations Lead"
                  helperText="Helps your assistant tailor its reasoning depth and tone."
                />
              </div>

              <div className="flex justify-end pt-2 border-t border-border-subtle">
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => setStep(2)}
                  disabled={!assistantName.trim()}
                >
                  <span>Continue</span>
                  <ArrowRight size={13} className="ml-1" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 2: Quick Context Conversation */}
          {step === 2 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-signal-blue uppercase tracking-wider block">
                  02 / Context
                </span>
                <h1 className="text-lg font-semibold text-primary">
                  How should {assistantName} assist you most?
                </h1>
                <p className="text-xs text-secondary leading-relaxed">
                  Select your primary focus areas. These establish your assistant's initial memory context.
                </p>
              </div>

              <div className="space-y-2.5">
                {[
                  { id: 'coding', title: 'Software Architecture & Code Execution', desc: 'Diff patching, bug fixing, test running, and code refactoring.' },
                  { id: 'research', title: 'Technical & Market Research', desc: 'Synthesizing web data, competitive analyses, and tech trends.' },
                  { id: 'operations', title: 'Operations, Email Drafting & Project Docs', desc: 'Drafting emails, executive briefs, meeting notes, and spreadsheets.' },
                  { id: 'security', title: 'Security Auditing & Secret Prevention', desc: 'Scanning dependencies, route guards, and deterministic tool rules.' }
                ].map(opt => {
                  const isChecked = contextAnswers.includes(opt.title)
                  return (
                    <div
                      key={opt.id}
                      onClick={() => toggleContextAnswer(opt.title)}
                      className={`p-3 rounded-[6px] border text-left transition-colors cursor-pointer flex items-start gap-3 ${
                        isChecked 
                          ? 'bg-surface-subtle border-signal-blue/50' 
                          : 'bg-surface border-border hover:bg-surface-subtle'
                      }`}
                    >
                      <div className={`w-4 h-4 rounded-[3px] border mt-0.5 flex items-center justify-center shrink-0 ${
                        isChecked ? 'bg-signal-blue border-signal-blue text-white' : 'border-border'
                      }`}>
                        {isChecked && <Check size={11} />}
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-primary">{opt.title}</p>
                        <p className="text-[11px] text-secondary">{opt.desc}</p>
                      </div>
                    </div>
                  )
                })}
              </div>

              <Input
                label="Any specific guidance for your assistant?"
                value={customContext}
                onChange={e => setCustomContext(e.target.value)}
                placeholder="e.g. Always include type definitions, keep responses concise"
              />

              <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                  <ArrowLeft size={13} className="mr-1" />
                  <span>Back</span>
                </Button>
                <Button variant="primary" size="md" onClick={() => setStep(3)}>
                  <span>Continue</span>
                  <ArrowRight size={13} className="ml-1" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 3: Connect Provider or Use No-Setup Path */}
          {step === 3 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-signal-blue uppercase tracking-wider block">
                  03 / Intelligence Engine
                </span>
                <h1 className="text-lg font-semibold text-primary">
                  Connect an AI provider or start instantly
                </h1>
                <p className="text-xs text-secondary leading-relaxed">
                  No API key required to get started. You can use our built-in engine or bring your own key (BYOK) anytime.
                </p>
              </div>

              <div className="space-y-3">
                {/* Option A: Default No-Setup */}
                <div
                  onClick={() => setProviderMode('default')}
                  className={`p-3.5 rounded-[6px] border transition-colors cursor-pointer flex items-start gap-3 ${
                    providerMode === 'default'
                      ? 'bg-surface-subtle border-signal-blue/50'
                      : 'bg-surface border-border hover:bg-surface-subtle'
                  }`}
                >
                  <div className={`w-4 h-4 rounded-full border mt-0.5 flex items-center justify-center shrink-0 ${
                    providerMode === 'default' ? 'border-signal-blue bg-signal-blue text-white' : 'border-border'
                  }`}>
                    {providerMode === 'default' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <div className="space-y-0.5 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-primary">Built-In Engine (Recommended)</span>
                      <StatusBadge status="nominal" label="Zero Setup" size="sm" />
                    </div>
                    <p className="text-[11px] text-secondary">
                      Pre-configured with free monthly tasks. Jump straight into work without copying API keys.
                    </p>
                  </div>
                </div>

                {/* Option B: BYOK */}
                <div
                  onClick={() => setProviderMode('byok')}
                  className={`p-3.5 rounded-[6px] border transition-colors cursor-pointer flex items-start gap-3 ${
                    providerMode === 'byok'
                      ? 'bg-surface-subtle border-signal-blue/50'
                      : 'bg-surface border-border hover:bg-surface-subtle'
                  }`}
                >
                  <div className={`w-4 h-4 rounded-full border mt-0.5 flex items-center justify-center shrink-0 ${
                    providerMode === 'byok' ? 'border-signal-blue bg-signal-blue text-white' : 'border-border'
                  }`}>
                    {providerMode === 'byok' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <div className="space-y-0.5 flex-1">
                    <span className="text-xs font-semibold text-primary">Bring Your Own Key (BYOK)</span>
                    <p className="text-[11px] text-secondary">
                      Connect your OpenAI, Anthropic, or Ollama endpoint with hardware-level secret encryption.
                    </p>
                  </div>
                </div>

                {/* BYOK Input Form if selected */}
                {providerMode === 'byok' && (
                  <div className="p-3 bg-console border border-border rounded-[6px] space-y-3 pt-3 animate-in fade-in duration-200">
                    <div className="flex items-center gap-2">
                      {(['openai', 'anthropic', 'ollama'] as const).map(p => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSelectedProvider(p)}
                          className={`px-2.5 py-1 text-xs rounded-[4px] border font-medium capitalize cursor-pointer ${
                            selectedProvider === p
                              ? 'bg-primary text-white border-primary'
                              : 'bg-surface border-border text-secondary hover:text-primary'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                    <Input
                      label={`${selectedProvider.toUpperCase()} API Key`}
                      type="password"
                      value={apiKey}
                      onChange={e => setApiKey(e.target.value)}
                      placeholder="sk-..."
                      helperText="Stored locally in your sovereign vault."
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
                <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                  <ArrowLeft size={13} className="mr-1" />
                  <span>Back</span>
                </Button>
                <Button variant="primary" size="md" onClick={() => setStep(4)}>
                  <span>Continue</span>
                  <ArrowRight size={13} className="ml-1" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 4: First Real Task */}
          {step === 4 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-signal-blue uppercase tracking-wider block">
                  04 / First Task
                </span>
                <h1 className="text-lg font-semibold text-primary">
                  Launch your first real task
                </h1>
                <p className="text-xs text-secondary leading-relaxed">
                  Test {assistantName} right now. Select a starter task or type your own instruction.
                </p>
              </div>

              <div className="space-y-2.5">
                {[
                  "Draft an outreach email to a venture founder regarding our seed round",
                  "Research top open-source autonomous agent architectures in 2026",
                  "Audit our repository for exposed API keys and security weaknesses"
                ].map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setFirstTask(preset)}
                    className={`w-full p-3 rounded-[6px] border text-left text-xs transition-colors cursor-pointer flex items-center justify-between ${
                      firstTask === preset
                        ? 'bg-surface-subtle border-signal-blue text-primary font-medium'
                        : 'bg-surface border-border text-secondary hover:text-primary hover:bg-surface-subtle'
                    }`}
                  >
                    <span>{preset}</span>
                    {firstTask === preset && <Check size={13} className="text-signal-blue shrink-0 ml-2" />}
                  </button>
                ))}
              </div>

              <Input
                label="Or custom instruction:"
                value={firstTask}
                onChange={e => setFirstTask(e.target.value)}
                placeholder="What should your assistant do first?"
              />

              <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
                <Button variant="ghost" size="sm" onClick={() => setStep(3)} disabled={loading}>
                  <ArrowLeft size={13} className="mr-1" />
                  <span>Back</span>
                </Button>
                <Button 
                  variant="primary" 
                  size="md" 
                  isLoading={loading}
                  onClick={handleFinish}
                  disabled={!firstTask.trim()}
                >
                  <span>Launch Task in Dashboard</span>
                  <ArrowRight size={13} className="ml-1" />
                </Button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Footer */}
      <footer className="max-w-xl w-full mx-auto text-center text-[11px] text-muted border-t border-border-subtle pt-4">
        Chatbolt Sovereign AI Workforce • Privacy-first, deterministic execution
      </footer>
    </main>
  )
}
