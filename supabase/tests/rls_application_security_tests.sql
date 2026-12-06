-- ==============================================================================
-- DocuMind AI — Application Row Level Security (RLS) Test Suite
-- File: supabase/tests/rls_application_security_tests.sql
-- Description: Automated, repeatable verification of application database security:
--              tenant isolation, role boundaries, member identity immutability,
--              last owner concurrency protection, audit immutability (Option 2A),
--              and atomic organization provisioning.
--
-- SCOPE: Application Database Objects ONLY (public schema).
--        Completely decoupled from Supabase Storage tables and policies.
--        Contains 64 assertions across 9 test cases.
--        Runnable immediately after applying Migration 1 and Migration 2A.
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
-- Setup Test Fixtures: 2 Organizations, 6 Users, Documents, Collections
-- (Zero storage fixtures required)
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

  col_a uuid := 'c01a0000-0000-0000-0000-000000000001';
  col_b uuid := 'c01b0000-0000-0000-0000-000000000002';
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
    (doc_b, org_b, 'Beta_Secret_Financials.xlsx', 'XLSX', 2097152, 'processed', u_outsider_b)
  on conflict do nothing;

  -- 5. Create baseline Collections
  insert into public.collections (id, organization_id, name, created_by)
  values
    (col_a, org_a, 'Alpha Contracts', u_owner_a),
    (col_b, org_b, 'Beta Audits', u_outsider_b)
  on conflict do nothing;
end;
$$;

-- ==============================================================================
-- TEST CASE 1: Anonymous Access (Unauthenticated)
-- Expected: Zero access to documents, collections, organizations, and procedures.
-- ==============================================================================
set local role anon;
set local request.jwt.claim.sub = '';

do $$
declare
  doc_count integer;
  col_count integer;
  org_count integer;
  rejected boolean := false;
  created_id uuid;
begin
  select count(*) into doc_count from public.documents;
  perform public.__assert(doc_count = 0, 'Test 1.1: Anonymous user cannot read any documents');

  select count(*) into col_count from public.collections;
  perform public.__assert(col_count = 0, 'Test 1.2: Anonymous user cannot read any collections');

  select count(*) into org_count from public.organizations;
  perform public.__assert(org_count = 0, 'Test 1.3: Anonymous user cannot read any organizations');

  -- Attempt document insert as anon
  begin
    insert into public.documents (organization_id, name, file_type, file_size_bytes)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anon_Upload.pdf', 'PDF', 100);
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.4: Anonymous document insert rejected by RLS');

  -- Attempt calling organization provisioning as anon (execution must be denied)
  rejected := false;
  begin
    created_id := public.create_organization_with_owner('Anon Org', 'anon-org', 'enterprise');
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.5: Anonymous execution of create_organization_with_owner rejected');

  -- Attempt calling log_audit_event as anon (execution must be denied)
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
  perform public.__assert(rejected, 'Test 1.6: Anonymous execution of log_audit_event rejected');

  -- Attempt direct insert into audit_events as anon (Option 2A zero direct insert)
  rejected := false;
  begin
    insert into public.audit_events (organization_id, actor_name, event_type, action, target)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anon Imposter', 'review', 'Tamper Action', 'Target File');
  exception
    when insufficient_privilege then
      rejected := true;
  end;
  perform public.__assert(rejected, 'Test 1.7: Anonymous direct insert into audit_events rejected (Option 2A zero direct insert)');
end;
$$;

-- ==============================================================================
-- TEST CASE 2: Authenticated User without Organization Membership
-- Expected: User sees 0 documents and cannot insert records.
-- ==============================================================================
set local role authenticated;
set local request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';

do $$
declare
  doc_count integer;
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
  rejected_fk boolean := false;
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
end;
$$;

-- ==============================================================================
-- TEST CASE 4: Role-Based Least Privilege (Viewer vs Analyst)
-- ==============================================================================

-- 4.1-4.3 Viewer in Org A
set local role authenticated;
set local request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444'; -- Viewer in Org A

do $$
declare
  seen_count integer;
  rejected_insert boolean := false;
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
end;
$$;

-- 4.4-4.16 Analyst in Org A (Document Uploader & Collection Creator Ownership Rules)
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333'; -- Analyst in Org A

do $$
declare
  test_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000099';
  test_col_id uuid := 'c01a0000-0000-0000-0000-000000000099';
  null_trans_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000071';
  uuid_trans_doc_id uuid := 'd0ca0000-0000-0000-0000-000000000072';
  doc_created boolean;
  rejected_doc_owner_mutation boolean := false;
  rejected_col_creator_mutation boolean := false;
  rejected_null_to_uuid_doc boolean := false;
  rejected_uuid_to_null_doc boolean := false;
  err_msg text;
