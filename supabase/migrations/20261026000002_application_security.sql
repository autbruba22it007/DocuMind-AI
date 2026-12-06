BEGIN;

-- ==============================================================================
-- DocuMind AI — Application Security Hardening Migration
-- Migration: 20261026000002a_application_security.sql
-- Description: Hardens helper functions, adds atomic org creation, prevents
--              cross-tenant association via composite FKs, locks down application
--              RLS policies, and protects the last organization owner with row-locking.
-- Scope:       Application database objects ONLY (public schema).
--              Completely separated from Supabase Storage tables/policies.
-- Rerun Safety: Safe to rerun on top of 20261026000001 assuming existing data
--               satisfies multi-tenant referential integrity (no cross-tenant links).
-- ==============================================================================

-- ==============================================================================
-- 1. HARDEN SECURITY DEFINER HELPER FUNCTIONS
-- Explicitly lock search_path to pg_catalog, public, auth to eliminate search path shadowing attacks.
-- ==============================================================================

create or replace function public.is_org_member(org_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.is_org_admin(org_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

create or replace function public.is_org_editor(org_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
      and role in ('owner', 'admin', 'analyst')
  );
$$;

create or replace function public.is_org_owner(org_id uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, auth
stable
as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id
      and user_id = auth.uid()
      and role = 'owner'
  );
$$;

-- Revoke default public execution privileges on security definer helper functions
revoke execute on function public.is_org_member(uuid) from public;
revoke execute on function public.is_org_admin(uuid) from public;
revoke execute on function public.is_org_editor(uuid) from public;
revoke execute on function public.is_org_owner(uuid) from public;

-- Grant execution to roles evaluated during RLS policy checks
grant execute on function public.is_org_member(uuid) to anon, authenticated;
grant execute on function public.is_org_admin(uuid) to anon, authenticated;
grant execute on function public.is_org_editor(uuid) to anon, authenticated;
grant execute on function public.is_org_owner(uuid) to anon, authenticated;

-- ==============================================================================
-- 2. SECURE TRANSACTIONAL ORGANIZATION CREATION FUNCTION
-- ==============================================================================
create or replace function public.create_organization_with_owner(
  org_name text,
  org_slug text,
  org_tier text default 'enterprise'
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  new_org_id uuid;
  caller_id uuid;
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception 'Authentication required to create an organization'
      using errcode = '42501';
  end if;

  if org_name is null or char_length(trim(org_name)) < 2 or char_length(org_name) > 100 then
    raise exception 'Organization name must be between 2 and 100 characters'
      using errcode = '23514';
  end if;

  if org_slug is null or not (org_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$') or char_length(org_slug) < 2 or char_length(org_slug) > 50 then
    raise exception 'Organization slug must contain only lowercase letters, numbers, and single hyphens'
      using errcode = '23514';
  end if;

  if exists (select 1 from public.organizations where slug = org_slug) then
    raise exception 'Organization slug already exists'
      using errcode = '23505';
  end if;

  insert into public.organizations (name, slug, tier)
  values (trim(org_name), org_slug, coalesce(org_tier, 'enterprise'))
  returning id into new_org_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (new_org_id, caller_id, 'owner');

  insert into public.audit_events (
    organization_id,
    user_id,
    actor_name,
    actor_role,
    event_type,
    action,
    target,
    metadata
  ) values (
    new_org_id,
    caller_id,
    'System',
    'owner',
    'system',
    'organization_created',
    new_org_id::text,
    jsonb_build_object('name', org_name, 'slug', org_slug, 'tier', org_tier)
  );

  return new_org_id;
end;
$$;

revoke execute on function public.create_organization_with_owner(text, text, text) from public;
grant execute on function public.create_organization_with_owner(text, text, text) to authenticated;

-- 2.2 CONTROLLED TRUSTED AUDIT LOGGING PROCEDURE (OPTION 2A)
-- Enforces that all client-initiated activity logging occurs through this verified procedure.
-- Automatically derives user_id from auth.uid() and actor_role from public.organization_members.
-- Derives actor_name from auth.jwt()->>'email' or auth.users (treated strictly as an account
-- identifier, NOT a verified display name; raw_user_meta_data is unverified and completely ignored).
--
-- SECURITY NOTE ON AUDIT INTEGRITY:
-- p_action, p_target, and p_metadata represent client-submitted activity descriptions.
-- They provide accountability and context for client-observed actions, but do NOT constitute
-- cryptographic proof of authoritative state changes. Authoritative system and security events
-- (e.g. organization creation, role grants) are recorded exclusively by server-side SECURITY
-- DEFINER functions or internal triggers (which write event_type = 'system').
-- Direct client requests with event_type = 'system' are explicitly rejected.
create or replace function public.log_audit_event(
  p_org_id uuid,
  p_event_type public.audit_event_type,
  p_action text,
  p_target text,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid;
  caller_role text;
  caller_name text;
  new_event_id uuid;
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception 'Authentication required to log an audit event'
      using errcode = '42501';
  end if;

  -- 1. Verify organization membership and derive verified member role
  select role::text into caller_role
  from public.organization_members
  where organization_id = p_org_id
    and user_id = caller_id;

  if caller_role is null then
    raise exception 'Access denied: caller is not a member of the specified organization'
      using errcode = '42501';
  end if;

  -- 2. Reject client-generated 'system' events (reserved for database factories & triggers)
  if p_event_type = 'system' then
    raise exception 'Permission denied: client callers cannot generate system-level audit events'
      using errcode = '42501';
  end if;

  -- 3. Derive authoritative actor identifier from verified email / JWT claims
  -- (raw_user_meta_data is unverified client input; auth email/claims are verified account identifiers)
  select coalesce(
    nullif(trim(auth.jwt()->>'email'), ''),
    (select email from auth.users where id = caller_id),
    caller_id::text
  ) into caller_name;

  -- 4. Validate action, target, and metadata inputs (client-submitted activity descriptions)
  if p_action is null or char_length(trim(p_action)) = 0 or char_length(p_action) > 100 then
    raise exception 'Audit action must be between 1 and 100 characters'
      using errcode = '23514';
  end if;

  if p_target is null or char_length(trim(p_target)) = 0 or char_length(p_target) > 255 then
    raise exception 'Audit target must be between 1 and 255 characters'
      using errcode = '23514';
  end if;

  if p_metadata is not null and jsonb_typeof(p_metadata) is distinct from 'object' then
    raise exception 'Audit metadata must be a valid JSON object'
      using errcode = '23514';
  end if;

  -- 5. Insert trusted audit record
  insert into public.audit_events (
    organization_id,
    user_id,
    actor_name,
    actor_role,
    event_type,
    action,
    target,
    metadata
  ) values (
    p_org_id,
    caller_id,
    caller_name,
    caller_role,
    p_event_type,
    trim(p_action),
    trim(p_target),
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into new_event_id;

  return new_event_id;
end;
$$;

revoke execute on function public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb) from public;
grant execute on function public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb) to authenticated;

-- ==============================================================================
-- 3. LIFECYCLE & MUTATION PROTECTION TRIGGERS
-- ==============================================================================

-- 3.1 Tenant mutation prevention trigger
create or replace function public.prevent_tenant_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'Cross-tenant migration forbidden: organization_id is immutable'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists tr_documents_prevent_tenant_mutation on public.documents;
create trigger tr_documents_prevent_tenant_mutation
  before update on public.documents
  for each row execute function public.prevent_tenant_mutation();

drop trigger if exists tr_collections_prevent_tenant_mutation on public.collections;
create trigger tr_collections_prevent_tenant_mutation
  before update on public.collections
  for each row execute function public.prevent_tenant_mutation();

drop trigger if exists tr_processing_jobs_prevent_tenant_mutation on public.processing_jobs;
create trigger tr_processing_jobs_prevent_tenant_mutation
  before update on public.processing_jobs
  for each row execute function public.prevent_tenant_mutation();

drop trigger if exists tr_org_members_prevent_tenant_mutation on public.organization_members;
drop trigger if exists tr_org_members_prevent_identity_mutation on public.organization_members;

-- 3.2 Member identity & tenant mutation prevention trigger for organization_members
-- Enforces that neither organization_id nor user_id can be modified on an existing membership.
-- Adding a member must use INSERT; removing a member must use DELETE.
create or replace function public.prevent_member_identity_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'Cross-tenant migration forbidden: organization_id is immutable'
      using errcode = '55000';
  end if;

  if new.user_id is distinct from old.user_id then
    raise exception 'Membership user_id is immutable: adding or replacing members must use INSERT/DELETE'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

create trigger tr_org_members_prevent_identity_mutation
  before update on public.organization_members
  for each row execute function public.prevent_member_identity_mutation();

-- 3.2 Last owner protection trigger (with concurrency locking)
-- Acquires an exclusive row lock on the organization record (SELECT ... FOR UPDATE)
-- before checking remaining owner count to eliminate race conditions between concurrent
-- demotions or deletions of multiple owners.
-- In PostgreSQL READ COMMITTED mode, any concurrent transaction attempting to delete/demote
-- an owner in the same organization blocks on the parent lock until this transaction commits.
-- When the second transaction unblocks, its remaining-owner query executes with a fresh
-- snapshot taken AFTER this transaction committed, guaranteeing accurate owner counts.
create or replace function public.protect_last_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  remaining_owners integer;
begin
  if (tg_op = 'DELETE' and old.role = 'owner') or
     (tg_op = 'UPDATE' and old.role = 'owner' and new.role <> 'owner') then
    -- 1. Exclusively lock the parent organization row to serialize concurrent owner changes
    perform 1
    from public.organizations
    where id = old.organization_id
    for update;

    -- If the parent organization was deleted in the current transaction (e.g. via cascade),
    -- allow member deletion without raising a last-owner error
    if not found then
      if tg_op = 'DELETE' then
        return old;
      else
        return new;
      end if;
    end if;

    -- 2. Count remaining owners after acquiring the row lock.
    -- Under READ COMMITTED, this statement acquires a fresh snapshot after unblocking.
    select count(*) into remaining_owners
    from public.organization_members
    where organization_id = old.organization_id
      and role = 'owner'
      and id <> old.id;

    -- 3. Abort if this was the last remaining owner
    if remaining_owners = 0 then
      raise exception 'Cannot remove or demote the last remaining owner of an organization'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  else
    return new;
  end if;
end;
$$;

drop trigger if exists tr_protect_last_owner on public.organization_members;
create trigger tr_protect_last_owner
  before update or delete on public.organization_members
  for each row execute function public.protect_last_owner();

-- 3.4 Document uploader mutation prevention trigger
-- Enforces that documents.uploaded_by is immutable against client mutations.
-- Prevents organization editors from reassigning uploaded_by to themselves
-- to qualify for uploader-based document deletion.
-- Permits legitimate ON DELETE SET NULL referential cascade when referenced user is deleted.
create or replace function public.prevent_document_uploader_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if new.uploaded_by is distinct from old.uploaded_by then
    -- Permit legitimate ON DELETE SET NULL referential action when referenced auth user is deleted
    if new.uploaded_by is null
       and old.uploaded_by is not null
       and not exists (
         select 1 from auth.users where id = old.uploaded_by
       ) then
      return new;
    end if;

    raise exception 'Document uploaded_by is immutable: reassigning document ownership is forbidden'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

drop trigger if exists tr_documents_prevent_uploader_mutation on public.documents;
create trigger tr_documents_prevent_uploader_mutation
  before update on public.documents
  for each row execute function public.prevent_document_uploader_mutation();

-- 3.5 Collection creator mutation prevention trigger
-- Enforces that collections.created_by is immutable against client mutations.
-- Prevents organization editors from reassigning created_by to themselves
-- to qualify for creator-based collection deletion.
-- Permits legitimate ON DELETE SET NULL referential cascade when referenced user is deleted.
create or replace function public.prevent_collection_creator_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if new.created_by is distinct from old.created_by then
    -- Permit legitimate ON DELETE SET NULL referential action when referenced auth user is deleted
    if new.created_by is null
       and old.created_by is not null
       and not exists (
         select 1 from auth.users where id = old.created_by
       ) then
      return new;
    end if;

    raise exception 'Collection created_by is immutable: reassigning collection ownership is forbidden'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

drop trigger if exists tr_collections_prevent_creator_mutation on public.collections;
create trigger tr_collections_prevent_creator_mutation
  before update on public.collections
  for each row execute function public.prevent_collection_creator_mutation();

-- Revoke direct execution of trigger functions from public
revoke execute on function public.prevent_tenant_mutation() from public;
revoke execute on function public.prevent_member_identity_mutation() from public;
revoke execute on function public.protect_last_owner() from public;
revoke execute on function public.prevent_document_uploader_mutation() from public;
revoke execute on function public.prevent_collection_creator_mutation() from public;

-- ==============================================================================
-- 4. COMPOSITE FOREIGN KEYS FOR STRICT TENANT ISOLATION
-- ==============================================================================

-- 4.1 Drop existing composite and legacy foreign keys from collection_documents
alter table public.collection_documents
  drop constraint if exists fk_collection_docs_collection;
alter table public.collection_documents
  drop constraint if exists fk_collection_docs_document;
alter table public.collection_documents
  drop constraint if exists collection_documents_collection_id_fkey;
alter table public.collection_documents
  drop constraint if exists collection_documents_document_id_fkey;

-- 4.2 Drop existing composite and legacy foreign keys from processing_jobs
alter table public.processing_jobs
  drop constraint if exists fk_processing_jobs_document;
alter table public.processing_jobs
  drop constraint if exists processing_jobs_document_id_fkey;

-- 4.3 Drop and recreate parent unique constraints
alter table public.collections
  drop constraint if exists uq_collections_id_org;
alter table public.collections
  add constraint uq_collections_id_org unique (id, organization_id);

alter table public.documents
  drop constraint if exists uq_documents_id_org;
alter table public.documents
  add constraint uq_documents_id_org unique (id, organization_id);

-- 4.4 Recreate composite foreign keys with ON DELETE CASCADE
alter table public.collection_documents
  add constraint fk_collection_docs_collection
  foreign key (collection_id, organization_id)
  references public.collections(id, organization_id)
  on delete cascade;

alter table public.collection_documents
  add constraint fk_collection_docs_document
  foreign key (document_id, organization_id)
  references public.documents(id, organization_id)
  on delete cascade;

alter table public.processing_jobs
  add constraint fk_processing_jobs_document
  foreign key (document_id, organization_id)
  references public.documents(id, organization_id)
  on delete cascade;

-- ==============================================================================
-- 5. HARDENED ROW LEVEL SECURITY POLICIES (APPLICATION TABLES ONLY)
-- ==============================================================================

drop policy if exists "Organization admins can invite or manage members" on public.organization_members;
drop policy if exists "Organization admins can update member roles" on public.organization_members;
drop policy if exists "Organization admins can remove members" on public.organization_members;
drop policy if exists "Admins can add analysts or viewers; Owners can add any role" on public.organization_members;
drop policy if exists "Admins can manage non-owner roles; Owners can manage all roles" on public.organization_members;
drop policy if exists "Admins can delete non-owners; Owners can delete any member" on public.organization_members;

drop policy if exists "Members can create collections in their organization" on public.collections;
drop policy if exists "Admins or creators can update collections" on public.collections;
drop policy if exists "Admins or creators can delete collections" on public.collections;
drop policy if exists "Editors and admins can create collections" on public.collections;
drop policy if exists "Editors can update own collections; Admins can update any collection" on public.collections;
drop policy if exists "Admins can delete any collection; Creators can delete own collection" on public.collections;

drop policy if exists "Members can insert documents in their organization" on public.documents;
drop policy if exists "Members can update documents in their organization" on public.documents;
drop policy if exists "Admins or document uploaders can delete documents" on public.documents;
drop policy if exists "Editors and admins can insert documents" on public.documents;
drop policy if exists "Editors and admins can update documents" on public.documents;

drop policy if exists "Members can link documents to collections" on public.collection_documents;
drop policy if exists "Members can unlink documents from collections" on public.collection_documents;
drop policy if exists "Editors and admins can link documents to collections" on public.collection_documents;
drop policy if exists "Editors and admins can unlink documents from collections" on public.collection_documents;

drop policy if exists "Members can submit processing jobs in their organization" on public.processing_jobs;
drop policy if exists "Editors and admins can submit processing jobs" on public.processing_jobs;
drop policy if exists "Admins and pipeline service can update processing jobs" on public.processing_jobs;

drop policy if exists "Authenticated users or server functions can append audit events" on public.audit_events;
drop policy if exists "Authenticated members can append audit events with verified user identity" on public.audit_events;

-- ------------------------------------------------------------------------------
-- 5.1 ORGANIZATION_MEMBERS POLICIES
-- ------------------------------------------------------------------------------
create policy "Admins can add analysts or viewers; Owners can add any role"
  on public.organization_members
  for insert
  with check (
    public.is_org_owner(organization_id)
    or (public.is_org_admin(organization_id) and role in ('analyst', 'viewer'))
  );

create policy "Admins can manage non-owner roles; Owners can manage all roles"
  on public.organization_members
  for update
  using (
    public.is_org_owner(organization_id)
    or (public.is_org_admin(organization_id) and role <> 'owner')
  )
  with check (
    public.is_org_owner(organization_id)
    or (public.is_org_admin(organization_id) and role in ('analyst', 'viewer'))
  );

create policy "Admins can delete non-owners; Owners can delete any member"
  on public.organization_members
  for delete
  using (
    public.is_org_owner(organization_id)
    or (public.is_org_admin(organization_id) and role <> 'owner')
  );

-- ------------------------------------------------------------------------------
-- 5.2 COLLECTIONS POLICIES
-- ------------------------------------------------------------------------------
create policy "Editors and admins can create collections"
  on public.collections
  for insert
  with check (
    public.is_org_editor(organization_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "Editors can update own collections; Admins can update any collection"
  on public.collections
  for update
  using (
    public.is_org_admin(organization_id)
    or (created_by = auth.uid() and public.is_org_editor(organization_id))
  )
  with check (public.is_org_editor(organization_id));

create policy "Admins can delete any collection; Creators can delete own collection"
  on public.collections
  for delete
  using (
    public.is_org_admin(organization_id)
    or (created_by = auth.uid() and public.is_org_editor(organization_id))
  );

-- ------------------------------------------------------------------------------
-- 5.3 DOCUMENTS POLICIES
-- ------------------------------------------------------------------------------
create policy "Editors and admins can insert documents"
  on public.documents
  for insert
  with check (
    public.is_org_editor(organization_id)
    and (uploaded_by is null or uploaded_by = auth.uid())
  );

create policy "Editors and admins can update documents"
  on public.documents
  for update
  using (public.is_org_editor(organization_id))
  with check (public.is_org_editor(organization_id));

create policy "Admins or document uploaders can delete documents"
  on public.documents
  for delete
  using (
    public.is_org_admin(organization_id)
    or (uploaded_by = auth.uid() and public.is_org_editor(organization_id))
  );

-- ------------------------------------------------------------------------------
-- 5.4 COLLECTION_DOCUMENTS POLICIES
-- ------------------------------------------------------------------------------
create policy "Editors and admins can link documents to collections"
  on public.collection_documents
  for insert
  with check (public.is_org_editor(organization_id));

create policy "Editors and admins can unlink documents from collections"
  on public.collection_documents
  for delete
  using (public.is_org_editor(organization_id));

-- ------------------------------------------------------------------------------
-- 5.5 PROCESSING_JOBS POLICIES
-- ------------------------------------------------------------------------------
create policy "Editors and admins can submit processing jobs"
  on public.processing_jobs
  for insert
  with check (public.is_org_editor(organization_id));

create policy "Admins and pipeline service can update processing jobs"
  on public.processing_jobs
  for update
  using (public.is_org_admin(organization_id))
  with check (public.is_org_admin(organization_id));

-- ------------------------------------------------------------------------------
-- 5.6 AUDIT_EVENTS: STRICT ZERO DIRECT CLIENT INSERT (OPTION 2A)
-- Direct client INSERT, UPDATE, and DELETE are strictly disallowed.
-- With RLS enabled and zero client mutation policies defined, direct client DML is denied by default.
-- Defense-in-depth: table-level INSERT, UPDATE, and DELETE are explicitly revoked from client roles.
-- Client-initiated activity logging is routed through public.log_audit_event().
-- Authoritative system events are inserted atomically by trusted SECURITY DEFINER procedures
-- (e.g. create_organization_with_owner).
-- Authorized read access is preserved via Migration 1's "Members can view audit logs for their organization".
-- ------------------------------------------------------------------------------
drop policy if exists "Authenticated users or server functions can append audit events" on public.audit_events;
drop policy if exists "Authenticated members can append audit events with verified user identity" on public.audit_events;

-- Defense-in-depth: Revoke direct mutation table privileges from client roles
revoke insert, update, delete on table public.audit_events from anon, authenticated, public;

COMMIT;
