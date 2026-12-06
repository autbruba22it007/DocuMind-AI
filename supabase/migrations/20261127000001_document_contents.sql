BEGIN;

-- ==============================================================================
-- DocuMind AI — Extracted Document Contents Foundation
-- Migration: 20261127000001_document_contents.sql
-- Description: Creates dedicated public.document_contents table for 1:1 storage
--              of extracted document text, separates extraction_status from
--              extraction_method, enforces composite tenant FK integrity against
--              existing uq_documents_id_org, and provides RLS-enforced
--              SECURITY INVOKER RPCs for atomic lease claiming and
--              lease-fenced completion/failure updates.
-- Pre-req:     20261026000001, 20261026000002a (defines uq_documents_id_org)
-- ==============================================================================

-- 1. TABLE: DOCUMENT_CONTENTS (1:1 with public.documents)
create table if not exists public.document_contents (
  document_id uuid primary key,
  organization_id uuid not null,
  extracted_text text not null default '',
  extraction_status text not null default 'in_progress'
    check (extraction_status in ('in_progress', 'completed', 'failed')),
  extraction_method text
    check (
      extraction_method is null
      or extraction_method in ('pdf_native', 'docx_xml', 'xlsx_sheet', 'gemini_ocr', 'tiff_ocr')
    ),
  character_count integer not null default 0 check (character_count >= 0),
  error_message text,
  processing_token uuid,
  lease_expires_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Reuses uq_documents_id_org (id, organization_id) created in 20261026000002a
  constraint fk_document_contents_doc_org
    foreign key (document_id, organization_id)
    references public.documents(id, organization_id)
    on delete cascade,

  -- Completed extractions must record which extraction_method produced the text
  constraint chk_document_contents_method_when_completed
    check (extraction_status <> 'completed' or extraction_method is not null),

  -- In-progress extractions must hold both a processing_token and a lease_expires_at
  constraint chk_document_contents_lease_when_in_progress
    check (
      extraction_status <> 'in_progress'
      or (processing_token is not null and lease_expires_at is not null)
    )
);

-- 2. INDEXES
create index if not exists idx_document_contents_org
  on public.document_contents (organization_id);

create index if not exists idx_document_contents_org_status
  on public.document_contents (organization_id, extraction_status);

create index if not exists idx_document_contents_org_processed
  on public.document_contents (organization_id, processed_at desc);

-- 3. TRIGGERS (Reuse existing trigger helpers from 20261026000001 and 20261026000002a)
drop trigger if exists tr_document_contents_updated_at on public.document_contents;
create trigger tr_document_contents_updated_at
  before update on public.document_contents
  for each row execute function public.handle_updated_at();

drop trigger if exists tr_document_contents_prevent_tenant_mutation on public.document_contents;
create trigger tr_document_contents_prevent_tenant_mutation
  before update on public.document_contents
  for each row execute function public.prevent_tenant_mutation();

-- 4. ROW LEVEL SECURITY & LEAST-PRIVILEGE GRANTS
alter table public.document_contents enable row level security;

revoke all on table public.document_contents from anon, public;
grant select, insert, update, delete on table public.document_contents to authenticated;

drop policy if exists "Members can view document contents in their organization" on public.document_contents;
create policy "Members can view document contents in their organization"
  on public.document_contents
  for select
  using (public.is_org_member(organization_id));

drop policy if exists "Editors and admins can insert document contents" on public.document_contents;
create policy "Editors and admins can insert document contents"
  on public.document_contents
  for insert
  with check (public.is_org_editor(organization_id));

drop policy if exists "Editors and admins can update document contents" on public.document_contents;
create policy "Editors and admins can update document contents"
  on public.document_contents
  for update
  using (public.is_org_editor(organization_id))
  with check (public.is_org_editor(organization_id));

drop policy if exists "Admins or document uploaders can delete document contents" on public.document_contents;
create policy "Admins or document uploaders can delete document contents"
  on public.document_contents
  for delete
  using (
    public.is_org_admin(organization_id)
    or (
      public.is_org_editor(organization_id)
      and exists (
        select 1
        from public.documents d
        where d.id = document_contents.document_id
          and d.organization_id = document_contents.organization_id
          and d.uploaded_by = auth.uid()
      )
    )
  );

