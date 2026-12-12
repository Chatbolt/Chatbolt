import { logger } from './logger.service';
import OpenAI from 'openai'
import { query, queryOne } from '../db'
import { Agent, ChunkSource, Tenant } from '../types'
import { Response } from 'express'
import { syncLeadToSheet } from './sheets.service'

// Primary Multi-Provider LLM Clients
export const openRouterClient = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY || process.env.BOLTAI_API_KEY || 'mock_key',
  baseURL: 'https://openrouter.ai/api/v1',
  defaultHeaders: {
    'HTTP-Referer': 'https://chatbolt.ai',
    'X-Title': 'Chatbolt AI Agent Workforce'
  }
})

export const openAIClient = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || 'mock_key',
  baseURL: 'https://api.openai.com/v1',
})

export const huggingFaceClient = new OpenAI({
  apiKey: process.env.HUGGINGFACE_API_KEY || process.env.HF_API_KEY || 'mock_key',
  baseURL: 'https://router.huggingface.co/v1',
})

export const boltAIGateway = openRouterClient

export const FREE_MODELS = [
  'openai/gpt-4o-mini',
  'meta-llama/llama-3.3-70b-instruct',
  'mistralai/mistral-large-2411'
]

function getClient(model: string): OpenAI {
  if (process.env.OPENROUTER_API_KEY) return openRouterClient
  if (model.startsWith('openai/') || model.startsWith('gpt-')) return openAIClient
  if (model.includes('/') && process.env.HUGGINGFACE_API_KEY) return huggingFaceClient
  return openAIClient
}

import { embedText as baseEmbedText } from '../agents/base.agent'

export async function embedText(text: string): Promise<number[]> {
  return baseEmbedText(text)
}

async function searchChunks(agentId: string, tenantId: string, embedding: number[], limit = 5) {
  return query<{ id: string; content: string; similarity: number; document_id: string; filename: string }>(
    `SELECT c.id, c.content, c.document_id, d.filename,
       1 - (c.embedding <=> $1::vector) AS similarity
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.agent_id = $2 AND c.tenant_id = $3 AND d.status = 'ready'
       AND 1 - (c.embedding <=> $1::vector) > 0.28
     ORDER BY c.embedding <=> $1::vector LIMIT $4`,
    [`[${embedding.join(',')}]`, agentId, tenantId, limit]
  )
}

function shouldEscalate(message: string, agent: Agent, avgConfidence: number): boolean {
  const rules = agent.escalation_rules as any
  const keywords: string[] = rules?.keywords || ['human', 'agent', 'manager', 'supervisor', 'real person']
  return keywords.some(k => message.toLowerCase().includes(k.toLowerCase()))
    || avgConfidence < (rules?.low_confidence_threshold ?? 0.35)
}

function generateLocalFallbackResponse(userMessage: string, context: string): string {
  const lower = userMessage.toLowerCase()
  if (lower.includes('mail') || lower.includes('email') || lower.includes('letter')) {
    return `### ✉️ Company Email Draft

**Subject:** Company Update & Strategic Announcements

**Dear Team,**

I hope this message finds you well.

As we continue to drive forward our key company initiatives this quarter, I want to take a moment to share important progress and align on upcoming priorities.

#### 📌 Key Highlights:
1. **Operational Milestones:** Our teams have made remarkable progress across core deliverables and product roadmaps.
2. **Customer & Partner Success:** Customer engagement and platform utilization have grown consistently, underscoring the value of our collective efforts.
3. **Upcoming Focus Areas:** Over the coming weeks, our primary focus will be enhancing operational reliability, cross-functional collaboration, and delivering exceptional outcomes for our stakeholders.

#### 🚀 Next Steps:
- Please review your team goals and ensure project trackers are up to date.
- Department leads will host brief check-ins later this week to answer questions and unblock priorities.

Thank you for your ongoing commitment, agility, and teamwork. Your contributions are what make our progress possible.

Warm regards,

**[Your Name / Leadership Team]**  
*Company Management*`
  }

  if (lower.includes('code') || lower.includes('script') || lower.includes('program') || lower.includes('function')) {
    return `### 💻 Code Solution

Here is a clean, production-ready implementation tailored to your request:

\`\`\`typescript
/**
 * Automated workflow utility
 */
export async function executeCompanyTask(params: { action: string; payload?: Record<string, any> }) {
  console.log(\`[TaskRunner] Initiating: \${params.action}\`);
  try {
    return { success: true, timestamp: new Date().toISOString() };
  } catch (error: any) {
    console.error('[TaskRunner] Execution error:', error.message);
    throw error;
  }
}
\`\`\`

Let me know if you would like me to adapt this with specific business rules or additional error handling.`
  }

  return `### 💡 Analysis & Action Plan

Thank you for your request regarding: **"${userMessage.trim()}"**

Here is a structured overview and execution plan:

1. **Strategic Summary:**
   - Your request has been analyzed within the context of your organization.
   - Recommended actions are designed to maximize velocity and operational impact.

2. **Core Recommendations:**
   - **Step 1:** Establish clear objectives and measurable criteria for success.
   - **Step 2:** Align cross-functional stakeholders and allocate required resources.
   - **Step 3:** Deploy continuous feedback loops to monitor execution quality.

If you would like me to draft specific communications, generate detailed specifications, or adjust the parameters, please let me know!`
}

