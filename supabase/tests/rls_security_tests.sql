-- ==============================================================================
-- DocuMind AI — Row Level Security (RLS) & Multi-Tenant Security Test Suite
-- File: supabase/tests/rls_security_tests.sql
-- Description: Automated, repeatable verification of tenant isolation, role boundaries,
--              storage path restrictions, audit immutability, and privilege escalation prevention.
--              Contains 108 assertions across 10 test cases (64 application + 44 storage).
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
    raise exception 'SECURITY TEST FAILED: %', test_name;
  else
    raise notice 'SUCCESS: %', test_name;
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- Setup Test Fixtures: 2 Organizations, 6 Users, Documents, Collections, Storage
-- ------------------------------------------------------------------------------
do $$
declare
  u_owner_a uuid := '11111111-1111-1111-1111-111111111111';
  u_admin_a uuid := '22222222-2222-2222-2222-222222222222';
  u_analyst_a uuid := '33333333-3333-3333-3333-333333333333';
  u_viewer_a uuid := '44444444-4444-4444-4444-444444444444';
  u_outsider_b uuid := '55555555-5555-5555-5555-555555555555';
  u_new_analyst uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';

  org_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  org_b uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  doc_a uuid := 'd0ca0000-0000-0000-0000-000000000001';
  doc_b uuid := 'd0cb0000-0000-0000-0000-000000000002';
  doc_a_analyst uuid := 'd0ca0000-0000-0000-0000-000000000099';

  col_a uuid := 'c01a0000-0000-0000-0000-000000000001';
  col_b uuid := 'c01b0000-0000-0000-0000-000000000002';

  file_a uuid := 'f0000000-0000-0000-0000-000000000001';
  file_b uuid := 'f0000000-0000-0000-0000-000000000002';

  has_owner boolean;
  has_owner_id boolean;
