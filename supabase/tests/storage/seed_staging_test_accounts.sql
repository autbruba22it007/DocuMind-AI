-- ==============================================================================
-- DocuMind AI — Staging Database Fixture Provisioning Script
-- File: supabase/tests/storage/seed_staging_test_accounts.sql
--
-- Description:
-- Provisions application-level fixtures (organizations, memberships, and document
-- metadata) required for Storage API deletion and RLS integration tests in a
-- STAGING or LOCAL Supabase database.
--
-- ARCHITECTURAL SEPARATION & LEAST PRIVILEGE:
-- 1. Direct manipulation of `auth.users` and `auth.identities` has been REMOVED.
--    Auth account creation is handled exclusively via the official Supabase Auth Admin API:
--    `supabase/tests/storage/provision_staging_auth_accounts.ts`.
-- 2. Contains ZERO passwords or bcrypt hashes.
-- 3. Performs read-only preflight verification BEFORE any write:
--    - Verifies all 5 required test users exist in `auth.users` with matching UUID AND email.
--    - Fails closed if either target organization UUID or slug already exists.
--    - Fails closed if any of the 5 target (organization_id, user_id) memberships already exists.
--    - Fails closed if either target document UUID already exists.
-- 4. Uses plain INSERT statements (no ON CONFLICT DO UPDATE) inside one atomic DO block.
--
-- STAGING PROJECT GUARD LIMITATION:
-- PostgreSQL inside Supabase does not expose the platform project reference
-- (`ghsvyrqjhofhcyjvxqqj`) via reliable database metadata (`current_database()` is `postgres`
-- across projects). Operators MUST verify the target connection is `ghsvyrqjhofhcyjvxqqj`
-- before execution.
--
-- DO NOT RUN ON PRODUCTION.
-- ==============================================================================

do $$
declare
  u_owner_a    uuid := '11111111-1111-1111-1111-111111111111';
  u_admin_a    uuid := '22222222-2222-2222-2222-222222222222';
  u_analyst_a  uuid := '33333333-3333-3333-3333-333333333333';
  u_viewer_a   uuid := '44444444-4444-4444-4444-444444444444';
  u_outsider_b uuid := '55555555-5555-5555-5555-555555555555';

  org_a        uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  org_b        uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  slug_a       text := 'tenant-alpha-staging';
  slug_b       text := 'tenant-beta-staging';

  doc_a        uuid := 'd0ca0000-0000-0000-0000-000000000001';
  doc_b        uuid := 'd0cb0000-0000-0000-0000-000000000002';

  missing_users text[];
  collisions    text[];
