BEGIN;

-- ==============================================================================
-- DocuMind AI — P1-A: Forced Reprocessing Failure Preservation
-- Migration: 20261129000001_preserve_reprocess_failure.sql
-- Description: Updates claim_document_extraction() and fail_document_extraction()
--              to preserve previous successful extracted content, character_count,
--              processed_at, and extraction_method when a forced re-extraction
--              attempt fails, while recording the latest error in error_message
--              and clearing error_message only after a new claim succeeds.
-- Pre-req:     20261127000001_document_contents.sql
-- ==============================================================================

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
      extraction_method = case
        when document_contents.processed_at is not null
          and document_contents.extraction_method is not null
          then document_contents.extraction_method
        else null
      end,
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
    extraction_status = case
      when processed_at is not null and extraction_method is not null then 'completed'
      else 'failed'
    end,
    extraction_method = case
      when processed_at is not null and extraction_method is not null then extraction_method
      else coalesce(p_extraction_method, extraction_method)
    end,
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
