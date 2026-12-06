BEGIN;

-- Complete Migration 1 SQL goes here
-- ==============================================================================
-- DocuMind AI — Initial Multi-Tenant Schema & Row Level Security
-- Migration: 20261026000001_initial_multi_tenant_schema.sql
-- Description: Core tables, foreign keys, timestamps, indexes, and RLS policies
-- ==============================================================================

-- 1. EXTENSIONS
create extension if not exists "uuid-ossp";
create extension if not exists "pgcrypto";

-- 2. ENUM TYPES
create type public.organization_role as enum ('owner', 'admin', 'analyst', 'viewer');
create type public.document_file_type as enum ('PDF', 'DOCX', 'XLSX', 'SCAN', 'IMAGE');
create type public.document_processing_status as enum ('uploading', 'processing', 'processed', 'review_required', 'failed');
create type public.job_type as enum ('ocr', 'schema_extraction', 'embedding', 'redline_compare');
create type public.job_status as enum ('pending', 'running', 'completed', 'failed', 'cancelled');
create type public.audit_event_type as enum ('upload', 'extraction', 'review', 'workflow', 'system');

-- 3. UPDATED_AT TRIGGER FUNCTION
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 4. TABLE: ORGANIZATIONS
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) >= 2),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  tier text not null default 'enterprise',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger tr_organizations_updated_at
  before update on public.organizations
  for each row execute function public.handle_updated_at();

-- 5. TABLE: ORGANIZATION_MEMBERS
create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.organization_role not null default 'analyst',
  created_at timestamptz not null default now(),
  constraint uq_org_member unique (organization_id, user_id)
);

-- 6. SECURITY DEFINER HELPER FUNCTIONS
-- Checks if currently authenticated user is a verified member of the specified organization
create or replace function public.is_org_member(org_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
  );
$$;

-- Checks if currently authenticated user is an owner or admin of the specified organization
create or replace function public.is_org_admin(org_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

-- 7. TABLE: COLLECTIONS
create table public.collections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) >= 1),
  description text,
  color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  is_default boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger tr_collections_updated_at
  before update on public.collections
  for each row execute function public.handle_updated_at();

-- 8. TABLE: DOCUMENTS
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) >= 1),
  storage_path text,
  file_type public.document_file_type not null default 'PDF',
  file_size_bytes bigint not null check (file_size_bytes > 0),
  pages integer not null default 1 check (pages >= 1),
  status public.document_processing_status not null default 'processing',
  confidence_score numeric(5, 2) check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 100)),
  extracted_entities_count integer not null default 0 check (extracted_entities_count >= 0),
  extracted_metadata jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger tr_documents_updated_at
  before update on public.documents
  for each row execute function public.handle_updated_at();

-- 9. TABLE: COLLECTION_DOCUMENTS (M:N relationship)
create table public.collection_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  collection_id uuid not null references public.collections(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint uq_collection_document unique (collection_id, document_id)
);

-- 10. TABLE: PROCESSING_JOBS
create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  job_type public.job_type not null,
  status public.job_status not null default 'pending',
  progress integer not null default 0 check (progress >= 0 and progress <= 100),
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

-- 11. TABLE: AUDIT_EVENTS
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  actor_avatar text,
  actor_role text,
  event_type public.audit_event_type not null,
  action text not null,
  target text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ==============================================================================
-- 12. PERFORMANCE INDEXES
-- ==============================================================================
create index idx_organizations_slug on public.organizations (slug);

create index idx_org_members_user on public.organization_members (user_id);
-- Note: (organization_id, user_id) is already indexed by uq_org_member unique constraint

create index idx_collections_org on public.collections (organization_id);

create index idx_documents_org on public.documents (organization_id);
create index idx_documents_org_status on public.documents (organization_id, status);
create index idx_documents_org_created on public.documents (organization_id, created_at desc);

