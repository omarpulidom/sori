-- Both uploads share the existing daily ledger and its transactional lock.
create function public.sori_charge_diagnostic_bytes(p_installation uuid, p_bytes bigint)
returns boolean language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
  installation_bytes bigint;
begin
  perform pg_advisory_xact_lock(730015240089);

  select coalesce(sum(bytes), 0)
    into installation_bytes
  from public.sori_diagnostics_daily_usage
  where day = today and installation_id = p_installation;

  if installation_bytes + p_bytes > 5 * 1024 * 1024 then
    return false;
  end if;

  insert into public.sori_diagnostics_daily_usage as usage (day, installation_id, bytes)
  values (today, p_installation, p_bytes)
  on conflict (day, installation_id) do update set bytes = usage.bytes + excluded.bytes;
  return true;
end;
$$;

revoke all on function public.sori_charge_diagnostic_bytes(uuid, bigint) from public, anon, authenticated;
grant execute on function public.sori_charge_diagnostic_bytes(uuid, bigint) to service_role;

create or replace function public.sori_ingest_diagnostics(p_installation uuid, p_records jsonb)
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
  incoming_bytes := octet_length(pending::text);

  if not public.sori_charge_diagnostic_bytes(p_installation, incoming_bytes) then
    return 'quota';
  end if;

  insert into public.sori_diagnostics as stored (
    installation_id, session_id, kind, record_id, revision, occurred_at,
    app_version, build_version, platform, payload
  )
  select p_installation, input.session_id, input.kind, input.record_id, input.revision,
         least(input.occurred_at, now()), input.app_version, input.build_version, input.platform, input.payload
  from jsonb_to_recordset(pending) as input (
    session_id text, kind text, record_id text, revision bigint, occurred_at timestamptz,
    app_version text, build_version text, platform text, payload jsonb
  )
  on conflict (installation_id, session_id, kind, record_id) do update set
    revision = excluded.revision,
    occurred_at = greatest(stored.occurred_at, excluded.occurred_at),
    received_at = now(),
    app_version = coalesce(excluded.app_version, stored.app_version),
    build_version = coalesce(excluded.build_version, stored.build_version),
    platform = coalesce(excluded.platform, stored.platform),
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

create table public.sori_diagnostic_journal_chunks (
  installation_id uuid not null,
  session_id text not null,
  first_sequence bigint not null,
  last_sequence bigint not null,
  first_at timestamptz not null,
  last_at timestamptz not null,
  received_at timestamptz not null default now(),
  event_count integer not null,
  dropped_count bigint not null,
  missing_before bigint not null,
  missing_ranges jsonb not null,
  raw_bytes integer not null,
  gzip bytea not null,
  gzip_bytes integer generated always as (octet_length(gzip)) stored,
  primary key (installation_id, session_id, first_sequence),
  check (first_sequence > 0 and last_sequence >= first_sequence),
  check (first_at <= last_at),
  check (event_count between 1 and 256 and event_count <= last_sequence - first_sequence + 1),
  check (dropped_count >= 0 and missing_before >= 0),
  check (jsonb_typeof(missing_ranges) = 'array'),
  check (raw_bytes between 1 and 192 * 1024 and gzip_bytes between 1 and 192 * 1024)
);

create index sori_diagnostic_journal_retention_idx on public.sori_diagnostic_journal_chunks (last_at);
alter table public.sori_diagnostic_journal_chunks enable row level security;
revoke all on public.sori_diagnostic_journal_chunks from public, anon, authenticated;
grant select, insert on public.sori_diagnostic_journal_chunks to service_role;

