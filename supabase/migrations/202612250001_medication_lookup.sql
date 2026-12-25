begin;
create table public.rxnorm_cache (
 cache_key text primary key check(cache_key ~ '^[a-f0-9]{64}$'),
 payload jsonb not null,
 expires_at timestamptz not null
);
alter table public.rxnorm_cache enable row level security;
revoke all on public.rxnorm_cache from public, anon, authenticated;
grant select, insert, update on public.rxnorm_cache to service_role;

-- Existing medication revisions keep their original schedule and RxNorm identifier.
create function care_private.validate_medication_details() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.details ? 'frequency' then
   if new.details->>'frequency' is null or new.details->>'frequency' not in ('daily','weekdays','interval') then
     raise exception 'Choose a schedule frequency';
   end if;
   if new.details->>'frequency'='weekdays' then
     if coalesce(jsonb_typeof(new.details->'weekdays'),'')<>'array' then raise exception 'Choose at least one weekday'; end if;
     if jsonb_array_length(new.details->'weekdays') not between 1 and 7 or exists(
       select from jsonb_array_elements(new.details->'weekdays') wd
       where jsonb_typeof(wd)<>'number' or wd::text !~ '^[0-6]$'
     ) then raise exception 'Choose valid weekdays'; end if;
   end if;
 end if;
 if new.details ? 'rxcui' and (
   coalesce(new.details->>'rxcui','') !~ '^[0-9]{1,12}$'
   or coalesce(new.details->>'rx_verified','') <> 'yes'
 ) then raise exception 'Verify the selected medication against the prescription'; end if;
 return new;
end $$;
create trigger validate_medication_details before insert or update of details on public.medications
 for each row execute function care_private.validate_medication_details();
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
 where case med.details->>'frequency'
   when 'weekdays' then (med.details->'weekdays') @> jsonb_build_array(extract(dow from dt)::int)
   when 'daily' then true
   else (dt::date-(med.details->>'start')::date)%((med.details->>'interval')::int)=0 end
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

commit;
