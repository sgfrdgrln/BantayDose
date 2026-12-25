-- Fixture for the standalone disposable database runner only.
create temporary table synthetic_schedule as
with slots as (
  select n, m.id as medication_id,m.household_id,
    '2025-01-01 00:00Z'::timestamptz + (n/3)*interval '1 day' +
      (array[0,4,10])[1+n%3]*interval '1 hour' as scheduled,
    md5('bantaydose-dose-' || n)::uuid as dose_id
  from generate_series(0,539) n
  join public.medications m on m.appearance=(array['vitamin','tablet','evening'])[1+n%3]
), timings as (
  select *,case when n%11<>0 then scheduled + ((n*37%61)-45)*interval '1 minute' end as claimed,
    case when n%2=0 then 'aa000000-0000-4000-8000-000000000001'::uuid
      else 'aa000000-0000-4000-8000-000000000002'::uuid end as actor
  from slots
)
select *,case when claimed is not null and n%13<>0 then greatest(claimed,
  scheduled + (n*23%(case when n%3=2 then 65 else 42 end))*interval '1 minute') end as confirmed
from timings;
insert into public.doses(id,household_id,medication_id,scheduled_at,owner_id,recorded_at,created_at,updated_at)
select dose_id,household_id,medication_id,scheduled,case when claimed is not null then actor end,
  confirmed,scheduled-interval '1 day',coalesce(confirmed,claimed,scheduled-interval '1 day') from synthetic_schedule;
insert into public.dose_events(household_id,dose_id,actor_id,kind,occurred_at,created_at)
select household_id,dose_id,actor,'claim',claimed,claimed from synthetic_schedule where claimed is not null
union all select household_id,dose_id,actor,'confirm',confirmed,confirmed from synthetic_schedule where confirmed is not null;
