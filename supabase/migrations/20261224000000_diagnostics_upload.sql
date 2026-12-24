create extension if not exists pg_cron;

create table public.sori_diagnostics (
  installation_id uuid not null,
  session_id text not null,
  kind text not null check (kind in ('session', 'incident')),
  record_id text not null,
  revision bigint not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  app_version text,
  build_version text,
  platform text check (platform in ('ios', 'android')),
  payload jsonb not null,
  primary key (installation_id, session_id, kind, record_id)
);

create index sori_diagnostics_occurred_at_idx on public.sori_diagnostics (occurred_at);
create index sori_diagnostics_build_idx
  on public.sori_diagnostics (app_version, build_version, occurred_at desc);

create table public.sori_diagnostics_daily_usage (
  day date not null,
  installation_id uuid not null,
  bytes bigint not null,
  primary key (day, installation_id)
);

alter table public.sori_diagnostics enable row level security;
alter table public.sori_diagnostics_daily_usage enable row level security;
revoke all on public.sori_diagnostics, public.sori_diagnostics_daily_usage
  from public, anon, authenticated;

create function public.sori_ingest_diagnostics(p_installation uuid, p_records jsonb)
returns text language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
  pending jsonb;
  incoming_bytes bigint;
  total_bytes bigint;
  installation_bytes bigint;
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

  select coalesce(sum(bytes), 0),
         coalesce(sum(bytes) filter (where installation_id = p_installation), 0)
    into total_bytes, installation_bytes
  from public.sori_diagnostics_daily_usage
  where day = today;

  if total_bytes + incoming_bytes > 6 * 1024 * 1024
     or installation_bytes + incoming_bytes > 2 * 1024 * 1024 then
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

  insert into public.sori_diagnostics_daily_usage as usage (day, installation_id, bytes)
  values (today, p_installation, incoming_bytes)
  on conflict (day, installation_id) do update set bytes = usage.bytes + excluded.bytes;

  return 'ok';
end;
$$;

revoke all on function public.sori_ingest_diagnostics(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sori_ingest_diagnostics(uuid, jsonb) to service_role;
grant select, insert, update on public.sori_diagnostics, public.sori_diagnostics_daily_usage
  to service_role;

create view public.sori_diagnostics_storage as
select bytes, bytes >= 100000000 as over_budget
from (select pg_total_relation_size('public.sori_diagnostics'::regclass) as bytes) as size;
revoke all on public.sori_diagnostics_storage from public, anon, authenticated;

create function public.sori_maintain_diagnostics()
returns void language plpgsql set search_path = '' as $$
declare
  storage_bytes bigint;
begin
  delete from public.sori_diagnostics where occurred_at < now() - interval '14 days';
  delete from public.sori_diagnostics_daily_usage
  where day < (now() at time zone 'UTC')::date - 1;

  select bytes into storage_bytes from public.sori_diagnostics_storage where over_budget;
  if found then
    raise warning 'Sori diagnostics storage is % bytes (threshold 100 MB)', storage_bytes;
  end if;
end;
$$;

revoke all on function public.sori_maintain_diagnostics() from public, anon, authenticated;

select cron.schedule(
  'sori-diagnostics-retention',
  '25 4 * * *',
  'select public.sori_maintain_diagnostics()'
);
