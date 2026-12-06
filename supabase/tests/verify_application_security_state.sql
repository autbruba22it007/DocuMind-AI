-- ==============================================================================
-- DocuMind AI — Application Security Post-Migration Verification Script
-- File: supabase/tests/verify_application_security_state.sql
-- Description: READ-ONLY diagnostic script to inspect actual database state,
--              table/function ownership, RLS configuration, effective privileges,
--              exact function signatures, SECURITY DEFINER audit-insert capability,
--              composite constraints, and application table RLS activation
--              after applying Migration 2A.
--
-- RUN INSTRUCTIONS:
-- Run in Supabase SQL Editor or psql connected to target database.
-- Strictly READ-ONLY: Executes zero DDL/DML, makes zero modifications.
-- Handles missing objects, missing types, and missing roles explicitly without query errors or false passes.
-- Uses safe OID-based privilege resolution (never calls has_*_privilege with missing roles/objects).
-- Safely guards custom types (e.g. public.audit_event_type) using to_regtype before calling to_regprocedure.
-- Matches all 11 SECURITY DEFINER functions by exact signature (argument types).
-- Verifies lifecycle and ownership protection triggers and trigger configurations (exact bitmasks).
-- Verifies composite unique constraints (uq_collections_id_org, uq_documents_id_org).
-- Verifies cross-tenant composite foreign keys (fk_collection_docs_collection, fk_collection_docs_document, fk_processing_jobs_document).
-- Verifies Row Level Security activation (relrowsecurity = true) across all seven core application tables.
-- Detects and reports missing and overloaded functions explicitly.
-- Schema-restricted strictly to public.
-- ==============================================================================

-- 1. INSPECT OBJECT OWNERSHIP, RLS FLAGS & EXACT FUNCTION SIGNATURES
with expected_tables as (
  select 'audit_events'::text as relname
),
table_check as (
  select
    'public.' || e.relname as object_identifier,
    e.relname as object_name,
    'table' as object_type,
    coalesce(pg_get_userbyid(c.relowner), 'MISSING') as object_owner,
    c.relrowsecurity as rls_enabled,
    c.relforcerowsecurity as force_rls_enabled,
    case when c.oid is not null then 1 else 0 end as definition_count,
    case
      when c.oid is null then 'ERROR: Table public.audit_events DOES NOT EXIST'
      when c.relforcerowsecurity then 'WARNING: Force RLS is ON (table owner subject to RLS)'
      when c.relrowsecurity then 'PASS: RLS is ON (table owner bypasses RLS by default)'
      else 'FAIL: Row Level Security is DISABLED (insecure configuration)'
    end as status_verdict
  from expected_tables e
  left join pg_class c on c.relname = e.relname and c.relnamespace = 'public'::regnamespace
),
expected_funcs as (
  select proname, sig_str, req_type from (values
    ('is_org_member', 'public.is_org_member(uuid)', null::text),
    ('is_org_admin', 'public.is_org_admin(uuid)', null::text),
    ('is_org_editor', 'public.is_org_editor(uuid)', null::text),
    ('is_org_owner', 'public.is_org_owner(uuid)', null::text),
    ('create_organization_with_owner', 'public.create_organization_with_owner(text, text, text)', null::text),
    ('log_audit_event', 'public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb)', 'public.audit_event_type'),
    ('prevent_tenant_mutation', 'public.prevent_tenant_mutation()', null::text),
    ('prevent_member_identity_mutation', 'public.prevent_member_identity_mutation()', null::text),
    ('protect_last_owner', 'public.protect_last_owner()', null::text),
    ('prevent_document_uploader_mutation', 'public.prevent_document_uploader_mutation()', null::text),
    ('prevent_collection_creator_mutation', 'public.prevent_collection_creator_mutation()', null::text)
  ) as f(proname, sig_str, req_type)
),
func_check as (
  select
    ef.sig_str as object_identifier,
    ef.proname as object_name,
    'function' as object_type,
    coalesce(pg_get_userbyid(p.proowner), 'MISSING') as object_owner,
    null::boolean as rls_enabled,
    null::boolean as force_rls_enabled,
    coalesce((
      select count(*) from pg_proc p_cnt
      where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
    ), 0) as definition_count,
    case
      when ef.req_type is not null and to_regtype(ef.req_type) is null
        then 'ERROR: Type ' || ef.req_type || ' DOES NOT EXIST (function ' || ef.sig_str || ' cannot resolve)'
      when p.oid is null then 'ERROR: Function ' || ef.sig_str || ' DOES NOT EXIST'
      when (
        select count(*) from pg_proc p_cnt
        where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
      ) > 1 then 'WARNING: Function public.' || ef.proname || ' is OVERLOADED (' || (
        select count(*) from pg_proc p_cnt
        where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
      ) || ' definitions in public schema)'
      when not p.prosecdef then 'FAIL: Function is SECURITY INVOKER (NOT SECURITY DEFINER)'
      else 'PASS: SECURITY DEFINER (owner: ' || pg_get_userbyid(p.proowner) || ', unique signature)'
    end as status_verdict
  from expected_funcs ef
  left join pg_proc p on p.oid = case
    when ef.req_type is not null and to_regtype(ef.req_type) is null then null
    else to_regprocedure(ef.sig_str)
  end
)
select * from table_check
union all
select * from func_check;