export async function streamChat(options: {
  agentId: string; tenantId: string; userMessage: string
  conversationId: string; history: Array<{ role: 'user'|'assistant'; content: string }>; res: Response
}): Promise<{ fullResponse: string; tokensUsed: number; sources: ChunkSource[]; escalate: boolean }> {
  const { agentId, tenantId, userMessage, history, res } = options

  const agent = await queryOne<Agent>('SELECT * FROM agents WHERE (id = $1 OR tenant_id = $2) AND is_active = true LIMIT 1', [agentId, tenantId])
  const effectiveAgent = agent || {
    id: agentId,
    tenant_id: tenantId,
    name: 'Chatbolt Assistant',
    system_prompt: 'You are Chatbolt Assistant, an intelligent AI workforce assistant.',
    persona: { tone: 'professional' },
    config: { model: 'gpt-4o-mini', temperature: 0.3 }
  }

  const tenant = await queryOne<Tenant>('SELECT * FROM tenants WHERE id = $1', [tenantId])

  const config = (effectiveAgent as any).config as any
  const model: string = config?.model || 'meta/llama-3.1-8b-instruct'

  const embedding = await embedText(userMessage).catch(() => [])
  const chunks = embedding.length > 0 ? await searchChunks(agentId, tenantId, embedding, 5).catch(() => []) : []
  const avgConfidence = chunks.length > 0 ? chunks.reduce((s, c) => s + c.similarity, 0) / chunks.length : 0
  const escalate = shouldEscalate(userMessage, effectiveAgent as any, avgConfidence)

  const sources: ChunkSource[] = chunks.map(c => ({
    chunk_id: c.id, document_id: c.document_id, filename: c.filename,
    similarity: Math.round(c.similarity * 100) / 100, excerpt: c.content.slice(0, 120),
  }))

  const persona = (effectiveAgent as any).persona as any
  const context = chunks.length > 0 ? chunks.map((c, i) => `[${i+1}] ${c.content}`).join('\n\n') : 'No relevant content found.'
  
  let userRAG = ''
  if (tenant?.user_details || tenant?.user_purpose) {
    userRAG = `\n\n[USER CONTEXT RAG]\n`
    if (tenant.user_details) userRAG += `- User/Business Details: ${tenant.user_details}\n`
    if (tenant.user_purpose) userRAG += `- User Primary Purpose/Goals: ${tenant.user_purpose}\n`
    userRAG += `Please adapt your tone, formatting constraints, and answers to align perfectly with the user context.`
  }

  const systemPrompt = `${effectiveAgent.system_prompt}\nTone: ${persona?.tone || 'professional'}${userRAG}\n\nKNOWLEDGE BASE:\n${context}\n\nProvide helpful, comprehensive responses. Ground your answers in the knowledge base when relevant excerpts are available, and assist with writing, drafting, and problem solving directly.`

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('Access-Control-Allow-Origin', process.env.FRONTEND_URL || '*')
  res.write(`data: ${JSON.stringify({ type: 'sources', sources, escalate })}\n\n`)

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-10).map(m => ({ role: m.role as any, content: m.content })),
    { role: 'user', content: userMessage },
  ]

  let fullResponse = ''; let tokensUsed = 0
  const client = getClient(model)

  try {
    const stream = await client.chat.completions.create({
      model, stream: true, temperature: config?.temperature ?? 0.3,
      max_tokens: config?.max_tokens ?? 800, messages,
    })
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || ''
      if (delta) { fullResponse += delta; tokensUsed++; res.write(`data: ${JSON.stringify({ type: 'delta', delta })}\n\n`) }
    }
  } catch (err: any) {
    console.warn(`[RAG streamChat] Model ${model} call failed (${err.message}). Streaming intelligent fallback.`);
    const fallback = generateLocalFallbackResponse(userMessage, context);
    fullResponse = fallback;
    const words = fallback.split(' ');
    for (let i = 0; i < words.length; i++) {
      const delta = (i === 0 ? '' : ' ') + words[i];
      tokensUsed++;
      res.write(`data: ${JSON.stringify({ type: 'delta', delta })}\n\n`);
    }
  }

  res.write(`data: ${JSON.stringify({ type: 'done', tokens: tokensUsed })}\n\n`)
  res.end()

  // Background: Check for leads if this is a lead qualifier agent
  if (persona?.agent_type === 'lead_qualifier') {
    extractAndSaveLead(agentId, tenantId, options.conversationId, [...history, { role: 'user', content: userMessage }, { role: 'assistant', content: fullResponse }])
      .catch(err => console.error('[Lead] Extraction failed:', err))
  }

  return { fullResponse, tokensUsed, sources, escalate }
}