begin
  -- 1. Insert dummy auth users into auth.users (if not present)
  insert into auth.users (id, email, aud, role)
  values
    (u_owner_a, 'owner_a@test.local', 'authenticated', 'authenticated'),
    (u_admin_a, 'admin_a@test.local', 'authenticated', 'authenticated'),
    (u_analyst_a, 'analyst_a@test.local', 'authenticated', 'authenticated'),
    (u_viewer_a, 'viewer_a@test.local', 'authenticated', 'authenticated'),
    (u_outsider_b, 'outsider_b@test.local', 'authenticated', 'authenticated'),
    (u_new_analyst, 'new_analyst@test.local', 'authenticated', 'authenticated')
  on conflict (id) do nothing;

  -- 2. Create Organizations directly as superuser / migration role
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

  -- 4. Create baseline Documents
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, status, uploaded_by)
  values
    (doc_a, org_a, 'Alpha_Confidential_MSA.pdf', 'PDF', 1048576, 'processed', u_owner_a),
    (doc_b, org_b, 'Beta_Secret_Financials.xlsx', 'XLSX', 2097152, 'processed', u_outsider_b),
    (doc_a_analyst, org_a, 'Analyst_Doc.pdf', 'PDF', 500, 'processed', u_analyst_a)
  on conflict do nothing;

  -- 5. Create baseline Collections
  insert into public.collections (id, organization_id, name, created_by)
  values
    (col_a, org_a, 'Alpha Contracts', u_owner_a),
    (col_b, org_b, 'Beta Audits', u_outsider_b)
  on conflict do nothing;

  -- 6. Create baseline Storage Objects in storage.objects (Schema-aware: owner vs owner_id)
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
      (file_a, 'documents', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf', u_owner_a, u_owner_a::text, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf', u_outsider_b, u_outsider_b::text, '{"mimetype":"application/pdf"}'::jsonb)
    on conflict do nothing;
  elsif has_owner and not has_owner_id then
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values
      (file_a, 'documents', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf', u_owner_a, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf', u_outsider_b, '{"mimetype":"application/pdf"}'::jsonb)
    on conflict do nothing;
  elsif not has_owner and has_owner_id then
    insert into storage.objects (id, bucket_id, name, owner_id, metadata)
    values
      (file_a, 'documents', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf', u_owner_a::text, '{"mimetype":"application/pdf"}'::jsonb),
      (file_b, 'documents', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf', u_outsider_b::text, '{"mimetype":"application/pdf"}'::jsonb)
    on conflict do nothing;
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- PRECONDITION GUARD: Storage RLS & Base Table Privileges
-- Verifies that storage.objects exists, has RLS enabled, and that authenticated
-- possesses base table INSERT, UPDATE, and DELETE privileges.
-- This ensures subsequent negative storage test rejections (insufficient_privilege) are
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
-- TEST CASE 1: Anonymous Access (Unauthenticated)
-- Expected: Zero access to documents, collections, organizations, and storage.
-- ==============================================================================
set local role anon;
set local request.jwt.claim.sub = '';

do $$
declare
  doc_count integer;
  col_count integer;
  org_count integer;
  file_count integer;
  rejected boolean := false;
  created_id uuid;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
  anon_can_insert boolean;
  anon_can_update boolean;
  anon_can_delete boolean;
  rejected_anon_storage_insert boolean := false;
  anon_rows_affected integer := -1;
  anon_threw_privilege_err boolean := false;
  rejected_doc_matches_exec boolean := false;
begin
  select count(*) into doc_count from public.documents;
  perform public.__assert(doc_count = 0, 'Test 1.1: Anonymous user cannot read any documents');

  select count(*) into col_count from public.collections;
  perform public.__assert(col_count = 0, 'Test 1.2: Anonymous user cannot read any collections');

  select count(*) into org_count from public.organizations;
  perform public.__assert(org_count = 0, 'Test 1.3: Anonymous user cannot read any organizations');

  select count(*) into file_count from storage.objects where bucket_id = 'documents';
  perform public.__assert(file_count = 0, 'Test 1.4: Anonymous user cannot read any private storage objects');

  -- Precondition verification: Check base table privileges for anon on storage.objects
  anon_can_insert := has_table_privilege('anon', 'storage.objects', 'INSERT');
  anon_can_update := has_table_privilege('anon', 'storage.objects', 'UPDATE');
  anon_can_delete := has_table_privilege('anon', 'storage.objects', 'DELETE');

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
      rejected_anon_storage_insert := true;
  end;
  perform public.__assert(rejected_anon_storage_insert, 'Test S1.2: Anonymous user cannot insert storage objects (rejected by Storage RLS)');

  -- S1.3 Anonymous UPDATE affects 0 rows (distinguish privilege rejection from RLS-filtered zero-row behavior)
  anon_threw_privilege_err := false;
  anon_rows_affected := -1;
  begin
    update storage.objects
    set metadata = '{"malicious":true}'::jsonb
    where id = file_a_id;
    get diagnostics anon_rows_affected = row_count;
  exception
    when insufficient_privilege then
      anon_threw_privilege_err := true;
  end;

  if not anon_can_update then
    raise exception 'PRECONDITION FAILED: anon lacks base table UPDATE privilege on storage.objects; received table privilege rejection instead of RLS zero-row filtering';
  end if;
  perform public.__assert(not anon_threw_privilege_err and anon_rows_affected = 0, 'Test S1.3: Anonymous user cannot update storage objects (0 rows affected by Storage RLS)');

  -- S1.4 Anonymous DELETE affects 0 rows (distinguish privilege rejection from RLS-filtered zero-row behavior)
  anon_threw_privilege_err := false;
  anon_rows_affected := -1;
  begin
    delete from storage.objects where id = file_a_id;
    get diagnostics anon_rows_affected = row_count;
  exception
    when insufficient_privilege then
      anon_threw_privilege_err := true;
  end;

  if not anon_can_delete then
    raise exception 'PRECONDITION FAILED: anon lacks base table DELETE privilege on storage.objects; received table privilege rejection instead of RLS zero-row filtering';
  end if;
  perform public.__assert(not anon_threw_privilege_err and anon_rows_affected = 0, 'Test S1.4: Anonymous user cannot delete storage objects (0 rows affected by Storage RLS)');

  -- S1.5 Anonymous execution of storage_doc_matches_org rejected (least-privilege EXECUTE revocation)
  rejected_doc_matches_exec := false;
  begin
    perform public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  exception
    when insufficient_privilege then
      rejected_doc_matches_exec := true;
  end;
  perform public.__assert(
    rejected_doc_matches_exec and not has_function_privilege('anon', 'public.storage_doc_matches_org(text)', 'EXECUTE'),
    'Test S1.5: Anonymous execution of storage_doc_matches_org rejected'
  );

  -- Attempt insert as anon
  begin
    insert into public.documents (organization_id, name, file_type, file_size_bytes)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anon_Upload.pdf', 'PDF', 100);
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.5: Anonymous document insert rejected by RLS');

  -- Attempt calling organization provisioning as anon (function execution must be denied)
  rejected := false;
  begin
    created_id := public.create_organization_with_owner('Anon Org', 'anon-org', 'enterprise');
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.6: Anonymous execution of create_organization_with_owner rejected');

  -- 1.7 Attempt calling log_audit_event as anon (execution must be denied)
  rejected := false;
  begin
    perform public.log_audit_event(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'review',
      'Anon Action',
      'Anon Target'
    );
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.7: Anonymous execution of log_audit_event rejected');

  -- 1.8 Attempt direct insert into audit_events as anon (Option 2A zero direct insert)
  rejected := false;
  begin
    insert into public.audit_events (organization_id, actor_name, event_type, action, target)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anon Imposter', 'review', 'Tamper Action', 'Target File');
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.8: Anonymous direct insert into audit_events rejected (Option 2A zero direct insert)');
end;
$$;

-- ==============================================================================
-- TEST CASE 2: Authenticated User without Organization Membership
-- Expected: User sees 0 documents and cannot insert records or read files.
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';

do $$
declare
  doc_count integer;
  file_count integer;
  rejected boolean := false;
begin
  select count(*) into doc_count from public.documents;
  perform public.__assert(doc_count = 0, 'Test 2.1: Non-member sees 0 documents across all tenants');

  begin
    insert into public.documents (organization_id, name, file_type, file_size_bytes)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Hacker_Doc.pdf', 'PDF', 100);
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 2.2: Non-member document insertion rejected by RLS');

  select count(*) into file_count from storage.objects
  where name like 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa%';
  perform public.__assert(file_count = 0, 'Test 2.3: Non-member cannot read Tenant Alpha storage files');
end;
$$;

-- ==============================================================================
-- TEST CASE 3: Multi-Tenant Cross-Access Isolation (Org A vs Org B)
-- Expected: Member of Org B cannot access Org A data or link Org A documents.
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555'; -- Owner in Org B

do $$
declare
  seen_count integer;
  file_count integer;
  rejected_fk boolean := false;
  rejected_upload boolean := false;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
  rows_affected integer;
begin
  -- 3.1 Verify Org B member cannot read Org A documents
  select count(*) into seen_count from public.documents
  where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  perform public.__assert(seen_count = 0, 'Test 3.1: Org B member cannot read Org A documents');

  -- 3.2 Attempt cross-tenant document link to Org B collection
  begin
    insert into public.collection_documents (organization_id, collection_id, document_id)
    values (
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'c01b0000-0000-0000-0000-000000000002', -- Org B collection
      'd0ca0000-0000-0000-0000-000000000001'  -- Org A document
    );
  exception
    when foreign_key_violation then
      rejected_fk := true;
  end;
  perform public.__assert(rejected_fk, 'Test 3.2: Composite foreign key specifically blocked cross-tenant document link');

  -- 3.3 Verify Org B member cannot read Org A files in storage.objects
  select count(*) into file_count from storage.objects
  where name like 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa%';
  perform public.__assert(file_count = 0, 'Test 3.3: Org B member cannot read Org A storage objects');

  -- 3.4 Attempt to upload file directly into Org A's storage path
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
  perform public.__assert(rejected_upload, 'Test 3.4: Org B member blocked from uploading to Org A storage path');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/forged.pdf'
    ),
    'Test 3.4: Unauthorized object was not created in storage'
  );

  -- S3.3 Cross-tenant DELETE: Org B member cannot delete Org A file (must affect 0 rows)
  delete from storage.objects where id = file_a_id;
  get diagnostics rows_affected = row_count;
  perform public.__assert(rows_affected = 0, 'Test S3.3: Org B member cannot delete Org A storage object (0 rows affected)');
end;
$$;

-- ==============================================================================
-- TEST CASE 4: Role-Based Least Privilege (Viewer vs Analyst vs Admin)
-- ==============================================================================

