begin;
alter table public.patient_caregivers add column relationship text
  check (relationship in ('Parent','Grandparent','Spouse','Child','Sibling','Relative','Friend','Other'));
-- Only attribute a legacy relationship when the last profile editor is known.
with prior as (
 select distinct on (subject) subject,actor from public.care_audit
 where action='patient' order by subject,id desc
)
update public.patient_caregivers c set relationship=initcap(trim(p.details->>'relationship'))
from public.patients p join prior a on a.subject=p.id
where c.patient_id=p.id and c.user_id=a.actor and
 initcap(trim(p.details->>'relationship')) in ('Parent','Grandparent','Spouse','Child','Sibling','Relative','Friend','Other');
update public.households set setup_step=4 where setup_step=5;
create or replace function public.care_action(op text,g uuid default null,p uuid default null,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); who text; group_id uuid:=g; target uuid:=nullif(x->>'target','')::uuid;
 obj uuid:=nullif(x->>'id','')::uuid; inv care_invitations; req membership_requests; d doses; med medications;
 pid uuid:=p; relation text:=nullif(trim(x->>'relationship'),''); profile jsonb; name_input text:=nullif(trim(x->>'name'),''); result jsonb:='{}'; event_kind text; actual timestamptz;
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
 if op in ('patient','archive','medication','stop','invite','revoke','approve','decline','remove','assign','unassign','transfer','settings','finish','skip','continue_medications') and not care_private.member_of(g,true) then raise exception 'Care Admin required'; end if;
 if p is not null and not exists(select from patients where id=p and household_id=g and care_private.can_patient(p)) then raise exception 'Patient unavailable'; end if;
 if op='patient' then
 if name_input is null or length(name_input)>150 then raise exception 'Enter the patient?s full name'; end if;
 if coalesce(x->>'authorized','')<>'yes' then raise exception 'Confirm that you have authority to manage this patient?s information'; end if;
 if length(coalesce(x->>'picture',''))>205000 or (coalesce(x->>'picture','')<>'' and x->>'picture' !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$') then raise exception 'Invalid patient photo'; end if;
 if nullif(x->>'dob','')::date>current_date then raise exception 'Date of birth cannot be in the future'; end if;
 profile:=jsonb_strip_nulls(jsonb_build_object('preferred',nullif(trim(x->>'preferred'),''),
   'dob',nullif(x->>'dob','')::date,'notes',nullif(trim(x->>'notes'),''),'picture',nullif(x->>'picture',''),
   'authorized_by',u,'authorized_at',statement_timestamp()));
 if p is null then insert into patients(household_id,name,details) values(g,name_input,profile) returning id into pid;
 else update patients set name=name_input,details=profile where id=p; end if;
 if x ? 'relationship' then
 insert into patient_caregivers(patient_id,user_id,relationship) values(pid,u,relation)
 on conflict(patient_id,user_id) do update set relationship=excluded.relationship;
 end if;
 update households set setup_step=3 where id=g and setup_step=2;
 result:=jsonb_build_object('id',pid);
 elsif op='patient_relationship' then
 if p is null then raise exception 'Choose a patient'; end if;
 insert into patient_caregivers(patient_id,user_id,relationship) values(p,u,relation)
 on conflict(patient_id,user_id) do update set relationship=excluded.relationship;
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
 end if;
 perform care_private.notify(g,p,'Medication schedule changed');
 elsif op='invite' then
 insert into care_invitations(household_id,patient_id) values(g,p) returning * into inv;
 result:=jsonb_build_object('code',inv.code);
 elsif op='revoke' then
 update care_invitations set state='revoked' where household_id=g and id=obj;
 update membership_requests set state='declined' where invitation_id=obj and household_id=g and state='pending';
 elsif op in ('approve','decline') then
 update membership_requests set state=case op when 'approve' then 'approved' else 'declined' end where id=obj and household_id=g and state='pending' returning * into req;
 if not found then raise exception 'Request already processed'; end if;
 if op='approve' then
 insert into memberships(user_id,household_id,name) values(req.user_id,g,req.name) on conflict(household_id,user_id) do update set active=true,role='caregiver';
 insert into patient_caregivers(patient_id,user_id) select patient_id,req.user_id from care_invitations where id=req.invitation_id and patient_id is not null on conflict do nothing;
 perform care_private.notify(g,null,'Membership approved',req.user_id);
 end if;
 elsif op in ('assign','unassign','remove','transfer') then
 if not exists(select from memberships where user_id=target and household_id=g and active and role='caregiver') then raise exception 'Choose an active caregiver'; end if;
 if op='assign' then insert into patient_caregivers(patient_id,user_id) values(p,target) on conflict do nothing;
 elsif op='transfer' then update memberships set role='caregiver' where household_id=g and user_id=u;
 insert into patient_caregivers(patient_id,user_id) select id,u from patients where household_id=g on conflict do nothing;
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
 elsif op='continue_medications' then
 if not exists(select from medications m join patients a on a.id=m.patient_id where m.household_id=g and not m.stopped and not a.archived) then
 raise exception 'Add at least one medication before continuing'; end if;
 update households set setup_step=4 where id=g and setup_step=3;
 elsif op in ('skip','finish') then update households set setup_step=6 where id=g and setup_step in (4,5);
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
commit;
