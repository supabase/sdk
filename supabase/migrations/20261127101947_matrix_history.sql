-- History of the capability matrix: one row per day, feature and SDK.
-- See historic-data.md at the repository root for the design.

create schema matrix_history;

create type matrix_history.cell_status as enum (
  'implemented', 'partially_implemented', 'not_implemented', 'not_applicable'
);

-- How a day's rows were produced.
create type matrix_history.day_origin as enum (
  'recorded',   -- a deploy run observed this day
  'filled',     -- no run that day: the next run copied the day before
  'backfilled'  -- reconstructed from git history
);

create table matrix_history.languages (
  id smallint generated always as identity primary key,
  slug text not null unique                -- 'javascript', 'flutter', ...
);

create table matrix_history.features (
  id integer generated always as identity primary key,
  key text not null unique,                -- 'auth.sign_in.sign_in_with_password'
  area text generated always as (split_part(key, '.', 1)) stored
);

-- One row per day.
create table matrix_history.days (
  day date primary key,
  origin matrix_history.day_origin not null,
  recorded_at timestamptz not null,        -- the last run that wrote this day
  registry_sha text,                       -- supabase/sdk commit
  parity jsonb                             -- ParityReport the site published
);

-- One row per day and SDK: the compliance file that day's cells came from.
create table matrix_history.daily_sources (
  day date not null references matrix_history.days (day),
  language_id smallint not null references matrix_history.languages (id),
  commit_sha text,                         -- last commit of sdk-compliance.yaml
  carried_forward boolean not null,        -- didn't load: cells copied from the day before
  primary key (day, language_id)
);

-- One row per day, feature and SDK.
create table matrix_history.daily_cells (
  day date not null,
  feature_id integer not null references matrix_history.features (id),
  language_id smallint not null,
  status matrix_history.cell_status not null,
  symbol_count smallint not null,
  note text,
  primary key (day, feature_id, language_id),
  foreign key (day, language_id)
    references matrix_history.daily_sources (day, language_id)
);

alter table matrix_history.languages enable row level security;
alter table matrix_history.features enable row level security;
alter table matrix_history.days enable row level security;
alter table matrix_history.daily_sources enable row level security;
alter table matrix_history.daily_cells enable row level security;

insert into matrix_history.languages (slug) values
  ('javascript'), ('flutter'), ('python'), ('swift'), ('csharp'), ('go'),
  ('kotlin');

-- A row wherever a cell differs from the day before, including its first day.
create view matrix_history.cell_changes as
select day, feature_id, language_id, status, symbol_count, note
from (
  select c.*,
         lag(c.day) over w as previous_day,
         lag(c.status) over w as previous_status,
         lag(c.symbol_count) over w as previous_symbol_count,
         lag(c.note) over w as previous_note
  from matrix_history.daily_cells c
  window w as (partition by c.feature_id, c.language_id order by c.day)
) t
where previous_day is distinct from day - 1
   or (status, symbol_count, note)
      is distinct from (previous_status, previous_symbol_count, previous_note);

-- The days on which features joined or left the registry.
create view matrix_history.registry_changes as
with presence as (
  select distinct day, feature_id from matrix_history.daily_cells
),
neighbours as (
  select feature_id, day,
         lag(day) over w as previous_day,
         lead(day) over w as next_day
  from presence
  window w as (partition by feature_id order by day)
)
select feature_id, day, true as added
from neighbours
where previous_day is distinct from day - 1
union all
select feature_id, day + 1, false
from neighbours
where next_day is distinct from day + 1
  and day < (select max(day) from matrix_history.days);

