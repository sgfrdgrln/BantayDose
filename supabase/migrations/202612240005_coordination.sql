begin;
-- Upgrade installations that ran the first care-group schema during development.
alter table public.medications add column if not exists series_id uuid not null default gen_random_uuid(), add column if not exists revised_at timestamptz;
alter table public.care_notifications add column if not exists dose_id uuid references public.doses on delete set null;
do $$ begin
 if not exists(select from pg_constraint where conrelid='public.memberships'::regclass and contype='p') then
 alter table public.memberships add primary key(household_id,user_id);
 end if;
end $$;
drop function if exists care_private.notify(uuid,uuid,text,uuid,text);
drop policy if exists patient_read on public.patients;
drop policy if exists patient_read on public.medications;
drop policy if exists assigned_read on public.patient_caregivers;
drop policy if exists preference_read on public.care_preferences;
drop policy if exists notice_read on public.care_notifications;
drop policy if exists member_read on public.memberships;
drop function if exists care_private.can_patient(uuid);
drop function if exists care_private.can_patient(uuid,uuid);
create or replace function care_private.can_patient(p uuid,u uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.patients a join public.memberships m using(household_id)
 where a.id=p and m.user_id=u and m.active and (m.role='admin' or exists(select from public.patient_caregivers c where c.patient_id=p and c.user_id=u)))
$$;
revoke all on function care_private.can_patient(uuid,uuid) from public,anon,authenticated;
create or replace function care_private.can_patient(p uuid) returns boolean language sql stable security definer set search_path='' as $$
 select care_private.can_patient(p,auth.uid())
$$;
create policy patient_read on public.patients for select to authenticated using(care_private.can_patient(id));
create policy patient_read on public.medications for select to authenticated using(care_private.can_patient(patient_id));
create policy assigned_read on public.patient_caregivers for select to authenticated using(care_private.can_patient(patient_id));
create policy preference_read on public.care_preferences for select to authenticated using(user_id=auth.uid() and care_private.can_patient(patient_id));
create policy notice_read on public.care_notifications for select to authenticated using(user_id=auth.uid() and care_private.member_of(household_id) and (patient_id is null or care_private.can_patient(patient_id)));
create policy member_read on public.memberships for select to authenticated using(user_id=auth.uid() or care_private.member_of(household_id));
create or replace function care_private.notify(g uuid,p uuid,msg text,recipient uuid default null,k text default null,dose uuid default null)
returns void language sql set search_path='' as $$
 insert into public.care_notifications(user_id,household_id,patient_id,message,event_key,dose_id)
 select m.user_id,g,p,msg,k,dose from public.memberships m where m.household_id=g and m.active
 and (recipient is null or m.user_id=recipient) and (p is null or care_private.can_patient(p,m.user_id))
 and (k is null or coalesce((select reminders from public.care_preferences where user_id=m.user_id and patient_id=p),true))
 on conflict(user_id,event_key) do nothing