-- 4.1-4.4 Viewer in Org A
set local role authenticated;
set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444'; -- Viewer in Org A

do $$
declare
  seen_count integer;
  rejected_insert boolean := false;
  rejected_upload boolean := false;
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
  rows_affected integer;
begin
  -- Viewer can read Org A documents
  select count(*) into seen_count from public.documents
  where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  perform public.__assert(seen_count = 1, 'Test 4.1: Viewer can read authorized Org A documents');

  -- Viewer attempts document insert
  begin
    insert into public.documents (organization_id, name, file_type, file_size_bytes, uploaded_by)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Viewer_Bad.pdf', 'PDF', 100, '44444444-4444-4444-4444-444444444444');
  exception
    when insufficient_privilege then
      rejected_insert := true;
  end;
  perform public.__assert(rejected_insert, 'Test 4.2: Document insert by Viewer rejected by RLS');

  -- Viewer attempts document delete (RLS USING clause excludes row -> 0 rows affected)
  delete from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001';
  perform public.__assert(
    (select count(*) from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 1,
    'Test 4.3: Viewer cannot delete document; row remains intact'
  );

  -- Viewer attempts storage file upload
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
  perform public.__assert(rejected_upload, 'Test 4.4: Storage upload by Viewer rejected by RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/viewer_file.pdf'
    ),
    'Test 4.4: Viewer file was not created in storage'
  );

  -- S4.4 Viewer cannot delete storage objects (must affect 0 rows)
  delete from storage.objects where id = file_a_id;
  get diagnostics rows_affected = row_count;
  perform public.__assert(rows_affected = 0, 'Test S4.4: Viewer cannot delete storage objects (0 rows affected)');
end;
$$;

-- 4.5-4.19 Analyst in Org A
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  test_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000099';
  test_col_id uuid := 'c01a0000-0000-0000-0000-000000000099';
  null_trans_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000071';
  uuid_trans_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000072';
  doc_created boolean;
  file_created boolean;
  rejected_foreign boolean := false;
  rejected_doc_owner_mutation boolean := false;
  rejected_col_creator_mutation boolean := false;
  rejected_null_to_uuid_doc boolean := false;
  rejected_uuid_to_null_doc boolean := false;
  err_msg text;
  has_owner boolean;
  has_owner_id boolean;