begin
  -- ---------------------------------------------------------------------------
  -- 1. READ-ONLY PREFLIGHT CHECK: VERIFY AUTH USERS EXIST (UUID + EMAIL)
  -- Fail closed if any required user was not provisioned via the Auth Admin API
  -- ---------------------------------------------------------------------------
  missing_users := array[]::text[];

  if not exists (select 1 from auth.users where id = u_owner_a and lower(email) = 'owner_a@test.local') then
    missing_users := array_append(missing_users, 'Owner A (' || u_owner_a::text || ' / owner_a@test.local)');
  end if;
  if not exists (select 1 from auth.users where id = u_admin_a and lower(email) = 'admin_a@test.local') then
    missing_users := array_append(missing_users, 'Admin A (' || u_admin_a::text || ' / admin_a@test.local)');
  end if;
  if not exists (select 1 from auth.users where id = u_analyst_a and lower(email) = 'analyst_a@test.local') then
    missing_users := array_append(missing_users, 'Analyst A (' || u_analyst_a::text || ' / analyst_a@test.local)');
  end if;
  if not exists (select 1 from auth.users where id = u_viewer_a and lower(email) = 'viewer_a@test.local') then
    missing_users := array_append(missing_users, 'Viewer A (' || u_viewer_a::text || ' / viewer_a@test.local)');
  end if;
  if not exists (select 1 from auth.users where id = u_outsider_b and lower(email) = 'outsider_b@test.local') then
    missing_users := array_append(missing_users, 'Outsider B (' || u_outsider_b::text || ' / outsider_b@test.local)');
  end if;

  if array_length(missing_users, 1) > 0 then
    raise exception 'PREFLIGHT CHECK FAILED: The following test users (UUID + email) are missing from auth.users: %. Please run `node --experimental-strip-types supabase/tests/storage/provision_staging_auth_accounts.ts` first before running this script.',
      array_to_string(missing_users, ', ');
  end if;

  raise notice '[PREFLIGHT PASSED] All 5 required test users (UUID + email) verified in auth.users.';

  -- ---------------------------------------------------------------------------
  -- 2. READ-ONLY COLLISION CHECKS: ORGANIZATIONS, MEMBERSHIPS, DOCUMENTS
  -- Fail closed if any target UUID, slug, or membership pair already exists.
  -- ---------------------------------------------------------------------------
  collisions := array[]::text[];

  -- 2a. Organization UUID & slug collisions
  if exists (select 1 from public.organizations where id = org_a) then
    collisions := array_append(collisions, 'organization id ' || org_a::text);
  end if;
  if exists (select 1 from public.organizations where id = org_b) then
    collisions := array_append(collisions, 'organization id ' || org_b::text);
  end if;
  if exists (select 1 from public.organizations where slug = slug_a) then
    collisions := array_append(collisions, 'organization slug ' || slug_a);
  end if;
  if exists (select 1 from public.organizations where slug = slug_b) then
    collisions := array_append(collisions, 'organization slug ' || slug_b);
  end if;

  -- 2b. Membership (organization_id, user_id) collisions
  if exists (select 1 from public.organization_members where organization_id = org_a and user_id = u_owner_a) then
    collisions := array_append(collisions, 'membership (' || org_a::text || ', ' || u_owner_a::text || ')');
  end if;
  if exists (select 1 from public.organization_members where organization_id = org_a and user_id = u_admin_a) then
    collisions := array_append(collisions, 'membership (' || org_a::text || ', ' || u_admin_a::text || ')');
  end if;
  if exists (select 1 from public.organization_members where organization_id = org_a and user_id = u_analyst_a) then
    collisions := array_append(collisions, 'membership (' || org_a::text || ', ' || u_analyst_a::text || ')');
  end if;
  if exists (select 1 from public.organization_members where organization_id = org_a and user_id = u_viewer_a) then
    collisions := array_append(collisions, 'membership (' || org_a::text || ', ' || u_viewer_a::text || ')');
  end if;
  if exists (select 1 from public.organization_members where organization_id = org_b and user_id = u_outsider_b) then
    collisions := array_append(collisions, 'membership (' || org_b::text || ', ' || u_outsider_b::text || ')');
  end if;

  -- 2c. Document UUID collisions
  if exists (select 1 from public.documents where id = doc_a) then
    collisions := array_append(collisions, 'document id ' || doc_a::text);
  end if;
  if exists (select 1 from public.documents where id = doc_b) then
    collisions := array_append(collisions, 'document id ' || doc_b::text);
  end if;

  if array_length(collisions, 1) > 0 then
    raise exception 'COLLISION CHECK FAILED: Refusing to overwrite existing records: %.',
      array_to_string(collisions, ', ');
  end if;

  raise notice '[PREFLIGHT PASSED] Zero organization, membership, or document collisions detected.';

  -- ---------------------------------------------------------------------------
  -- 3. PROVISION TEST ORGANIZATIONS (FAIL-CLOSED INSERT)
  -- ---------------------------------------------------------------------------
  insert into public.organizations (id, name, slug, tier)
  values
    (org_a, 'Tenant Alpha Staging', slug_a, 'enterprise'),
    (org_b, 'Tenant Beta Staging', slug_b, 'enterprise');

  raise notice '[FIXTURES] Organizations inserted.';

  -- ---------------------------------------------------------------------------
  -- 4. PROVISION ORGANIZATION MEMBERSHIPS (FAIL-CLOSED INSERT)
  -- ---------------------------------------------------------------------------
  insert into public.organization_members (organization_id, user_id, role)
  values
    (org_a, u_owner_a, 'owner'),
    (org_a, u_admin_a, 'admin'),
    (org_a, u_analyst_a, 'analyst'),
    (org_a, u_viewer_a, 'viewer'),
    (org_b, u_outsider_b, 'owner');

  raise notice '[FIXTURES] Organization memberships inserted.';

  -- ---------------------------------------------------------------------------
  -- 5. SEED BASELINE DOCUMENT METADATA (FAIL-CLOSED INSERT)
  -- ---------------------------------------------------------------------------
  insert into public.documents (id, organization_id, name, file_type, file_size_bytes, status, uploaded_by)
  values
    (doc_a, org_a, 'Alpha_Baseline_Contract.pdf', 'PDF', 1048576, 'processed', u_owner_a),
    (doc_b, org_b, 'Beta_Baseline_Financials.xlsx', 'XLSX', 2097152, 'processed', u_outsider_b);

  raise notice '[FIXTURES] Baseline document metadata records inserted.';
  raise notice 'STAGING FIXTURE SETUP COMPLETE: All database fixtures ready for staging regression testing.';
end;
$$;