-- 5. ATOMIC LEASE-BASED EXTRACTION CLAIM RPC (SECURITY INVOKER)
-- Executes with caller's authenticated JWT and full RLS enforcement (no SECURITY DEFINER).
-- Atomically claims a document for extraction via INSERT ... ON CONFLICT DO UPDATE ... WHERE,
-- issuing a unique processing_token and lease_expires_at for fenced completion/failure updates.
create or replace function public.claim_document_extraction(
  p_document_id uuid,
  p_organization_id uuid,
  p_force boolean default false,
  p_lease_seconds integer default 180
)
returns table (
  claimed boolean,
  processing_token uuid,
  lease_expires_at timestamptz,
  current_status text
)
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_caller_id uuid;
  v_token uuid;
  v_existing_status text;
  v_force boolean;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required to claim document extraction'
      using errcode = '42501';
  end if;

  if not public.is_org_editor(p_organization_id) then
    raise exception 'Editor permissions required to extract documents in this organization'
      using errcode = '42501';
  end if;

  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception 'Lease duration must be between 30 and 900 seconds'
      using errcode = '22023';
  end if;

  v_force := coalesce(p_force, false);
  v_token := gen_random_uuid();

  return query
  with attempt as (
    insert into public.document_contents (
      document_id,
      organization_id,
      extraction_status,
      extraction_method,
      extracted_text,
      character_count,
      error_message,
      processing_token,
      lease_expires_at,
      processed_at
    )
    values (
      p_document_id,
      p_organization_id,
      'in_progress',
      null,
      '',
      0,
      null,
      v_token,
      clock_timestamp() + make_interval(secs => p_lease_seconds),
      null
    )
    on conflict (document_id) do update
    set
      extraction_status = 'in_progress',
      extraction_method = null,
      error_message = null,
      processing_token = v_token,
      lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds)
    where
      document_contents.organization_id = p_organization_id
      and (
        document_contents.extraction_status = 'failed'
        or (
          document_contents.extraction_status = 'in_progress'
          and document_contents.lease_expires_at <= clock_timestamp()
        )
        or (
          v_force
          and document_contents.extraction_status = 'completed'
        )
      )
    returning document_contents.processing_token, document_contents.lease_expires_at, document_contents.extraction_status
  )
  select
    true as claimed,
    a.processing_token,
    a.lease_expires_at,
    a.extraction_status as current_status
  from attempt a;

  if not found then
    select dc.extraction_status
      into v_existing_status
    from public.document_contents dc
    where dc.document_id = p_document_id
      and dc.organization_id = p_organization_id;

    return query
    select
      false as claimed,
      null::uuid as processing_token,
      null::timestamptz as lease_expires_at,
      v_existing_status as current_status;
  end if;
end;
$$;

revoke execute on function public.claim_document_extraction(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.claim_document_extraction(uuid, uuid, boolean, integer) to authenticated;

-- 6. LEASE-FENCED COMPLETION RPC (SECURITY INVOKER)
-- Commits extracted text ONLY if the caller still holds the active processing_token
-- AND lease_expires_at > clock_timestamp() (continuously advancing wall-clock time).
create or replace function public.complete_document_extraction(
  p_document_id uuid,
  p_organization_id uuid,
  p_processing_token uuid,
  p_extraction_method text,
  p_extracted_text text
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_caller_id uuid;
  v_text text;
  v_updated_id uuid;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required to complete document extraction'
      using errcode = '42501';
  end if;

  if not public.is_org_editor(p_organization_id) then
    raise exception 'Editor permissions required to update extracted document content'
      using errcode = '42501';
  end if;

  if p_processing_token is null then
    return false;
  end if;

  v_text := coalesce(p_extracted_text, '');

  update public.document_contents
  set
    extraction_status = 'completed',
    extraction_method = p_extraction_method,
    extracted_text = v_text,
    character_count = char_length(v_text),
    error_message = null,
    processing_token = null,
    lease_expires_at = null,
    processed_at = clock_timestamp()
  where document_id = p_document_id
    and organization_id = p_organization_id
    and processing_token = p_processing_token
    and extraction_status = 'in_progress'
    and lease_expires_at > clock_timestamp()
  returning document_id into v_updated_id;

  return v_updated_id is not null;
end;
$$;

revoke execute on function public.complete_document_extraction(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.complete_document_extraction(uuid, uuid, uuid, text, text) to authenticated;

-- 7. LEASE-FENCED FAILURE RPC (SECURITY INVOKER)
-- Marks extraction as failed ONLY if the caller still holds the active processing_token
-- AND lease_expires_at > clock_timestamp(). Preserves any prior extracted_text,
-- character_count, and processed_at from an earlier successful extraction.
create or replace function public.fail_document_extraction(
  p_document_id uuid,
  p_organization_id uuid,
  p_processing_token uuid,
  p_error_message text,
  p_extraction_method text default null
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_caller_id uuid;
  v_updated_id uuid;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required to update extraction failure state'
      using errcode = '42501';
  end if;

  if not public.is_org_editor(p_organization_id) then
    raise exception 'Editor permissions required to update extracted document content'
      using errcode = '42501';
  end if;

  if p_processing_token is null then
    return false;
  end if;

  update public.document_contents
  set
    extraction_status = 'failed',
    extraction_method = coalesce(p_extraction_method, extraction_method),
    error_message = coalesce(nullif(trim(p_error_message), ''), 'Document extraction failed'),
    processing_token = null,
    lease_expires_at = null
  where document_id = p_document_id
    and organization_id = p_organization_id
    and processing_token = p_processing_token
    and extraction_status = 'in_progress'
    and lease_expires_at > clock_timestamp()
  returning document_id into v_updated_id;

  return v_updated_id is not null;
end;
$$;

revoke execute on function public.fail_document_extraction(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.fail_document_extraction(uuid, uuid, uuid, text, text) to authenticated;

COMMIT;