-- 2. INSPECT EFFECTIVE TABLE PRIVILEGES ON audit_events (SAFE ROLE & TABLE OID RESOLUTION)
with target_roles as (
  select role_name from (values ('anon'), ('authenticated'), ('postgres'), ('service_role')) as r(role_name)
),
resolved_roles as (
  select
    tr.role_name,
    pr.oid as role_oid
  from target_roles tr
  left join pg_roles pr on pr.rolname = tr.role_name
),
audit_table as (
  select c.oid as table_oid
  from (select 1) dummy
  left join pg_class c on c.relname = 'audit_events' and c.relnamespace = 'public'::regnamespace
)
select
  rr.role_name,
  case
    when rr.role_oid is null then 'ERROR: Role does not exist in database'
    else 'EXISTS'
  end as role_existence,
  case
    when at.table_oid is null or rr.role_oid is null then null
    else has_table_privilege(rr.role_oid, at.table_oid, 'SELECT')
  end as can_select,
  case
    when at.table_oid is null or rr.role_oid is null then null
    else has_table_privilege(rr.role_oid, at.table_oid, 'INSERT')
  end as can_insert,
  case
    when at.table_oid is null or rr.role_oid is null then null
    else has_table_privilege(rr.role_oid, at.table_oid, 'UPDATE')
  end as can_update,
  case
    when at.table_oid is null or rr.role_oid is null then null
    else has_table_privilege(rr.role_oid, at.table_oid, 'DELETE')
  end as can_delete,
  case
    when at.table_oid is null and rr.role_oid is null
      then 'ERROR: Table public.audit_events AND role ' || rr.role_name || ' DO NOT EXIST'
    when at.table_oid is null
      then 'ERROR: Table public.audit_events DOES NOT EXIST'
    when rr.role_oid is null
      then 'SKIPPED: Role ' || rr.role_name || ' does not exist'
    when rr.role_name in ('anon', 'authenticated') and (
      has_table_privilege(rr.role_oid, at.table_oid, 'INSERT') or
      has_table_privilege(rr.role_oid, at.table_oid, 'UPDATE') or
      has_table_privilege(rr.role_oid, at.table_oid, 'DELETE')
    ) then 'FAIL: Client role has direct mutation table privileges'
    when rr.role_name in ('anon', 'authenticated') and has_table_privilege(rr.role_oid, at.table_oid, 'SELECT')
      then 'PASS: Direct client mutations revoked; SELECT permitted'
    when rr.role_name in ('anon', 'authenticated')
      then 'PASS: Direct client mutations revoked'
    when rr.role_name in ('postgres', 'service_role') and has_table_privilege(rr.role_oid, at.table_oid, 'INSERT')
      then 'PASS: Administrative role has table INSERT privilege'
    when rr.role_name in ('postgres', 'service_role')
      then 'WARNING: Administrative role lacks table INSERT privilege'
    else 'INFO'
  end as privilege_audit_verdict
from resolved_roles rr
cross join audit_table at;

