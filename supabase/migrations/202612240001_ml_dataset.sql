create type public.ml_dose_status as enum ('unclaimed','claimed','confirmed');
create type public.ml_event_type as enum ('claimed','confirmed');

-- Legacy creation times are unknown. Track new schedules going forward.
alter table public.doses add column created_at timestamptz, add column updated_at timestamptz;
alter table public.doses alter column created_at set default statement_timestamp(),
                         alter column updated_at set default statement_timestamp();
create function care_private.touch_dose() returns trigger language plpgsql set search_path='' as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end $$;
create trigger touch_dose before update on public.doses for each row execute function care_private.touch_dose();
create index doses_household_schedule_idx on public.doses(household_id, scheduled_at);

create view public.ml_activity with (security_invoker=true) as
select e.household_id, e.dose_id, e.actor_id as caregiver_id,
  (case e.kind when 'claim' then 'claimed' else 'confirmed' end)::public.ml_event_type as event_type,
  e.occurred_at as event_timestamp, e.created_at
from public.dose_events e;

create view public.ml_dose_dataset with (security_invoker=true) as
with history as (
  select d.id as dose_id, d.household_id, m.patient_id, d.medication_id,
    d.scheduled_at as scheduled_datetime, d.created_at, d.updated_at,
    d.scheduled_at + interval '30 minutes' as deadline,
    c.actor_id, c.occurred_at as claim_time,
    greatest(c.occurred_at,c.created_at) as claim_known,
    f.occurred_at as confirmation_datetime, greatest(f.occurred_at,f.created_at) as confirmation_known
  from public.doses d join public.medications m on m.id=d.medication_id
  join public.households h on h.id=d.household_id
  left join public.dose_events c on c.dose_id=d.id and c.kind='claim'
  left join public.dose_events f on f.dose_id=d.id and f.kind='confirm'
  where d.created_at <= d.scheduled_at
    and d.scheduled_at + interval '30 minutes' <= coalesce(h.demo_clock,statement_timestamp())
)
select d.dose_id,d.scheduled_datetime,
  extract(hour from d.scheduled_datetime at time zone 'Asia/Manila')::integer as scheduled_hour,
  extract(dow from d.scheduled_datetime at time zone 'Asia/Manila')::integer as day_of_week,
  case when d.claim_known <= d.scheduled_datetime then d.actor_id end as caregiver_id,
  coalesce(d.claim_known <= d.scheduled_datetime,false) as is_claimed,
  case when d.claim_known <= d.scheduled_datetime then d.claim_time end as claim_datetime,
  d.confirmation_datetime, stats.completion as caregiver_completion_rate,
  stats.unconfirmed_count as caregiver_unconfirmed_count, stats.delay as caregiver_avg_delay,
  0::integer as minutes_since_scheduled,
  case when d.confirmation_datetime <= d.deadline then 0 else 1 end as unconfirmed,
  d.medication_id,d.patient_id,d.household_id,
  (case when d.confirmation_datetime is not null then 'confirmed' when d.claim_time is not null then 'claimed'
    else 'unclaimed' end)::public.ml_dose_status as dose_status,d.created_at,d.updated_at,
  (case when d.confirmation_datetime is not null then 'confirmed' when d.claim_time is not null then 'claimed'
    end)::public.ml_event_type as event_type,coalesce(d.confirmation_datetime,d.claim_time) as event_timestamp
from history d
cross join lateral (
  select avg(coalesce(p.confirmation_datetime <= p.deadline and p.confirmation_known < d.scheduled_datetime,false)::int)::float8 as completion,
    count(*) filter(where p.confirmation_known is null or p.confirmation_known >= d.scheduled_datetime
      or p.confirmation_datetime > p.deadline)::integer as unconfirmed_count,
    avg(extract(epoch from p.confirmation_datetime-p.scheduled_datetime)/60)
      filter(where p.confirmation_known < d.scheduled_datetime)::float8 as delay
  from history p where d.claim_known <= d.scheduled_datetime and p.actor_id=d.actor_id
    and p.household_id=d.household_id and p.deadline < d.scheduled_datetime and p.claim_known <= p.deadline
) stats;
revoke all on public.ml_activity, public.ml_dose_dataset from public,anon,authenticated;
grant select on public.ml_activity, public.ml_dose_dataset to authenticated;