begin
  -- Analyst can insert document in Org A
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (test_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Analyst_Allowed.pdf', 'PDF', 500, '33333333-3333-3333-3333-333333333333');

  select exists (select 1 from public.documents where id = test_doc_id) into doc_created;
  perform public.__assert(doc_created, 'Test 4.5: Analyst can successfully insert document in own organization');

  -- Analyst can insert storage file in Org A path referencing that document (schema-aware: owner vs owner_id)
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
  perform public.__assert(file_created, 'Test 4.6: Analyst can upload storage object matching authorized document');

  -- Analyst attempts upload to foreign organization path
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
  perform public.__assert(rejected_foreign, 'Test 4.7: Analyst rejected from uploading to foreign storage path');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/forged.pdf'
    ),
    'Test 4.7: Cross-tenant file was not created in storage'
  );

  -- 4.8 Authorized editor can update document attributes (title, metadata)
  update public.documents
  set name = 'Alpha_Confidential_MSA_Updated.pdf'
  where id = 'd0ca0000-0000-0000-0000-000000000001';

  perform public.__assert(
    (select name from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 'Alpha_Confidential_MSA_Updated.pdf',
    'Test 4.8: Authorized editor can update document attributes'
  );

  -- 4.9 Editor cannot reassign document uploaded_by (ownership takeover prevention)
  begin
    update public.documents
    set uploaded_by = '33333333-3333-3333-3333-333333333333'
    where id = 'd0ca0000-0000-0000-0000-000000000001';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Document uploaded_by is immutable%' then
        rejected_doc_owner_mutation := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_doc_owner_mutation and (select uploaded_by from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = '11111111-1111-1111-1111-111111111111',
    'Test 4.9: Document uploader-mutation trigger specifically blocked uploaded_by reassign'
  );

  -- 4.10 Non-uploader editor cannot delete another member document (RLS delete policy)
  delete from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001';
  perform public.__assert(
    (select count(*) from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 1,
    'Test 4.10: Non-uploader editor cannot delete another member document; row remains intact'
  );

  -- 4.11 Document uploader can delete their own document
  delete from public.documents where id = test_doc_id;
  perform public.__assert(
    (select count(*) from public.documents where id = test_doc_id) = 0,
    'Test 4.11: Document uploader can delete their own document'
  );

  -- 4.12 Analyst can create own collection
  insert into public.collections (id, organization_id, name, created_by)
  values (test_col_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Analyst_Research', '33333333-3333-3333-3333-333333333333');
  perform public.__assert(
    (select count(*) from public.collections where id = test_col_id) = 1,
    'Test 4.12: Analyst can create own collection'
  );

  -- 4.13 Authorized collection creator can update collection attributes
  update public.collections
  set name = 'Analyst_Research_Renamed'
  where id = test_col_id;
  perform public.__assert(
    (select name from public.collections where id = test_col_id) = 'Analyst_Research_Renamed',
    'Test 4.13: Authorized collection creator can update collection attributes'
  );

  -- 4.14 Editor cannot reassign collection created_by (ownership takeover prevention)
  begin
    update public.collections
    set created_by = '44444444-4444-4444-4444-444444444444'
    where id = test_col_id;
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Collection created_by is immutable%' then
        rejected_col_creator_mutation := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_col_creator_mutation and (select created_by from public.collections where id = test_col_id) = '33333333-3333-3333-3333-333333333333',
    'Test 4.14: Collection creator-mutation trigger specifically blocked created_by reassign'
  );

  -- 4.15 Non-creator editor cannot delete another member collection
  delete from public.collections where id = 'c01a0000-0000-0000-0000-000000000001';
  perform public.__assert(
    (select count(*) from public.collections where id = 'c01a0000-0000-0000-0000-000000000001') = 1,
    'Test 4.15: Non-creator editor cannot delete another member collection; row remains intact'
  );

  -- 4.16 Collection creator can delete their own collection
  delete from public.collections where id = test_col_id;
  perform public.__assert(
    (select count(*) from public.collections where id = test_col_id) = 0,
    'Test 4.16: Collection creator can delete their own collection'
  );

  -- 4.17 Isolated fixture: document with uploaded_by = NULL
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (null_trans_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Doc_Null_Uploader.pdf', 'PDF', 100, null);

  -- 4.17 Attempt transitioning uploaded_by from NULL to authenticated user UUID
  begin
    update public.documents
    set uploaded_by = '33333333-3333-3333-3333-333333333333'
    where id = null_trans_doc_id;
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Document uploaded_by is immutable%' then
        rejected_null_to_uuid_doc := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_null_to_uuid_doc,
    'Test 4.17: Document with uploaded_by = NULL cannot be transitioned to authenticated user UUID'
  );

  -- 4.18 Isolated fixture: document with non-NULL uploaded_by
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (uuid_trans_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Doc_UUID_Uploader.pdf', 'PDF', 100, '33333333-3333-3333-3333-333333333333');

  -- 4.18 Attempt transitioning non-NULL uploaded_by to NULL
  begin
    update public.documents
    set uploaded_by = null
    where id = uuid_trans_doc_id;
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Document uploaded_by is immutable%' then
        rejected_uuid_to_null_doc := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_uuid_to_null_doc,
    'Test 4.18: Document with non-NULL uploaded_by cannot be transitioned to NULL'
  );

  -- 4.19 Document ownership values remain strictly unchanged after rejected NULL transitions
  perform public.__assert(
    (select uploaded_by from public.documents where id = null_trans_doc_id) is null and
    (select uploaded_by from public.documents where id = uuid_trans_doc_id) = '33333333-3333-3333-3333-333333333333',
    'Test 4.19: Document ownership values remain strictly unchanged after rejected NULL transitions'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 5: Role Escalation & Member Management Rules
-- ==============================================================================
-- 1. Setup isolated fixtures under privileged role:
--    a) Deletion fixtures for Test 5.10 (Org A owner uploaded/created these; Admin will prove cross-member deletion privilege)
--    b) Collection creator immutability fixtures for Test 5.11 & 5.12 (created_by NULL and created_by = Org A owner)
reset role;

insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
values (
  'd0ca0000-0000-0000-0000-000000000088',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'To_Be_Admin_Deleted.pdf',
  'PDF',
  100,
  '11111111-1111-1111-1111-111111111111'
);

insert into public.collections (id, organization_id, name, created_by)
values (
  'c01a0000-0000-0000-0000-000000000088',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'To_Be_Admin_Deleted_Col',
  '11111111-1111-1111-1111-111111111111'
);

insert into public.collections (id, organization_id, name, created_by)
values (
  'c01a0000-0000-0000-0000-000000000071',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'Col_Null_Creator',
  null
);

insert into public.collections (id, organization_id, name, created_by)
values (
  'c01a0000-0000-0000-0000-000000000072',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'Col_UUID_Creator',
  '11111111-1111-1111-1111-111111111111'
);

-- 2. Switch to authenticated Org A admin role
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222'; -- Admin in Org A

do $$
declare
  rejected_owner_insert boolean := false;
  rejected_admin_insert boolean := false;
  rejected_admin_self_promote boolean := false;
  rejected_admin_doc_owner_mutation boolean := false;
  rejected_admin_col_creator_mutation boolean := false;
  rejected_null_to_uuid_col boolean := false;
  rejected_uuid_to_null_col boolean := false;
  null_trans_col_id uuid := 'c01a0000-0000-0000-0000-000000000071';
  uuid_trans_col_id uuid := 'c01a0000-0000-0000-0000-000000000072';
  analyst_added boolean;
  u_new_analyst uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  err_msg text;
begin
  -- 5.1 Admin attempts to demote Owner to viewer (filtered by RLS -> 0 rows affected)
  update public.organization_members
  set role = 'viewer'
  where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    and user_id = '11111111-1111-1111-1111-111111111111';

  perform public.__assert(
    (select role from public.organization_members where user_id = '11111111-1111-1111-1111-111111111111') = 'owner',
    'Test 5.1: Admin cannot demote Owner; role remains owner'
  );

  -- 5.2 Admin attempts to promote self to Owner (RLS WITH CHECK rejects new row -> SQLSTATE 42501)
  begin
    update public.organization_members
    set role = 'owner'
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = '22222222-2222-2222-2222-222222222222';
  exception
    when insufficient_privilege then
      rejected_admin_self_promote := true;
  end;

  perform public.__assert(
    rejected_admin_self_promote and
    (select role from public.organization_members where user_id = '22222222-2222-2222-2222-222222222222') = 'admin',
    'Test 5.2: Admin cannot promote self to Owner; role remains admin'
  );

  -- 5.3 Admin attempts to delete Owner
  delete from public.organization_members
  where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    and user_id = '11111111-1111-1111-1111-111111111111';

  perform public.__assert(
    (select count(*) from public.organization_members where user_id = '11111111-1111-1111-1111-111111111111') = 1,
    'Test 5.3: Admin cannot delete Owner; membership row remains'
  );

  -- 5.4 Admin attempts to insert new member as owner
  begin
    insert into public.organization_members (organization_id, user_id, role)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '77777777-7777-7777-7777-777777777777', 'owner');
  exception
    when insufficient_privilege then
      rejected_owner_insert := true;
  end;
  perform public.__assert(rejected_owner_insert, 'Test 5.4: Admin cannot add new member with owner role');

  -- 5.5 Admin attempts to insert new member as admin
  begin
    insert into public.organization_members (organization_id, user_id, role)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '77777777-7777-7777-7777-777777777777', 'admin');
  exception
    when insufficient_privilege then
      rejected_admin_insert := true;
  end;
  perform public.__assert(rejected_admin_insert, 'Test 5.5: Admin cannot add new member with admin role');

  -- 5.6 Admin CAN add new member as analyst (user created in privileged setup)
  insert into public.organization_members (organization_id, user_id, role)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', u_new_analyst, 'analyst');

  select exists (
    select 1 from public.organization_members
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = u_new_analyst
  ) into analyst_added;
  perform public.__assert(analyst_added, 'Test 5.6: Admin can add permitted analyst role');

  -- 5.8 Admin cannot reassign document uploaded_by or collection created_by
  begin
    update public.documents
    set uploaded_by = '22222222-2222-2222-2222-222222222222'
    where id = 'd0ca0000-0000-0000-0000-000000000001';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Document uploaded_by is immutable%' then
        rejected_admin_doc_owner_mutation := true;
      else
        raise;
      end if;
  end;

  begin
    update public.collections
    set created_by = '22222222-2222-2222-2222-222222222222'
    where id = 'c01a0000-0000-0000-0000-000000000001';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Collection created_by is immutable%' then
        rejected_admin_col_creator_mutation := true;
      else
        raise;
      end if;
  end;

  perform public.__assert(
    rejected_admin_doc_owner_mutation and rejected_admin_col_creator_mutation,
    'Test 5.8: Admin cannot reassign document uploaded_by or collection created_by'
  );

  -- 5.9 Admin can update any document and any collection in organization
  update public.documents
  set name = 'Alpha_Confidential_MSA_Admin_Approved.pdf'
  where id = 'd0ca0000-0000-0000-0000-000000000001';

  update public.collections
  set name = 'Alpha Contracts (Admin Verified)'
  where id = 'c01a0000-0000-0000-0000-000000000001';

  perform public.__assert(
    (select name from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 'Alpha_Confidential_MSA_Admin_Approved.pdf' and
    (select name from public.collections where id = 'c01a0000-0000-0000-0000-000000000001') = 'Alpha Contracts (Admin Verified)',
    'Test 5.9: Admin can update any document and any collection in organization'
  );

  -- 5.10 Admin can delete any document and any collection in organization (admin permissions remain intact)
  -- Note: Fixtures 'd0ca...88' and 'c01a...88' were created under privileged setup role with Org A owner as creator
  delete from public.documents where id = 'd0ca0000-0000-0000-0000-000000000088';
  delete from public.collections where id = 'c01a0000-0000-0000-0000-000000000088';

  perform public.__assert(
    (select count(*) from public.documents where id = 'd0ca0000-0000-0000-0000-000000000088') = 0 and
    (select count(*) from public.collections where id = 'c01a0000-0000-0000-0000-000000000088') = 0,
    'Test 5.10: Admin can delete any document and any collection in organization'
  );

  -- 5.11 Attempt transitioning created_by from NULL to authenticated user UUID
  -- Note: Fixture 'c01a...71' was created under privileged setup role with created_by = NULL
  begin
    update public.collections
    set created_by = '22222222-2222-2222-2222-222222222222'
    where id = null_trans_col_id;
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Collection created_by is immutable%' then
        rejected_null_to_uuid_col := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_null_to_uuid_col,
    'Test 5.11: Collection with created_by = NULL cannot be transitioned to authenticated user UUID'
  );

  -- 5.12 Attempt transitioning non-NULL created_by to NULL
  -- Note: Fixture 'c01a...72' was created under privileged setup role with created_by = Org A owner
  begin
    update public.collections
    set created_by = null
    where id = uuid_trans_col_id;
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Collection created_by is immutable%' then
        rejected_uuid_to_null_col := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_uuid_to_null_col,
    'Test 5.12: Collection with non-NULL created_by cannot be transitioned to NULL'
  );

  -- 5.13 Collection ownership values remain strictly unchanged after rejected NULL transitions
  perform public.__assert(
    (select created_by from public.collections where id = null_trans_col_id) is null and
    (select created_by from public.collections where id = uuid_trans_col_id) = '11111111-1111-1111-1111-111111111111',
    'Test 5.13: Collection ownership values remain strictly unchanged after rejected NULL transitions'
  );