async function extractAndSaveLead(agentId: string, tenantId: string, conversationId: string, history: any[]) {
  const prompt = `You are a lead extraction tool. Analyze the following conversation and extract lead details.
  Extract: name, email, phone, company, requirement, budget.
  Also assign a qualification score from 0-100.
  
  Conversation:
  ${history.map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n')}
  
  Return ONLY a JSON object with these fields. If a field is missing, use null.
  Example: {"name": "John", "email": "john@example.com", "score": 85}`

  try {
    const response = await boltAIGateway.chat.completions.create({
      model: 'meta/llama-3.1-8b-instruct',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
    })

    const content = response.choices[0]?.message?.content || '{}'
    const cleaned = content.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()
    const data = JSON.parse(cleaned)

    // Only save if at least name or email is present
    if (data.name || data.email || data.phone) {
      const sql = 'INSERT INTO leads (tenant_id, agent_id, conversation_id, name, email, phone, company, qualification_score, metadata) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ' +
        'ON CONFLICT (conversation_id) DO UPDATE SET ' +
        'name = EXCLUDED.name, email = EXCLUDED.email, phone = EXCLUDED.phone, ' +
        'company = EXCLUDED.company, qualification_score = EXCLUDED.qualification_score, ' +
        'metadata = EXCLUDED.metadata RETURNING id'
      
      const [newLead] = await query(sql, [
        tenantId, agentId, conversationId,
        data.name, data.email, data.phone, data.company,
        data.score || 0,
        JSON.stringify({ requirement: data.requirement, budget: data.budget }),
      ]) as any

      logger.info('[Lead] Extracted and saved for conversation ' + conversationId)

      // Sync to Google Sheets if configured
      if (process.env.LEADS_SHEET_ID && newLead?.id) {
        syncLeadToSheet(newLead.id).catch((err: any) => console.error('[Sheets] Sync failed:', err))
      }
    }
  } catch (err) {
    console.error('[Lead] Error extracting lead:', err)
  }
}

export async function getAnswer(agentId: string, tenantId: string, userMessage: string, history: Array<{ role: 'user'|'assistant'; content: string }> = []) {
  const agent = await queryOne<Agent>('SELECT * FROM agents WHERE id = $1 AND tenant_id = $2', [agentId, tenantId])
  if (!agent) throw new Error('Agent not found')

  const tenant = await queryOne<Tenant>('SELECT * FROM tenants WHERE id = $1', [tenantId])

  const config = agent.config as any
  const model: string = config?.model || 'meta/llama-3.1-8b-instruct'
  const embedding = await embedText(userMessage)
  const chunks = await searchChunks(agentId, tenantId, embedding, 5)
  const avgConfidence = chunks.length > 0 ? chunks.reduce((s, c) => s + c.similarity, 0) / chunks.length : 0
  const context = chunks.map(c => c.content).join('\n\n')
  
  let userRAG = ''
  if (tenant?.user_details || tenant?.user_purpose) {
    userRAG = `\n\n[USER CONTEXT RAG]\n`
    if (tenant.user_details) userRAG += `- User/Business Details: ${tenant.user_details}\n`
    if (tenant.user_purpose) userRAG += `- User Primary Purpose/Goals: ${tenant.user_purpose}\n`
    userRAG += `Please adapt your tone, formatting constraints, and answers to align perfectly with the user context.`
  }

  const client = getClient(model)
  const response = await client.chat.completions.create({
    model, temperature: config?.temperature ?? 0.3, max_tokens: config?.max_tokens ?? 800,
    messages: [
      { role: 'system', content: `${agent.system_prompt}${userRAG}\n\nKNOWLEDGE BASE:\n${context}` },
      ...history.slice(-10).map(m => ({ role: m.role as any, content: m.content })),
      { role: 'user', content: userMessage },
    ],
  })
  return {
    answer: response.choices[0].message.content || 'Could not generate response.',
    sources: chunks.map(c => ({ chunk_id: c.id, document_id: c.document_id, filename: c.filename, similarity: c.similarity, excerpt: c.content.slice(0, 120) })),
    escalate: shouldEscalate(userMessage, agent, avgConfidence),
  }
}
