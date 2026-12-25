create or replace view public.ml_activity with(security_invoker=true) as
select e.household_id,e.dose_id,e.actor_id as caregiver_id,(case e.kind when 'claim' then 'claimed' else 'confirmed' end)::public.ml_event_type as event_type,
e.occurred_at as event_timestamp,e.created_at from public.dose_events e where e.kind in ('claim','confirm');

