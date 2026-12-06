BEGIN;

-- ==============================================================================
-- DocuMind AI — Function Execution Privilege Hardening
-- Migration: 20261204000001_harden_function_privileges.sql
-- Description: Revokes default anon/PUBLIC execution privileges from
--              authenticated-only RPCs and revokes direct client/service_role
--              execution privileges from trigger-only functions.
--              Preserves existing is_org_* membership helper grants for RLS.
-- Pre-req:     20261026000001_initial_multi_tenant_schema.sql,
--              20261026000002a_application_security.sql
-- ==============================================================================

-- 1. Authenticated-only RPCs: revoke PUBLIC and anon, retain authenticated
revoke execute on function public.create_organization_with_owner(text, text, text) from public, anon;
grant execute on function public.create_organization_with_owner(text, text, text) to authenticated;

revoke execute on function public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb) from public, anon;
grant execute on function public.log_audit_event(uuid, public.audit_event_type, text, text, jsonb) to authenticated;

-- 2. Trigger-only functions: revoke direct EXECUTE from PUBLIC, anon, authenticated, and service_role
--    (PostgreSQL function owner retains implicit privileges; triggers do not need caller EXECUTE.)
revoke execute on function public.protect_last_owner() from public, anon, authenticated, service_role;
revoke execute on function public.prevent_tenant_mutation() from public, anon, authenticated, service_role;
revoke execute on function public.prevent_member_identity_mutation() from public, anon, authenticated, service_role;
revoke execute on function public.prevent_document_uploader_mutation() from public, anon, authenticated, service_role;
revoke execute on function public.prevent_collection_creator_mutation() from public, anon, authenticated, service_role;
revoke execute on function public.handle_updated_at() from public, anon, authenticated, service_role;

-- 3. Membership helpers (is_org_member, is_org_admin, is_org_editor, is_org_owner):
--    Existing grants preserved intentionally for RLS policy evaluation.

COMMIT;