-- 3. INSPECT FUNCTION EXECUTION PRIVILEGES (SAFE ROLE & FUNCTION OID RESOLUTION)
with expected_funcs as (
  select proname, sig_str, category, req_type from (values
    ('create_organization_with_owner', 'public.create_organization_with_owner(text, text, text)', 'client_function', null::text),
    ('log_audit_event', 'public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb)', 'client_function', 'public.audit_event_type'),
    ('is_org_member', 'public.is_org_member(uuid)', 'helper_function', null::text),
    ('is_org_admin', 'public.is_org_admin(uuid)', 'helper_function', null::text),
    ('is_org_editor', 'public.is_org_editor(uuid)', 'helper_function', null::text),
    ('is_org_owner', 'public.is_org_owner(uuid)', 'helper_function', null::text),
    ('prevent_tenant_mutation', 'public.prevent_tenant_mutation()', 'trigger_function', null::text),
    ('prevent_member_identity_mutation', 'public.prevent_member_identity_mutation()', 'trigger_function', null::text),
    ('protect_last_owner', 'public.protect_last_owner()', 'trigger_function', null::text),
    ('prevent_document_uploader_mutation', 'public.prevent_document_uploader_mutation()', 'trigger_function', null::text),
    ('prevent_collection_creator_mutation', 'public.prevent_collection_creator_mutation()', 'trigger_function', null::text)
  ) as f(proname, sig_str, category, req_type)
),
resolved_funcs as (
  select
    ef.proname,
    ef.sig_str,
    ef.category,
    ef.req_type,
    p.oid as func_oid,
    (
      select count(*) from pg_proc p_cnt
      where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
    ) as overload_count
  from expected_funcs ef
  left join pg_proc p on p.oid = case
    when ef.req_type is not null and to_regtype(ef.req_type) is null then null
    else to_regprocedure(ef.sig_str)
  end
),
target_roles as (
  select role_name from (values ('anon'), ('authenticated'), ('postgres'), ('service_role')) as r(role_name)
),
resolved_roles as (
  select
    tr.role_name,
    pr.oid as role_oid
  from target_roles tr
  left join pg_roles pr on pr.rolname = tr.role_name
)
select
  rf.sig_str as function_signature,
  rr.role_name,
  case
    when rf.req_type is not null and to_regtype(rf.req_type) is null then 'ERROR: Required type does not exist'
    when rf.func_oid is null then 'ERROR: Function does not exist'
    when rr.role_oid is null then 'SKIPPED: Role does not exist'
    when has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE') then 'GRANTED'
    else 'DENIED'
  end as execute_privilege,
  case
    when rf.req_type is not null and to_regtype(rf.req_type) is null and rr.role_oid is null
      then 'ERROR: Type ' || rf.req_type || ' AND role ' || rr.role_name || ' DO NOT EXIST'
    when rf.req_type is not null and to_regtype(rf.req_type) is null
      then 'ERROR: Type ' || rf.req_type || ' DOES NOT EXIST (signature cannot resolve)'
    when rf.func_oid is null and rr.role_oid is null
      then 'ERROR: Function ' || rf.sig_str || ' AND role ' || rr.role_name || ' DO NOT EXIST'
    when rf.func_oid is null
      then 'ERROR: Function ' || rf.sig_str || ' DOES NOT EXIST'
    when rr.role_oid is null
      then 'SKIPPED: Role ' || rr.role_name || ' does not exist'

    -- 1. Trigger functions: both anon and authenticated must be denied direct execution
    when rf.category = 'trigger_function' and rr.role_name in ('anon', 'authenticated') and has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE')
      then 'FAIL: Direct client execution of trigger function must be revoked'
    when rf.category = 'trigger_function' and rr.role_name in ('anon', 'authenticated')
      then 'PASS: Client execution of trigger function denied'

    -- 2. Client-facing procedures (create_organization_with_owner, log_audit_event):
    -- anon must be denied; authenticated must be granted
    when rf.category = 'client_function' and rr.role_name = 'anon' and has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE')
      then 'FAIL: Anonymous client must NOT have EXECUTE privilege on client-facing function'
    when rf.category = 'client_function' and rr.role_name = 'anon'
      then 'PASS: Anonymous execution denied on client-facing function'
    when rf.category = 'client_function' and rr.role_name = 'authenticated' and has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE')
      then 'PASS: Authenticated client has EXECUTE privilege'
    when rf.category = 'client_function' and rr.role_name = 'authenticated'
      then 'FAIL: Authenticated client lacks EXECUTE privilege on client-facing function'

    -- 3. Security definer helper functions (is_org_member, is_org_admin, is_org_editor, is_org_owner):
    -- Both anon and authenticated must have EXECUTE privilege for RLS policy evaluation
    when rf.category = 'helper_function' and rr.role_name in ('anon', 'authenticated') and has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE')
      then 'PASS: Role (' || rr.role_name || ') has EXECUTE privilege for RLS evaluation'
    when rf.category = 'helper_function' and rr.role_name in ('anon', 'authenticated')
      then 'FAIL: Role (' || rr.role_name || ') lacks required EXECUTE privilege for RLS evaluation'

    -- 4. Administrative roles (postgres, service_role)
    when rr.role_name in ('postgres', 'service_role') and has_function_privilege(rr.role_oid, rf.func_oid, 'EXECUTE')
      then 'PASS: Administrative role has EXECUTE privilege'
    when rr.role_name in ('postgres', 'service_role')
      then 'INFO: Administrative role execution denied or not granted'

    else 'INFO'
  end as execution_audit_verdict