end;
$$;

-- 5.7 Viewer attempts to manage members (must fail)
set local role authenticated;
set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444'; -- Viewer in Org A

do $$
declare
  rejected boolean := false;
begin
  begin
    insert into public.organization_members (organization_id, user_id, role)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '88888888-8888-8888-8888-888888888888', 'viewer');
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 5.7: Viewer rejected from managing organization members');
end;
$$;

-- ==============================================================================
-- TEST CASE 6: Tenant Immutability & Last Owner Lifecycle Protection
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111'; -- Owner of Org A

do $$
declare
  rejected_doc_mutation boolean := false;
  rejected_member_mutation boolean := false;
  rejected_member_user_id_mutation boolean := false;
  rejected_self_demote boolean := false;
  rejected_self_delete boolean := false;
  err_msg text;
begin
  -- 6.1 Attempt mutating organization_id on documents
  begin
    update public.documents
    set organization_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    where id = 'd0ca0000-0000-0000-0000-000000000001';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Cross-tenant migration forbidden%' then
        rejected_doc_mutation := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_doc_mutation, 'Test 6.1: Tenant-mutation trigger specifically blocked document organization_id change');

  -- 6.2 Attempt mutating organization_id on organization_members
  begin
    update public.organization_members
    set organization_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = '11111111-1111-1111-1111-111111111111';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Cross-tenant migration forbidden%' then
        rejected_member_mutation := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_member_mutation, 'Test 6.2: Tenant-mutation trigger blocked member organization_id change');

  -- 6.2b Attempt mutating user_id on organization_members (identity immutability)
  begin
    update public.organization_members
    set user_id = '99999999-9999-9999-9999-999999999999'
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = '11111111-1111-1111-1111-111111111111';
  exception
    when sqlstate '55000' then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Membership user_id is immutable%' then
        rejected_member_user_id_mutation := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_member_user_id_mutation, 'Test 6.2b: Identity-immutability trigger blocked member user_id change');

  -- 6.3 Sole owner attempts to demote self to viewer
  begin
    update public.organization_members
    set role = 'viewer'
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = '11111111-1111-1111-1111-111111111111';
  exception
    when check_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Cannot remove or demote the last remaining owner%' or err_msg like '%Organization must have at least one active owner%' then
        rejected_self_demote := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_self_demote, 'Test 6.3: Last-owner protection trigger blocked sole owner self-demotion');

  -- 6.4 Sole owner attempts to delete self
  begin
    delete from public.organization_members
    where organization_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and user_id = '11111111-1111-1111-1111-111111111111';
  exception
    when check_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Cannot remove or demote the last remaining owner%' or err_msg like '%Organization must have at least one active owner%' then
        rejected_self_delete := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_self_delete, 'Test 6.4: Last-owner protection trigger blocked sole owner deletion');
end;
$$;

-- ------------------------------------------------------------------------------
-- Account Deletion & Controlled Referential Action Tests (Option B)
-- Tests 6.5 - 6.8: Auth user deletion cascading to documents and collections,
-- and last-owner preservation during account deletion attempts.
-- ------------------------------------------------------------------------------
reset role;

