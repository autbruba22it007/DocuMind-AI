BEGIN;

-- ==============================================================================
-- DocuMind AI — Storage Security Hardening Migration
-- Migration: 20261026000002b_storage_security.sql
-- Description: Establishes strict path validation helper functions, multi-tenant
--              Storage bucket configuration, and row-level security (RLS) policies
--              on Supabase storage.objects.
-- Scope:       Supabase Storage schema and public storage helper functions ONLY.
-- Pre-req:     20261026000001 (Schema) and 20261026000002a (Application Security)
-- Note:        Does NOT execute ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY
--              because Supabase manages RLS on storage.objects and postgres lacks
--              table ownership (owned by supabase_storage_admin -> SQLSTATE 42501).
-- ==============================================================================

-- ==============================================================================
-- 1. STORAGE PATH VALIDATION & EXTRACTION HELPER FUNCTIONS
-- ==============================================================================

-- Strict validator for storage object path structure: {organization_id}/{document_id}/{filename}
create or replace function public.storage_is_valid_path(name text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
immutable
as $$
declare
  parts text[];
begin
  if name is null then
    return false;
  end if;

  parts := string_to_array(name, '/');

  -- Must contain exactly 3 segments: organization_id, document_id, filename
  if array_length(parts, 1) is distinct from 3 then
    return false;
  end if;

  -- Segment 1: Organization UUID (canonical 36-character hexadecimal format: 8-4-4-4-12)
  if not (parts[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') then
    return false;
  end if;

  -- Segment 2: Document UUID (canonical 36-character hexadecimal format: 8-4-4-4-12)
  if not (parts[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') then
    return false;
  end if;

  -- Segment 3: Filename (1 to 255 chars, no traversal sequences, no control chars or slashes)
  if parts[3] is null or char_length(parts[3]) = 0 or char_length(parts[3]) > 255 then
    return false;
  end if;

  if parts[3] = '.' or parts[3] ~ '\.\.' or parts[3] ~ '[\x00-\x1f\x7f\\/]' then
    return false;
  end if;

  return true;
exception
  when others then return false;
end;
$$;

-- Helper to extract organization UUID from storage object path (segment 1 of exactly 3)
create or replace function public.storage_extract_org_id(name text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
immutable
as $$
declare
  parts text[];
begin
  if name is null then return null; end if;
  parts := string_to_array(name, '/');
  if array_length(parts, 1) is distinct from 3 then
    return null;
  end if;
  if parts[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return parts[1]::uuid;
  end if;
  return null;
exception
  when others then return null;
end;
$$;

-- Helper to extract document UUID from storage object path (segment 2 of exactly 3)
create or replace function public.storage_extract_doc_id(name text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
immutable
as $$
declare
  parts text[];
begin
  if name is null then return null; end if;
  parts := string_to_array(name, '/');
  if array_length(parts, 1) is distinct from 3 then
    return null;
  end if;
  if parts[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return parts[2]::uuid;
  end if;
  return null;
exception
  when others then return null;
end;
$$;

-- Verifies that a storage object path has a valid structure, targets an existing document
-- in that organization, AND that the calling user has editor permissions in that organization.
-- Prevents cross-tenant document-existence probing / oracle attacks by returning false
-- whenever the path is invalid, the document does not exist, or the caller lacks editor access.
create or replace function public.storage_doc_matches_org(name text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, auth
stable
as $$
declare
  v_org_id uuid;
  v_doc_id uuid;
begin
  -- 1. Validate supplied storage path (must be 3-segment UUID format)
  if name is null or not public.storage_is_valid_path(name) then
    return false;
  end if;

  -- 2. Extract organization ID
  v_org_id := public.storage_extract_org_id(name);
  if v_org_id is null then
    return false;
  end if;

  -- 3. Verify caller has editor-level access to that organization
  -- Uses the trusted helper is_org_editor (owner, admin, analyst)
  if not public.is_org_editor(v_org_id) then
    return false;
  end if;

  -- 4. Extract document ID
  v_doc_id := public.storage_extract_doc_id(name);
  if v_doc_id is null then
    return false;
  end if;

  -- 5. Return true ONLY when document exists in that organization
  return exists (
    select 1 from public.documents
    where id = v_doc_id
      and organization_id = v_org_id
  );
end;
$$;

-- Explicit privilege management for storage helper functions
revoke execute on function public.storage_is_valid_path(text) from public;
revoke execute on function public.storage_extract_org_id(text) from public;
revoke execute on function public.storage_extract_doc_id(text) from public;

-- Functions needed during SELECT policy evaluation (evaluated for anon and authenticated):
grant execute on function public.storage_is_valid_path(text) to anon, authenticated;
grant execute on function public.storage_extract_org_id(text) to anon, authenticated;
grant execute on function public.storage_extract_doc_id(text) to anon, authenticated;

-- Function checking document existence: RESTRICTED to authenticated ONLY.
-- Explicitly revoked from both PUBLIC and anon before granting to authenticated:
revoke execute on function public.storage_doc_matches_org(text) from public, anon;
grant execute on function public.storage_doc_matches_org(text) to authenticated;

-- ==============================================================================
-- 2. STORAGE BUCKET CONFIGURATION (documents bucket)
-- ==============================================================================

-- Ensure storage bucket exists and keeps MIME & size restrictions on reruns
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  52428800, -- 50 MB
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png',
    'image/tiff',
    'image/jpeg'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = excluded.allowed_mime_types;

-- ==============================================================================
-- 3. STORAGE ROW LEVEL SECURITY POLICIES (storage.objects)
-- ==============================================================================
-- Strict path convention: {organization_id}/{document_id}/{filename}

-- Drop storage policies if already present for rerun safety
drop policy if exists "Storage: Members can view files in their organization path" on storage.objects;
drop policy if exists "Storage: Editors can upload files to their organization path" on storage.objects;
drop policy if exists "Storage: Editors can update files in their organization path" on storage.objects;
drop policy if exists "Storage: Admins or uploaders can delete files in their organization path" on storage.objects;

-- Storage Policy 1: SELECT (Download/Read/List file)
-- Requires valid path structure and active organization membership
create policy "Storage: Members can view files in their organization path"
  on storage.objects
  for select
  using (
    bucket_id = 'documents'
    and public.storage_is_valid_path(name)
    and public.is_org_member(public.storage_extract_org_id(name))
  );

-- Storage Policy 2: INSERT (Upload file)
-- Strictly requires valid 3-segment path, editor role, and matching document record
create policy "Storage: Editors can upload files to their organization path"
  on storage.objects
  for insert
  with check (
    bucket_id = 'documents'
    and public.storage_is_valid_path(name)
    and public.is_org_editor(public.storage_extract_org_id(name))
    and public.storage_doc_matches_org(name)
  );

-- Storage Policy 3: UPDATE (Replace/Move file)
-- Strictly prevents moving files across tenants or documents
create policy "Storage: Editors can update files in their organization path"
  on storage.objects
  for update
  using (
    bucket_id = 'documents'
    and public.storage_is_valid_path(name)
    and public.is_org_editor(public.storage_extract_org_id(name))
    and public.storage_doc_matches_org(name)
  )
  with check (
    bucket_id = 'documents'
    and public.storage_is_valid_path(name)
    and public.is_org_editor(public.storage_extract_org_id(name))
    and public.storage_doc_matches_org(name)
  );

-- Storage Policy 4: DELETE (Delete file)
-- Requires valid path structure, and organization admin role OR original file uploader (editor role)
-- Schema-aware: Independently detects whether owner, owner_id, or both columns exist on storage.objects
do $$
declare
  has_owner boolean;
  has_owner_id boolean;
  uploader_predicate text;
  delete_policy_sql text;
begin
  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage'
      and c.relname = 'objects'
      and a.attname = 'owner'
      and not a.attisdropped
  ) into has_owner;

  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage'
      and c.relname = 'objects'
      and a.attname = 'owner_id'
      and not a.attisdropped
  ) into has_owner_id;

  if has_owner and has_owner_id then
    uploader_predicate := '(owner = auth.uid() or owner_id = (auth.uid())::text)';
  elsif has_owner and not has_owner_id then
    uploader_predicate := 'owner = auth.uid()';
  elsif not has_owner and has_owner_id then
    uploader_predicate := 'owner_id = (auth.uid())::text';
  else
    raise exception 'STORAGE SECURITY CONFIGURATION ERROR: Table storage.objects possesses neither "owner" nor "owner_id" column. Cannot define secure storage DELETE policy.';
  end if;

  delete_policy_sql := format($pol$
    create policy "Storage: Admins or uploaders can delete files in their organization path"
      on storage.objects
      for delete
      using (
        bucket_id = 'documents'
        and public.storage_is_valid_path(name)
        and (
          public.is_org_admin(public.storage_extract_org_id(name))
          or (
            %s
            and public.is_org_editor(public.storage_extract_org_id(name))
          )
        )
      );
  $pol$, uploader_predicate);

  execute delete_policy_sql;
end;
$$;

COMMIT;
