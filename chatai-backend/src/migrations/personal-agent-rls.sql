-- CHATBOLT PERSONAL AGENT ROW-LEVEL SECURITY & TENANT ISOLATION MIGRATION

-- 1. Create personal_agents table with strict tenant foreign key constraint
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

-- 2. Create personal_agent_messages table with mandatory tenant_id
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

-- 3. Create personal_agent_memories table with mandatory tenant_id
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

-- 4. Enable Row Level Security (RLS) on all personal agent tables
ALTER TABLE personal_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_agent_memories ENABLE ROW LEVEL SECURITY;

-- 5. Mandatory RLS Tenant Isolation Policies
DROP POLICY IF EXISTS personal_agents_tenant_isolation ON personal_agents;
CREATE POLICY personal_agents_tenant_isolation ON personal_agents
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS personal_agent_messages_tenant_isolation ON personal_agent_messages;
CREATE POLICY personal_agent_messages_tenant_isolation ON personal_agent_messages
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));

DROP POLICY IF EXISTS personal_agent_memories_tenant_isolation ON personal_agent_memories;
CREATE POLICY personal_agent_memories_tenant_isolation ON personal_agent_memories
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid OR tenant_id::text = current_setting('app.current_tenant_id', true));