do $$
declare
  del_user_id uuid := '66666666-6666-6666-6666-666666666666';
  del_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000066';
  del_col_id uuid := 'c01a0000-0000-0000-0000-000000000066';
  last_owner_user_id uuid := '77777777-7777-7777-7777-777777777777';
  rep_owner_user_id uuid := '88888888-8888-8888-8888-888888888888';
  isolated_org_id uuid := 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  rejected_last_owner_account_del boolean := false;
  err_msg text;
begin
  -- 1. Setup isolated disposable fixtures for account deletion test
  insert into auth.users (id, email, aud, role)
  values (del_user_id, 'del_user@test.local', 'authenticated', 'authenticated');

  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (del_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Account_Deletion_Doc.pdf', 'PDF', 100, del_user_id);

  insert into public.collections (id, organization_id, name, created_by)
  values (del_col_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Account_Deletion_Col', del_user_id);

  -- 6.5 Legitimate auth.users deletion permits ON DELETE SET NULL on documents & collections
  delete from auth.users where id = del_user_id;

  perform public.__assert(
    (select uploaded_by from public.documents where id = del_doc_id) is null and
    (select created_by from public.collections where id = del_col_id) is null,
    'Test 6.5: Legitimate auth.users deletion permits ON DELETE SET NULL on documents and collections'
  );

  -- 6.6 Documents and collections remain present after account deletion
  perform public.__assert(
    (select count(*) from public.documents where id = del_doc_id) = 1 and
    (select count(*) from public.collections where id = del_col_id) = 1,
    'Test 6.6: Documents and collections remain present after account deletion'
  );

  -- 2. Setup isolated organization with a single owner to test last-owner account deletion blocking
  insert into auth.users (id, email, aud, role)
  values (last_owner_user_id, 'sole_owner@test.local', 'authenticated', 'authenticated');

  insert into public.organizations (id, name, slug, tier)
  values (isolated_org_id, 'Sole Owner Org', 'sole-owner-org', 'enterprise');

  insert into public.organization_members (organization_id, user_id, role)
  values (isolated_org_id, last_owner_user_id, 'owner');

  -- 6.7 Deletion of an organization last owner remains blocked during account deletion
  begin
    delete from auth.users where id = last_owner_user_id;
  exception
    when check_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Cannot remove or demote the last remaining owner%' then
        rejected_last_owner_account_del := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(
    rejected_last_owner_account_del,
    'Test 6.7: Deletion of an organization last owner remains blocked during account deletion'
  );

  -- 6.8 Account deletion succeeds after ownership has been transferred appropriately
  insert into auth.users (id, email, aud, role)
  values (rep_owner_user_id, 'rep_owner@test.local', 'authenticated', 'authenticated');

  insert into public.organization_members (organization_id, user_id, role)
  values (isolated_org_id, rep_owner_user_id, 'owner');

  delete from auth.users where id = last_owner_user_id;

  perform public.__assert(
    (select count(*) from auth.users where id = last_owner_user_id) = 0 and
    (select count(*) from public.organization_members where organization_id = isolated_org_id and role = 'owner') = 1,
    'Test 6.8: Account deletion succeeds after ownership has been transferred appropriately'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 7: Audit Event Provenance & Immutability (Option 2A Zero Direct Insert)
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  rejected_direct_insert boolean := false;
  rejected_system_event boolean := false;
  rejected_cross_org boolean := false;
  new_event_id uuid;
  logged_user_id uuid;
  logged_role text;
  event_still_exists boolean;
begin
  -- 7.1 Direct client INSERT into audit_events is strictly rejected (Option 2A zero direct insert)
  begin
    insert into public.audit_events (
      organization_id,
      user_id,
      actor_name,
      actor_role,
      event_type,
      action,
      target
    ) values (
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '33333333-3333-3333-3333-333333333333',
      'Analyst User',
      'analyst',
      'review',
      'Direct Insert Attempt',
      'DocAlpha.pdf'
    );
  exception
    when insufficient_privilege then
      rejected_direct_insert := true;
  end;
  perform public.__assert(rejected_direct_insert, 'Test 7.1: Direct client INSERT into audit_events rejected (Option 2A zero direct insert)');

  -- 7.2 Authenticated member logs activity via controlled public.log_audit_event()
  new_event_id := public.log_audit_event(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'review',
    'Verified clause',
    'Alpha_Confidential_MSA.pdf',
    '{"confidence": 98.5}'::jsonb
  );
  perform public.__assert(new_event_id is not null, 'Test 7.2: Authenticated member logs activity via controlled log_audit_event');

  -- 7.3 Verify that user_id and actor_role are derived from database records, not caller claims
  select user_id, actor_role into logged_user_id, logged_role
  from public.audit_events
  where id = new_event_id;

  perform public.__assert(
    logged_user_id = '33333333-3333-3333-3333-333333333333' and logged_role = 'analyst',
    'Test 7.3: log_audit_event enforces authenticated user_id and verified member role'
  );

  -- 7.4 Client callers cannot generate system events
  begin
    perform public.log_audit_event(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'system',
      'Forged System Event',
      'Security Core'
    );
  exception
    when insufficient_privilege then
      rejected_system_event := true;
  end;
  perform public.__assert(rejected_system_event, 'Test 7.4: Client callers cannot generate system audit events');

  -- 7.5 Caller cannot log for an organization where they lack membership
  begin
    perform public.log_audit_event(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', -- Org B
      'review',
      'Cross Tenant Audit',
      'Secrets.xlsx'
    );
  exception
    when insufficient_privilege then
      rejected_cross_org := true;
  end;
  perform public.__assert(rejected_cross_org, 'Test 7.5: log_audit_event rejects logging for non-member organization');

  -- 7.6 Attempt deletion (must be rejected)
  begin
    delete from public.audit_events
    where id = new_event_id;
  exception
    when insufficient_privilege then
      null;
  end;

  -- Confirm the event still exists
  select exists (
    select 1
    from public.audit_events
    where id = new_event_id
  ) into event_still_exists;

  perform public.__assert(
    event_still_exists,
    'Test 7.6: Audit event cannot be deleted by authenticated client'
  );

  -- 7.7 Attempt update (must be rejected)
  begin
    update public.audit_events
    set action = 'Tampered Action'
    where id = new_event_id;
  exception
    when insufficient_privilege then
      null;
  end;

  perform public.__assert(
    (select action from public.audit_events where id = new_event_id)
      = 'Verified clause',
    'Test 7.7: Audit event cannot be modified by authenticated client'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 8: Atomic Organization Provisioning & Ownership Factory
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- User provisioning a new org

do $$
declare
  created_org_id uuid;
  assigned_role public.organization_role;
  audit_count integer;
  rejected_bad_slug boolean := false;
  rejected_duplicate boolean := false;
  err_msg text;
begin
  -- 8.1 Provision organization
  created_org_id := public.create_organization_with_owner(
    'Gamma Innovation Labs',
    'gamma-innovation',
    'growth'
  );
  perform public.__assert(created_org_id is not null, 'Test 8.1: create_organization_with_owner provisions organization and returns UUID');

  -- 8.2 Verify creator is owner
  select role into assigned_role from public.organization_members
  where organization_id = created_org_id
    and user_id = '33333333-3333-3333-3333-333333333333';
  perform public.__assert(assigned_role = 'owner', 'Test 8.2: Provisioner atomically assigned owner role');

  -- 8.3 Verify system audit log entry recorded atomically by create_organization_with_owner
  select count(*) into audit_count from public.audit_events
  where organization_id = created_org_id
    and event_type = 'system'
    and (action = 'organization_created' or action = 'Created workspace organization');
  perform public.__assert(audit_count = 1, 'Test 8.3: Organization provisioning atomically records system audit event');

  -- 8.4 Attempt invalid slug format (requires check_violation / SQLSTATE 23514)
  begin
    perform public.create_organization_with_owner('Bad Slug Org', 'INVALID_SLUG_123', 'enterprise');
  exception
    when check_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Organization slug must contain only lowercase letters%' then
        rejected_bad_slug := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_bad_slug, 'Test 8.4: Organization provisioning rejects invalid slug format');

  -- 8.5 Attempt duplicate slug (requires unique_violation / SQLSTATE 23505)
  begin
    perform public.create_organization_with_owner('Duplicate Slug Org', 'gamma-innovation', 'enterprise');
  exception
    when unique_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%Organization slug already exists%' then
        rejected_duplicate := true;
      else
        raise;
      end if;
  end;
  perform public.__assert(rejected_duplicate, 'Test 8.5: Organization provisioning rejects duplicate slug');
end;
$$;

-- ==============================================================================
-- TEST CASE 9: Processing Jobs Security & Composite Isolation
-- ==============================================================================

-- 9.1 Authorized editor/analyst submits processing job for document in own organization
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  job_a_id uuid := 'a0ba0000-0000-0000-0000-000000000001';
  org_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  doc_a uuid := 'd0ca0000-0000-0000-0000-000000000001';
begin
  insert into public.processing_jobs (id, organization_id, document_id, job_type)
  values (job_a_id, org_a, doc_a, 'ocr');

  perform public.__assert(
    (select count(*) from public.processing_jobs where id = job_a_id) = 1,
    'Test 9.1: Authorized editor can insert processing job for document in own organization'
  );
end;
$$;

-- 9.2 Cross-tenant document reference blocked by composite foreign key
set local role authenticated;
set local request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555'; -- Owner in Org B

do $$
declare
  job_b_id uuid := 'a0bb0000-0000-0000-0000-000000000002';
  org_b uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  doc_a uuid := 'd0ca0000-0000-0000-0000-000000000001'; -- Belongs to Org A
  rejected_cross_fk boolean := false;
  err_msg text;
begin
  begin
    insert into public.processing_jobs (id, organization_id, document_id, job_type)
    values (job_b_id, org_b, doc_a, 'embedding');
  exception
    when foreign_key_violation then
      get stacked diagnostics err_msg = message_text;
      if err_msg like '%fk_processing_jobs_document%' then
        rejected_cross_fk := true;
      else
        raise;
      end if;
  end;

  perform public.__assert(
    rejected_cross_fk,
    'Test 9.2: Composite foreign key specifically blocked processing job referencing foreign tenant document'
  );
end;
$$;

-- 9.3 Non-editor (viewer) processing job submission rejected by RLS
set local role authenticated;
set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444'; -- Viewer in Org A

do $$
declare
  job_viewer_id uuid := 'a0ba0000-0000-0000-0000-000000000003';
  org_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  doc_a uuid := 'd0ca0000-0000-0000-0000-000000000001';
  rejected_viewer boolean := false;
begin
  -- Precondition: Ensure authenticated possesses base table INSERT privilege so that
  -- rejection is genuinely enforced by RLS rather than missing table-level permissions.
  if not has_table_privilege('authenticated', 'public.processing_jobs', 'INSERT') then
    raise exception 'PRECONDITION FAILED: authenticated role lacks base table INSERT privilege on public.processing_jobs. Cannot prove RLS rejection without base table INSERT permission.';
  end if;

  begin
    insert into public.processing_jobs (id, organization_id, document_id, job_type)
    values (job_viewer_id, org_a, doc_a, 'ocr');
  exception
    when insufficient_privilege then
      rejected_viewer := true;
  end;

  perform public.__assert(
    rejected_viewer,
    'Test 9.3: Processing job insertion by Viewer rejected by RLS'
  );
end;
$$;

-- ==============================================================================
-- TEST CASE 10: Storage Strict Path Isolation & Storage RLS Policies
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  is_valid boolean;
  extracted_org uuid;
  extracted_doc uuid;
  invalid_extracted uuid;
  doc_matches boolean;
begin
  -- 10.1 storage_is_valid_path validates 3-segment UUID path
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(is_valid, 'Test 10.1: storage_is_valid_path validates 3-segment UUID path');

  -- 10.2 storage_is_valid_path rejects 2-segment path (missing document ID)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf');
  perform public.__assert(not is_valid, 'Test 10.2: storage_is_valid_path rejects 2-segment path (missing document ID)');

  -- 10.3 storage_is_valid_path rejects 4-segment path (extra subfolder)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/nested/file.pdf');
  perform public.__assert(not is_valid, 'Test 10.3: storage_is_valid_path rejects 4-segment path (extra subfolder)');

  -- 10.4 storage_is_valid_path rejects non-UUID document segment
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf');
  perform public.__assert(not is_valid, 'Test 10.4: storage_is_valid_path rejects non-UUID document segment');

  -- 10.5 storage_is_valid_path rejects path traversal (..)
  is_valid := public.storage_is_valid_path('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/../hack.pdf');
  perform public.__assert(not is_valid, 'Test 10.5: storage_is_valid_path rejects path traversal (..)');

  -- 10.6 Helper parses valid organization UUID
  extracted_org := public.storage_extract_org_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(extracted_org = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'Test 10.6: storage_extract_org_id parses valid organization UUID');

  -- 10.7 Helper safely returns null on non-UUID path
  invalid_extracted := public.storage_extract_org_id('malicious/traversal/file.pdf');
  perform public.__assert(invalid_extracted is null, 'Test 10.7: storage_extract_org_id returns null for non-UUID path');

  -- 10.8 Helper parses valid document UUID
  extracted_doc := public.storage_extract_doc_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/file.pdf');
  perform public.__assert(extracted_doc = 'd0ca0000-0000-0000-0000-000000000001'::uuid, 'Test 10.8: storage_extract_doc_id parses valid document UUID');

  -- 10.9 Helper safely returns null on non-conforming path
  invalid_extracted := public.storage_extract_doc_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf');
  perform public.__assert(invalid_extracted is null, 'Test 10.9: storage_extract_doc_id returns null for non-conforming path');

  -- 10.10 Authorized Org A editor can validate an Org A document
  doc_matches := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  perform public.__assert(doc_matches, 'Test 10.10: Authorized Org A editor can validate an Org A document');

  -- 10.11 Org A editor cannot probe an Org B document (cross-tenant existence oracle blocked)
  doc_matches := public.storage_doc_matches_org('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf');
  perform public.__assert(not doc_matches, 'Test 10.11: Org A editor cannot probe an Org B document');

  -- 10.12 Nonexistent document in organization returns false
  doc_matches := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/00000000-0000-0000-0000-000000000099/file.pdf');
  perform public.__assert(not doc_matches, 'Test 10.12: Nonexistent document in organization returns false');

  -- 10.13 Invalid storage paths return false (non-UUID doc segment, traversal, short path)
  perform public.__assert(
    not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf')
    and not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/../file.pdf')
    and not public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf')
    and not public.storage_doc_matches_org('malicious/traversal/file.pdf'),
    'Test 10.13: Invalid storage paths return false'
  );
end;
$$;

-- 10.14 Authenticated Non-Member cannot probe either organization documents
set local role authenticated;
set local request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999'; -- Non-member

do $$
declare
  probe_org_a boolean;
  probe_org_b boolean;
begin
  probe_org_a := public.storage_doc_matches_org('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf');
  probe_org_b := public.storage_doc_matches_org('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/secrets.pdf');
  perform public.__assert(
    not probe_org_a and not probe_org_b,
    'Test 10.14: Authenticated non-member cannot probe either organization documents'
  );
end;
$$;

-- 10.15-10.21 Storage RLS Negative and Lifecycle Tests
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

  -- 10.15 Analyst upload with invalid document UUID rejected by Storage RLS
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
  perform public.__assert(rejected_invalid_doc, 'Test 10.15: Analyst upload with invalid document UUID rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/00000000-0000-0000-0000-000000000099/file.pdf'
    ),
    'Test 10.15: Invalid document file was not created in storage'
  );

  -- 10.16 Analyst upload with non-UUID document path segment rejected by Storage RLS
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
  perform public.__assert(rejected_non_uuid, 'Test 10.16: Analyst upload with non-UUID document path segment rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/not-a-uuid/file.pdf'
    ),
    'Test 10.16: Non-UUID path file was not created in storage'
  );

  -- 10.17 Analyst upload without document ID rejected by Storage RLS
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
  perform public.__assert(rejected_missing_doc, 'Test 10.17: Analyst upload without document ID rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/file.pdf'
    ),
    'Test 10.17: Missing doc-ID file was not created in storage'
  );

  -- 10.18 Analyst upload with extra path segment rejected by Storage RLS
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
  perform public.__assert(rejected_extra_seg, 'Test 10.18: Analyst upload with extra path segment rejected by Storage RLS');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/subfolder/file.pdf'
    ),
    'Test 10.18: Extra path segment file was not created in storage'
  );

  -- 10.19 Analyst attempts to move Org A object to Org B path in storage.objects
  begin
    update storage.objects
    set name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/stolen.pdf'
    where id = file_a_id;
  exception
    when insufficient_privilege then
      rejected_move := true;
  end;
  perform public.__assert(rejected_move, 'Test 10.19: RLS blocks moving storage object across tenant paths');
  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/d0cb0000-0000-0000-0000-000000000002/stolen.pdf'
    ),
    'Test 10.19: Cross-tenant move did not create target object'
  );
  perform public.__assert(
    exists (
      select 1 from storage.objects
      where id = file_a_id and name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000001/contract.pdf'
    ),
    'Test 10.19: Original storage object retained its path and was not modified'
  );

  -- 10.20 Analyst attempts deleting file owned by Owner (file_a)
  delete from storage.objects where id = file_a_id;
  perform public.__assert(
    (select count(*) from storage.objects where id = file_a_id) = 1,
    'Test 10.20: Non-admin analyst cannot delete storage object owned by another member; file remains intact'
  );

  -- 10.21 Analyst can delete own uploaded file (analyst_file.pdf uploaded in Test 4.6)
  delete from storage.objects
  where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf';

  perform public.__assert(
    not exists (
      select 1 from storage.objects
      where name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/d0ca0000-0000-0000-0000-000000000099/analyst_file.pdf'
    ),
    'Test 10.21: Analyst can delete storage object uploaded by themselves'
  );
end;
$$;

-- 10.22 Admin in Org A can delete files in own path
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222'; -- Admin in Org A

do $$
declare
  file_a_id uuid := 'f0000000-0000-0000-0000-000000000001';
begin
  delete from storage.objects where id = file_a_id;
  perform public.__assert(
    (select count(*) from storage.objects where id = file_a_id) = 0,
    'Test 10.22: Organization admin can delete files within organization storage path'
  );
end;
$$;

-- ==============================================================================
-- ROLLBACK TO ENSURE TEST SUITE LEAVES ZERO DATABASE RESIDUE
-- ==============================================================================
rollback;