$$;
create or replace function care_private.tick(g uuid) returns void language plpgsql set search_path=public,pg_temp as $$
declare z text; today date; med medications; rec record;
begin
 select timezone into z from households where id=g;
 today:=(now() at time zone z)::date;
 for med in select m.* from medications m join patients p on p.id=m.patient_id where m.household_id=g and not m.stopped and not p.archived
 and m.details ? 'times' and coalesce(m.generated_through,today-1)<today+1 for update of m loop
 insert into doses(household_id,medication_id,scheduled_at)
 select g,med.id,(dt::date+tm::time) at time zone z
 from generate_series(greatest(coalesce(med.generated_through+1,today),(med.details->>'start')::date)::timestamp,
 least(today+1,coalesce(nullif(med.details->>'end','')::date,today+1))::timestamp,interval '1 day') dt
 cross join jsonb_array_elements_text(med.details->'times') tm
 where (dt::date-(med.details->>'start')::date)%((med.details->>'interval')::int)=0
 and (med.revised_at is null or (dt::date+tm::time) at time zone z >= med.revised_at)
 and not exists(select from doses existing join medications previous on previous.id=existing.medication_id
 where previous.series_id=med.series_id and not existing.cancelled and existing.scheduled_at=(dt::date+tm::time) at time zone z)
 on conflict(medication_id,scheduled_at) do nothing;
 update medications set generated_through=today+1 where id=med.id;
 end loop;
 for rec in select d.id,m.patient_id,m.name,d.scheduled_at,coalesce(mem.name,'family') as owner from doses d join medications m on m.id=d.medication_id
 left join memberships mem on mem.household_id=g and mem.user_id=d.owner_id
 where d.household_id=g and not d.cancelled and d.outcome is null and m.details->>'remind'='yes'
 and d.scheduled_at between now()-interval '1 day' and now()+interval '15 minutes' loop
 perform care_private.notify(g,rec.patient_id,rec.name||' · '||to_char(rec.scheduled_at at time zone z,'HH24:MI')||' · '||
 case when rec.scheduled_at<now() then 'Unconfirmed. Check with '||rec.owner else 'Due soon' end,null,
 rec.id::text||case when rec.scheduled_at<now() then '-overdue' else '-upcoming' end,rec.id);
 end loop;
end $$;

create or replace function care_private.retire_future_doses(g uuid,p uuid,med uuid) returns void language sql set search_path='' as $$
 with retired as (
  update public.doses d set cancelled=true,handoff_to=null from public.medications m
  where m.id=d.medication_id and m.household_id=g and m.patient_id=p and (med is null or m.id=med)
    and d.scheduled_at>now() and d.outcome is null and not d.cancelled returning d.id
 )
 insert into public.dose_events(household_id,dose_id,actor_id,kind,occurred_at)
 select g,id,auth.uid(),'schedule_cancelled',now() from retired
$$;
revoke all on function care_private.retire_future_doses(uuid,uuid,uuid) from public,anon,authenticated;
create or replace function public.care_action(op text,g uuid default null,p uuid default null,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); who text; group_id uuid:=g; target uuid:=nullif(x->>'target','')::uuid;
 obj uuid:=nullif(x->>'id','')::uuid; inv care_invitations; req membership_requests; d doses; med medications;
 pid uuid:=p; name_input text:=nullif(trim(x->>'name'),''); result jsonb:='{}'; event_kind text; actual timestamptz;