from resolved_funcs rf
cross join resolved_roles rr
order by rf.category, rf.proname, rr.role_name;

-- 4. EVALUATE SECURITY DEFINER AUDIT INSERT CAPABILITY (SAFE OID RESOLUTION)
with audit_table as (
  select
    c.oid as table_oid,
    pg_get_userbyid(c.relowner) as table_owner,
    c.relowner as table_owner_oid,
    c.relrowsecurity as rls_enabled,
    c.relforcerowsecurity as force_rls_enabled
  from (select 1) dummy
  left join pg_class c on c.relname = 'audit_events' and c.relnamespace = 'public'::regnamespace
),
expected_funcs as (
  select proname, sig_str, req_type from (values
    ('log_audit_event', 'public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb)', 'public.audit_event_type'),
    ('create_organization_with_owner', 'public.create_organization_with_owner(text, text, text)', null::text)
  ) as f(proname, sig_str, req_type)
),
func_info as (
  select
    ef.sig_str as func_signature,
    ef.proname as func_name,
    ef.req_type,
    p.oid as func_oid,
    p.proowner as func_owner_oid,
    coalesce(pg_get_userbyid(p.proowner), 'MISSING') as func_owner,
    p.prosecdef as is_secdef,
    r.rolsuper as func_owner_is_superuser,
    r.rolbypassrls as func_owner_has_bypassrls,
    array_to_string(p.proconfig, ', ') as search_path_config,
    (
      select count(*) from pg_proc p_cnt
      where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
    ) as overload_count
  from expected_funcs ef
  left join pg_proc p on p.oid = case
    when ef.req_type is not null and to_regtype(ef.req_type) is null then null
    else to_regprocedure(ef.sig_str)
  end
  left join pg_roles r on r.oid = p.proowner
)
select
  f.func_signature,
  f.func_owner,
  coalesce(t.table_owner, 'MISSING') as audit_table_owner,
  coalesce(t.rls_enabled, false) as audit_table_rls_enabled,
  coalesce(t.force_rls_enabled, false) as audit_table_force_rls_enabled,
  f.overload_count,
  case
    when f.req_type is not null and to_regtype(f.req_type) is null and t.table_oid is null
      then 'ERROR: Type ' || f.req_type || ' AND table public.audit_events DO NOT EXIST'
    when f.req_type is not null and to_regtype(f.req_type) is null
      then 'ERROR: Type ' || f.req_type || ' DOES NOT EXIST (function ' || f.func_signature || ' cannot resolve)'
    when f.func_oid is null and t.table_oid is null
      then 'ERROR: Table public.audit_events AND function ' || f.func_signature || ' DO NOT EXIST'
    when f.func_oid is null
      then 'ERROR: Function ' || f.func_signature || ' DOES NOT EXIST'
    when t.table_oid is null
      then 'ERROR: Table public.audit_events DOES NOT EXIST'
    when f.overload_count > 1
      then 'FAIL: Function is OVERLOADED (' || f.overload_count || ' definitions found in public schema)'
    when not t.rls_enabled
      then 'FAIL: Row Level Security is DISABLED on public.audit_events (insecure configuration: table must have RLS enabled)'
    when not f.is_secdef
      then 'FAIL: Function is not SECURITY DEFINER (executes as caller, subject to client RLS/privilege restrictions)'
    when f.func_owner_oid is null
      then 'ERROR: Function owner role does not exist in database'
    when not has_table_privilege(f.func_owner_oid, t.table_oid, 'INSERT')
      then 'FAIL: Function owner (' || f.func_owner || ') lacks table INSERT privilege on public.audit_events'
    -- Superuser exemption: always bypasses RLS (even if force RLS is on)
    when coalesce(f.func_owner_is_superuser, false) then
      'PASS: Function owner (' || f.func_owner || ') is SUPERUSER (always bypasses RLS, even if FORCE RLS is enabled; possesses INSERT privilege)'
    -- BYPASSRLS exemption: always bypasses RLS (even if force RLS is on)
    when coalesce(f.func_owner_has_bypassrls, false) then
      'PASS: Function owner (' || f.func_owner || ') has BYPASSRLS attribute (always bypasses RLS, even if FORCE RLS is enabled; possesses INSERT privilege)'
    -- Table Owner without FORCE RLS:
    when f.func_owner_oid = t.table_owner_oid and not coalesce(t.force_rls_enabled, false) then
      'PASS: Function owner (' || f.func_owner || ') is TABLE OWNER with FORCE RLS disabled (bypasses RLS by default; possesses table owner INSERT privilege)'
    -- Table Owner WITH FORCE RLS:
    when f.func_owner_oid = t.table_owner_oid and coalesce(t.force_rls_enabled, false) then
      'FAIL: Function owner is TABLE OWNER but FORCE ROW LEVEL SECURITY is enabled (table owner is subject to RLS and blocked by zero-insert policies)'
    -- Function owner is neither superuser, nor BYPASSRLS, nor table owner:
    else
      'FAIL: Function owner (' || f.func_owner || ') is not table owner and lacks superuser/BYPASSRLS privileges (subject to RLS zero-insert policies)'
  end as insert_capability_verdict,
  f.search_path_config
