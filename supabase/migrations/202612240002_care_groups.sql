begin;
drop function public.care_snapshot();
drop function public.dose_handoff(uuid,text);
alter table public.households add timezone text not null default 'Asia/Manila', add setup_step int not null default 6;
alter table public.memberships drop constraint memberships_pkey,
  add active boolean not null default true, add role text not null default 'caregiver' check(role in ('admin','caregiver'));
create unique index one_care_admin on public.memberships(household_id) where active and role='admin';
alter table public.memberships add primary key(household_id,user_id);
alter table public.patients drop constraint patients_household_id_key,
  add details jsonb not null default '{}', add archived boolean not null default false;
alter table public.medications add details jsonb not null default '{}', add stopped boolean not null default false,
  add generated_through date, add series_id uuid not null default gen_random_uuid(), add revised_at timestamptz;
alter table public.doses add outcome text check(outcome in ('given','not_given','verify')),
  add administered_at timestamptz, add notes text, add handoff_to uuid references auth.users,
  add cancelled boolean not null default false;
update public.doses set outcome='given',administered_at=recorded_at where recorded_at is not null;
alter table public.dose_events add details jsonb not null default '{}', drop constraint dose_events_kind_check,
  drop constraint dose_events_dose_id_kind_key;
create unique index dose_single_claim on public.dose_events(dose_id) where kind='claim';
create unique index dose_single_confirm on public.dose_events(dose_id) where kind='confirm';
create table public.patient_caregivers(patient_id uuid references public.patients, user_id uuid references auth.users, primary key(patient_id,user_id));
create table public.care_invitations(id uuid primary key default gen_random_uuid(),household_id uuid not null references public.households,
 code text not null unique default replace(gen_random_uuid()::text,'-',''),patient_id uuid references public.patients,
 expires_at timestamptz not null default now()+interval '48 hours',state text not null default 'open');
create table public.membership_requests(id uuid primary key default gen_random_uuid(), invitation_id uuid not null unique references public.care_invitations,
 household_id uuid not null references public.households,user_id uuid not null references auth.users,name text not null,state text not null default 'pending');
create unique index one_pending_request on public.membership_requests(household_id,user_id) where state='pending';
create table public.care_preferences(user_id uuid references auth.users,patient_id uuid references public.patients, reminders boolean not null default true, primary key(user_id,patient_id));
create table public.care_notifications(id bigint generated always as identity primary key,user_id uuid not null references auth.users,
 household_id uuid not null references public.households, patient_id uuid references public.patients,message text not null,
 created_at timestamptz not null default now(),is_read boolean not null default false,event_key text,dose_id uuid references public.doses on delete set null,unique(user_id,event_key));
create table public.care_audit(id bigint generated always as identity primary key,household_id uuid not null references public.households,
 actor uuid references auth.users,action text not null,subject uuid,created_at timestamptz not null default now());
insert into public.patient_caregivers select p.id,m.user_id from public.patients p join public.memberships m using(household_id);
create function care_private.member_of(g uuid,admin_only boolean default false) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.memberships where household_id=g and user_id=auth.uid() and active and (not admin_only or role='admin'))
$$;
create function care_private.can_patient(p uuid,u uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.patients a join public.memberships m using(household_id)
 where a.id=p and m.user_id=u and m.active and (m.role='admin' or exists(select from public.patient_caregivers c where c.patient_id=p and c.user_id=u)))
$$;
revoke all on function care_private.can_patient(uuid,uuid) from public,anon,authenticated;
create function care_private.can_patient(p uuid) returns boolean language sql stable security definer set search_path='' as $$
 select care_private.can_patient(p,auth.uid())
$$;
do $$ declare t text; begin
 foreach t in array array['households','memberships','patients','medications','doses','dose_events'] loop
 execute format('drop policy household_read on public.%I',t); end loop;
 foreach t in array array['patient_caregivers','care_invitations','membership_requests','care_preferences','care_notifications','care_audit'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t); end loop;
end $$;
drop function care_private.my_household();
create policy member_read on public.households for select to authenticated using(care_private.member_of(id));
create policy member_read on public.memberships for select to authenticated using(user_id=auth.uid() or care_private.member_of(household_id));
create policy patient_read on public.patients for select to authenticated using(care_private.can_patient(id));
create policy patient_read on public.medications for select to authenticated using(care_private.can_patient(patient_id));
create policy patient_read on public.doses for select to authenticated using(exists(select from public.medications m where m.id=medication_id));
create policy patient_read on public.dose_events for select to authenticated using(exists(select from public.doses d where d.id=dose_id));
create policy assigned_read on public.patient_caregivers for select to authenticated using(care_private.can_patient(patient_id));
create policy admin_read on public.care_invitations for select to authenticated using(care_private.member_of(household_id,true));
create policy request_read on public.membership_requests for select to authenticated using(user_id=auth.uid() or care_private.member_of(household_id,true));
create policy preference_read on public.care_preferences for select to authenticated using(user_id=auth.uid() and care_private.can_patient(patient_id));
create policy notice_read on public.care_notifications for select to authenticated using(user_id=auth.uid() and care_private.member_of(household_id) and (patient_id is null or care_private.can_patient(patient_id)));
create policy audit_read on public.care_audit for select to authenticated using(care_private.member_of(household_id,true));
create index member_groups on public.memberships(user_id,household_id) where active;
create index patient_medication on public.medications(patient_id);
create index medication_doses on public.doses(medication_id,scheduled_at);
create index notification_inbox on public.care_notifications(user_id,created_at desc);

alter publication supabase_realtime add table public.care_notifications,public.memberships,public.patients,public.medications,public.membership_requests;
commit;
