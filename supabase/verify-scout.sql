-- "Verify a scout" page (rushedstudio.xyz/verify/). Safe to run more than once.
-- Answers only "is this Discord account on the RUSHED team, and with which role".
-- The profile's Discord name can be edited by its owner, so it is never trusted here:
-- usernames are matched against the verified Discord sign-in, IDs against the system-managed discord_id.
create or replace function public.verify_scout(handle text) returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare h text := lower(regexp_replace(trim(coalesce(handle, '')), '^@', '')); r text;
begin
  if h = '' or char_length(h) > 40 then return jsonb_build_object('found', false); end if;
  if trim(handle) ~ '^[0-9]{17,20}$' then
    select p.role into r from public.profiles p
     where p.discord_id = h and p.status = 'approved' and p.role <> 'learning';
  else
    select p.role into r from public.profiles p
      join auth.identities i on i.user_id = p.id and i.provider = 'discord'
     where p.status = 'approved' and p.role <> 'learning'
       and p.discord_id = coalesce(i.identity_data->>'provider_id', i.identity_data->>'sub', i.provider_id)
       and h in (lower(split_part(i.identity_data->>'name', '#', 1)), lower(i.identity_data->>'full_name'))
     limit 1;
  end if;
  return jsonb_build_object('found', r is not null, 'role', r);
end $$;
revoke all on function public.verify_scout(text) from public;
grant execute on function public.verify_scout(text) to anon, authenticated;
