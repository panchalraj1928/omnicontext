-- ============================================================================
-- Enterprise Knowledge & Document Intelligence Platform
-- PostgreSQL Schema with pgvector & Strict Row Level Security (RLS)
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS vector;

-- ----------------------------------------------------------------------------
-- Application Role for Strict RLS Enforcement
-- (Superusers in PostgreSQL bypass RLS; app_user enforces strict RLS policies)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
        CREATE ROLE app_user WITH LOGIN PASSWORD 'app_password';
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO app_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO app_user;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO app_user;

-- ----------------------------------------------------------------------------
-- 1. Tenants Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(64) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    plan VARCHAR(50) NOT NULL DEFAULT 'enterprise', -- 'starter', 'pro', 'enterprise'
    rate_limit_rpm INTEGER NOT NULL DEFAULT 120,    -- sliding window rate limit per minute
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast tenant lookup by slug (subdomain or route parameter)
CREATE INDEX IF NOT EXISTS idx_tenants_slug ON tenants(slug);

-- ----------------------------------------------------------------------------
-- 2. Documents Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_size BIGINT NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    s3_key TEXT NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'QUEUED', -- 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'
    error_message TEXT,
    total_chunks INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Composite indexes for tenant-scoped querying and filtering
CREATE INDEX IF NOT EXISTS idx_documents_tenant_status ON documents(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_tenant_created ON documents(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_s3_key ON documents(s3_key);

-- ----------------------------------------------------------------------------
-- 3. Document Chunks Table (Vector Storage)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0,
    embedding vector(1536), -- Compatible with text-embedding-3-small & text-embedding-ada-002
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb, -- e.g., page_number, start_char, headings
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Multi-tenant lookup indexes
CREATE INDEX IF NOT EXISTS idx_document_chunks_tenant_doc ON document_chunks(tenant_id, document_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_tenant_id ON document_chunks(tenant_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_content_fts ON document_chunks USING gin (to_tsvector('english', content));

-- High-performance HNSW index for cosine similarity vector search
-- m = 16 (max links per node), ef_construction = 64 (search depth during index building)
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding_hnsw 
ON document_chunks 
USING hnsw (embedding vector_cosine_ops) 
WITH (m = 16, ef_construction = 64);

-- ----------------------------------------------------------------------------
-- 4. Application Users & Tenant Memberships (Authentication & Authorization)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL DEFAULT 'member', -- 'admin' | 'member'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email);
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user ON tenant_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_tenant ON tenant_memberships(tenant_id);

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) Configuration
-- ----------------------------------------------------------------------------
-- Enforce RLS on all tenant-isolated tables
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;

-- FORCE RLS guarantees that even superusers / table owners must adhere to RLS policies
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
ALTER TABLE document_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE app_users FORCE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;

-- Drop existing policies if re-running
DROP POLICY IF EXISTS tenant_isolation_policy ON tenants;
DROP POLICY IF EXISTS document_tenant_isolation_policy ON documents;
DROP POLICY IF EXISTS document_chunks_tenant_isolation_policy ON document_chunks;
DROP POLICY IF EXISTS app_users_admin_policy ON app_users;
DROP POLICY IF EXISTS tenant_membership_isolation_policy ON tenant_memberships;

-- Helper function to resolve tenant ID from session setting (supports UUID or slug)
CREATE OR REPLACE FUNCTION get_current_tenant_id()
RETURNS uuid STABLE AS $$
DECLARE
    tid_setting text;
    resolved_id uuid;
BEGIN
    tid_setting := NULLIF(current_setting('app.current_tenant_id', true), '');
    IF tid_setting IS NULL THEN
        RETURN NULL;
    END IF;
    BEGIN
        resolved_id := tid_setting::uuid;
        RETURN resolved_id;
    EXCEPTION WHEN invalid_text_representation THEN
        SELECT id INTO resolved_id FROM tenants WHERE slug = tid_setting LIMIT 1;
        RETURN resolved_id;
    END;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION get_current_tenant_id() TO app_user;

-- Policy for Tenants table:
-- Allows reading the tenant record matching current_setting('app.current_tenant_id')
-- Or bypass if app.bypass_rls is explicitly set to 'on' (admin tasks/migrations)
CREATE POLICY tenant_isolation_policy ON tenants
    FOR ALL
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR id = get_current_tenant_id()
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR id = get_current_tenant_id()
    );

-- Policy for Documents table:
-- Strict tenant boundary for all SELECT, INSERT, UPDATE, DELETE operations
CREATE POLICY document_tenant_isolation_policy ON documents
    FOR ALL
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    );