from func_info f
cross join audit_table t;

-- 5. AUDIT SEARCH_PATH ACROSS ALL 11 SECURITY DEFINER FUNCTIONS (EXACT SIGNATURE CHECK)
with expected_funcs as (
  select proname, sig_str, expected_path, req_type from (values
    ('is_org_member', 'public.is_org_member(uuid)', 'search_path=pg_catalog, public, auth', null::text),
    ('is_org_admin', 'public.is_org_admin(uuid)', 'search_path=pg_catalog, public, auth', null::text),
    ('is_org_editor', 'public.is_org_editor(uuid)', 'search_path=pg_catalog, public, auth', null::text),
    ('is_org_owner', 'public.is_org_owner(uuid)', 'search_path=pg_catalog, public, auth', null::text),
    ('create_organization_with_owner', 'public.create_organization_with_owner(text, text, text)', 'search_path=pg_catalog, public, auth', null::text),
    ('log_audit_event', 'public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb)', 'search_path=pg_catalog, public, auth', 'public.audit_event_type'),
    ('prevent_tenant_mutation', 'public.prevent_tenant_mutation()', 'search_path=pg_catalog, public', null::text),
    ('prevent_member_identity_mutation', 'public.prevent_member_identity_mutation()', 'search_path=pg_catalog, public', null::text),
    ('protect_last_owner', 'public.protect_last_owner()', 'search_path=pg_catalog, public', null::text),
    ('prevent_document_uploader_mutation', 'public.prevent_document_uploader_mutation()', 'search_path=pg_catalog, public, auth', null::text),
    ('prevent_collection_creator_mutation', 'public.prevent_collection_creator_mutation()', 'search_path=pg_catalog, public, auth', null::text)
  ) as f(proname, sig_str, expected_path, req_type)
)
select
  ef.sig_str as function_signature,
  coalesce(pg_get_userbyid(p.proowner), 'MISSING') as function_owner,
  coalesce(p.prosecdef, false) as is_security_definer,
  (
    select count(*) from pg_proc p_cnt
    where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
  ) as overload_count,
  ef.expected_path,
  array_to_string(p.proconfig, ', ') as actual_search_path,
  case
    when ef.req_type is not null and to_regtype(ef.req_type) is null
      then 'ERROR: Type ' || ef.req_type || ' DOES NOT EXIST (function ' || ef.sig_str || ' cannot resolve)'
    when p.oid is null then 'ERROR: Function ' || ef.sig_str || ' DOES NOT EXIST'
    when (
      select count(*) from pg_proc p_cnt
      where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
    ) > 1 then 'FAIL: Function public.' || ef.proname || ' is OVERLOADED (' || (
      select count(*) from pg_proc p_cnt
      where p_cnt.proname = ef.proname and p_cnt.pronamespace = 'public'::regnamespace
    ) || ' definitions found in public schema)'
    when not p.prosecdef then 'FAIL: Function is NOT security definer'
    when array_to_string(p.proconfig, ', ') = ef.expected_path then 'PASS: Matches exact expected search_path specification (' || ef.expected_path || ')'
    else 'FAIL: search_path mismatch (expected "' || ef.expected_path || '", found "' || coalesce(array_to_string(p.proconfig, ', '), 'NONE') || '")'
  end as search_path_verdict
