create schema if not exists care_private;
revoke all on schema care_private from public;
grant usage on schema care_private to authenticated;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  demo_clock timestamptz
);
create table public.memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households,
  name text not null,
  unique (household_id, user_id)
);
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null unique references public.households,
  name text not null,
  unique (household_id, id)
);
create table public.medications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  patient_id uuid not null,
  name text not null,
  appearance text not null check (appearance in ('vitamin','tablet','evening')),
  foreign key (household_id, patient_id) references public.patients(household_id, id),
  unique (household_id, id)
);
create table public.doses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  medication_id uuid not null,
  scheduled_at timestamptz not null,
  owner_id uuid,
  recorded_at timestamptz,
  unique (medication_id, scheduled_at),
  unique (household_id, id),
  foreign key (household_id, medication_id) references public.medications(household_id, id),
  foreign key (household_id, owner_id) references public.memberships(household_id, user_id),
  check (recorded_at is null or (owner_id is not null and recorded_at >= scheduled_at))
);
create table public.dose_events (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  dose_id uuid not null,
  actor_id uuid not null,
  kind text not null check (kind in ('claim','confirm')),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (dose_id, kind),
  foreign key (household_id, dose_id) references public.doses(household_id, id) on delete cascade,
  foreign key (household_id, actor_id) references public.memberships(household_id, user_id)
);

-- Keep the membership lookup outside its own RLS policy to avoid recursion.
create function care_private.my_household() returns uuid
language sql stable security definer set search_path = '' as $$
  select household_id from public.memberships where user_id = (select auth.uid())
$$;
revoke all on function care_private.my_household() from public, anon;
grant execute on function care_private.my_household() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['households','memberships','patients','medications','doses','dose_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy household_read on public.%I for select to authenticated using (%I = (select care_private.my_household()))',
      t, case when t = 'households' then 'id' else 'household_id' end);
  end loop;
end $$;

-- A single MVCC snapshot keeps all three tabs consistent, including zero-dose days.
create function public.care_snapshot() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'household', h.name, 'id', h.id, 'now', coalesce(h.demo_clock, now()), 'demo', h.demo_clock is not null,
    'patient', (select p.name from public.patients p where p.household_id = h.id),
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.name) from public.memberships m where m.household_id = h.id), '[]'),
    'doses', coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('name', m.name, 'appearance', m.appearance) order by d.scheduled_at)
      from public.doses d join public.medications m on m.id = d.medication_id where d.household_id = h.id), '[]'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.occurred_at desc, e.id desc)
      from public.dose_events e where e.household_id = h.id), '[]')
  ) from public.households h where h.id = (select care_private.my_household())
$$;

create function public.dose_handoff(p_dose uuid, p_action text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  family uuid := care_private.my_household();
  event_time timestamptz;
  changed uuid;
begin
  if family is null or actor is null then return false; end if;
  select coalesce(demo_clock, statement_timestamp()) into event_time from public.households where id = family;
  if p_action = 'claim' then
    update public.doses set owner_id = actor
      where id = p_dose and household_id = family and owner_id is null and recorded_at is null
      returning id into changed;
  elsif p_action = 'confirm' then
    update public.doses set recorded_at = event_time
      where id = p_dose and household_id = family and owner_id = actor
        and recorded_at is null and scheduled_at <= event_time
      returning id into changed;
  else
    raise exception 'Unknown handoff action';
  end if;
  if changed is null then return false; end if;
  insert into public.dose_events(household_id, dose_id, actor_id, kind, occurred_at)
    values(family, changed, actor, p_action, event_time);
  return true;
end $$;
revoke all on function public.dose_handoff(uuid,text), public.care_snapshot() from public, anon;
grant execute on function public.dose_handoff(uuid,text), public.care_snapshot() to authenticated;
alter publication supabase_realtime add table public.doses, public.dose_events, public.households;
