-- Income: Founder only (view, add, edit). Safe to run more than once.
-- Co-Founders and Management keep their other access, including approving dashboard accounts.

create or replace function public.is_income_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'founder', false)
$$;
drop policy if exists "income viewers read games" on public.income_games;
drop policy if exists "founder manages income games" on public.income_games;
drop policy if exists "owners manage income games" on public.income_games;
create policy "income viewers read games" on public.income_games for select to authenticated using (public.is_income_viewer());
create policy "founder manages income games" on public.income_games for all to authenticated using (public.is_founder()) with check (public.is_founder());
drop policy if exists "income viewers read entries" on public.income_entries;
drop policy if exists "founder manages income entries" on public.income_entries;
drop policy if exists "owners manage income entries" on public.income_entries;
create policy "income viewers read entries" on public.income_entries for select to authenticated using (public.is_income_viewer());
create policy "founder manages income entries" on public.income_entries for all to authenticated using (public.is_founder()) with check (public.is_founder());
drop policy if exists "income viewers read settings" on public.income_settings;
drop policy if exists "founder changes income settings" on public.income_settings;
drop policy if exists "owners change income settings" on public.income_settings;
create policy "income viewers read settings" on public.income_settings for select to authenticated using (public.is_income_viewer());
create policy "founder changes income settings" on public.income_settings for update to authenticated using (public.is_founder()) with check (public.is_founder());

create or replace function public.income_tick() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s income_settings; got int; gid bigint;
begin
  if auth.uid() is not null and not public.is_founder() then raise exception 'Founder only'; end if;
  got := income_cx_process();
  select * into s from income_settings where id;
  if s.cx_enabled and (s.blocked_until is null or s.blocked_until < now()) then
    for gid in select id from income_games
                where cx_auto and cx_url is not null and (cx_checked_at is null or cx_checked_at < now() - interval '1 hour')
                order by cx_checked_at nulls first limit 1 loop
      perform income_cx_send(gid);
    end loop;
  end if;
  return jsonb_build_object('processed', got, 'waiting', (select count(*) from income_cx_requests));
end $$;
revoke all on function public.income_tick() from public, anon;
grant execute on function public.income_tick() to authenticated;
create or replace function public.income_cx_fetch(gid bigint) returns text
language plpgsql security definer set search_path = public as $$
declare s income_settings; g income_games;
begin
  if not public.is_founder() then raise exception 'Founder only'; end if;
  select * into s from income_settings where id;
  select * into g from income_games where id = gid;
  if g.id is null then return 'Game not found.'; end if;
  if not s.cx_enabled then return 'Automatic CreatorExchange reading is turned off.'; end if;
  if s.blocked_until > now() then return format('CreatorExchange refused access; paused until %s UTC. Use manual entry.', to_char(s.blocked_until at time zone 'utc', 'YYYY-MM-DD HH24:MI')); end if;
  if g.cx_checked_at > now() - interval '10 minutes' then
    perform income_cx_process();
    return 'Checked in the last 10 minutes. Refresh in a moment for the result.';
  end if;
  perform income_cx_send(gid);
  return 'Asked CreatorExchange. The result shows up within a minute.';
end $$;
revoke all on function public.income_cx_fetch(bigint) from public, anon;
grant execute on function public.income_cx_fetch(bigint) to authenticated;