from expected_funcs ef
left join pg_proc p on p.oid = case
  when ef.req_type is not null and to_regtype(ef.req_type) is null then null
  else to_regprocedure(ef.sig_str)
end
order by ef.proname;

-- 6. INSPECT LIFECYCLE & MUTATION PROTECTION TRIGGERS (TRIGGER CONFIGURATION VERIFICATION)
with expected_triggers as (
  select * from (values
    ('documents', 'tr_documents_prevent_uploader_mutation', 'prevent_document_uploader_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('collections', 'tr_collections_prevent_creator_mutation', 'prevent_collection_creator_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('documents', 'tr_documents_prevent_tenant_mutation', 'prevent_tenant_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('collections', 'tr_collections_prevent_tenant_mutation', 'prevent_tenant_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('processing_jobs', 'tr_processing_jobs_prevent_tenant_mutation', 'prevent_tenant_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('organization_members', 'tr_org_members_prevent_identity_mutation', 'prevent_member_identity_mutation', 'BEFORE', 'UPDATE', true, 19),
    ('organization_members', 'tr_protect_last_owner', 'protect_last_owner', 'BEFORE', 'UPDATE OR DELETE', true, 27)
  ) as t(table_name, trigger_name, expected_proc, expected_timing, expected_events, is_row_level, expected_tgtype)
),
table_resolution as (
  select
    et.*,
    c.oid as table_oid
  from expected_triggers et
  left join pg_class c on c.relname = et.table_name and c.relnamespace = 'public'::regnamespace
),
proc_resolution as (
  select
    tr.*,
    p.oid as expected_proc_oid
  from table_resolution tr
  left join pg_proc p on p.proname = tr.expected_proc and p.pronamespace = 'public'::regnamespace
),
actual_triggers as (
  select
    pr.*,
    t.oid as trigger_oid,
    t.tgenabled as trigger_enabled,
    t.tgtype as trigger_type_int,
    t.tgfoid as actual_proc_oid,
    p_act.proname as actual_proc_name
  from proc_resolution pr
  left join pg_trigger t on t.tgrelid = pr.table_oid
    and t.tgname = pr.trigger_name
    and not t.tgisinternal
  left join pg_proc p_act on p_act.oid = t.tgfoid
)
select
  'public.' || table_name as target_table,
  trigger_name,
  expected_proc || '()' as expected_function,
  coalesce(actual_proc_name || '()', 'NONE') as actual_function,
  case
    when trigger_type_int is null then 'NONE'
    else
      case when (trigger_type_int & 2) = 2 then 'BEFORE ' else 'AFTER ' end ||
      case
        when (trigger_type_int & 28) = 28 then 'INSERT OR UPDATE OR DELETE'
        when (trigger_type_int & 20) = 20 then 'INSERT OR UPDATE'
        when (trigger_type_int & 24) = 24 then 'UPDATE OR DELETE'
        when (trigger_type_int & 12) = 12 then 'INSERT OR DELETE'
        when (trigger_type_int & 16) = 16 then 'UPDATE'
        when (trigger_type_int & 4) = 4 then 'INSERT'
        when (trigger_type_int & 8) = 8 then 'DELETE'
        else 'OTHER'
      end ||
      case when (trigger_type_int & 1) = 1 then ' (ROW)' else ' (STATEMENT)' end
  end as trigger_action_type,
  case
    when trigger_enabled = 'O' then 'ENABLED (origin/local)'
    when trigger_enabled = 'A' then 'ENABLED (always)'
    when trigger_enabled = 'R' then 'ENABLED (replica only)'
    when trigger_enabled = 'D' then 'DISABLED'
    when trigger_oid is null then 'NOT FOUND'
    else trigger_enabled::text
  end as trigger_status,
  case
    when table_oid is null then 'ERROR: Table public.' || table_name || ' DOES NOT EXIST'
    when expected_proc_oid is null then 'ERROR: Trigger procedure public.' || expected_proc || '() DOES NOT EXIST'
    when trigger_oid is null then 'ERROR: Trigger ' || trigger_name || ' DOES NOT EXIST on public.' || table_name
    when trigger_enabled = 'D' then 'FAIL: Trigger ' || trigger_name || ' is DISABLED (insecure configuration)'
    when trigger_enabled = 'R' then 'FAIL: Trigger ' || trigger_name || ' is set to REPLICA ONLY (does not execute for normal origin-mode operations)'
    when trigger_enabled not in ('O', 'A') then 'FAIL: Trigger ' || trigger_name || ' has invalid enabled state (' || coalesce(trigger_enabled::text, 'NULL') || ')'
    when actual_proc_oid <> expected_proc_oid then 'FAIL: Trigger executes unexpected procedure (' || coalesce(actual_proc_name, 'NULL') || ')'
    when (trigger_type_int & 1) <> 1 then 'FAIL: Trigger is not FOR EACH ROW'
    when (trigger_type_int & 2) <> 2 then 'FAIL: Trigger timing is not BEFORE'
    when (trigger_type_int & 64) = 64 then 'FAIL: Trigger is INSTEAD OF (expected BEFORE)'
    when (trigger_type_int & 32) = 32 then 'FAIL: Trigger includes unexpected TRUNCATE event'
    when (trigger_type_int & 4) = 4 then 'FAIL: Trigger includes unexpected INSERT event'
    when expected_events = 'UPDATE' and (trigger_type_int & 8) = 8
      then 'FAIL: Trigger includes unexpected DELETE event (expected UPDATE only)'
    when expected_events = 'UPDATE' and (trigger_type_int & 16) <> 16
      then 'FAIL: Trigger lacks required UPDATE event'
    when expected_events = 'UPDATE OR DELETE' and not ((trigger_type_int & 24) = 24)
      then 'FAIL: Trigger lacks required UPDATE OR DELETE events'
    when trigger_type_int <> expected_tgtype
      then 'FAIL: Trigger type bitmask mismatch (expected ' || expected_tgtype || ', found ' || trigger_type_int || ')'
    when trigger_enabled in ('O', 'A')
      then 'PASS: Trigger ' || trigger_name || ' is ACTIVE (' || expected_timing || ' ' || expected_events || ' FOR EACH ROW -> ' || expected_proc || '())'
    else 'FAIL: Trigger ' || trigger_name || ' verification failed'
  end as trigger_verification_verdict
from actual_triggers
order by table_name, trigger_name;

-- 7. INSPECT COMPOSITE CONSTRAINTS & APPLICATION TABLE RLS STATUS
  with expected_table_rls as (
    select table_name from (values
      ('organizations'),
      ('organization_members'),
      ('collections'),
      ('documents'),
      ('collection_documents'),
      ('processing_jobs'),
      ('audit_events')
    ) as t(table_name)
  ),
  table_rls_check as (
    select
      'public.' || e.table_name as object_identifier,
      e.table_name as object_name,
      'table_rls' as check_type,
      case
        when c.oid is null then 'TABLE NOT FOUND'
        when c.relrowsecurity and c.relforcerowsecurity then 'RLS ON (FORCE RLS)'
        when c.relrowsecurity then 'RLS ON'
        else 'RLS OFF'
      end as current_definition,
      case
        when c.oid is null then 'ERROR: Table public.' || e.table_name || ' DOES NOT EXIST'
        when not c.relrowsecurity then 'FAIL: Row Level Security is DISABLED on public.' || e.table_name || ' (relrowsecurity = false)'
        when c.relforcerowsecurity then 'PASS: Row Level Security is ACTIVE on public.' || e.table_name || ' (relrowsecurity = true, FORCE RLS = true)'
        else 'PASS: Row Level Security is ACTIVE on public.' || e.table_name || ' (relrowsecurity = true)'
      end as status_verdict
    from expected_table_rls e
    left join pg_class c on c.relname = e.table_name and c.relnamespace = 'public'::regnamespace
  ),
  expected_constraints as (
    select table_name, constraint_name, constraint_type, expected_def from (values
      ('collections', 'uq_collections_id_org', 'u', 'UNIQUE (id, organization_id)'),
      ('documents', 'uq_documents_id_org', 'u', 'UNIQUE (id, organization_id)'),
      ('collection_documents', 'fk_collection_docs_collection', 'f', 'FOREIGN KEY (collection_id, organization_id) REFERENCES collections(id, organization_id) ON DELETE CASCADE'),
      ('collection_documents', 'fk_collection_docs_document', 'f', 'FOREIGN KEY (document_id, organization_id) REFERENCES documents(id, organization_id) ON DELETE CASCADE'),
      ('processing_jobs', 'fk_processing_jobs_document', 'f', 'FOREIGN KEY (document_id, organization_id) REFERENCES documents(id, organization_id) ON DELETE CASCADE')
    ) as c(table_name, constraint_name, constraint_type, expected_def)
  ),
  constraint_check as (
    select
      'public.' || ec.table_name || '.' || ec.constraint_name as object_identifier,
      ec.constraint_name as object_name,
      case ec.constraint_type
        when 'u' then 'composite_unique'
        when 'f' then 'composite_foreign_key'
        else 'constraint'
      end as check_type,
      coalesce(pg_get_constraintdef(con.oid), 'NOT FOUND') as current_definition,
      case
        when c.oid is null then 'ERROR: Target table public.' || ec.table_name || ' DOES NOT EXIST'
        when con.oid is null then 'FAIL: Constraint ' || ec.constraint_name || ' DOES NOT EXIST on public.' || ec.table_name
when con.contype::text <> ec.constraint_type then
  'FAIL: Constraint ' || ec.constraint_name ||
  ' has unexpected type (' || con.contype::text || ')'
        when ec.constraint_type = 'f' and not con.convalidated then 'FAIL: Foreign key exists but is NOT VALIDATED'
        when ec.constraint_type = 'f' and con.confdeltype <> 'c' then 'FAIL: Composite foreign key ' || ec.constraint_name || ' does not have ON DELETE CASCADE action'
        when replace(pg_get_constraintdef(con.oid), 'public.', '') <> ec.expected_def then
          'FAIL: Constraint definition mismatch (expected: ' || ec.expected_def || ', actual: ' || pg_get_constraintdef(con.oid) || ')'
        else 'PASS: Constraint ' || ec.constraint_name || ' is ACTIVE (' || pg_get_constraintdef(con.oid) || ')'
      end as status_verdict
    from expected_constraints ec
    left join pg_class c on c.relname = ec.table_name and c.relnamespace = 'public'::regnamespace
    left join pg_constraint con on con.conrelid = c.oid and con.conname = ec.constraint_name
  )
  select * from table_rls_check
  union all
  select * from constraint_check
  order by check_type desc, object_identifier;
