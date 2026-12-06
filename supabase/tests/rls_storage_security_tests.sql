-- ==============================================================================
-- DocuMind AI — Storage Security & Path Isolation Test Suite
-- File: supabase/tests/rls_storage_security_tests.sql
-- Description: Automated, repeatable verification of Supabase Storage security:
--              storage bucket isolation, 3-segment UUID path contracts, path extraction
--              helpers, document-to-organization referential integrity, and Storage RLS policies
--              (SELECT, INSERT, UPDATE, and helper function execution).
--
-- SCOPE: Supabase Storage Objects ONLY (storage schema & storage helper functions).
--        Separated from Application Security tests.
--        Contains 38 assertions across 8 test cases.
--        Runnable ONLY after applying the separate Storage Security Migration.
--
-- ARCHITECTURAL NOTE ON OBJECT DELETION:
-- Direct SQL DELETE operations against storage.objects are intentionally excluded
-- from this SQL test suite because Supabase enforces a built-in protection trigger:
-- `storage.protect_delete()`. Direct SQL deletions raise an exception by design.
-- All storage object deletion permissions (anonymous, non-member, viewer, analyst,
-- cross-tenant, and admin deletion) are verified through the dedicated Storage API
-- integration test suite: `supabase/tests/storage/storage_api_deletion_tests.ts`.
--
-- RUN INSTRUCTIONS:
-- Execute inside Supabase SQL Editor or psql connected to a test/staging database.
-- Wrapped in an explicit transaction that rolls back at the end, leaving zero database residue.
-- ==============================================================================

begin;

-- Create temporary test harness assertion helper
create or replace function public.__assert(condition boolean, test_name text)
returns void language plpgsql as $$
begin
  if not condition then
    raise exception 'STORAGE SECURITY TEST FAILED: %', test_name;
  else
    raise notice 'SUCCESS: %', test_name;
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- Setup Test Fixtures: 2 Organizations, 5 Users, Documents, Storage Objects
-- ------------------------------------------------------------------------------
do $$
declare
  u_owner_a uuid := '11111111-1111-1111-1111-111111111111';
  u_admin_a uuid := '22222222-2222-2222-2222-222222222222';
  u_analyst_a uuid := '33333333-3333-3333-3333-333333333333';
  u_viewer_a uuid := '44444444-4444-4444-4444-444444444444';
  u_outsider_b uuid := '55555555-5555-5555-5555-555555555555';

  org_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  org_b uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  doc_a uuid := 'd0ca0000-0000-0000-0000-000000000001';
  doc_b uuid := 'd0cb0000-0000-0000-0000-000000000002';
  doc_a_analyst uuid := 'd0ca0000-0000-0000-0000-000000000099';

  file_a uuid := 'f0000000-0000-0000-0000-000000000001';
  file_b uuid := 'f0000000-0000-0000-0000-000000000002';

  path_a text := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf';
  path_b text := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf';

  colliding_id uuid;
  colliding_path text;

  has_owner boolean;
  has_owner_id boolean;