-- Policy for Document Chunks table:
-- Vector searches and chunks operations are strictly isolated by tenant_id
CREATE POLICY document_chunks_tenant_isolation_policy ON document_chunks
    FOR ALL
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    );

-- Policy for app_users: only accessible during explicit authentication/admin context
CREATE POLICY app_users_admin_policy ON app_users
    FOR ALL
    USING (COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on')
    WITH CHECK (COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on');

-- Policy for tenant_memberships: isolated by tenant_id or auth admin context
CREATE POLICY tenant_membership_isolation_policy ON tenant_memberships
    FOR ALL
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
        OR tenant_id = get_current_tenant_id()
    );

-- ----------------------------------------------------------------------------
-- 5. Stored Procedures & RAG Similarity Matching Function
-- ----------------------------------------------------------------------------
-- Vector similarity matching function that runs strictly under the active RLS context
CREATE OR REPLACE FUNCTION match_document_chunks(
    query_embedding vector(1536),
    match_threshold float DEFAULT 0.5,
    match_count int DEFAULT 5,
    filter_document_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    document_id uuid,
    chunk_index int,
    content text,
    metadata jsonb,
    similarity float
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT
        dc.id,
        dc.document_id,
        dc.chunk_index,
        dc.content,
        dc.metadata,
        (1 - (dc.embedding <=> query_embedding))::float AS similarity
    FROM document_chunks dc
    WHERE (filter_document_id IS NULL OR dc.document_id = filter_document_id)
      AND (1 - (dc.embedding <=> query_embedding)) >= match_threshold
    ORDER BY dc.embedding <=> query_embedding ASC
    LIMIT match_count;
END;
$$;

-- Trigger to auto-update updated_at timestamp
CREATE OR REPLACE FUNCTION trigger_set_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_tenants_timestamp ON tenants;
CREATE TRIGGER set_tenants_timestamp
BEFORE UPDATE ON tenants
FOR EACH ROW
EXECUTE FUNCTION trigger_set_timestamp();

DROP TRIGGER IF EXISTS set_documents_timestamp ON documents;
CREATE TRIGGER set_documents_timestamp
BEFORE UPDATE ON documents
FOR EACH ROW
EXECUTE FUNCTION trigger_set_timestamp();

-- ----------------------------------------------------------------------------
-- 6. Seed Enterprise Tenants (Bypassing RLS for initialization)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    -- Enable bypass for initial seed data
    PERFORM set_config('app.bypass_rls', 'on', true);

    INSERT INTO tenants (id, slug, name, plan, rate_limit_rpm)
    VALUES 
        ('00000000-0000-0000-0000-000000000001', 'acme-corp', 'Acme Global Logistics', 'enterprise', 240),
        ('00000000-0000-0000-0000-000000000002', 'globex', 'Globex Healthcare Systems', 'enterprise', 180),
        ('00000000-0000-0000-0000-000000000003', 'soylent-corp', 'Soylent Financial Advisory', 'pro', 120)
    ON CONFLICT (slug) DO UPDATE
    SET 
        name = EXCLUDED.name,
        plan = EXCLUDED.plan,
        rate_limit_rpm = EXCLUDED.rate_limit_rpm,
        updated_at = NOW();

    -- Reset bypass
    PERFORM set_config('app.bypass_rls', 'off', true);
END $$;