create function public.sori_ingest_diagnostic_journal(
  p_installation uuid, p_session text, p_first_sequence bigint, p_last_sequence bigint,
  p_first_at timestamptz, p_last_at timestamptz, p_event_count integer, p_dropped_count bigint,
  p_missing_ranges jsonb, p_gzip text, p_raw_bytes integer
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  confirmed bigint;
  compressed bytea;
begin
  perform pg_advisory_xact_lock(730015240089);
  select last_sequence into confirmed
  from public.sori_diagnostic_journal_chunks
  where installation_id = p_installation and session_id = p_session
  order by first_sequence desc limit 1;
  confirmed := coalesce(confirmed, 0);

  -- A reply might have been lost, or a retried block may now include more events.
  -- In both cases return the cursor so the client can send only the unseen suffix.
  if p_first_sequence <= confirmed then
    return jsonb_build_object('status', 'ok', 'confirmedThrough', confirmed);
  end if;

  compressed := decode(p_gzip, 'base64');
  if not public.sori_charge_diagnostic_bytes(p_installation, octet_length(compressed)) then
    return jsonb_build_object('status', 'quota');
  end if;

  insert into public.sori_diagnostic_journal_chunks (
    installation_id, session_id, first_sequence, last_sequence, first_at, last_at,
    event_count, dropped_count, missing_before, missing_ranges, raw_bytes, gzip
  ) values (
    p_installation, p_session, p_first_sequence, p_last_sequence,
    least(p_first_at, now()), least(p_last_at, now()),
    p_event_count, p_dropped_count, p_first_sequence - confirmed - 1, p_missing_ranges, p_raw_bytes,
    compressed
  );
  return jsonb_build_object('status', 'ok', 'confirmedThrough', p_last_sequence);
end;
$$;

revoke all on function public.sori_ingest_diagnostic_journal(
  uuid, text, bigint, bigint, timestamptz, timestamptz, integer, bigint, jsonb, text, integer
) from public, anon, authenticated;
grant execute on function public.sori_ingest_diagnostic_journal(
  uuid, text, bigint, bigint, timestamptz, timestamptz, integer, bigint, jsonb, text, integer
) to service_role;

create view public.sori_diagnostic_journal_sessions as
with journal as (
  select installation_id, session_id, min(first_sequence) as first_stored_sequence,
         max(last_sequence) as confirmed_through, max(last_at) as last_event_at,
         max(received_at) as last_received_at, sum(event_count) as stored_events,
         sum(dropped_count) as dropped_events,
         sum(missing_before + last_sequence - first_sequence + 1 - event_count) as missing_sequences,
         sum(gzip_bytes) as compressed_bytes
  from public.sori_diagnostic_journal_chunks
  group by installation_id, session_id
), summaries as (
  select installation_id, session_id, app_version, build_version, platform,
         revision as reported_through, occurred_at as reported_at
  from public.sori_diagnostics where kind = 'session'
)
select installation_id, session_id, app_version, build_version, platform,
       first_stored_sequence, coalesce(confirmed_through, 0) as confirmed_through,
       reported_through, reported_at, last_event_at, last_received_at,
       coalesce(stored_events, 0) as stored_events, coalesce(dropped_events, 0) as dropped_events,
       coalesce(missing_sequences, 0) as missing_sequences, coalesce(compressed_bytes, 0) as compressed_bytes,
       greatest(reported_through - coalesce(confirmed_through, 0), 0) as sequences_after_cursor
from summaries full join journal using (installation_id, session_id);

revoke all on public.sori_diagnostic_journal_sessions from public, anon, authenticated;
grant select on public.sori_diagnostic_journal_sessions to service_role;

create or replace view public.sori_diagnostics_storage as
select bytes, bytes >= 100000000 as over_budget
from (
  select pg_total_relation_size('public.sori_diagnostics'::regclass)
       + pg_total_relation_size('public.sori_diagnostic_journal_chunks'::regclass) as bytes
) as size;

create or replace function public.sori_maintain_diagnostics()
returns void language plpgsql set search_path = '' as $$
declare
  storage_bytes bigint;
begin
  delete from public.sori_diagnostics where occurred_at < now() - interval '14 days';
  delete from public.sori_diagnostic_journal_chunks where last_at < now() - interval '14 days';
  delete from public.sori_diagnostics_daily_usage
  where day < (now() at time zone 'UTC')::date - 1;

  select bytes into storage_bytes from public.sori_diagnostics_storage where over_budget;
  if found then
    raise warning 'Sori diagnostics storage is % bytes (threshold 100 MB)', storage_bytes;
  end if;
end;
$$;
