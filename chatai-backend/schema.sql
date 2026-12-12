-- CHATBOLT PRODUCTION SCHEMA (SUPABASE)
-- Paste this into your Supabase SQL Editor

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. TENANTS (Linked to Supabase Auth)
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    supabase_user_id UUID UNIQUE, -- Linked to auth.users.id
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    plan TEXT DEFAULT 'free',
    credits_remaining INTEGER DEFAULT 100,
    credits_monthly INTEGER DEFAULT 100,
    is_active BOOLEAN DEFAULT true,
    vault_keys JSONB DEFAULT '{}', -- Encrypted storage for BYOK
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. AGENTS
CREATE TABLE IF NOT EXISTS agents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'general', -- researcher, writer, etc.
    description TEXT,
    system_prompt TEXT,
    icon TEXT, -- Lucide icon name or emoji
    is_active BOOLEAN DEFAULT true,
    config JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. DOCUMENTS (Knowledge Base)
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    agent_id UUID REFERENCES agents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT, -- pdf, text, url
    content TEXT,
    status TEXT DEFAULT 'pending',
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. CONVERSATIONS
CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    agent_id UUID REFERENCES agents(id) ON DELETE CASCADE,
    session_id TEXT, -- For guest sessions
    user_id UUID, -- For authenticated end-users
    is_escalated BOOLEAN DEFAULT false,
    summary TEXT,
    status TEXT DEFAULT 'open',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 6. MESSAGES
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL, -- user, assistant, system
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 7. WORKFLOW_RUNS
CREATE TABLE IF NOT EXISTS workflow_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT,
    status TEXT DEFAULT 'pending',
    steps JSONB DEFAULT '[]', -- Log of agent steps
    duration_ms INTEGER,
    api_calls_used INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 8. DAILY_REPORTS
CREATE TABLE IF NOT EXISTS daily_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    report_date DATE NOT NULL,
    summary TEXT,
    metrics JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 9. API_KEYS (Public API Access)
CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT,
    key_hash TEXT NOT NULL,
    last_used TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 10. AUTOMATIC UPDATED_AT TRIGGER
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_tenants_updated_at BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_agents_updated_at BEFORE UPDATE ON agents FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_conversations_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- 11. PERSONAL_AGENTS (Dedicated AI Partner & Workflow Orchestrator)
CREATE TABLE IF NOT EXISTS personal_agents (
    id TEXT PRIMARY KEY,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Aria',
    persona JSONB DEFAULT '{}',
    running_summary TEXT,
    system_prompt TEXT,
    onboarding_completed BOOLEAN DEFAULT false,
    onboarding_answers JSONB DEFAULT '{}',
    preferred_model TEXT DEFAULT 'gpt-4o',
    connected_integrations JSONB DEFAULT '[]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT unique_tenant_personal_agent UNIQUE (tenant_id)
);

-- 12. PERSONAL_AGENT_MESSAGES
CREATE TABLE IF NOT EXISTS personal_agent_messages (
    id TEXT PRIMARY KEY,
    personal_agent_id TEXT REFERENCES personal_agents(id) ON DELETE CASCADE,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    delegated_task_id TEXT,
    delegated_agent_role TEXT,
    delegation_result JSONB,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 13. PERSONAL_AGENT_MEMORIES (Inspectable & Correctable Memory Items)
CREATE TABLE IF NOT EXISTS personal_agent_memories (
    id TEXT PRIMARY KEY,
    personal_agent_id TEXT REFERENCES personal_agents(id) ON DELETE CASCADE,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    category TEXT DEFAULT 'fact',
    importance INTEGER DEFAULT 5,
    is_user_corrected BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 14. ROW-LEVEL SECURITY (RLS) MANDATORY TENANT ISOLATION POLICIES
ALTER TABLE personal_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_agent_memories ENABLE ROW LEVEL SECURITY;

CREATE POLICY personal_agents_tenant_isolation ON personal_agents
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY personal_agent_messages_tenant_isolation ON personal_agent_messages
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY personal_agent_memories_tenant_isolation ON personal_agent_memories
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));

