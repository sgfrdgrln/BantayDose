create table if not exists public.care_profiles (
 user_id uuid primary key references auth.users(id),full_name text not null,
 last_group uuid references public.households,terms_version text,privacy_version text,accepted_at timestamptz
);
alter table public.care_profiles enable row level security;
revoke all on public.care_profiles from public,anon,authenticated;
grant select on public.care_profiles to authenticated;
drop policy if exists own_profile on public.care_profiles;
create policy own_profile on public.care_profiles for select to authenticated using(user_id=auth.uid());
create function care_private.create_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.care_profiles(user_id,full_name,terms_version,privacy_version,accepted_at)
 values(new.id,coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),new.email,'Caregiver'),
 new.raw_user_meta_data->>'terms_version',new.raw_user_meta_data->>'privacy_version',
 case when new.raw_user_meta_data ? 'terms_version' and new.raw_user_meta_data ? 'privacy_version' then now() end);
 return new;
end $$;
create trigger register_care_profile after insert on auth.users for each row execute function care_private.create_profile();
insert into public.care_profiles(user_id,full_name)
 select id,coalesce(nullif(trim(raw_user_meta_data->>'full_name'),''),nullif(trim(raw_user_meta_data->>'name'),''),email,'Caregiver') from auth.users on conflict(user_id) do nothing;
create function public.select_care_group(g uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not care_private.member_of(g) then raise exception 'Group unavailable'; end if;
 update public.care_profiles set last_group=g where user_id=auth.uid();
end $$;
revoke all on function public.select_care_group(uuid) from public,anon;
grant execute on function public.select_care_group(uuid) to authenticated;