begin
  -- 4.4 Analyst can insert document in Org A
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (test_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Analyst_Allowed.pdf', 'PDF', 500, '33333333-3333-3333-3333-333333333333');

  select exists (select 1 from public.documents where id = test_doc_id) into doc_created;
  perform public.__assert(doc_created, 'Test 4.4: Analyst can successfully insert document in own organization');

  -- 4.5 Authorized editor can update document attributes (title, metadata)
  update public.documents
  set name = 'Alpha_Confidential_MSA_Updated.pdf'
  where id = 'd0ca0000-0000-0000-0000-000000000001';

  perform public.__assert(
    (select name from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 'Alpha_Confidential_MSA_Updated.pdf',
    'Test 4.5: Authorized editor can update document attributes'
  );

  -- 4.6 Editor cannot reassign document uploaded_by (ownership takeover prevention)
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
    'Test 4.6: Document uploader-mutation trigger specifically blocked uploaded_by reassign'
  );

  -- 4.7 Non-uploader editor cannot delete another member document (RLS delete policy)
  delete from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001';
  perform public.__assert(
    (select count(*) from public.documents where id = 'd0ca0000-0000-0000-0000-000000000001') = 1,
    'Test 4.7: Non-uploader editor cannot delete another member document; row remains intact'
  );

  -- 4.8 Document uploader can delete their own document
  delete from public.documents where id = test_doc_id;
  perform public.__assert(
    (select count(*) from public.documents where id = test_doc_id) = 0,
    'Test 4.8: Document uploader can delete their own document'
  );

  -- 4.9 Analyst can create own collection
  insert into public.collections (id, organization_id, name, created_by)
  values (test_col_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Analyst_Research', '33333333-3333-3333-3333-333333333333');
  perform public.__assert(
    (select count(*) from public.collections where id = test_col_id) = 1,
    'Test 4.9: Analyst can create own collection'
  );

  -- 4.10 Authorized collection creator can update collection attributes
  update public.collections
  set name = 'Analyst_Research_Renamed'
  where id = test_col_id;
  perform public.__assert(
    (select name from public.collections where id = test_col_id) = 'Analyst_Research_Renamed',
    'Test 4.10: Authorized collection creator can update collection attributes'
  );

  -- 4.11 Editor cannot reassign collection created_by (ownership takeover prevention)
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
    'Test 4.11: Collection creator-mutation trigger specifically blocked created_by reassign'
  );

  -- 4.12 Non-creator editor cannot delete another member collection
  delete from public.collections where id = 'c01a0000-0000-0000-0000-000000000001';
  perform public.__assert(
    (select count(*) from public.collections where id = 'c01a0000-0000-0000-0000-000000000001') = 1,
    'Test 4.12: Non-creator editor cannot delete another member collection; row remains intact'
  );

  -- 4.13 Collection creator can delete their own collection
  delete from public.collections where id = test_col_id;
  perform public.__assert(
    (select count(*) from public.collections where id = test_col_id) = 0,
    'Test 4.13: Collection creator can delete their own collection'
  );

  -- 4.14 Isolated fixture: document with uploaded_by = NULL
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (null_trans_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Doc_Null_Uploader.pdf', 'PDF', 100, null);

  -- 4.14 Attempt transitioning uploaded_by from NULL to authenticated user UUID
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
    'Test 4.14: Document with uploaded_by = NULL cannot be transitioned to authenticated user UUID'
  );

  -- 4.15 Isolated fixture: document with non-NULL uploaded_by
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, uploaded_by)
  values (uuid_trans_doc_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Doc_UUID_Uploader.pdf', 'PDF', 100, '33333333-3333-3333-3333-333333333333');

  -- 4.15 Attempt transitioning non-NULL uploaded_by to NULL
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
    'Test 4.15: Document with non-NULL uploaded_by cannot be transitioned to NULL'
  );

  -- 4.16 Document ownership values remain strictly unchanged after rejected NULL transitions
  perform public.__assert(
    (select uploaded_by from public.documents where id = null_trans_doc_id) is null and
    (select uploaded_by from public.documents where id = uuid_trans_doc_id) = '33333333-3333-3333-3333-333333333333',
    'Test 4.16: Document ownership values remain strictly unchanged after rejected NULL transitions'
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
-- ROLLBACK TO ENSURE TEST SUITE LEAVES ZERO DATABASE RESIDUE
-- ==============================================================================
rollback;
