begin;

alter table public.care_notifications
  add column request_id uuid references public.membership_requests on delete set null,
  add column schedule_activity_id bigint references public.care_audit on delete set null;

-- A medication creation already has an audit row. Complete its snapshot for
-- earlier entries that can be matched to the medication originally created.
update public.care_audit a
set details = jsonb_build_object(
  'patient_id', m.patient_id, 'version_id', m.id, 'medication_name', m.name,
  'updated', jsonb_build_object('name', m.name, 'details', m.details),
  'effective_on', nullif(m.details->>'start',''), 'actor_id', a.actor
)
from public.medications m
where a.action = 'medication' and a.subject = m.id
  and a.household_id = m.household_id and a.details = '{}'::jsonb;

alter policy schedule_audit_read on public.care_audit
  using (action in ('medication','schedule_revision','stop')
    and care_private.member_of(household_id)
    and care_private.can_patient((details->>'patient_id')::uuid));

-- Activity notices are emitted from the saved record below so the destination
-- can be linked without guessing from the message or timestamp.
create or replace function care_private.notify(g uuid,p uuid,msg text,recipient uuid default null,k text default null,dose uuid default null)
returns void language sql set search_path='' as $$
  insert into public.care_notifications(user_id,household_id,patient_id,message,event_key,dose_id)
  select m.user_id,g,p,msg,k,dose from public.memberships m
  where m.household_id=g and m.active
    and msg not in ('Caregiver approval requested','Medication schedule changed')
    and (recipient is null or m.user_id=recipient)
    and (p is null or care_private.can_patient(p,m.user_id))
    and (k is null or coalesce((select reminders from public.care_preferences where user_id=m.user_id and patient_id=p),true))
  on conflict(user_id,event_key) do nothing
$$;

create function care_private.notify_membership_request() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into public.care_notifications(user_id,household_id,message,request_id)
  select m.user_id,new.household_id,'Caregiver approval requested',new.id
  from public.memberships m
  where m.household_id=new.household_id and m.role='admin' and m.active;
  return new;
end;
$$;
revoke all on function care_private.notify_membership_request() from public, anon, authenticated;
create trigger notify_membership_request after insert on public.membership_requests
for each row execute function care_private.notify_membership_request();

create function care_private.record_schedule_activity() returns trigger
language plpgsql set search_path='' as $$
declare patient uuid;
begin
  if tg_op = 'INSERT' and new.action = 'medication' then
    update public.care_audit a
    set details = jsonb_build_object(
      'patient_id', m.patient_id, 'version_id', m.id, 'medication_name', m.name,
      'updated', jsonb_build_object('name', m.name, 'details', m.details),
      'effective_on', nullif(m.details->>'start',''), 'actor_id', new.actor
    )
    from public.medications m
    where a.id=new.id and m.id=new.subject and m.household_id=new.household_id;
  elsif tg_op = 'UPDATE' then
    patient := (new.details->>'patient_id')::uuid;
    if patient is not null and old.details->>'patient_id' is null then
      insert into public.care_notifications(user_id,household_id,patient_id,message,schedule_activity_id)
      select m.user_id,new.household_id,patient,'Medication schedule changed',new.id
      from public.memberships m
      where m.household_id=new.household_id and m.active and care_private.can_patient(patient,m.user_id);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function care_private.record_schedule_activity() from public, anon, authenticated;
create trigger record_schedule_activity after insert or update of details on public.care_audit
for each row when (new.action in ('medication','schedule_revision','stop'))
execute function care_private.record_schedule_activity();

create or replace function public.group_workspace(g uuid default null) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$
select jsonb_build_object(
 'groups',coalesce((select jsonb_agg(to_jsonb(h)||jsonb_build_object('role',m.role) order by h.name) from households h join memberships m on m.household_id=h.id where m.user_id=auth.uid() and m.active),'[]'),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)) from membership_requests r where r.user_id=auth.uid() or r.household_id=g),'[]'),
 'patients',coalesce((select jsonb_agg(to_jsonb(p) order by p.name) from patients p where p.household_id=g),'[]'),
 'members',coalesce((select jsonb_agg(to_jsonb(m) order by m.name) from memberships m where m.household_id=g),'[]'),
 'assignments',coalesce((select jsonb_agg(to_jsonb(a)) from patient_caregivers a join patients p on p.id=a.patient_id where p.household_id=g),'[]'),
 'medications',coalesce((select jsonb_agg(to_jsonb(m) order by m.name) from medications m where m.household_id=g),'[]'),
 'doses',coalesce((select jsonb_agg(to_jsonb(d) order by d.scheduled_at) from doses d where d.household_id=g),'[]'),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.occurred_at desc,e.id desc) from dose_events e where e.household_id=g),'[]'),
 'schedule_changes',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id desc)
   from care_audit a where a.household_id=g and a.action in ('medication','schedule_revision','stop')
     and a.details ? 'patient_id'),'[]'),
 'invitations',coalesce((select jsonb_agg(to_jsonb(i) order by expires_at desc) from care_invitations i where i.household_id=g),'[]'),
 'preferences',coalesce((select jsonb_agg(to_jsonb(f)) from care_preferences f join patients p on p.id=f.patient_id where p.household_id=g),'[]'),
 'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.id desc) from (select * from care_notifications where household_id=g order by id desc limit 100)n),'[]'),
 'now',now())
$$;

commit;
