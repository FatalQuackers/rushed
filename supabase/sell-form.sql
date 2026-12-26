-- Sell form on rushedstudio.xyz/sell-your-roblox-game/. Safe to run more than once.
-- Anyone can send a request; only staff can read them.
create table if not exists public.sell_requests (
  id         bigint generated always as identity primary key,
  game_link  text not null check (char_length(game_link) <= 300 and game_link ~* '^https://(www\.)?roblox\.com/'),
  players    integer check (players between 0 and 10000000),
  price      text check (char_length(price) <= 60),
  discord    text not null check (char_length(discord) between 2 and 60),
  notes      text check (char_length(notes) <= 1000),
  status     text not null default 'new' check (status in ('new','done')),
  created_at timestamptz not null default now()
);
alter table public.sell_requests enable row level security;
drop policy if exists "anyone sends sell request"  on public.sell_requests;
drop policy if exists "staff read sell requests"   on public.sell_requests;
drop policy if exists "staff update sell requests" on public.sell_requests;
create policy "anyone sends sell request"  on public.sell_requests for insert to anon, authenticated with check (status = 'new');
create policy "staff read sell requests"   on public.sell_requests for select to authenticated using (public.is_staff());
create policy "staff update sell requests" on public.sell_requests for update to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.sell_requests from anon, authenticated;
grant insert (game_link, players, price, discord, notes) on public.sell_requests to anon, authenticated;
grant select, update (status) on public.sell_requests to authenticated;

-- At most 30 requests an hour (spam guard), and a Discord alert through the dashboard webhook.
create or replace function public.sell_request_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from sell_requests where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many requests right now';
  end if;
  new.created_at := now();
  perform discord_notify('submit', 'New game for sale', format(E'%s\nDiscord: %s\nPlayers: %s\nAsking: %s',
    new.game_link, new.discord, coalesce(new.players::text, '?'), coalesce(new.price, '?')), 3900150);
  return new;
end $$;
drop trigger if exists sell_request_guard on public.sell_requests;
create trigger sell_request_guard before insert on public.sell_requests for each row execute function public.sell_request_guard();