begin
  -- 1. Insert dummy auth users
  insert into auth.users (id, email, aud, role)
  values
    (u_owner_a, 'owner_a@test.local', 'authenticated', 'authenticated'),
    (u_admin_a, 'admin_a@test.local', 'authenticated', 'authenticated'),
    (u_analyst_a, 'analyst_a@test.local', 'authenticated', 'authenticated'),
    (u_viewer_a, 'viewer_a@test.local', 'authenticated', 'authenticated'),
    (u_outsider_b, 'outsider_b@test.local', 'authenticated', 'authenticated')
  on conflict (id) do nothing;

  -- 2. Create Organizations
  insert into public.organizations (id, name, slug, tier)
  values
    (org_a, 'Tenant Alpha Inc', 'tenant-alpha', 'enterprise'),
    (org_b, 'Tenant Beta Corp', 'tenant-beta', 'enterprise')
  on conflict (id) do nothing;

  -- 3. Create Memberships
  insert into public.organization_members (organization_id, user_id, role)
  values
    (org_a, u_owner_a, 'owner'),
    (org_a, u_admin_a, 'admin'),
    (org_a, u_analyst_a, 'analyst'),
    (org_a, u_viewer_a, 'viewer'),
    (org_b, u_outsider_b, 'owner')
  on conflict do nothing;

  -- 4. Create Documents
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, status, uploaded_by)
  values
    (doc_a, org_a, 'Alpha_Confidential_MSA.pdf', 'PDF', 1048576, 'processed', u_owner_a),
    (doc_b, org_b, 'Beta_Secret_Financials.xlsx', 'XLSX', 2097152, 'processed', u_outsider_b),
    (doc_a_analyst, org_a, 'Analyst_Doc.pdf', 'PDF', 500, 'processed', u_analyst_a)
  on conflict do nothing;

  -- 5. Create storage bucket if not present
  insert into storage.buckets (id, name, public)
  values ('documents', 'documents', false)
  on conflict (id) do nothing;

  -- 6. Read-Only Storage Fixture Collision Preflight Check
  -- Abort with an explicit exception if any target ID or path already exists in storage.objects.
  -- This prevents silent conflicts or fixture corruption (fails closed without direct SQL DELETEs).
  select id, name into colliding_id, colliding_path
  from storage.objects
  where id in (file_a, file_b)
     or name in (path_a, path_b)
  limit 1;

  if colliding_id is not null or colliding_path is not null then
    raise exception 'STORAGE TEST PREFLIGHT COLLISION DETECTED: An existing storage object was found colliding with test fixtures (ID: %, Path: %). Aborting test execution to protect existing storage data.',
      coalesce(colliding_id::text, 'null'), coalesce(colliding_path, 'null');
  end if;

  -- 7. Create baseline Storage Objects in storage.objects (Schema-aware: owner vs owner_id)
  -- Insert without ON CONFLICT DO NOTHING so that any unhandled conflict fails immediately.
  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage' and c.relname = 'objects' and a.attname = 'owner' and not a.attisdropped
  ) into has_owner;

  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage' and c.relname = 'objects' and a.attname = 'owner_id' and not a.attisdropped
  ) into has_owner_id;

  if has_owner and has_owner_id then
    insert into storage.objects (id, bucket_id, name, owner, owner_id, metadata)
    values
      (file_a, 'documents', path_a, u_owner_a, u_owner_a::text, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', path_b, u_outsider_b, u_outsider_b::text, '{"mimetype":"application/pdf"}'::jsonb);
  elsif has_owner and not has_owner_id then
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values
      (file_a, 'documents', path_a, u_owner_a, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', path_b, u_outsider_b, '{"mimetype":"application/pdf"}'::jsonb);
  elsif not has_owner and has_owner_id then
    insert into storage.objects (id, bucket_id, name, owner_id, metadata)
    values
      (file_a, 'documents', path_a, u_owner_a::text, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', path_b, u_outsider_b::text, '{"mimetype":"application/pdf"}'::jsonb);
  else
    raise exception 'STORAGE TEST SETUP FAILED: Neither "owner" nor "owner_id" column exists on storage.objects.';
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- PRECONDITION GUARD: Storage RLS & Base Table Privileges
-- Verifies that storage.objects exists, has RLS enabled, and that authenticated
-- possesses base table INSERT, UPDATE, and DELETE privileges.
-- This ensures subsequent negative test rejections (insufficient_privilege) are
-- definitively caused by Row Level Security policies rather than missing table permissions.
-- ------------------------------------------------------------------------------
do $$
declare
  v_rls_enabled boolean;
  v_can_select boolean;
  v_can_insert boolean;
  v_can_update boolean;
  v_can_delete boolean;
begin
  select coalesce(c.relrowsecurity, false) into v_rls_enabled
  from pg_class c
  where c.relname = 'objects' and c.relnamespace = 'storage'::regnamespace;

  if not v_rls_enabled then
    raise exception 'STORAGE PRECONDITION FAILED: Row Level Security is NOT enabled on storage.objects. Negative tests cannot prove RLS rejection.';
  end if;

  v_can_select := has_table_privilege('authenticated', 'storage.objects', 'SELECT');
  v_can_insert := has_table_privilege('authenticated', 'storage.objects', 'INSERT');
  v_can_update := has_table_privilege('authenticated', 'storage.objects', 'UPDATE');
  v_can_delete := has_table_privilege('authenticated', 'storage.objects', 'DELETE');

  if not (v_can_select and v_can_insert and v_can_update and v_can_delete) then
    raise exception 'STORAGE PRECONDITION FAILED: authenticated role lacks required base table privileges on storage.objects (SELECT=%, INSERT=%, UPDATE=%, DELETE=%). Negative tests would be inconclusive.',
      v_can_select, v_can_insert, v_can_update, v_can_delete;
  end if;

  raise notice 'STORAGE PRECONDITIONS VERIFIED: storage.objects has RLS enabled and authenticated role has base table DML privileges (SELECT, INSERT, UPDATE, DELETE).';
end;
$$;

-- ==============================================================================
-- TEST CASE 1: Anonymous Storage Access Lockdown
-- ==============================================================================
set local role anon;
set local request.jwt.claim.sub = '';

do $$
declare
  file_count integer;
  anon_can_insert boolean;
  anon_can_update boolean;
  rejected_anon_insert boolean := false;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
  rows_affected integer := -1;
  threw_privilege_err boolean := false;
  rejected_doc_matches_exec boolean := false;
begin
  -- S1.1 Anonymous SELECT returns 0 rows
  select count(*) into file_count from storage.objects where bucket_id = 'documents';
  perform public.__assert(file_count = 0, 'Test S1.1: Anonymous user cannot read any private storage objects');

  -- Precondition verification: Check base table privileges for anon on storage.objects
  anon_can_insert := has_table_privilege('anon', 'storage.objects', 'INSERT');
  anon_can_update := has_table_privilege('anon', 'storage.objects', 'UPDATE');

  -- S1.2 Anonymous INSERT rejected by Storage RLS
  -- Verify anon possesses base table INSERT privilege before asserting RLS rejection
  if not anon_can_insert then
    raise exception 'PRECONDITION FAILED: anon lacks base table INSERT privilege on storage.objects; cannot verify Storage RLS rejection';
  end if;

  begin
    insert into storage.objects (bucket_id, name)
    values ('documents', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/anon_file.pdf');
  exception
    when insufficient_privilege then
      rejected_anon_insert := true;
  end;
  perform public.__assert(rejected_anon_insert, 'Test S1.2: Anonymous user cannot insert storage objects (rejected by Storage RLS)');

  -- S1.3 Anonymous UPDATE must be denied by Storage RLS (affects 0 rows or rejected by policy)
  threw_privilege_err := false;
  rows_affected := -1;

  begin
    update storage.objects
    set metadata = '{"malicious":true}'::jsonb
    where id = file_a_id;

    get diagnostics rows_affected = row_count;
  exception
    when insufficient_privilege then
      threw_privilege_err := true;
  end;

  if not anon_can_update then
    raise exception 'PRECONDITION FAILED: anon lacks base table UPDATE privilege on storage.objects';
  end if;

  perform public.__assert(
    threw_privilege_err or rows_affected = 0,
    'Test S1.3: Anonymous user cannot update storage objects (RLS or restricted policy helper denied the operation)'
  );

  -- NOTE: Anonymous DELETE test (formerly S1.4) has been moved to the Storage API integration test suite
  -- (supabase/tests/storage/storage_api_deletion_tests.ts) because direct SQL DELETE against storage.objects
  -- is prevented by Supabase's built-in storage.protect_delete() trigger.

  -- S1.4 Anonymous execution of storage_doc_matches_org rejected (least-privilege EXECUTE revocation)
  rejected_doc_matches_exec := false;
  begin
    perform public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  exception
    when insufficient_privilege then
      rejected_doc_matches_exec := true;
  end;
  perform public.__assert(
    rejected_doc_matches_exec and not has_function_privilege('anon', 'public.storage_doc_matches_org(text)', 'EXECUTE'),
    'Test S1.4: Anonymous execution of storage_doc_matches_org rejected'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 2: Non-Member Storage Access Lockdown
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';

do $$
declare
  file_count integer;
begin
  select count(*) into file_count from storage.objects
  where name like 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa%';
  perform public.__assert(file_count = 0, 'Test S2.1: Non-member cannot read Tenant Alpha storage files');
end;
$$;

-- ==============================================================================
-- TEST CASE 3: Multi-Tenant Cross-Access Isolation (Org A vs Org B)
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555'; -- Owner in Org B

do $$
declare
  file_count integer;
  rejected_upload boolean := false;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
begin
  -- S3.1 Org B member cannot read Org A storage objects
  select count(*) into file_count from storage.objects
  where name like 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa%';
  perform public.__assert(file_count = 0, 'Test S3.1: Org B member cannot read Org A storage objects');

  -- S3.2 Attempt to upload file directly into Org A's storage path
  -- Precondition: Ensure authenticated possesses base table INSERT privilege so rejection is RLS-enforced
  if not has_table_privilege('authenticated', 'storage.objects', 'INSERT') then
    raise exception 'PRECONDITION FAILED: authenticated lacks base table INSERT privilege on storage.objects';
  end if;

  begin
    insert into storage.objects (bucket_id, name)
    values (
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/forged.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_upload := true;
  end;
  perform public.__assert(rejected_upload, 'Test S3.2: Org B member blocked from uploading to Org A storage path');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/forged.pdf'
    ),
    'Test S3.2: Unauthorized object was not created in storage'
  );

  -- NOTE: Cross-tenant DELETE (formerly S3.3) has been moved to the Storage API integration test suite
  -- (supabase/tests/storage/storage_api_deletion_tests.ts) because storage.protect_delete() enforces API usage.
end;
$$;

-- ==============================================================================
-- TEST CASE 4: Role-Based Storage Boundaries (Viewer vs Analyst)
-- ==============================================================================

-- S4.1 Viewer attempts storage upload (must fail)
set local role authenticated;
set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444'; -- Viewer in Org A

do $$
declare
  rejected_upload boolean := false;
begin
  -- Precondition: Ensure authenticated possesses base table INSERT privilege
  if not has_table_privilege('authenticated', 'storage.objects', 'INSERT') then
    raise exception 'PRECONDITION FAILED: authenticated lacks base table INSERT privilege on storage.objects';
  end if;

  begin
    insert into storage.objects (bucket_id, name)
    values (
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/viewer_file.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_upload := true;
  end;
  perform public.__assert(rejected_upload, 'Test S4.1: Storage upload by Viewer rejected by RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/viewer_file.pdf'
    ),
    'Test S4.1: Viewer file was not created in storage'
  );

  -- NOTE: Viewer DELETE restriction (formerly S4.4) has been moved to the Storage API integration test suite
  -- (supabase/tests/storage/storage_api_deletion_tests.ts) because storage.protect_delete() enforces API usage.
end;
$$;

-- S4.2-S4.3 Analyst in Org A
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  file_created boolean;
  rejected_foreign boolean := false;
  has_owner boolean;
  has_owner_id boolean;
begin
  -- S4.2 Analyst can insert storage file in Org A path referencing that document (schema-aware: owner vs owner_id)
  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage' and c.relname = 'objects' and a.attname = 'owner' and not a.attisdropped
  ) into has_owner;

  select exists (
    select 1 from pg_attribute a
    join pg_class c on a.attrelid = c.oid
    join pg_namespace n on c.relnamespace = n.oid
    where n.nspname = 'storage' and c.relname = 'objects' and a.attname = 'owner_id' and not a.attisdropped
  ) into has_owner_id;

  if has_owner and has_owner_id then
    insert into storage.objects (bucket_id, name, owner, owner_id)
    values (
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf',
      '33333333-3333-3333-3333-333333333333',
      '33333333-3333-3333-3333-333333333333'
    );
  elsif has_owner and not has_owner_id then
    insert into storage.objects (bucket_id, name, owner)
    values (
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf',
      '33333333-3333-3333-3333-333333333333'
    );
  elsif not has_owner and has_owner_id then
    insert into storage.objects (bucket_id, name, owner_id)
    values (
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf',
      '33333333-3333-3333-3333-333333333333'
    );
  end if;

  select exists (
    select 1 from storage.objects
    where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf'
  ) into file_created;
  perform public.__assert(file_created, 'Test S4.2: Analyst can upload storage object matching authorized document');

  -- S4.3 Analyst attempts upload to foreign organization path
  -- Precondition: Ensure authenticated possesses base table INSERT privilege
  if not has_table_privilege('authenticated', 'storage.objects', 'INSERT') then
    raise exception 'PRECONDITION FAILED: authenticated lacks base table INSERT privilege on storage.objects';
  end if;

  begin
    insert into storage.objects (bucket_id, name)
    values (
      'documents',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/forged.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_foreign := true;
  end;
  perform public.__assert(rejected_foreign, 'Test S4.3: Analyst rejected from uploading to foreign storage path');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/forged.pdf'
    ),
    'Test S4.3: Cross-tenant file was not created in storage'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 5: Storage Path Validation Helper Functions (storage_is_valid_path)
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';

do $$
declare
  is_valid boolean;
begin
  -- S5.1 storage_is_valid_path validates 3-segment UUID path
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(is_valid, 'Test S5.1: storage_is_valid_path validates 3-segment UUID path');

  -- S5.2 storage_is_valid_path rejects 2-segment path (missing document ID)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf');
  perform public.__assert(not is_valid, 'Test S5.2: storage_is_valid_path rejects 2-segment path (missing document ID)');

  -- S5.3 storage_is_valid_path rejects 4-segment path (extra subfolder)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/nested/file.pdf');
  perform public.__assert(not is_valid, 'Test S5.3: storage_is_valid_path rejects 4-segment path (extra subfolder)');

  -- S5.4 storage_is_valid_path rejects non-UUID document segment
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf');
  perform public.__assert(not is_valid, 'Test S5.4: storage_is_valid_path rejects non-UUID document segment');

  -- S5.5 storage_is_valid_path rejects path traversal (..)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/../hack.pdf');
  perform public.__assert(not is_valid, 'Test S5.5: storage_is_valid_path rejects path traversal (..)');
end;
$$;

-- ==============================================================================
-- TEST CASE 6: Storage Path Extraction Helpers
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';

do $$
declare
  extracted_org uuid;
  extracted_doc uuid;
  invalid_extracted uuid;
begin
  -- S6.1 Helper parses valid organization UUID
  extracted_org := public.storage_extract_org_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(extracted_org = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'Test S6.1: storage_extract_org_id parses valid organization UUID');

  -- S6.2 Helper safely returns null on non-UUID path
  invalid_extracted := public.storage_extract_org_id('malicious/traversal/file.pdf');
  perform public.__assert(invalid_extracted is null, 'Test S6.2: storage_extract_org_id returns null for non-UUID path');

  -- S6.3 Helper parses valid document UUID
  extracted_doc := public.storage_extract_doc_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(extracted_doc = 'd0ca0000-0000-0000-0000-000000000001'::uuid, 'Test S6.3: storage_extract_doc_id parses valid document UUID');

  -- S6.4 Helper safely returns null on non-conforming path
  invalid_extracted := public.storage_extract_doc_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf');
  perform public.__assert(invalid_extracted is null, 'Test S6.4: storage_extract_doc_id returns null for non-conforming path');
end;
$$;

-- ==============================================================================
-- TEST CASE 7: Storage Document-to-Organization Match Helper & Cross-Tenant Probing
-- ==============================================================================

-- 7.1-7.4 Evaluated as Org A Editor (Analyst)
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  doc_matches boolean;
  invalid_paths_rejected boolean;
begin
  -- S7.1 Authorized Org A editor can validate an Org A document
  doc_matches := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  perform public.__assert(doc_matches, 'Test S7.1: Authorized Org A editor can validate an Org A document');

  -- S7.2 Org A editor cannot probe an Org B document (cross-tenant existence oracle blocked)
  doc_matches := public.storage_doc_matches_org('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf');
  perform public.__assert(not doc_matches, 'Test S7.2: Org A editor cannot probe an Org B document');

  -- S7.3 Nonexistent document in organization returns false
  doc_matches := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/00000000-0000-0000-0000-000000000099/file.pdf');
  perform public.__assert(not doc_matches, 'Test S7.3: Nonexistent document in organization returns false');

  -- S7.4 Invalid storage paths return false (non-UUID doc segment, traversal, short path)
  invalid_paths_rejected := not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf')
    and not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/../file.pdf')
    and not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf')
    and not public.storage_doc_matches_org('malicious/traversal/file.pdf');
  perform public.__assert(invalid_paths_rejected, 'Test S7.4: Invalid storage paths return false');
end;
$$;

-- 7.5 Evaluated as Authenticated Non-Member
set local role authenticated;
set local request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999'; -- Non-member

do $$
declare
  probe_org_a boolean;
  probe_org_b boolean;
begin
  -- S7.5 Authenticated non-member cannot probe either organization's documents
  probe_org_a := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  probe_org_b := public.storage_doc_matches_org('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf');
  perform public.__assert(
    not probe_org_a and not probe_org_b,
    'Test S7.5: Authenticated non-member cannot probe either organization documents'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 8: Storage Row Level Security (RLS) Policies
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  rejected_invalid_doc boolean := false;
  rejected_non_uuid boolean := false;
  rejected_missing_doc boolean := false;
  rejected_extra_seg boolean := false;
  rejected_move boolean := false;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
begin
  -- Precondition: Ensure authenticated possesses base table DML privileges (INSERT, UPDATE, DELETE)
  if not (has_table_privilege('authenticated', 'storage.objects', 'INSERT') and
          has_table_privilege('authenticated', 'storage.objects', 'UPDATE') and
          has_table_privilege('authenticated', 'storage.objects', 'DELETE')) then
    raise exception 'PRECONDITION FAILED: authenticated lacks base table DML privileges on storage.objects';
  end if;

  -- S8.1 Analyst upload with invalid document UUID rejected by Storage RLS
  begin
    insert into storage.objects (id, bucket_id, name)
    values (
      gen_random_uuid(),
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/00000000-0000-0000-0000-000000000099/file.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_invalid_doc := true;
  end;
  perform public.__assert(rejected_invalid_doc, 'Test S8.1: Analyst upload with invalid document UUID rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/00000000-0000-0000-0000-000000000099/file.pdf'
    ),
    'Test S8.1: Invalid document file was not created in storage'
  );

  -- S8.2 Analyst upload with non-UUID document path segment rejected by Storage RLS
  begin
    insert into storage.objects (id, bucket_id, name)
    values (
      gen_random_uuid(),
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_non_uuid := true;
  end;
  perform public.__assert(rejected_non_uuid, 'Test S8.2: Analyst upload with non-UUID document path segment rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf'
    ),
    'Test S8.2: Non-UUID path file was not created in storage'
  );

  -- S8.3 Analyst upload without document ID rejected by Storage RLS
  begin
    insert into storage.objects (id, bucket_id, name)
    values (
      gen_random_uuid(),
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_missing_doc := true;
  end;
  perform public.__assert(rejected_missing_doc, 'Test S8.3: Analyst upload without document ID rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf'
    ),
    'Test S8.3: Missing doc-ID file was not created in storage'
  );

  -- S8.4 Analyst upload with extra path segment rejected by Storage RLS
  begin
    insert into storage.objects (id, bucket_id, name)
    values (
      gen_random_uuid(),
      'documents',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/subfolder/file.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_extra_seg := true;
  end;
  perform public.__assert(rejected_extra_seg, 'Test S8.4: Analyst upload with extra path segment rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/subfolder/file.pdf'
    ),
    'Test S8.4: Extra path segment file was not created in storage'
  );

  -- S8.5 Analyst attempts to move Org A object to Org B path in storage.objects
  begin
    update storage.objects
    set name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/stolen.pdf'
    where id = file_a_id;
  exception
    when insufficient_privilege then
      rejected_move := true;
  end;
  perform public.__assert(rejected_move, 'Test S8.5: RLS blocks moving storage object across tenant paths');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/stolen.pdf'
    ),
    'Test S8.5: Cross-tenant move did not create target object'
  );
  perform public.__assert(
    exists (
      select 1 from storage.objects
      where id = file_a_id and name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf'
    ),
    'Test S8.5: Original storage object retained its path and was not modified'
  );

  -- NOTE: Storage object deletion permissions (formerly S8.6 analyst deleting other file,
  -- S8.7 analyst deleting own file, and S8.8 admin deleting file) have been moved to the
  -- Storage API integration test suite (supabase/tests/storage/storage_api_deletion_tests.ts)
  -- because Supabase enforces storage.protect_delete() on direct SQL deletions.
end;
$$;

-- ==============================================================================
-- ROLLBACK TO ENSURE TEST SUITE LEAVES ZERO DATABASE RESIDUE
-- ==============================================================================
rollback;
