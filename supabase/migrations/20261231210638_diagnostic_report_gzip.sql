-- Existing reports retain their JSON. New reports keep searchable metadata and gzip.
alter table public.sori_diagnostics add column record_gzip bytea;

create function public.sori_ingest_diagnostics_batch(
  p_installation uuid, p_records jsonb, p_compressed boolean
)
returns text language plpgsql set search_path = '' as $$
declare
  pending jsonb;
  incoming_bytes bigint;
begin
  -- Serialize budget checks with writes so parallel requests share the same limits.
  perform pg_advisory_xact_lock(730015240089);

  select jsonb_agg(item) into pending
  from jsonb_array_elements(p_records) as records(item)
  where not exists (
    select 1 from public.sori_diagnostics as existing
    where existing.installation_id = p_installation
      and existing.session_id = item ->> 'session_id'
      and existing.kind = item ->> 'kind'
      and existing.record_id = item ->> 'record_id'
      and existing.revision >= (item ->> 'revision')::bigint
  );

  if pending is null then
    return 'ok';
  end if;
  if p_compressed then
    -- Measure only new revisions after filtering duplicates under the quota lock.
    if exists (
      select 1 from jsonb_array_elements(pending) as records(item)
      where nullif(item->>'record_gzip', '') is null
    ) then
      return 'invalid';
    end if;
    select sum(octet_length(decode(item->>'record_gzip', 'base64')))
    into incoming_bytes
    from jsonb_array_elements(pending) as records(item);
  else
    incoming_bytes := octet_length(pending::text);
  end if;

  if not public.sori_charge_diagnostic_bytes(p_installation, incoming_bytes) then
    return 'quota';
  end if;

  insert into public.sori_diagnostics as stored (
    installation_id, session_id, kind, record_id, revision, occurred_at,
    app_version, build_version, platform, payload, record_gzip
  )
  select p_installation, input.session_id, input.kind, input.record_id, input.revision,
         least(input.occurred_at, now()), input.app_version, input.build_version, input.platform, input.payload,
         case when p_compressed then decode(input.record_gzip, 'base64') end
  from jsonb_to_recordset(pending) as input (
    session_id text, kind text, record_id text, revision bigint, occurred_at timestamptz,
    app_version text, build_version text, platform text, payload jsonb, record_gzip text
  )
  on conflict (installation_id, session_id, kind, record_id) do update set
    revision = excluded.revision,
    occurred_at = greatest(stored.occurred_at, excluded.occurred_at),
    received_at = now(),
    app_version = coalesce(excluded.app_version, stored.app_version),
    build_version = coalesce(excluded.build_version, stored.build_version),
    platform = coalesce(excluded.platform, stored.platform),
    record_gzip = excluded.record_gzip,
    payload = case when stored.kind = 'session' then
      jsonb_strip_nulls(excluded.payload) || jsonb_strip_nulls(jsonb_build_object(
        'sessionStartedAtMs', coalesce(excluded.payload ->> 'sessionStartedAtMs',
                                        stored.payload ->> 'sessionStartedAtMs')::numeric,
        'model', coalesce(excluded.payload ->> 'model', stored.payload ->> 'model'),
        'osVersion', coalesce(excluded.payload ->> 'osVersion', stored.payload ->> 'osVersion')
      ))
      else excluded.payload end
  where stored.revision < excluded.revision;

  return 'ok';
end;
$$;

revoke all on function public.sori_ingest_diagnostics_batch(uuid, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.sori_ingest_diagnostics_batch(uuid, jsonb, boolean)
  to service_role;

-- Keep the legacy endpoint and accounting for apps that still send JSON.
create or replace function public.sori_ingest_diagnostics(p_installation uuid, p_records jsonb)
returns text language sql set search_path = '' as $$
  select public.sori_ingest_diagnostics_batch(p_installation, p_records, false);
$$;
