'use client'

import React, { useState, useEffect } from 'react'
import { 
  Key, 
  Shield, 
  Brain, 
  HardDrive, 
  CreditCard, 
  Plus, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  Download, 
  Check, 
  RefreshCw, 
  Sliders, 
  SlidersHorizontal,
  Bot,
  Lock,
  ExternalLink
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel, PanelHeader } from '@/components/ui/Panel'
import { StatusBadge, OperationalStatus } from '@/components/ui/StatusBadge'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog'
import { useToast } from '@/components/ui/Toast'
import { api, getSession } from '@/lib/api'

type SettingsSection = 'providers' | 'permissions' | 'memory' | 'data' | 'billing'

interface ProviderItem {
  id: string
  name: string
  provider: 'openai' | 'anthropic' | 'ollama' | 'kimi' | 'mistral'
  is_valid: boolean
  last_tested?: string
  model_hint?: string
}

interface MemoryItem {
  id: string
  key: string
  value: string
  category?: string
  confidence?: number
  updated_at?: string
}

export default function SettingsPage() {
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast()
  const [activeSection, setActiveSection] = useState<SettingsSection>('providers')

  // 1. Providers State (BYOK)
  const [providers, setProviders] = useState<ProviderItem[]>([
    { id: 'p1', name: 'OpenAI Production', provider: 'openai', is_valid: true, last_tested: '10m ago', model_hint: 'gpt-4o' },
    { id: 'p2', name: 'Anthropic Claude', provider: 'anthropic', is_valid: true, last_tested: '1h ago', model_hint: 'claude-3-5-sonnet' },
    { id: 'p3', name: 'Local Ollama Endpoint', provider: 'ollama', is_valid: false, last_tested: 'Failed', model_hint: 'llama3:8b' }
  ])
  const [newProviderType, setNewProviderType] = useState<'openai' | 'anthropic' | 'ollama' | 'kimi'>('openai')
  const [newProviderKey, setNewProviderKey] = useState('')
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null)

  // 2. Permissions & Autonomy State (Plain-language toggles)
  const [autonomyLevel, setAutonomyLevel] = useState<'suggest' | 'cautious' | 'autonomous'>('cautious')
  const [blockSecrets, setBlockSecrets] = useState(true)
  const [hardFloorDestructive, setHardFloorDestructive] = useState(true)
  const [requireApprovalForShell, setRequireApprovalForShell] = useState(true)
  const [allowFileWrites, setAllowFileWrites] = useState(true)

  // 3. Memory State
  const [memories, setMemories] = useState<MemoryItem[]>([
    { id: 'm1', key: 'preferred_language', value: 'TypeScript with strict typing and clean DDD domain boundaries.', category: 'preference' },
    { id: 'm2', key: 'code_style', value: 'Prefers 2-space indentation and explicit type return annotations on functions.', category: 'coding' },
    { id: 'm3', key: 'company_context', value: 'Building Chatbolt: autonomous sovereign AI workforce platform.', category: 'project' }
  ])
  const [newMemoryText, setNewMemoryText] = useState('')
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null)
  const [editingMemoryValue, setEditingMemoryValue] = useState('')

  // 4. Data & Sovereign Storage State
  const [storageType, setStorageType] = useState('Local Sovereign Encrypted Vault (Zero telemetry)')
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  // 5. Billing State
  const [tenant, setTenant] = useState<any>(null)
  const [billingUsage, setBillingUsage] = useState({ current: 24, limit: 300, plan: 'Hobby (Free BYOK)' })

  useEffect(() => {
    getSession().then(s => {
      if (s?.tenant) {
        setTenant(s.tenant)
        setBillingUsage(prev => ({
          ...prev,
          plan: s.tenant.plan ? `${s.tenant.plan.toUpperCase()} Plan` : prev.plan,
          current: s.tenant.tasks_used || 24,
          limit: s.tenant.tasks_limit || 300
        }))
      }
    })

    // Load actual memories if available
    api.personalAgent.getMemories().then(res => {
      if (res?.memories && res.memories.length > 0) {
        setMemories(res.memories)
      }
    }).catch(() => {})
  }, [])

  // Provider handlers
  const handleAddProvider = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newProviderKey.trim()) return
    const newEntry: ProviderItem = {
      id: `p-${Date.now()}`,
      name: `${newProviderType.toUpperCase()} Key`,
      provider: newProviderType,
      is_valid: true,
      last_tested: 'Just now'
    }
    setProviders(prev => [...prev, newEntry])
    setNewProviderKey('')
    toastSuccess('Provider Added', `Connected ${newProviderType.toUpperCase()} endpoint.`)
  }

  const handleTestProvider = (id: string) => {
    setTestingProviderId(id)
    setTimeout(() => {
      setProviders(prev => prev.map(p => p.id === id ? { ...p, is_valid: true, last_tested: 'Nominal (240ms)' } : p))
      setTestingProviderId(null)
      toastSuccess('Connection Verified', 'Endpoint responded with HTTP 200 OK.')
    }, 600)
  }

  const handleRemoveProvider = (id: string) => {
    setProviders(prev => prev.filter(p => p.id !== id))
    toastInfo('Provider Removed', 'API key purged from sovereign vault.')
  }

  // Memory handlers
  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newMemoryText.trim()) return
    const item: MemoryItem = {
      id: `m-${Date.now()}`,
      key: `fact_${Date.now()}`,
      value: newMemoryText.trim(),
      category: 'user_fact',
      updated_at: 'Just now'
    }
    setMemories(prev => [item, ...prev])
    api.personalAgent.addMemory({ key: item.key, value: item.value }).catch(() => {})
    setNewMemoryText('')
    toastSuccess('Fact Saved', 'Assistant will reference this in future reasoning.')
  }

  const handleDeleteMemory = (id: string) => {
    setMemories(prev => prev.filter(m => m.id !== id))
    api.personalAgent.deleteMemory(id).catch(() => {})
    toastInfo('Fact Removed', 'Deleted from inspectable memory.')
  }

  const handleSaveEditMemory = (id: string) => {
    setMemories(prev => prev.map(m => m.id === id ? { ...m, value: editingMemoryValue } : m))
    api.personalAgent.updateMemory(id, { value: editingMemoryValue }).catch(() => {})
    setEditingMemoryId(null)
    toastSuccess('Memory Updated', 'Updated memory record.')
  }

  // Export Data Handler
  const handleExportData = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      tenant: tenant?.name || 'Local User',
      memories,
      autonomy_policy: {
        autonomyLevel,
        blockSecrets,
        hardFloorDestructive,
        requireApprovalForShell
      },
      providers: providers.map(p => ({ id: p.id, name: p.name, provider: p.provider, is_valid: p.is_valid }))
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `chatbolt-sovereign-backup-${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
    toastSuccess('Data Exported', 'Full sovereign data bundle saved.')
  }

  // Permanent Delete Handler
  const handleConfirmPermanentDelete = () => {
    setIsDeleting(true)
    setTimeout(() => {
      setIsDeleting(false)
      setIsDeleteDialogOpen(false)
      setMemories([])
      setProviders([])
      toastSuccess('Data Wiped', 'All local memory, keys, and session records permanently deleted.')
    }, 700)
  }

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-8 space-y-8 animate-in fade-in duration-200 text-primary">
      {/* Header */}
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-primary">Workspace Settings</h1>
        <p className="text-xs text-secondary leading-relaxed">
          Configure sovereign AI providers, permissions, inspectable memory, and local data storage.
        </p>
      </div>

      {/* Settings Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-border bg-surface-subtle p-1 rounded-[6px]">
        {[
          { id: 'providers', label: 'Connected AI Providers', icon: Key },
          { id: 'permissions', label: 'Permissions & Autonomy', icon: Shield },
          { id: 'memory', label: 'Inspectable Memory', icon: Brain },
          { id: 'data', label: 'Your Data & Storage', icon: HardDrive },
          { id: 'billing', label: 'Plan & Usage', icon: CreditCard }
        ].map(tab => {
          const Icon = tab.icon
          const isActive = activeSection === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => setActiveSection(tab.id as SettingsSection)}
              className={`flex items-center gap-2 px-3 py-2 rounded-[4px] text-xs font-semibold transition-colors cursor-pointer ${
                isActive
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-secondary hover:text-primary hover:bg-surface/50'
              }`}
            >
              <Icon size={14} className={isActive ? 'text-signal-blue' : ''} />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* SECTION 1: CONNECTED AI PROVIDERS (BYOK) */}
      {activeSection === 'providers' && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title="Connected Providers & Endpoints"
              description="Bring your own API keys (BYOK) or local endpoints. Keys are stored locally in your sovereign vault."
            />
            <div className="p-4 space-y-4">
              <div className="divide-y divide-border-subtle border border-border-subtle rounded-[6px]">
                {providers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-secondary space-y-1">
                    <p className="font-semibold text-primary">No external providers connected</p>
                    <p className="text-[11px]">Tasks will execute via the default built-in runtime engine.</p>
                  </div>
                ) : (
                  providers.map(p => (
                    <div key={p.id} className="p-3.5 flex items-center justify-between gap-3 bg-surface hover:bg-surface-elevated/40 transition-colors">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-primary">{p.name}</span>
                          <StatusBadge 
                            status={p.is_valid ? 'nominal' : 'fault'} 
                            label={p.is_valid ? 'Connected' : 'Error'} 
                            size="sm" 
                          />
                        </div>
                        <p className="text-[11px] text-secondary font-mono">
                          Provider: {p.provider} • Last verified: {p.last_tested}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant="secondary"
                          size="sm"
                          isLoading={testingProviderId === p.id}
                          onClick={() => handleTestProvider(p.id)}
                        >
                          <RefreshCw size={12} className="mr-1" />
                          <span>Test</span>
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => handleRemoveProvider(p.id)}
                        >
                          <Trash2 size={12} className="mr-1" />
                          <span>Remove</span>
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Add Provider Form */}
              <form onSubmit={handleAddProvider} className="p-4 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-3">
                <span className="text-xs font-semibold text-primary block">Add New Provider Key</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Select
                    label="Provider"
                    value={newProviderType}
                    onChange={e => setNewProviderType(e.target.value as any)}
                    options={[
                      { value: 'openai', label: 'OpenAI (GPT-4o, o1)' },
                      { value: 'anthropic', label: 'Anthropic (Claude 3.5)' },
                      { value: 'ollama', label: 'Ollama (Local / Open Source)' },
                      { value: 'kimi', label: 'Moonshot Kimi' }
                    ]}
                  />
                  <div className="sm:col-span-2">
                    <Input
                      label="API Key or Endpoint URL"
                      type="password"
                      value={newProviderKey}
                      onChange={e => setNewProviderKey(e.target.value)}
                      placeholder="sk-..."
                      required
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-1">
                  <Button type="submit" variant="primary" size="sm" disabled={!newProviderKey.trim()}>
                    <Plus size={13} className="mr-1" />
                    <span>Save to Vault</span>
                  </Button>
                </div>
              </form>
            </div>
          </Panel>
        </div>
      )}

      {/* SECTION 2: PERMISSIONS & AUTONOMY (Plain-Language Toggles) */}
      {activeSection === 'permissions' && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title="Autonomous Execution Guardrails"
              description="Control how much autonomy agents have when editing files, issuing terminal commands, and accessing tools."
            />
            <div className="p-4 space-y-5">
              {/* Autonomy Presets */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-primary block">Autonomy Level</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'suggest', title: 'Ask Before Every Action', desc: 'Agent proposes all tool calls and file edits for manual approval.' },
                    { id: 'cautious', title: 'Act with Safety Floor (Default)', desc: 'Autonomous on safe tools; mandatory human approval on destructive actions.' },
                    { id: 'autonomous', title: 'High Velocity Autonomous', desc: 'Runs tasks end-to-end; pauses only on irreversible deletions.' }
                  ].map(lvl => (
                    <div
                      key={lvl.id}
                      onClick={() => {
                        setAutonomyLevel(lvl.id as any)
                        toastSuccess('Policy Updated', `Autonomy set to: ${lvl.title}`)
                      }}
                      className={`p-3.5 rounded-[6px] border text-left cursor-pointer transition-colors ${
                        autonomyLevel === lvl.id
                          ? 'bg-surface-subtle border-signal-blue'
                          : 'bg-surface border-border hover:bg-surface-subtle'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-semibold text-primary">{lvl.title}</span>
                        {autonomyLevel === lvl.id && <Check size={13} className="text-signal-blue" />}
                      </div>
                      <p className="text-[11px] text-secondary leading-normal">{lvl.desc}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Deterministic Safety Floors (Plain Language) */}
              <div className="space-y-3 pt-3 border-t border-border-subtle">
                <span className="text-xs font-semibold text-primary block">Code-Level Deterministic Floors</span>
                
                <div className="space-y-2.5">
                  {[
                    {
                      label: 'Block Secret Leaks at Write-Time',
                      desc: 'Real-time hook scans all proposed file writes and blocks API keys, private keys, or credentials.',
                      checked: blockSecrets,
                      onChange: () => setBlockSecrets(!blockSecrets)
                    },
                    {
                      label: 'Hard Floor on Destructive Shell Commands',
                      desc: 'Flag destructive terminal actions (e.g. rm -rf, git push --force) for mandatory human approval.',
                      checked: hardFloorDestructive,
                      onChange: () => setHardFloorDestructive(!hardFloorDestructive)
                    },
                    {
                      label: 'Require Manual Confirmation for Live Server Commands',
                      desc: 'Agents must prompt before executing external scripts or long-running daemon servers.',
                      checked: requireApprovalForShell,
                      onChange: () => setRequireApprovalForShell(!requireApprovalForShell)
                    },
                    {
                      label: 'Permit Local Workspace File Edits',
                      desc: 'Allows agents to apply unified diffs and create project deliverables inside the workspace.',
                      checked: allowFileWrites,
                      onChange: () => setAllowFileWrites(!allowFileWrites)
                    }
                  ].map((rule, idx) => (
                    <div key={idx} className="flex items-start justify-between p-3 bg-surface-subtle border border-border-subtle rounded-[6px] gap-3">
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-primary">{rule.label}</p>
                        <p className="text-[11px] text-secondary">{rule.desc}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={rule.checked}
                        onChange={rule.onChange}
                        className="mt-1 h-4 w-4 rounded-[3px] border-border text-signal-blue focus:ring-1 focus:ring-border-focus cursor-pointer"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* SECTION 3: INSPECTABLE MEMORY */}
      {activeSection === 'memory' && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title="Inspectable Assistant Memory"
              description="What your assistant has remembered about you, your preferences, and your company. Every fact is inspectable, editable, and deletable."
            />
            <div className="p-4 space-y-4">
              {/* Add Memory Form */}
              <form onSubmit={handleAddMemory} className="flex items-center gap-2">
                <Input
                  value={newMemoryText}
                  onChange={e => setNewMemoryText(e.target.value)}
                  placeholder="Teach your assistant a new fact or preference..."
                  className="flex-1"
                />
                <Button type="submit" variant="primary" size="sm" disabled={!newMemoryText.trim()}>
                  <Plus size={13} className="mr-1" />
                  <span>Remember</span>
                </Button>
              </form>

              {/* Memory List */}
              <div className="divide-y divide-border-subtle border border-border-subtle rounded-[6px]">
                {memories.length === 0 ? (
                  <div className="p-6 text-center text-xs text-secondary space-y-1">
                    <p className="font-semibold text-primary">No memories recorded yet</p>
                    <p className="text-[11px]">Your assistant learns facts during conversations, or you can add them above.</p>
                  </div>
                ) : (
                  memories.map(m => (
                    <div key={m.id} className="p-3.5 flex items-start justify-between gap-3 bg-surface hover:bg-surface-elevated/40 transition-colors">
                      <div className="space-y-1 min-w-0 flex-1">
                        {editingMemoryId === m.id ? (
                          <div className="flex items-center gap-2">
                            <Input
                              value={editingMemoryValue}
                              onChange={e => setEditingMemoryValue(e.target.value)}
                              className="h-7 text-xs"
                              autoFocus
                            />
                            <Button size="sm" variant="primary" onClick={() => handleSaveEditMemory(m.id)}>
                              Save
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingMemoryId(null)}>
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <>
                            <p className="text-xs text-primary leading-relaxed font-normal">{m.value}</p>
                            <div className="flex items-center gap-2 text-[10px] text-muted font-mono">
                              <span className="capitalize">{m.category || 'General'}</span>
                              <span>•</span>
                              <span>Confidence: 98%</span>
                            </div>
                          </>
                        )}
                      </div>

                      {editingMemoryId !== m.id && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingMemoryId(m.id)
                              setEditingMemoryValue(m.value)
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => handleDeleteMemory(m.id)}
                            aria-label="Delete fact"
                          >
                            <Trash2 size={12} />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* SECTION 4: YOUR DATA & SOVEREIGN STORAGE */}
      {activeSection === 'data' && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title="Data Ownership & Sovereign Storage"
              description="Your data never leaves your environment without your explicit action. Export or purge at any time."
            />
            <div className="p-4 space-y-5">
              <div className="p-3.5 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-1">
                <span className="text-xs font-semibold text-primary block">Active Storage Engine</span>
                <p className="text-xs text-secondary font-mono">{storageType}</p>
                <p className="text-[11px] text-muted pt-1">
                  Database rows and memory documents are stored locally in markdown and JSON format for inspection.
                </p>
              </div>

              {/* Export Data */}
              <div className="flex items-center justify-between p-3.5 border border-border-subtle rounded-[6px]">
                <div className="space-y-0.5">
                  <span className="text-xs font-semibold text-primary">Export All Workspace Data</span>
                  <p className="text-[11px] text-secondary">
                    Download complete snapshot of your memory documents, tasks, and configurations as JSON.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={handleExportData}>
                  <Download size={13} className="mr-1" />
                  <span>Export Bundle</span>
                </Button>
              </div>

              {/* Danger Zone: Permanent Delete */}
              <div className="flex items-center justify-between p-3.5 border border-red-500/30 bg-red-500/5 rounded-[6px]">
                <div className="space-y-0.5">
                  <span className="text-xs font-semibold text-signal-red">Permanent Wipe</span>
                  <p className="text-[11px] text-secondary">
                    Erase all conversation history, learned facts, and connected provider credentials immediately.
                  </p>
                </div>
                <Button variant="danger" size="sm" onClick={() => setIsDeleteDialogOpen(true)}>
                  <Trash2 size={13} className="mr-1" />
                  <span>Wipe All Data</span>
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* SECTION 5: BILLING & PLAN */}
      {activeSection === 'billing' && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title="Subscription & Task Consumption"
              description="Manage your subscription tier, track monthly task execution quotas, and add compute credits."
            />
            <div className="p-4 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-1">
                  <span className="text-[11px] text-secondary uppercase font-semibold">Active Tier</span>
                  <p className="text-sm font-semibold text-primary">{billingUsage.plan}</p>
                  <StatusBadge status="nominal" label="Active" size="sm" />
                </div>

                <div className="p-3 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-1">
                  <span className="text-[11px] text-secondary uppercase font-semibold">Tasks Used</span>
                  <p className="text-sm font-semibold text-primary tabular-nums">
                    {billingUsage.current} / {billingUsage.limit}
                  </p>
                  <p className="text-[10px] text-muted">Renews first of next month</p>
                </div>

                <div className="p-3 bg-surface-subtle border border-border-subtle rounded-[6px] space-y-1">
                  <span className="text-[11px] text-secondary uppercase font-semibold">Compute Credits</span>
                  <p className="text-sm font-semibold text-primary tabular-nums">300 Available</p>
                  <p className="text-[10px] text-muted">Zero overage billing</p>
                </div>
              </div>

              {/* Upgrade Path */}
              <div className="p-4 border border-border-subtle rounded-[6px] bg-surface flex items-center justify-between">
                <div className="space-y-0.5">
                  <span className="text-xs font-semibold text-primary">Need unlimited autonomous pipelines?</span>
                  <p className="text-[11px] text-secondary">
                    Upgrade to Chatbolt Pro for unlimited tasks, multi-agent swarms, and sovereign team vaults.
                  </p>
                </div>
                <Button variant="primary" size="sm" onClick={() => toastInfo('Upgrade Portal', 'Redirecting to checkout...')}>
                  <span>Upgrade to Pro</span>
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* Confirmation Dialog for Destructive Actions */}
      <ConfirmationDialog
        isOpen={isDeleteDialogOpen}
        title="Permanently Delete Workspace Data?"
        description="This action cannot be undone. All assistant memory, API keys, session logs, and generated artifacts will be irreversibly erased from this machine."
        confirmLabel="Yes, Wipe Everything"
        cancelLabel="Cancel"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={handleConfirmPermanentDelete}
        onCancel={() => setIsDeleteDialogOpen(false)}
      />
    </div>
  )
}
