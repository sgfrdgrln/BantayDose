begin;

-- Earlier requests did not record a submission time.
alter table public.membership_requests
  add column created_at timestamptz,
  add column avatar_id text;
alter table public.membership_requests alter column created_at set default clock_timestamp();

update public.membership_requests r
set avatar_id = u.raw_user_meta_data->>'avatar_id'
from auth.users u
where u.id = r.user_id
  and u.raw_user_meta_data->>'avatar_id' in ('boy', 'girl', 'woman', 'man', 'older-woman', 'older-man');

-- The existing care action inserts requests as the database owner. Copy only
-- the avatar identifier to the request, which already has a scoped read policy.
create function care_private.capture_request_avatar() returns trigger
language plpgsql set search_path = '' as $$
begin
  select u.raw_user_meta_data->>'avatar_id' into new.avatar_id
  from auth.users u
  where u.id = new.user_id
    and u.raw_user_meta_data->>'avatar_id' in ('boy', 'girl', 'woman', 'man', 'older-woman', 'older-man');
  return new;
end;
$$;
revoke all on function care_private.capture_request_avatar() from public, anon, authenticated;

create trigger capture_request_avatar
before insert on public.membership_requests
for each row execute function care_private.capture_request_avatar();

commit;