create index idx_collection_docs_col on public.collection_documents (collection_id);
create index idx_collection_docs_doc on public.collection_documents (document_id);
create index idx_collection_docs_org on public.collection_documents (organization_id);

create index idx_jobs_org_status on public.processing_jobs (organization_id, status);
create index idx_jobs_doc on public.processing_jobs (document_id);

create index idx_audit_events_org_created on public.audit_events (organization_id, created_at desc);

-- ==============================================================================
-- 13. ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

-- Enable RLS across all tables
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.collections enable row level security;
alter table public.documents enable row level security;
alter table public.collection_documents enable row level security;
alter table public.processing_jobs enable row level security;
alter table public.audit_events enable row level security;

-- ORGANIZATIONS POLICIES
create policy "Users can view organizations where they hold active membership"
  on public.organizations
  for select
  using (public.is_org_member(id));

create policy "Organization owners/admins can update organization settings"
  on public.organizations
  for update
  using (public.is_org_admin(id))
  with check (public.is_org_admin(id));

-- ORGANIZATION_MEMBERS POLICIES
create policy "Users can view members in their organizations"
  on public.organization_members
  for select
  using (public.is_org_member(organization_id));

create policy "Organization admins can invite or manage members"
  on public.organization_members
  for insert
  with check (public.is_org_admin(organization_id));

create policy "Organization admins can update member roles"
  on public.organization_members
  for update
  using (public.is_org_admin(organization_id))
  with check (public.is_org_admin(organization_id));

create policy "Organization admins can remove members"
  on public.organization_members
  for delete
  using (public.is_org_admin(organization_id));

-- COLLECTIONS POLICIES
create policy "Members can view collections in their organization"
  on public.collections
  for select
  using (public.is_org_member(organization_id));

create policy "Members can create collections in their organization"
  on public.collections
  for insert
  with check (public.is_org_member(organization_id));

create policy "Admins or creators can update collections"
  on public.collections
  for update
  using (public.is_org_admin(organization_id) or (created_by = auth.uid() and public.is_org_member(organization_id)))
  with check (public.is_org_member(organization_id));

create policy "Admins or creators can delete collections"
  on public.collections
  for delete
  using (public.is_org_admin(organization_id) or (created_by = auth.uid() and public.is_org_member(organization_id)));

-- DOCUMENTS POLICIES
create policy "Members can view documents in their organization"
  on public.documents
  for select
  using (public.is_org_member(organization_id));

create policy "Members can insert documents in their organization"
  on public.documents
  for insert
  with check (public.is_org_member(organization_id));

create policy "Members can update documents in their organization"
  on public.documents
  for update
  using (public.is_org_member(organization_id))
  with check (public.is_org_member(organization_id));

create policy "Admins or document uploaders can delete documents"
  on public.documents
  for delete
  using (public.is_org_admin(organization_id) or (uploaded_by = auth.uid() and public.is_org_member(organization_id)));

-- COLLECTION_DOCUMENTS POLICIES
create policy "Members can view document collection mappings"
  on public.collection_documents
  for select
  using (public.is_org_member(organization_id));

create policy "Members can link documents to collections"
  on public.collection_documents
  for insert
  with check (public.is_org_member(organization_id));

create policy "Members can unlink documents from collections"
  on public.collection_documents
  for delete
  using (public.is_org_member(organization_id));

-- PROCESSING_JOBS POLICIES
create policy "Members can view processing jobs in their organization"
  on public.processing_jobs
  for select
  using (public.is_org_member(organization_id));

create policy "Members can submit processing jobs in their organization"
  on public.processing_jobs
  for insert
  with check (public.is_org_member(organization_id));

-- AUDIT_EVENTS POLICIES
create policy "Members can view audit logs for their organization"
  on public.audit_events
  for select
  using (public.is_org_member(organization_id));

create policy "Authenticated users or server functions can append audit events"
  on public.audit_events
  for insert
  with check (public.is_org_member(organization_id));

-- Audit events are immutable: no update or delete policies created.
COMMIT;