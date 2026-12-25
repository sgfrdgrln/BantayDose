-- Demo only. The fixed IDs reserve this household and these two fictional accounts.
begin;
create extension if not exists pgcrypto with schema extensions;
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
    raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated','authenticated', email,
  extensions.crypt('BantayDemo2026!',extensions.gen_salt('bf')),now(),
  '{"provider":"email","providers":["email"]}',jsonb_build_object('name',name),now(),now(),'','','',''
from (values
 ('aa000000-0000-4000-8000-000000000001','ana@bantaydose.example','Ana'),
 ('aa000000-0000-4000-8000-000000000002','nico@bantaydose.example','Nico')
) as demo(id,email,name) on conflict(id) do nothing;
insert into auth.identities (id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
select gen_random_uuid(),id,id::text,jsonb_build_object('sub',id,'email',email,'email_verified',true),'email',now(),now(),now()
from auth.users where id in ('aa000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000002')
on conflict (provider_id,provider) do nothing;

insert into public.households(id,name) values ('bb000000-0000-4000-8000-000000000001','Rosa’s family') on conflict do nothing;
insert into public.memberships(user_id,household_id,name)
select id, 'bb000000-0000-4000-8000-000000000001', raw_user_meta_data->>'name'
from auth.users where id in ('aa000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000002')
on conflict do nothing;
insert into public.patients values ('cc000000-0000-4000-8000-000000000001','bb000000-0000-4000-8000-000000000001','Lola Rosa') on conflict do nothing;
insert into public.medications
select id::uuid,'bb000000-0000-4000-8000-000000000001'::uuid,'cc000000-0000-4000-8000-000000000001'::uuid,name,appearance
from (values
 ('dd000000-0000-4000-8000-000000000001','Vitamin D','vitamin'),
 ('dd000000-0000-4000-8000-000000000002','Metformin','tablet'),
 ('dd000000-0000-4000-8000-000000000003','Atorvastatin','evening')
) meds(id,name,appearance) on conflict do nothing;

create or replace function care_private.reset_demo(scenario text) returns void
language plpgsql set search_path = '' as $$
declare
  family constant uuid := 'bb000000-0000-4000-8000-000000000001';
  ana constant uuid := 'aa000000-0000-4000-8000-000000000001';
  nico constant uuid := 'aa000000-0000-4000-8000-000000000002';
  midnight timestamptz := date_trunc('day',now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
  morning uuid; evening uuid;
begin
  if scenario is null or scenario not in ('example','race') then raise exception 'Choose example or race'; end if;
  perform id from public.households where id=family for update;
  delete from public.doses where household_id=family;
  update public.households set demo_clock=midnight + case scenario when 'race' then interval '8 hours' else interval '12 hours' end where id=family;
  insert into public.doses(household_id,medication_id,scheduled_at)
    select family,id,midnight + case appearance when 'vitamin' then interval '8 hours' when 'tablet' then interval '12 hours' else interval '18 hours' end
    from public.medications where household_id=family;
  if scenario='example' then
    update public.doses set owner_id=nico, recorded_at=midnight+interval '8 hours 5 minutes'
      where household_id=family and scheduled_at=midnight+interval '8 hours' returning id into morning;
    update public.doses set owner_id=ana where household_id=family and scheduled_at=midnight+interval '18 hours' returning id into evening;
    insert into public.dose_events(household_id,dose_id,actor_id,kind,occurred_at) values
      (family,morning,nico,'claim',midnight+interval '7 hours 55 minutes'),
      (family,morning,nico,'confirm',midnight+interval '8 hours 5 minutes'),
      (family,evening,ana,'claim',midnight+interval '9 hours');
  end if;
end $$;
revoke all on function care_private.reset_demo(text) from public, anon, authenticated;
select care_private.reset_demo('example');
-- Optional development-only compatibility with the care-group schema.
do $$ begin
  if to_regclass('public.patient_caregivers') is not null then
    update public.memberships set role='admin'
      where household_id='bb000000-0000-4000-8000-000000000001' and user_id='aa000000-0000-4000-8000-000000000001'
        and not exists(select from public.memberships where household_id='bb000000-0000-4000-8000-000000000001' and role='admin' and active);
    insert into public.patient_caregivers select p.id,m.user_id from public.patients p join public.memberships m using(household_id)
      where p.household_id='bb000000-0000-4000-8000-000000000001' and m.active on conflict do nothing;
    update public.doses set outcome='given',administered_at=recorded_at
      where household_id='bb000000-0000-4000-8000-000000000001' and recorded_at is not null;
  end if;
end $$;
commit;