begin
 select coalesce(pr.full_name,nullif(trim(a.raw_user_meta_data->>'full_name'),''),a.email) into who
 from auth.users a left join public.care_profiles pr on pr.user_id=a.id where a.id=u and a.email_confirmed_at is not null;
 if who is null then raise exception 'Verify your email to continue'; end if;
 if op='create' then
 if name_input is null or not exists(select from pg_timezone_names where name=x->>'timezone') then raise exception 'Enter a name and valid time zone'; end if;
 insert into households(name,timezone,setup_step) values(name_input,x->>'timezone',2) returning id into group_id;
 insert into memberships(household_id,user_id,name,role) values(group_id,u,who,'admin');
 return jsonb_build_object('id',group_id);
 elsif op='join' then
 select household_id into group_id from care_invitations where code=trim(x->>'code');
 end if;
 perform id from households where id=group_id for update;
 if op='join' then
 update care_invitations set state='used' where household_id=group_id and code=trim(x->>'code') and state='open' and expires_at>now() returning * into inv;
 if not found then raise exception 'Invitation invalid, used or expired'; end if;
 if care_private.member_of(group_id) then raise exception 'Already a group member'; end if;
 insert into membership_requests(invitation_id,household_id,user_id,name) values(inv.id,group_id,u,who);
 perform care_private.notify(group_id,null,'Caregiver approval requested',(select user_id from memberships where household_id=group_id and role='admin' and active));
 return jsonb_build_object('id',group_id);
 end if;
 if not care_private.member_of(g) then raise exception 'Group unavailable'; end if;
 if op='tick' then perform care_private.tick(g); return '{}'; end if;
 if op in ('patient','archive','medication','stop','invite','revoke','approve','decline','remove','assign','unassign','transfer','settings','finish','skip') and not care_private.member_of(g,true) then raise exception 'Care Admin required'; end if;
 if p is not null and not exists(select from patients where id=p and household_id=g and care_private.can_patient(p)) then raise exception 'Patient unavailable'; end if;
 if op='patient' then
 if name_input is null or coalesce(x->>'authorized','')<>'yes' or nullif(trim(x->>'relationship'),'') is null then raise exception 'Patient name, relationship and authorization required'; end if;
 if length(coalesce(x->>'picture',''))>205000 or (coalesce(x->>'picture','')<>'' and x->>'picture' !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$') then raise exception 'Invalid patient photo'; end if;
 if nullif(x->>'dob','')::date>current_date then raise exception 'Date of birth cannot be in the future'; end if;
 if p is null then insert into patients(household_id,name,details) values(g,name_input,x) returning id into pid;
 else update patients set name=name_input,details=x where id=p; end if;
 update households set setup_step=3 where id=g and setup_step=2;
 result:=jsonb_build_object('id',pid);
 elsif op='archive' then
 update patients set archived=true where id=p;
 perform care_private.retire_future_doses(g,p,null);
 elsif op in ('medication','stop') then
 if not exists(select from patients where id=p and not archived) then raise exception 'Choose an active patient'; end if;
 if obj is not null then
 update medications set stopped=true where id=obj and patient_id=p and not stopped returning * into med;
 if not found then raise exception 'Schedule already changed'; end if;
 perform care_private.retire_future_doses(g,p,obj);
 end if;
 if op='medication' then
 if name_input is null or coalesce(trim(x->>'dosage'),'')='' or coalesce(trim(x->>'strength'),'')='' or coalesce(trim(x->>'form'),'')=''
 or coalesce(jsonb_array_length(x->'times'),0) not between 1 and 24 or exists(select from jsonb_array_elements_text(x->'times') t where t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
 or coalesce((x->>'interval')::int,0) not between 1 and 365 or (x->>'start')::date is null or nullif(x->>'end','')::date<(x->>'start')::date then raise exception 'Check the medication instructions and dates'; end if;
 insert into medications(household_id,patient_id,name,appearance,details,series_id,revised_at) values(g,p,name_input,'tablet',x,coalesce(med.series_id,gen_random_uuid()),case when med.id is not null then now() end) returning id into obj;
 perform care_private.tick(g);
 update households set setup_step=4 where id=g and setup_step=3;
 end if;
 perform care_private.notify(g,p,'Medication schedule changed');
 elsif op='invite' then
 insert into care_invitations(household_id,patient_id) values(g,p) returning * into inv;
 result:=jsonb_build_object('code',inv.code);
 update households set setup_step=5 where id=g and setup_step=4;
 elsif op='revoke' then
 update care_invitations set state='revoked' where household_id=g and id=obj;
 update membership_requests set state='declined' where invitation_id=obj and household_id=g and state='pending';
 elsif op in ('approve','decline') then
 update membership_requests set state=case op when 'approve' then 'approved' else 'declined' end where id=obj and household_id=g and state='pending' returning * into req;
 if not found then raise exception 'Request already processed'; end if;
 if op='approve' then
 insert into memberships(user_id,household_id,name) values(req.user_id,g,req.name) on conflict(household_id,user_id) do update set active=true,role='caregiver';
 insert into patient_caregivers select patient_id,req.user_id from care_invitations where id=req.invitation_id and patient_id is not null on conflict do nothing;
 perform care_private.notify(g,null,'Membership approved',req.user_id);
 end if;
 elsif op in ('assign','unassign','remove','transfer') then
 if not exists(select from memberships where user_id=target and household_id=g and active and role='caregiver') then raise exception 'Choose an active caregiver'; end if;
 if op='assign' then insert into patient_caregivers values(p,target) on conflict do nothing;
 elsif op='transfer' then update memberships set role='caregiver' where household_id=g and user_id=u;
 insert into patient_caregivers select id,u from patients where household_id=g on conflict do nothing;
 update memberships set role='admin' where household_id=g and user_id=target;
 else
 if exists(select from doses d1 join medications m on m.id=d1.medication_id where d1.household_id=g and d1.owner_id=target and (op='remove' or m.patient_id=p) and (d1.outcome is null or d1.outcome='verify')) then
 -- Preserve the record; administrative removal reassigns open responsibility to the admin.
 insert into dose_events(household_id,dose_id,actor_id,kind,occurred_at,details)
 select g,d1.id,u,'reassigned',now(),jsonb_build_object('from',target,'to',u) from doses d1 join medications m on m.id=d1.medication_id
 where d1.household_id=g and d1.owner_id=target and (op='remove' or m.patient_id=p) and (d1.outcome is null or d1.outcome='verify');
 update doses set owner_id=u,handoff_to=null where household_id=g and owner_id=target and (outcome is null or outcome='verify') and (op='remove' or medication_id in(select id from medications where patient_id=p));
 end if;
 update doses set handoff_to=null where household_id=g and handoff_to=target and (op='remove' or medication_id in(select id from medications where patient_id=p));
 delete from patient_caregivers where user_id=target and patient_id in(select id from patients where household_id=g and (op='remove' or id=p));
 if op='remove' then update memberships set active=false where household_id=g and user_id=target; end if;
 end if;
 if op in ('assign','unassign') then update memberships set active=true where user_id=target and household_id=g; end if;
 elsif op='settings' then
 if name_input is null then raise exception 'Group name required'; end if;
 update households set name=name_input where id=g;
 elsif op='skip' then update households set setup_step=5 where id=g and setup_step=4;
 elsif op='finish' then update households set setup_step=6 where id=g and setup_step=5;
 elsif op='preferences' then insert into care_preferences values(u,p,(x->>'enabled')::boolean) on conflict(user_id,patient_id) do update set reminders=excluded.reminders;
 elsif op='read' then update care_notifications set is_read=true where user_id=u and household_id=g and id=(x->>'notice')::bigint;
 elsif op in ('claim','given','not_given','verify','request','accept','reject','correct') then
 select * into d from doses where id=obj and household_id=g and not cancelled for update;
 select * into med from medications where id=d.medication_id;
 pid:=med.patient_id;
 if not care_private.can_patient(pid) then raise exception 'Dose unavailable'; end if;
 if op='claim' then
 update doses set owner_id=u where id=obj and owner_id is null and outcome is null;
 if not found then raise exception 'Dose already assigned'; end if;
 event_kind:='claim';
 elsif op in ('accept','reject') then
 if d.handoff_to is distinct from u or d.outcome is not null then raise exception 'Handoff unavailable'; end if;
 update doses set handoff_to=null,owner_id=case op when 'accept' then u else owner_id end where id=obj; event_kind:=op;
 elsif op='correct' then
 if not care_private.member_of(g,true) or d.outcome is null or nullif(trim(x->>'notes'),'') is null then raise exception 'An admin and correction note are required'; end if;
 if coalesce(x->>'corrected_outcome','') not in ('given','not_given','verify') then raise exception 'Choose the corrected outcome'; end if;
 if x->>'corrected_outcome'='given' then
 actual:=(x->>'actual')::timestamptz;
 if actual is null or actual>now() then raise exception 'Enter a valid administration time'; end if;
 end if;
 update doses set notes=x->>'notes',outcome=x->>'corrected_outcome',administered_at=actual,
 recorded_at=case when actual is not null then coalesce(recorded_at,now()) end,handoff_to=null where id=obj; event_kind:='correction';
 else
 if d.owner_id is distinct from u or d.outcome in ('given','not_given') then raise exception 'Only the responsible caregiver can update an open dose'; end if;
 if op='request' then
 if d.handoff_to is not null or d.outcome is not null or target=u or target is null or not care_private.can_patient(pid,target) or coalesce(x->>'not_administered','')<>'yes' then raise exception 'Handoff unavailable'; end if;
 update doses set handoff_to=target where id=obj; event_kind:='request';
 else
 if d.scheduled_at>now() then raise exception 'The scheduled time has not arrived'; end if;
 if op='given' then actual:=(x->>'actual')::timestamptz;
 if actual is null or actual>now() then raise exception 'Enter a valid administration time'; end if; end if;
 update doses set outcome=op,administered_at=actual,recorded_at=case when op='given' then now() end,notes=x->>'notes',handoff_to=null where id=obj;
 event_kind:=case when op='given' and exists(select from dose_events where dose_id=obj and kind='confirm') then 'reconfirmed' when op='given' then 'confirm' else op end;
 end if; end if;
 insert into dose_events(household_id,dose_id,actor_id,kind,occurred_at,details) values(g,obj,u,event_kind,now(),x||jsonb_build_object('previous_owner',d.owner_id,'previous_outcome',d.outcome,'previous_notes',d.notes,'previous_administered_at',d.administered_at,'previous_recorded_at',d.recorded_at));
 perform care_private.notify(g,pid,med.name||' · '||case event_kind when 'request' then 'Handoff requested' when 'accept' then 'Handoff accepted'
 when 'reject' then 'Handoff declined' when 'confirm' then 'Recorded as given' when 'claim' then 'Dose claimed' when 'verify' then 'Needs verification'
 when 'not_given' then 'Not given' else event_kind end,case when op='request' then target end,null,obj);
 else raise exception 'Unknown action'; end if;
 insert into care_audit(household_id,actor,action,subject) values(g,u,op,coalesce(obj,pid,target));
 return result;
end $$;
revoke all on function public.care_action(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.care_action(text,uuid,uuid,jsonb) to authenticated;
revoke all on function care_private.tick(uuid),care_private.notify(uuid,uuid,text,uuid,text,uuid) from public,authenticated,anon;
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
 'invitations',coalesce((select jsonb_agg(to_jsonb(i) order by expires_at desc) from care_invitations i where i.household_id=g),'[]'),
 'preferences',coalesce((select jsonb_agg(to_jsonb(f)) from care_preferences f join patients p on p.id=f.patient_id where p.household_id=g),'[]'),
 'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.id desc) from (select * from care_notifications where household_id=g order by id desc limit 100)n),'[]'),
 'now',now())
$$;
revoke all on function public.group_workspace(uuid) from public,anon;
grant execute on function public.group_workspace(uuid) to authenticated;
-- Exclude retired occurrences from both training labels and caregiver history.
create or replace view public.ml_dose_dataset with (security_invoker=true) as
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
  where not d.cancelled and d.created_at <= d.scheduled_at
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

create or replace function public.rename_care_profile(full_name_input text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or coalesce(length(trim(full_name_input)),0) not between 1 and 150 then raise exception 'Enter your full name'; end if;
 update public.care_profiles set full_name=trim(full_name_input) where user_id=auth.uid();
 update public.memberships set name=trim(full_name_input) where user_id=auth.uid() and active;
end $$;
revoke all on function public.rename_care_profile(text) from public,anon;
grant execute on function public.rename_care_profile(text) to authenticated;

-- Hosted Supabase can run this even when nobody has the app open.
create or replace function care_private.tick_all() returns void language plpgsql set search_path='' as $$
declare grp uuid;
begin
 for grp in select id from public.households where demo_clock is null order by id for update loop
 perform care_private.tick(grp);
 end loop;
end $$;
revoke all on function care_private.tick_all() from public,anon,authenticated;
do $$ begin
 if exists(select from pg_extension where extname='pg_cron') then
 execute $job$select cron.schedule('bantaydose-reminders','* * * * *','select care_private.tick_all()')$job$;
 end if;
end $$;

commit;