create function public.record_matrix_day(state jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _day date := coalesce((state ->> 'day')::date, (now() at time zone 'utc')::date);
  _origin matrix_history.day_origin :=
    coalesce(state ->> 'origin', 'recorded')::matrix_history.day_origin;
  _previous date;
  _filled integer := 0;
  _written integer;
begin
  -- The deploy workflow already runs one build at a time; this makes the
  -- function safe on its own.
  perform pg_advisory_xact_lock(hashtext('matrix_history.record'));

  -- A reconstruction never replaces a day that a run observed.
  if _origin = 'backfilled' and exists (
    select 1 from matrix_history.days where day = _day and origin = 'recorded'
  ) then
    return jsonb_build_object('skipped', true);
  end if;

  select max(day) into _previous from matrix_history.days where day < _day;

  -- Days without a run: copy the last known day forward.
  if _origin = 'recorded' and _previous < _day - 1 then
    insert into matrix_history.days (day, origin, recorded_at)
    select _previous + i, 'filled', now()
    from generate_series(1, _day - _previous - 1) as i;
    get diagnostics _filled = row_count;

    insert into matrix_history.daily_sources
      (day, language_id, commit_sha, carried_forward)
    select _previous + i, s.language_id, s.commit_sha, true
    from matrix_history.daily_sources s
    cross join generate_series(1, _day - _previous - 1) as i
    where s.day = _previous;

    insert into matrix_history.daily_cells
      (day, feature_id, language_id, status, symbol_count, note)
    select _previous + i, c.feature_id, c.language_id, c.status, c.symbol_count, c.note
    from matrix_history.daily_cells c
    cross join generate_series(1, _day - _previous - 1) as i
    where c.day = _previous;

    _previous := _day - 1;
  end if;

  insert into matrix_history.features (key)
  select jsonb_array_elements_text(state -> 'features')
  on conflict (key) do nothing;

  insert into matrix_history.languages (slug)
  select jsonb_object_keys(state -> 'sdks')
  on conflict (slug) do nothing;

  insert into matrix_history.days (day, origin, recorded_at, registry_sha, parity)
  values (_day, _origin, now(), state ->> 'registry_sha', state -> 'parity')
  on conflict (day) do update
  set origin = excluded.origin,
      recorded_at = excluded.recorded_at,
      registry_sha = excluded.registry_sha,
      parity = excluded.parity;

  create temporary table registry on commit drop as
  select f.id, f.key
  from matrix_history.features f
  where f.key in (select jsonb_array_elements_text(state -> 'features'));

  create temporary table loaded on commit drop as
  select l.id as language_id, sdk.body
  from jsonb_each(state -> 'sdks') as sdk (slug, body)
  join matrix_history.languages l on l.slug = sdk.slug;

  -- SDKs whose file loaded in this run: today's state comes from the payload.
  insert into matrix_history.daily_sources
    (day, language_id, commit_sha, carried_forward)
  select _day, language_id, body ->> 'commit', false
  from pg_temp.loaded
  on conflict (day, language_id) do update
  set commit_sha = excluded.commit_sha,
      carried_forward = false;

  insert into matrix_history.daily_cells as c
    (day, feature_id, language_id, status, symbol_count, note)
  select _day, r.id, ld.language_id,
         coalesce(ld.body -> 'cells' -> r.key ->> 0, 'not_implemented')::matrix_history.cell_status,
         coalesce((ld.body -> 'cells' -> r.key ->> 1)::smallint, 0),
         ld.body -> 'cells' -> r.key ->> 2
  from pg_temp.registry r
  cross join pg_temp.loaded ld
  on conflict (day, feature_id, language_id) do update
  set status = excluded.status,
      symbol_count = excluded.symbol_count,
      note = excluded.note
  where (c.status, c.symbol_count, c.note)
        is distinct from (excluded.status, excluded.symbol_count, excluded.note);
  get diagnostics _written = row_count;

  -- SDKs that reported before but didn't load in this run: keep what an
  -- earlier run wrote today, or else copy the previous day, flagged.
  insert into matrix_history.daily_sources
    (day, language_id, commit_sha, carried_forward)
  select _day, s.language_id, s.commit_sha, true
  from matrix_history.daily_sources s
  where s.day = _previous
    and s.language_id not in (select language_id from pg_temp.loaded)
  on conflict (day, language_id) do nothing;

  insert into matrix_history.daily_cells
    (day, feature_id, language_id, status, symbol_count, note)
  select _day, r.id, s.language_id,
         coalesce(p.status, 'not_implemented'),
         coalesce(p.symbol_count, 0),
         p.note
  from matrix_history.daily_sources s
  cross join pg_temp.registry r
  left join matrix_history.daily_cells p
    on p.day = _previous and p.feature_id = r.id and p.language_id = s.language_id
  where s.day = _day and s.carried_forward
  on conflict (day, feature_id, language_id) do nothing;

  -- Features that left the registry since an earlier run today.
  delete from matrix_history.daily_cells c
  where c.day = _day
    and c.feature_id not in (select id from pg_temp.registry);

  return jsonb_build_object('cells_written', _written, 'days_filled', _filled);
end;
$$;

create function public.export_matrix_history()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'languages', (select jsonb_agg(jsonb_build_array(id, slug)) from matrix_history.languages),
    'features', (select jsonb_agg(jsonb_build_array(id, key)) from matrix_history.features),
    'registry', (
      select coalesce(jsonb_agg(jsonb_build_array(day, feature_id, added)), '[]')
      from matrix_history.registry_changes
    ),
    'cells', (
      select coalesce(jsonb_agg(jsonb_build_array(day, feature_id, language_id, status, symbol_count)), '[]')
      from matrix_history.cell_changes
    ),
    'carried', (
      select coalesce(jsonb_agg(jsonb_build_array(day, language_id)), '[]')
      from matrix_history.daily_sources
      where carried_forward
    ),
    'backfilled_until', (
      select max(day) from matrix_history.days where origin = 'backfilled'
    ),
    'last_day', (select max(day) from matrix_history.days)
  );
$$;

revoke execute on function public.record_matrix_day(jsonb) from public, anon, authenticated;
revoke execute on function public.export_matrix_history() from public, anon, authenticated;
grant execute on function public.record_matrix_day(jsonb) to service_role;
grant execute on function public.export_matrix_history() to service_role;
