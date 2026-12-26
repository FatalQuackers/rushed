-- =====================================================================
-- RUSHED scouting dashboard — database setup for Supabase
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run again later (it updates things in place).
--
-- How accounts work:
--   * Anyone can sign up on the dashboard. New accounts are PENDING and
--     can't see anything until an owner (Founder or Co-Founder) verifies them.
--   * The very first account ever created becomes the Founder automatically,
--     so sign up yourself straight after running this.
--   * All of these rules are enforced by the database itself, not the web page.
-- =====================================================================

create extension if not exists pg_net;   -- lets the database talk to Discord and Roblox
create extension if not exists pg_cron;  -- runs the Roblox sync every few minutes

-- ---------- tables ----------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null default '',
  username    text not null,
  discord     text,
  roblox      text,
  role        text not null default 'scout'
              check (role in ('founder','co_founder','management','scout_lead','scout','learning')),
  status      text not null default 'pending'
              check (status in ('pending','approved','rejected','suspended')),
  created_at  timestamptz not null default now(),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz
);

-- Upgrade existing profiles table safely (re-runnable)
alter table public.profiles alter column email set default '';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('founder','co_founder','management','scout_lead','scout','learning'));
alter table public.profiles add column if not exists discord_id text;
alter table public.profiles add column if not exists discord_avatar text;
alter table public.profiles add column if not exists discord_synced_at timestamptz;
alter table public.profiles add column if not exists discord_sync_requested_at timestamptz;
alter table public.profiles add column if not exists discord_sync_note text;
create unique index if not exists profiles_discord_id_uidx on public.profiles (discord_id) where discord_id is not null;

-- One-time codes so existing users can also link via `/link CODE` in Discord
create table if not exists public.discord_link_codes (
  code       text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  used_at    timestamptz
);
create index if not exists discord_link_codes_user_idx on public.discord_link_codes (user_id);

-- Training modules & scouting trials (for the Learning role and staff review)
create table if not exists public.training_progress (
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  module_id    text not null check (char_length(module_id) between 1 and 60),
  completed    boolean not null default false,
  quiz_score   smallint not null default 0 check (quiz_score >= 0),
  quiz_total   smallint not null default 0 check (quiz_total >= 0),
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  primary key (user_id, module_id)
);

create table if not exists public.trial_submissions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  name        text not null check (char_length(name) between 1 and 120),
  link        text not null,
  genre       text not null default 'Other',
  ccu         integer not null default 0 check (ccu >= 0),
  visits      bigint not null default 0 check (visits >= 0),
  pitch       text not null check (char_length(pitch) between 10 and 2000),
  status      text not null default 'pending' check (status in ('pending','passed','needs_work')),
  feedback    text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists trial_submissions_user_idx on public.trial_submissions (user_id, created_at desc);

create table if not exists public.games (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(name) between 1 and 120),
  link              text not null,
  genre             text not null default 'Other',
  ccu               integer not null default 0 check (ccu >= 0),
  visits            bigint  not null default 0 check (visits >= 0),
  discord_url       text,
  x_url             text,
  notes             text,
  avg_playtime_min  numeric check (avg_playtime_min >= 0),
  d1_retention      numeric check (d1_retention between 0 and 100),
  est_monthly_robux bigint  check (est_monthly_robux >= 0),
  status            text not null default 'pending' check (status in ('pending','approved','rejected')),
  rating            smallint check (rating between 1 and 5),
  review_comment    text,
  reviewed_by       uuid references public.profiles(id) on delete set null,
  reviewed_at       timestamptz,
  contact_status    text not null default 'none' check (contact_status in ('none','contacted','talking','deal','declined')),
  contacted_by      uuid references public.profiles(id) on delete set null,
  contacted_at      timestamptz,
  submitted_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  legacy_by         text,           -- scout name from the old browser-only dashboard
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.games add column if not exists universe_id bigint;

create table if not exists public.game_stats (
  id          bigint generated always as identity primary key,
  game_id     uuid not null references public.games(id) on delete cascade,
  ccu         integer not null check (ccu >= 0),
  visits      bigint  not null check (visits >= 0),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.profiles(id) on delete set null default auth.uid()
);
create index if not exists game_stats_game_idx on public.game_stats (game_id, recorded_at);

create table if not exists public.watchlist (
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  game_id uuid not null references public.games(id) on delete cascade,
  primary key (user_id, game_id)
);

create table if not exists public.activity (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  who     uuid references public.profiles(id) on delete set null,
  text    text not null,
  game_id uuid references public.games(id) on delete set null
);

-- Kept private: no one can read this table from the website.
create table if not exists public.app_settings (
  id                   boolean primary key default true check (id),
  discord_webhook      text,
  notify_signup        boolean not null default true,
  notify_submit        boolean not null default true,
  notify_review        boolean not null default true,
  notify_deal          boolean not null default true,
  discord_guild_id     text not null default '1573726328954294395',
  discord_role_map     jsonb not null default '{}'::jsonb,
  discord_auto_approve boolean not null default true,
  discord_auto_pause   boolean not null default true,
  bot_last_seen        timestamptz
);
alter table public.app_settings add column if not exists discord_guild_id text not null default '1573726328954294395';
alter table public.app_settings add column if not exists discord_role_map jsonb not null default '{}'::jsonb;
alter table public.app_settings add column if not exists discord_auto_approve boolean not null default true;
alter table public.app_settings add column if not exists discord_auto_pause boolean not null default true;
alter table public.app_settings add column if not exists bot_last_seen timestamptz;
insert into public.app_settings (id) values (true) on conflict do nothing;

-- ---------- who-is-who helpers ---------------------------------------
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and status = 'approved'
$$;
create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() is not null, false)
$$;
create or replace function public.is_scout() returns boolean   -- full scouting write access (excludes view-only learning)
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('founder','co_founder','management','scout_lead','scout'), false)
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('founder','co_founder'), false)
$$;
create or replace function public.is_staff() returns boolean   -- can review games & trials
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('founder','co_founder','management','scout_lead'), false)
$$;

-- ---------- Discord notifications (sent by the database) --------------
create or replace function public.discord_notify(kind text, title text, descr text, color int, url text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s app_settings;
begin
  select * into s from app_settings where id;
  if s.discord_webhook is null or s.discord_webhook = '' then return; end if;
  if (kind = 'signup' and not s.notify_signup) or (kind = 'submit' and not s.notify_submit)
     or (kind = 'review' and not s.notify_review) or (kind = 'deal' and not s.notify_deal) then return; end if;
  perform net.http_post(
    url := s.discord_webhook,
    body := jsonb_build_object(
      'username', 'RUSHED Scouting',
      'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()),
      'embeds', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'title', left(title, 250), 'description', left(coalesce(descr, ''), 1000), 'color', color,
        'url', url, 'timestamp', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'footer', jsonb_build_object('text', 'RUSHED scouting dashboard'))))),
    headers := '{"Content-Type":"application/json"}'::jsonb);
exception when others then null;  -- never let Discord problems block the dashboard
end $$;
revoke all on function public.discord_notify(text, text, text, int, text) from public, anon, authenticated;

create or replace function public.log_activity(t text, g uuid default null) returns void
language sql security definer set search_path = public as $$
  insert into activity (who, text, game_id) values (auth.uid(), t, g)
$$;
revoke all on function public.log_activity(text, uuid) from public, anon, authenticated;

-- ---------- new sign-ups (email or Discord OAuth) --------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first boolean;
  is_discord boolean;
  d_id text;
  d_user text;
  d_avatar text;
  uname text;
begin
  select not exists (select 1 from profiles) into first;
  -- Only trust app_meta_data, which Supabase sets itself. user_meta_data is sent by the visitor,
  -- so it must never decide which Discord account someone owns.
  is_discord := coalesce(new.raw_app_meta_data->>'provider', '') = 'discord';
  if is_discord then
    d_id := coalesce(nullif(trim(new.raw_user_meta_data->>'provider_id'), ''), nullif(trim(new.raw_user_meta_data->>'sub'), ''));
    d_user := left(coalesce(
      nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(new.raw_user_meta_data->>'name'), ''),
      nullif(trim(new.raw_user_meta_data#>>'{custom_claims,global_name}'), '')
    ), 40);
    d_avatar := nullif(trim(new.raw_user_meta_data->>'avatar_url'), '');
    uname := left(coalesce(
      nullif(trim(new.raw_user_meta_data#>>'{custom_claims,global_name}'), ''),
      d_user,
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Scout'
    ), 40);
  else
    d_user := left(nullif(trim(new.raw_user_meta_data->>'discord'), ''), 40);
    uname := left(coalesce(
      nullif(trim(new.raw_user_meta_data->>'username'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Scout'
    ), 40);
  end if;

  insert into profiles (id, email, username, discord, discord_id, discord_avatar, roblox, role, status, approved_at, discord_sync_requested_at, discord_sync_note)
  values (
    new.id, coalesce(new.email, ''), uname, d_user, d_id, d_avatar,
    left(nullif(trim(new.raw_user_meta_data->>'roblox'), ''), 40),
    case when first then 'founder' else 'learning' end,
    case when first then 'approved' else 'pending' end,
    case when first then now() end,
    case when d_id is not null then now() end,
    case when d_id is not null and not first then 'Checking your roles in the RUSHED Discord server…' end
  );
  insert into activity (who, text) values (new.id, case
    when first then 'set up the dashboard as Founder'
    when d_id is not null then 'signed in with Discord (syncing server roles)'
    else 'signed up and is waiting for verification'
  end);
  if not first and d_id is null then
    perform discord_notify('signup', 'New dashboard sign-up waiting for verification',
      format('**%s** (Discord: %s) signed up with %s. An owner needs to verify them in Dashboard → Team.',
        uname, coalesce(d_user, 'not given'), coalesce(nullif(new.email, ''), 'no email')),
      16769889);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Self-healing helper: creates a profiles row for an auth.users account if one is missing
-- (e.g. accounts created before setup.sql was run).
create or replace function public.ensure_profile(uid uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  u record;
  ident record;
  first boolean;
  d_id text;
  d_user text;
  d_avatar text;
  uname text;
begin
  if uid is null or exists (select 1 from public.profiles where id = uid) then return; end if;
  select * into u from auth.users where id = uid;
  if not found then return; end if;
  select not exists (select 1 from public.profiles) into first;
  select i.provider_id, i.identity_data into ident
    from auth.identities i
   where i.user_id = uid and i.provider = 'discord'
   order by i.updated_at desc nulls last
   limit 1;
  if found then
    d_id := coalesce(
      nullif(trim(ident.identity_data->>'provider_id'), ''),
      nullif(trim(ident.identity_data->>'sub'), ''),
      nullif(trim(ident.provider_id), '')
    );
    if d_id is not null and exists (select 1 from public.profiles where discord_id = d_id) then
      d_id := null;
    end if;
    d_user := left(coalesce(
      nullif(trim(ident.identity_data->>'full_name'), ''),
      nullif(trim(ident.identity_data->>'name'), ''),
      nullif(trim(ident.identity_data#>>'{custom_claims,global_name}'), '')
    ), 40);
    d_avatar := nullif(trim(ident.identity_data->>'avatar_url'), '');
  else
    d_user := left(nullif(trim(u.raw_user_meta_data->>'discord'), ''), 40);
  end if;
  uname := left(coalesce(
    nullif(trim(u.raw_user_meta_data->>'username'), ''),
    nullif(trim(u.raw_user_meta_data#>>'{custom_claims,global_name}'), ''),
    d_user,
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Scout'
  ), 40);
  perform set_config('rushed.system', 'on', true);
  insert into public.profiles (id, email, username, discord, discord_id, discord_avatar, roblox, role, status, approved_at, discord_sync_requested_at, discord_sync_note)
  values (
    u.id, coalesce(u.email, ''), uname, d_user, d_id, d_avatar,
    left(nullif(trim(u.raw_user_meta_data->>'roblox'), ''), 40),
    case when first then 'founder' else 'learning' end,
    case when first then 'approved' else 'pending' end,
    case when first then now() end,
    case when d_id is not null then now() end,
    case when d_id is not null and not first then 'Checking your roles in the RUSHED Discord server…' end
  ) on conflict (id) do nothing;
end $$;
revoke all on function public.ensure_profile(uuid) from public, anon, authenticated;

-- Backfill any existing auth.users accounts that don't have a profiles row yet
do $$
declare r record;
begin
  for r in select id from auth.users order by created_at asc loop
    perform public.ensure_profile(r.id);
  end loop;
end $$;

-- ---------- Discord OAuth identity sync & bot link codes -------------
-- Reads the verified Discord identity from Supabase auth.identities and triggers a bot role check.
create or replace function public.sync_my_discord_identity() returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  ident record;
  d_id text;
  d_user text;
  d_avatar text;
  taken uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform public.ensure_profile(auth.uid());
  select i.provider_id, i.identity_data into ident
    from auth.identities i
   where i.user_id = auth.uid() and i.provider = 'discord'
   order by i.updated_at desc nulls last
   limit 1;
  if not found then
    return jsonb_build_object('linked', false);
  end if;
  d_id := coalesce(
    nullif(trim(ident.identity_data->>'provider_id'), ''),
    nullif(trim(ident.identity_data->>'sub'), ''),
    nullif(trim(ident.provider_id), '')
  );
  if d_id is null then
    return jsonb_build_object('linked', false);
  end if;
  select id into taken from public.profiles where discord_id = d_id and id <> auth.uid() limit 1;
  if found then
    return jsonb_build_object('linked', false, 'error', 'That Discord account is already linked to another dashboard account.');
  end if;
  d_user := left(coalesce(
    nullif(trim(ident.identity_data->>'full_name'), ''),
    nullif(trim(ident.identity_data->>'name'), ''),
    nullif(trim(ident.identity_data#>>'{custom_claims,global_name}'), '')
  ), 40);
  d_avatar := nullif(trim(ident.identity_data->>'avatar_url'), '');
  perform set_config('rushed.system', 'on', true);
  update public.profiles set
    discord_id = d_id,
    discord = coalesce(d_user, discord),
    discord_avatar = coalesce(d_avatar, discord_avatar),
    discord_sync_requested_at = now(),
    discord_sync_note = case when status <> 'approved' then 'Checking your roles in the RUSHED Discord server…' else discord_sync_note end
   where id = auth.uid();
  return jsonb_build_object('linked', true, 'discord_id', d_id, 'discord', d_user);
end $$;

create or replace function public.request_discord_sync() returns void
language plpgsql security definer set search_path = public as $$
declare cur_id text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform public.ensure_profile(auth.uid());
  select discord_id into cur_id from public.profiles where id = auth.uid();
  if cur_id is null then raise exception 'Link your Discord account first'; end if;
  perform set_config('rushed.system', 'on', true);
  update public.profiles set
    discord_sync_requested_at = now(),
    discord_sync_note = 'Sync requested — checking your roles in the RUSHED Discord server…'
   where id = auth.uid();
end $$;

create or replace function public.create_discord_link_code() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c text;
  exp timestamptz := now() + interval '15 minutes';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform public.ensure_profile(auth.uid());
  delete from public.discord_link_codes where user_id = auth.uid() or expires_at < now();
  c := 'RSH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.discord_link_codes (code, user_id, expires_at) values (c, auth.uid(), exp);
  return jsonb_build_object('code', c, 'expires_at', exp);
end $$;

create or replace function public.discord_bot_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'online', coalesce(bot_last_seen > now() - interval '3 minutes', false),
    'last_seen', bot_last_seen,
    'guild_id', discord_guild_id
  ) from public.app_settings where id
$$;

-- ---------- profile rules --------------------------------------------
-- People can edit their own name/Discord/Roblox. Only owners can change role or
-- status, nobody can change their own role/status, and only the Founder can
-- give or take away the Founder/Co-Founder roles. Discord IDs are system-managed.
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
declare actor text := public.my_role();
begin
  if auth.uid() is null or current_setting('rushed.system', true) = 'on' then return new; end if;  -- SQL editor / bot / RPC
  new.id := old.id; new.email := old.email; new.created_at := old.created_at;
  new.discord_id := old.discord_id;
  new.discord_avatar := old.discord_avatar;
  new.discord_synced_at := old.discord_synced_at;
  new.discord_sync_requested_at := old.discord_sync_requested_at;
  new.discord_sync_note := old.discord_sync_note;
  if new.role is distinct from old.role or new.status is distinct from old.status then
    if actor not in ('founder','co_founder') then raise exception 'Only an owner can change roles or verify accounts'; end if;
    if old.id = auth.uid() then raise exception 'You can''t change your own role or status'; end if;
    if actor <> 'founder' and (old.role in ('founder','co_founder') or new.role in ('founder','co_founder')) then
      raise exception 'Only the Founder can change owner roles';
    end if;
    if new.status = 'approved' and old.status <> 'approved' then
      new.approved_by := auth.uid(); new.approved_at := now();
      perform log_activity(format('verified %s', old.username));
      perform discord_notify('signup', format('%s now has dashboard access', new.username),
        format('Verified by %s as %s.', (select username from profiles where id = auth.uid()), replace(new.role, '_', ' ')), 3126380);
    elsif new.status is distinct from old.status then
      perform log_activity(format('set %s to %s', old.username, new.status));
    end if;
    if new.role is distinct from old.role then
      perform log_activity(format('made %s a %s', old.username, replace(new.role, '_', ' ')));
    end if;
  else
    new.approved_by := old.approved_by; new.approved_at := old.approved_at;
  end if;
  return new;
end $$;
drop trigger if exists guard_profile on public.profiles;
create trigger guard_profile before update on public.profiles
  for each row execute function public.guard_profile();

-- ---------- trial submission rules (for Learning role) ---------------
create or replace function public.guard_trial() returns trigger
language plpgsql security definer set search_path = public as $$
declare staff boolean := public.is_staff();
begin
  if auth.uid() is null or current_setting('rushed.system', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.status := 'pending';
    new.feedback := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.created_at := now();
    return new;
  end if;
  if not staff then raise exception 'Only staff can review scouting trials'; end if;
  new.id := old.id; new.user_id := old.user_id; new.created_at := old.created_at;
  new.name := old.name; new.link := old.link; new.genre := old.genre;
  new.ccu := old.ccu; new.visits := old.visits; new.pitch := old.pitch;
  if new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists guard_trial on public.trial_submissions;
create trigger guard_trial before insert or update on public.trial_submissions
  for each row execute function public.guard_trial();

create or replace function public.after_trial() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := coalesce((select username from profiles where id = auth.uid()), 'someone');
        trainee text := coalesce((select username from profiles where id = new.user_id), 'a learner');
begin
  if tg_op = 'INSERT' then
    perform log_activity(format('submitted a scouting trial: %s', new.name));
    perform discord_notify('submit', 'New scouting trial: ' || new.name,
      format('**%s** (Learning) submitted a trial pick (%s · %s CCU). Staff can grade it in Dashboard → Training.', trainee, new.genre, new.ccu), 7756015);
  elsif new.status is distinct from old.status and new.status <> 'pending' then
    perform log_activity(format('marked %s''s trial (%s) as %s', trainee, new.name, replace(new.status, '_', ' ')));
    perform discord_notify('review', format('Trial %s: %s', case new.status when 'passed' then 'Passed' else 'Needs work' end, new.name),
      format('Trainee: **%s** · Reviewed by %s%s', trainee, who,
        case when coalesce(new.feedback, '') <> '' then E'\n“' || left(new.feedback, 300) || '”' else '' end),
      case new.status when 'passed' then 3126380 else 16769889 end);
  end if;
  return null;
end $$;
drop trigger if exists after_trial on public.trial_submissions;
create trigger after_trial after insert or update on public.trial_submissions
  for each row execute function public.after_trial();

-- ---------- game rules -----------------------------------------------
create or replace function public.guard_game() returns trigger
language plpgsql security definer set search_path = public as $$
declare staff boolean := public.is_staff(); mine boolean;
begin
  if auth.uid() is null or current_setting('rushed.system', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if not staff then
      new.submitted_by := auth.uid(); new.status := 'pending'; new.rating := null;
      new.review_comment := null; new.reviewed_by := null; new.reviewed_at := null; new.legacy_by := null;
    end if;
    new.created_at := coalesce(new.created_at, now());
    return new;
  end if;
  mine := old.submitted_by = auth.uid();
  new.id := old.id; new.created_at := old.created_at; new.updated_at := now();
  if not staff then
    new.status := old.status; new.rating := old.rating; new.review_comment := old.review_comment;
    new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
    new.submitted_by := old.submitted_by; new.legacy_by := old.legacy_by;
    if not (mine and old.status = 'pending') then   -- others may only update outreach
      new.name := old.name; new.link := old.link; new.genre := old.genre; new.notes := old.notes;
      new.discord_url := old.discord_url; new.x_url := old.x_url; new.avg_playtime_min := old.avg_playtime_min;
      new.d1_retention := old.d1_retention; new.est_monthly_robux := old.est_monthly_robux;
    end if;
  elsif new.status is distinct from old.status and new.status <> 'pending' then
    new.reviewed_by := auth.uid(); new.reviewed_at := now();
  end if;
  if new.ccu is distinct from old.ccu or new.visits is distinct from old.visits then
    -- pg_trigger_depth() > 1 means a new stats snapshot is updating the numbers
    if not (staff or (mine and old.status = 'pending') or pg_trigger_depth() > 1) then new.ccu := old.ccu; new.visits := old.visits; end if;
  end if;
  if new.link is distinct from old.link then new.universe_id := null; else new.universe_id := old.universe_id; end if;
  if new.contact_status is distinct from old.contact_status then
    new.contacted_by := auth.uid(); new.contacted_at := now();
  else
    new.contacted_by := old.contacted_by; new.contacted_at := old.contacted_at;
  end if;
  return new;
end $$;
drop trigger if exists guard_game on public.games;
create trigger guard_game before insert or update on public.games
  for each row execute function public.guard_game();

create or replace function public.after_game() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := coalesce((select username from profiles where id = auth.uid()), 'someone');
        link text := case when new.link ~ '^\d+$' then 'https://www.roblox.com/games/' || new.link
                          when new.link ~* '^https://(www\.)?roblox\.com/' then new.link end;
        eff numeric := case when new.visits > 0 then round(new.ccu::numeric * 1000 / new.visits, 2) else 0 end;
begin
  if tg_op = 'INSERT' then
    insert into game_stats (game_id, ccu, visits, recorded_by) values (new.id, new.ccu, new.visits, auth.uid());
    if new.legacy_by is null then
      perform log_activity(format('submitted %s', new.name), new.id);
      perform discord_notify('submit', 'New game to scout: ' || new.name,
        format('%s · %s CCU · %s visits · efficiency %s · sent by %s%s', new.genre, new.ccu, new.visits, eff, who,
          case when coalesce(new.notes, '') <> '' then E'\n' || left(new.notes, 300) else '' end), 16769889, link);
    end if;
  else
    if new.status is distinct from old.status and new.status <> 'pending' then
      perform log_activity(format('%s %s', case new.status when 'approved' then 'approved' else 'passed on' end, new.name), new.id);
      perform discord_notify('review', (case new.status when 'approved' then 'Approved: ' else 'Passed: ' end) || new.name,
        format('Reviewed by %s%s%s', who,
          case when new.rating is not null then ' · ' || repeat('★', new.rating) || repeat('☆', 5 - new.rating) else '' end,
          case when coalesce(new.review_comment, '') <> '' then E'\n“' || left(new.review_comment, 300) || '”' else '' end),
        case new.status when 'approved' then 3126380 else 7828335 end, link);
    end if;
    if new.contact_status is distinct from old.contact_status then
      perform log_activity(format('marked %s as %s', new.name, case new.contact_status when 'none' then 'not contacted'
        when 'talking' then 'in talks' when 'deal' then 'deal closed' else new.contact_status end), new.id);
      if new.contact_status = 'deal' then
        perform discord_notify('deal', 'Deal closed: ' || new.name, format('%s closed a deal with %s. 🎉', who, new.name), 7756015, link);
      end if;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists after_game on public.games;
create trigger after_game after insert or update on public.games
  for each row execute function public.after_game();

-- new stats snapshot → update the game's current numbers
create or replace function public.after_stat() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update games set ccu = new.ccu, visits = new.visits, updated_at = now()
   where id = new.game_id and (ccu, visits) is distinct from (new.ccu, new.visits);
  return null;
end $$;
drop trigger if exists after_stat on public.game_stats;
create trigger after_stat after insert on public.game_stats
  for each row execute function public.after_stat();

-- ---------- owner-only settings (Discord webhook & role sync) ---------
create or replace function public.get_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s app_settings;
begin
  if not public.is_owner() then raise exception 'Owners only'; end if;
  select * into s from app_settings where id;
  return jsonb_build_object(
    'webhook_set', coalesce(s.discord_webhook, '') <> '',
    'notify_signup', s.notify_signup, 'notify_submit', s.notify_submit,
    'notify_review', s.notify_review, 'notify_deal', s.notify_deal,
    'discord_guild_id', s.discord_guild_id,
    'discord_role_map', s.discord_role_map,
    'discord_auto_approve', s.discord_auto_approve,
    'discord_auto_pause', s.discord_auto_pause,
    'bot_last_seen', s.bot_last_seen,
    'bot_online', coalesce(s.bot_last_seen > now() - interval '3 minutes', false)
  );
end $$;

create or replace function public.save_settings(webhook text, n_signup boolean, n_submit boolean, n_review boolean, n_deal boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Owners only'; end if;
  if webhook is not null and webhook <> '' and webhook !~ '^https://(canary\.|ptb\.)?(discord|discordapp)\.com/api/webhooks/' then
    raise exception 'That doesn''t look like a Discord webhook link';
  end if;
  update app_settings set
    discord_webhook = case when webhook is null then discord_webhook when webhook = '' then null else webhook end,
    notify_signup = n_signup, notify_submit = n_submit, notify_review = n_review, notify_deal = n_deal
   where id;
  perform log_activity('updated the Discord settings');
end $$;

create or replace function public.save_discord_sync_settings(guild_id text, role_map jsonb, auto_approve boolean, auto_pause boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Owners only'; end if;
  if guild_id is null or guild_id !~ '^\d{17,22}$' then
    raise exception 'Discord server ID should be a 17-22 digit number';
  end if;
  update app_settings set
    discord_guild_id = guild_id,
    discord_role_map = coalesce(role_map, '{}'::jsonb),
    discord_auto_approve = coalesce(auto_approve, true),
    discord_auto_pause = coalesce(auto_pause, true)
   where id;
  perform log_activity('updated Discord role sync settings');
end $$;

create or replace function public.test_webhook() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Owners only'; end if;
  perform discord_notify('review', 'Test from the RUSHED dashboard', 'If you can read this, notifications are working.', 7756015);
end $$;

create or replace function public.member_emails() returns table (id uuid, email text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Owners only'; end if;
  return query select p.id, p.email from profiles p;
end $$;

-- ---------- row level security --------------------------------------
alter table public.profiles           enable row level security;
alter table public.games              enable row level security;
alter table public.game_stats         enable row level security;
alter table public.watchlist          enable row level security;
alter table public.activity           enable row level security;
alter table public.app_settings       enable row level security;   -- no policies = nobody can read it
alter table public.discord_link_codes enable row level security;   -- managed via RPC / bot only
alter table public.training_progress  enable row level security;
alter table public.trial_submissions  enable row level security;

drop policy if exists "see own or team"  on public.profiles;
drop policy if exists "edit own or owner" on public.profiles;
create policy "see own or team"   on public.profiles for select to authenticated using (id = auth.uid() or public.is_approved());
create policy "edit own or owner" on public.profiles for update to authenticated using (id = auth.uid() or public.is_owner());

drop policy if exists "team reads games"   on public.games;
drop policy if exists "team adds games"    on public.games;
drop policy if exists "team updates games" on public.games;
drop policy if exists "remove games"       on public.games;
create policy "team reads games"   on public.games for select to authenticated using (public.is_approved());
create policy "team adds games"    on public.games for insert to authenticated with check (public.is_scout());
create policy "team updates games" on public.games for update to authenticated using (public.is_scout());
create policy "remove games"       on public.games for delete to authenticated
  using (public.is_owner() or (public.is_scout() and submitted_by = auth.uid() and status = 'pending'));

drop policy if exists "team reads stats" on public.game_stats;
drop policy if exists "team adds stats"  on public.game_stats;
create policy "team reads stats" on public.game_stats for select to authenticated using (public.is_approved());
create policy "team adds stats"  on public.game_stats for insert to authenticated
  with check (public.is_scout() and recorded_by = auth.uid());

drop policy if exists "own watchlist" on public.watchlist;
create policy "own watchlist" on public.watchlist for all to authenticated
  using (user_id = auth.uid() and public.is_approved()) with check (user_id = auth.uid() and public.is_approved());

drop policy if exists "team reads activity" on public.activity;
create policy "team reads activity" on public.activity for select to authenticated using (public.is_approved());

drop policy if exists "read own or staff training" on public.training_progress;
drop policy if exists "write own training"         on public.training_progress;
create policy "read own or staff training" on public.training_progress for select to authenticated
  using (public.is_approved() and (user_id = auth.uid() or public.is_staff()));
create policy "write own training"         on public.training_progress for all to authenticated
  using (public.is_approved() and user_id = auth.uid()) with check (public.is_approved() and user_id = auth.uid());

drop policy if exists "read own or staff trials" on public.trial_submissions;
drop policy if exists "submit own trial"         on public.trial_submissions;
drop policy if exists "staff reviews trials"     on public.trial_submissions;
create policy "read own or staff trials" on public.trial_submissions for select to authenticated
  using (public.is_approved() and (user_id = auth.uid() or public.is_staff()));
create policy "submit own trial"         on public.trial_submissions for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());
create policy "staff reviews trials"     on public.trial_submissions for update to authenticated
  using (public.is_staff());

-- Lock everything down for signed-out visitors, then grant only what the policies allow.
revoke all on public.profiles, public.games, public.game_stats, public.watchlist, public.activity, public.app_settings,
  public.discord_link_codes, public.training_progress, public.trial_submissions from anon;
revoke all on public.profiles, public.games, public.game_stats, public.watchlist, public.activity, public.app_settings,
  public.discord_link_codes, public.training_progress, public.trial_submissions from authenticated;
-- emails stay private: only owners can read them, through member_emails()
grant select (id, username, discord, discord_id, discord_avatar, discord_synced_at, discord_sync_requested_at, discord_sync_note, roblox, role, status, created_at, approved_by, approved_at) on public.profiles to authenticated;
grant update (username, discord, roblox, role, status) on public.profiles to authenticated;
grant select, insert, update, delete on public.games, public.watchlist, public.training_progress to authenticated;
grant select, insert, update on public.trial_submissions to authenticated;
grant select, insert on public.game_stats to authenticated;
grant select on public.activity to authenticated;
revoke execute on function
  public.get_settings(),
  public.save_settings(text, boolean, boolean, boolean, boolean),
  public.save_discord_sync_settings(text, jsonb, boolean, boolean),
  public.test_webhook(),
  public.member_emails(),
  public.sync_my_discord_identity(),
  public.request_discord_sync(),
  public.create_discord_link_code(),
  public.discord_bot_status()
  from public, anon;
grant execute on function
  public.get_settings(),
  public.save_settings(text, boolean, boolean, boolean, boolean),
  public.save_discord_sync_settings(text, jsonb, boolean, boolean),
  public.test_webhook(),
  public.member_emails(),
  public.sync_my_discord_identity(),
  public.request_discord_sync(),
  public.create_discord_link_code(),
  public.discord_bot_status()
  to authenticated;

-- =====================================================================
-- ROBLOX SYNC
-- The database pulls public game data from Roblox by itself every 5 minutes:
--   * finds games on Roblox's discovery lists and search (for Suggestions)
--   * refreshes CCU / visits / likes / last update for every game it knows
--   * adds a stats snapshot to every game on the dashboard about once an hour
-- =====================================================================
create table if not exists public.roblox_games (
  universe_id   bigint primary key,
  place_id      bigint,
  name          text,
  creator_name  text,
  creator_type  text,
  creator_id    bigint,
  genre         text,
  subgenre      text,
  playing       integer not null default 0,
  visits        bigint,
  favorites     bigint,
  up_votes      bigint,
  down_votes    bigint,
  max_players   integer,
  created       timestamptz,
  updated       timestamptz,
  growth_7d     numeric,          -- % change in CCU vs about a week ago
  sources       text[] not null default '{}',
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now(),
  last_synced   timestamptz,
  thumb_url     text,
  icon_url      text,
  dismissed_by  uuid references public.profiles(id) on delete set null,
  dismissed_at  timestamptz
);
alter table public.roblox_games add column if not exists thumb_url text;
alter table public.roblox_games add column if not exists icon_url text;
create index if not exists roblox_games_place_idx on public.roblox_games (place_id);
create index if not exists roblox_games_sync_idx on public.roblox_games (last_synced nulls first);

create table if not exists public.roblox_snapshots (
  universe_id bigint not null references public.roblox_games(universe_id) on delete cascade,
  at          timestamptz not null default now(),
  playing     integer not null,
  visits      bigint
);
create index if not exists roblox_snapshots_idx on public.roblox_snapshots (universe_id, at);

create table if not exists public.roblox_requests (   -- requests waiting for Roblox to answer
  id      bigint primary key,
  kind    text not null,
  meta    jsonb not null default '{}',
  sent_at timestamptz not null default now()
);

create table if not exists public.roblox_state (
  id         boolean primary key default true check (id),
  last_scan  timestamptz,
  last_error text,
  last_ok    timestamptz
);
insert into public.roblox_state (id) values (true) on conflict do nothing;

create or replace function public.roblox_get(url text, kind text, meta jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  rid := net.http_get(url := url, headers := '{"Accept":"application/json"}'::jsonb, timeout_milliseconds := 20000);
  insert into roblox_requests (id, kind, meta) values (rid, kind, meta) on conflict (id) do nothing;
end $$;

-- Ask Roblox for new games: discovery lists + genre searches.
create or replace function public.roblox_scan() returns void
language plpgsql security definer set search_path = public as $$
declare sid text := gen_random_uuid()::text; s text;
begin
  foreach s in array array['up-and-coming','top-rated','top-revisited','fun-with-friends','top-trending','top-earning','top-playing-now'] loop
    perform roblox_get(format('https://apis.roblox.com/explore-api/v1/get-sort-content?sessionId=%s&sortId=%s&device=computer&country=all', sid, s), 'list', jsonb_build_object('source', s));
  end loop;
  foreach s in array array['obby','tycoon','simulator','horror','tower defense','roleplay','fighting','survival','incremental','racing','anime','pets','escape','clicker','rng','shooter','puzzle','party'] loop
    perform roblox_get(format('https://apis.roblox.com/search-api/omni-search?searchQuery=%s&sessionId=%s&pageType=all', replace(s, ' ', '%20'), sid), 'list', jsonb_build_object('source', 'search: ' || s));
  end loop;
  update roblox_state set last_scan = now() where id;
end $$;

-- Ask Roblox for full details of games that are due (dashboard games hourly, others every 6 hours).
create or replace function public.roblox_refresh(max_batches int default 8) returns void
language plpgsql security definer set search_path = public as $$
declare ids bigint[]; n int := 0;
begin
  -- dashboard games we don't know the universe of yet
  perform roblox_get(format('https://apis.roblox.com/universes/v1/places/%s/universe', g.link), 'place', jsonb_build_object('place_id', g.link::bigint))
    from games g where g.universe_id is null and g.link ~ '^\d+$'
      and not exists (select 1 from roblox_requests r where r.kind = 'place' and r.meta->>'place_id' = g.link)
    limit 20;
  loop
    exit when n >= max_batches;
    select array_agg(universe_id) into ids from (
      select r.universe_id from roblox_games r
       where (r.last_synced is null
          or (exists (select 1 from games g where g.universe_id = r.universe_id) and r.last_synced < now() - interval '55 minutes')
          or (r.last_seen > now() - interval '7 days' and r.last_synced < now() - interval '6 hours'))
         and not exists (select 1 from roblox_requests q where q.kind = 'details' and q.meta->'ids' @> to_jsonb(r.universe_id))
       order by (exists (select 1 from games g where g.universe_id = r.universe_id)) desc, r.last_synced nulls first
       limit 50) t;
    exit when ids is null;
    perform roblox_get('https://games.roblox.com/v1/games?universeIds=' || array_to_string(ids, ','), 'details', jsonb_build_object('ids', to_jsonb(ids)));
    n := n + 1;
  end loop;
  -- fetch 16:9 Roblox thumbnails & square game logos for synced games missing art
  n := 0;
  loop
    exit when n >= 6;
    select array_agg(universe_id) into ids from (
      select r.universe_id from roblox_games r
       where (r.thumb_url is null or r.icon_url is null) and r.last_synced is not null
         and not exists (select 1 from roblox_requests q where q.kind in ('thumbs','icons') and q.meta->'ids' @> to_jsonb(r.universe_id))
       order by (exists (select 1 from games g where g.universe_id = r.universe_id)) desc, r.playing desc
       limit 50) t;
    exit when ids is null;
    perform roblox_get(
      'https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=' || array_to_string(ids, ',') || '&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false',
      'thumbs', jsonb_build_object('ids', to_jsonb(ids))
    );
    perform roblox_get(
      'https://thumbnails.roblox.com/v1/games/icons?universeIds=' || array_to_string(ids, ',') || '&size=256x256&format=Png&isCircular=false',
      'icons', jsonb_build_object('ids', to_jsonb(ids))
    );
    n := n + 1;
  end loop;
end $$;

-- Read whatever Roblox has answered so far.
create or replace function public.roblox_process() returns int
language plpgsql security definer set search_path = public as $$
declare q record; body jsonb; g jsonb; done int := 0; uid bigint; prev record;
begin
  perform set_config('rushed.system', 'on', true);
  for q in select r.*, h.status_code, h.content, h.error_msg, h.timed_out
             from roblox_requests r join net._http_response h on h.id = r.id
            order by r.id loop
    done := done + 1;
    delete from roblox_requests where id = q.id;
    if q.status_code is distinct from 200 then
      update roblox_state set last_error = format('%s → %s %s', q.kind, coalesce(q.status_code::text, 'no answer'), left(coalesce(q.error_msg, q.content, ''), 200)) where id;
      continue;
    end if;
    begin body := q.content::jsonb; exception when others then continue; end;
    update roblox_state set last_ok = now() where id;

    if q.kind = 'list' then
      for g in select x from jsonb_path_query(body, '$.games[*]') x
               union all select x from jsonb_path_query(body, '$.searchResults[*].contents[*] ? (@.contentType == "Game")') x loop
        continue when (g->>'universeId') is null or coalesce((g->>'isSponsored')::boolean, false);
        insert into roblox_games as r (universe_id, place_id, name, genre, playing, up_votes, down_votes, sources)
        values ((g->>'universeId')::bigint, (g->>'rootPlaceId')::bigint, g->>'name', g->>'genreL1',
                coalesce((g->>'playerCount')::int, 0), (g->>'totalUpVotes')::bigint, (g->>'totalDownVotes')::bigint, array[q.meta->>'source'])
        on conflict (universe_id) do update set
          playing = excluded.playing, up_votes = coalesce(excluded.up_votes, r.up_votes), down_votes = coalesce(excluded.down_votes, r.down_votes),
          name = coalesce(excluded.name, r.name), last_seen = now(),
          sources = case when excluded.sources[1] = any(r.sources) then r.sources else (r.sources || excluded.sources)[greatest(1, cardinality(r.sources) - 8):] end;
      end loop;

    elsif q.kind = 'details' then
      for g in select x from jsonb_path_query(body, '$.data[*]') x loop
        uid := (g->>'id')::bigint;
        insert into roblox_games as r (universe_id, place_id, name, creator_name, creator_type, creator_id, genre, subgenre, playing, visits,
                                       favorites, max_players, created, updated, last_synced)
        values (uid, (g->>'rootPlaceId')::bigint, g->>'name', g#>>'{creator,name}', g#>>'{creator,type}', (g#>>'{creator,id}')::bigint,
                nullif(g->>'genre_l1', ''), nullif(g->>'genre_l2', ''), coalesce((g->>'playing')::int, 0), (g->>'visits')::bigint,
                (g->>'favoritedCount')::bigint, (g->>'maxPlayers')::int, (g->>'created')::timestamptz, (g->>'updated')::timestamptz, now())
        on conflict (universe_id) do update set
          place_id = excluded.place_id, name = excluded.name, creator_name = excluded.creator_name, creator_type = excluded.creator_type,
          creator_id = excluded.creator_id, genre = coalesce(excluded.genre, r.genre), subgenre = excluded.subgenre, playing = excluded.playing,
          visits = excluded.visits, favorites = excluded.favorites, max_players = excluded.max_players, created = excluded.created,
          updated = excluded.updated, last_synced = now();
        insert into roblox_snapshots (universe_id, playing, visits) values (uid, coalesce((g->>'playing')::int, 0), (g->>'visits')::bigint);
        select s.playing into prev from roblox_snapshots s
         where s.universe_id = uid and s.at <= now() - interval '1 day'
         order by abs(extract(epoch from (now() - interval '7 days') - s.at)) limit 1;
        update roblox_games set growth_7d = case when prev.playing > 0 then round((playing - prev.playing) * 100.0 / prev.playing, 1) end
         where universe_id = uid;
        -- dashboard games get a real stats snapshot (charts + growth) about once an hour
        insert into game_stats (game_id, ccu, visits, recorded_by)
        select d.id, coalesce((g->>'playing')::int, 0), coalesce((g->>'visits')::bigint, d.visits), null
          from games d where d.universe_id = uid
           and not exists (select 1 from game_stats s where s.game_id = d.id and s.recorded_at > now() - interval '50 minutes');
      end loop;

    elsif q.kind = 'thumbs' then
      for g in select x from jsonb_path_query(body, '$.data[*]') x loop
        uid := (g->>'universeId')::bigint;
        continue when uid is null;
        update roblox_games set thumb_url = coalesce(nullif(g#>>'{thumbnails,0,imageUrl}', ''), thumb_url)
         where universe_id = uid;
      end loop;

    elsif q.kind = 'icons' then
      for g in select x from jsonb_path_query(body, '$.data[*]') x loop
        uid := (g->>'targetId')::bigint;
        continue when uid is null;
        update roblox_games set
          icon_url = coalesce(nullif(g->>'imageUrl', ''), icon_url),
          thumb_url = coalesce(thumb_url, nullif(g->>'imageUrl', ''))
         where universe_id = uid;
      end loop;

    elsif q.kind in ('place', 'lookup') then
      uid := (body->>'universeId')::bigint;
      continue when uid is null;
      update games set universe_id = uid where link = q.meta->>'place_id' and universe_id is null;
      insert into roblox_games (universe_id, place_id) values (uid, (q.meta->>'place_id')::bigint) on conflict (universe_id) do nothing;
      if not exists (select 1 from roblox_requests r where r.kind = 'details' and r.meta->'ids' @> to_jsonb(uid)) then
        perform roblox_get('https://games.roblox.com/v1/games?universeIds=' || uid, 'details', jsonb_build_object('ids', jsonb_build_array(uid)));
      end if;
    end if;
  end loop;
  -- forget requests Roblox never answered, and old snapshots
  delete from roblox_requests where sent_at < now() - interval '30 minutes';
  delete from roblox_snapshots where at < now() - interval '21 days';
  return done;
end $$;

-- Runs every 5 minutes (and when staff press "Scan now").
create or replace function public.roblox_tick(force_scan boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st roblox_state; got int;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Staff only'; end if;
  got := roblox_process();
  select * into st from roblox_state where id;
  if force_scan or st.last_scan is null or st.last_scan < now() - interval '6 hours' then perform roblox_scan(); end if;
  perform roblox_refresh(case when force_scan then 20 else 8 end);
  return jsonb_build_object('processed', got, 'waiting', (select count(*) from roblox_requests));
end $$;

-- Submit form: look up a Roblox place. Call it again every second or two until it returns a game.
create or replace function public.roblox_lookup(place bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r roblox_games;
begin
  if not public.is_approved() then raise exception 'Not allowed'; end if;
  perform roblox_process();
  select * into r from roblox_games where place_id = place and last_synced > now() - interval '15 minutes' limit 1;
  if found then return to_jsonb(r); end if;
  select * into r from roblox_games where place_id = place limit 1;
  if found then
    if not exists (select 1 from roblox_requests q where q.kind = 'details' and q.meta->'ids' @> to_jsonb(r.universe_id)) then
      perform roblox_get('https://games.roblox.com/v1/games?universeIds=' || r.universe_id, 'details', jsonb_build_object('ids', jsonb_build_array(r.universe_id)));
    end if;
  elsif not exists (select 1 from roblox_requests q where q.kind in ('place','lookup') and q.meta->>'place_id' = place::text) then
    perform roblox_get(format('https://apis.roblox.com/universes/v1/places/%s/universe', place), 'lookup', jsonb_build_object('place_id', place));
  end if;
  return null;
end $$;

create or replace function public.roblox_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_approved() then jsonb_build_object(
    'last_scan', last_scan, 'last_ok', last_ok, 'last_error', last_error,
    'known', (select count(*) from roblox_games), 'waiting', (select count(*) from roblox_requests)) end
  from roblox_state where id
$$;

-- Suggestions: hide / unhide a game for everyone
create or replace function public.roblox_dismiss(uid bigint, hide boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_scout() then raise exception 'Not allowed'; end if;
  update roblox_games set dismissed_by = case when hide then auth.uid() end, dismissed_at = case when hide then now() end where universe_id = uid;
end $$;

-- New or re-linked dashboard game → find its universe right away
create or replace function public.roblox_link_game() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.universe_id is null and new.link ~ '^\d+$' then
    perform roblox_get(format('https://apis.roblox.com/universes/v1/places/%s/universe', new.link), 'place', jsonb_build_object('place_id', new.link::bigint));
  elsif new.universe_id is not null then
    insert into roblox_games (universe_id, place_id) values (new.universe_id, new.link::bigint) on conflict (universe_id) do nothing;
  end if;
  return null;
exception when others then return null;
end $$;
drop trigger if exists roblox_link_game on public.games;
create trigger roblox_link_game after insert or update of link on public.games
  for each row execute function public.roblox_link_game();

alter table public.roblox_games     enable row level security;
alter table public.roblox_snapshots enable row level security;
alter table public.roblox_requests  enable row level security;
alter table public.roblox_state     enable row level security;
drop policy if exists "team reads roblox games" on public.roblox_games;
drop policy if exists "team reads roblox snapshots" on public.roblox_snapshots;
create policy "team reads roblox games"     on public.roblox_games     for select to authenticated using (public.is_approved());
create policy "team reads roblox snapshots" on public.roblox_snapshots for select to authenticated using (public.is_approved());
revoke all on public.roblox_games, public.roblox_snapshots, public.roblox_requests, public.roblox_state from anon, authenticated;
grant select on public.roblox_games, public.roblox_snapshots to authenticated;
revoke execute on function public.roblox_get(text, text, jsonb), public.roblox_scan(), public.roblox_refresh(int), public.roblox_process() from public, anon, authenticated;
revoke execute on function public.roblox_tick(boolean), public.roblox_lookup(bigint), public.roblox_status(), public.roblox_dismiss(bigint, boolean) from public, anon;
grant execute on function public.roblox_tick(boolean), public.roblox_lookup(bigint), public.roblox_status(), public.roblox_dismiss(bigint, boolean) to authenticated;

-- 7-day CCU growth for every dashboard game (so the page doesn't have to load every snapshot)
create or replace function public.game_growth() returns table (game_id uuid, growth numeric, points int)
language sql stable security definer set search_path = public as $$
  select g.id,
    (select case when b.ccu > 0 then round((g.ccu - b.ccu) * 100.0 / b.ccu, 1) end
       from game_stats b
      where b.game_id = g.id and b.recorded_at < (select max(x.recorded_at) from game_stats x where x.game_id = g.id)
      order by (b.recorded_at <= now() - interval '7 days') desc,
               case when b.recorded_at <= now() - interval '7 days' then -extract(epoch from b.recorded_at) else extract(epoch from b.recorded_at) end
      limit 1),
    (select count(*)::int from game_stats s where s.game_id = g.id)
  from games g where public.is_approved()
$$;
revoke execute on function public.game_growth() from public, anon;
grant execute on function public.game_growth() to authenticated;

-- every 5 minutes
select cron.schedule('rushed-roblox-sync', '*/5 * * * *', 'select public.roblox_tick()');

-- Let the Discord bot receive instant updates (including previous role for two-way sync)
alter table public.profiles replica identity full;

-- =====================================================================
-- LIVE DISCORD TICKETS & CUSTOM FORMS (Dashboard <-> Bot Bridge)
-- =====================================================================
create table if not exists public.discord_tickets (
  channel_id        text primary key,
  ticket_num        integer not null,
  guild_id          text not null default '1573726328954294395',
  channel_name      text,
  opener_discord_id text not null,
  opener_name       text not null,
  opener_avatar     text,
  department        text not null default 'support',
  priority          text not null default 'normal',
  subject           text,
  details           text,
  status            text not null default 'open' check (status in ('open','closed','deleted')),
  claimed_by_id     text,
  claimed_by_name   text,
  escalated         boolean not null default false,
  staff_thread_id   text,
  close_reason      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.discord_ticket_messages (
  id               bigint generated always as identity primary key,
  channel_id       text not null references public.discord_tickets(channel_id) on delete cascade,
  author_name      text not null,
  author_avatar    text,
  is_staff         boolean not null default false,
  is_internal_note boolean not null default false,
  content          text not null,
  created_at       timestamptz not null default now()
);
create index if not exists dtm_channel_idx on public.discord_ticket_messages (channel_id, created_at);

create table if not exists public.discord_ticket_actions (
  id           bigint generated always as identity primary key,
  channel_id   text not null references public.discord_tickets(channel_id) on delete cascade,
  actor_id     uuid references public.profiles(id) on delete set null default auth.uid(),
  actor_name   text not null,
  action       text not null check (action in ('reply','note','claim','priority','close','reopen','promote','staff_thread','escalate')),
  payload      jsonb not null default '{}'::jsonb,
  status       text not null default 'pending' check (status in ('pending','done','error')),
  error_msg    text,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists dta_pending_idx on public.discord_ticket_actions (status, created_at);

create table if not exists public.discord_forms (
  id                text primary key check (id ~ '^[a-z0-9_-]{2,40}$'),
  title             text not null check (char_length(title) between 2 and 100),
  description       text not null default '',
  button_label      text not null default 'Apply Now',
  channel_id        text,
  review_channel_id text,
  ping_role_id      text,
  reward_role_id    text,
  questions         jsonb not null default '[]'::jsonb,
  enabled           boolean not null default true,
  post_requested_at timestamptz,
  last_posted_at    timestamptz,
  updated_by        uuid references public.profiles(id) on delete set null,
  updated_at        timestamptz not null default now()
);

-- Pre-seed the official RUSHED Staff Application form (editable in Dashboard -> Tickets & Forms)
insert into public.discord_forms (id, title, description, button_label, questions)
values (
  'staff-app',
  'RUSHED Staff Application',
  'Apply to join the RUSHED Staff team (Scout Lead, Management, or Community Mod). Answer honestly — Staff & Founders review every application.',
  'Apply for Staff',
  '[
    {"label":"Roblox & Dashboard Username","placeholder":"e.g. kianmeister","style":"short","required":true},
    {"label":"Role Applying For & Timezone","placeholder":"Scout Lead / Management / Mod + your timezone","style":"short","required":true},
    {"label":"Previous Roblox Studio or Discord Staff Experience","placeholder":"List any servers, studios, or scouting experience","style":"paragraph","required":true},
    {"label":"How active can you be each week?","placeholder":"e.g. 1-2 hours daily, mostly evenings","style":"short","required":true},
    {"label":"Why should RUSHED pick you for Staff?","placeholder":"Tell us how you will help scouts and keep standards high","style":"paragraph","required":true}
  ]'::jsonb
) on conflict (id) do nothing;

create table if not exists public.discord_form_submissions (
  id               uuid primary key default gen_random_uuid(),
  form_id          text not null references public.discord_forms(id) on delete cascade,
  discord_id       text not null,
  discord_tag      text not null,
  discord_avatar   text,
  answers          jsonb not null default '[]'::jsonb,
  status           text not null default 'pending' check (status in ('pending','accepted','denied')),
  reviewer_notes   text,
  reviewed_by      uuid references public.profiles(id) on delete set null,
  reviewed_at      timestamptz,
  notify_requested boolean not null default false,
  created_at       timestamptz not null default now()
);
create index if not exists dfs_form_idx on public.discord_form_submissions (form_id, created_at desc);

alter table public.discord_tickets          enable row level security;
alter table public.discord_ticket_messages  enable row level security;
alter table public.discord_ticket_actions   enable row level security;
alter table public.discord_forms            enable row level security;
alter table public.discord_form_submissions enable row level security;

drop policy if exists "staff reads tickets"      on public.discord_tickets;
drop policy if exists "staff reads ticket msgs"  on public.discord_ticket_messages;
drop policy if exists "staff manages ticket act" on public.discord_ticket_actions;
drop policy if exists "staff manages forms"      on public.discord_forms;
drop policy if exists "staff reviews form subs"  on public.discord_form_submissions;

create policy "staff reads tickets"      on public.discord_tickets          for select to authenticated using (public.is_staff());
create policy "staff reads ticket msgs"  on public.discord_ticket_messages  for select to authenticated using (public.is_staff());
create policy "staff manages ticket act" on public.discord_ticket_actions   for all    to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "staff manages forms"      on public.discord_forms            for all    to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "staff reviews form subs"  on public.discord_form_submissions for all    to authenticated using (public.is_staff()) with check (public.is_staff());

revoke all on public.discord_tickets, public.discord_ticket_messages, public.discord_ticket_actions, public.discord_forms, public.discord_form_submissions from anon, authenticated;
grant select on public.discord_tickets, public.discord_ticket_messages to authenticated;
grant select, insert on public.discord_ticket_actions to authenticated;
grant select, insert, update, delete on public.discord_forms to authenticated;
grant select, update on public.discord_form_submissions to authenticated;

-- ---------- Founder-only Anonymous Bot Messenger (DMs & Channel sends) --
create or replace function public.is_founder() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid() and status = 'approved' and role = 'founder'
  );
$$;

create table if not exists public.discord_bot_messages (
  id           bigint generated always as identity primary key,
  target_type  text not null check (target_type in ('user','role','discord_role','channel')),
  target_value text not null,
  target_label text,
  format       text not null default 'plain' check (format in ('plain','embed')),
  embed_title  text,
  embed_color  text default '#5865F2',
  content      text not null check (char_length(content) between 1 and 2000),
  status       text not null default 'pending' check (status in ('pending','sending','done','error')),
  sent_count   integer not null default 0,
  failed_count integer not null default 0,
  result_note  text,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists dbm_pending_idx on public.discord_bot_messages (status, created_at);

alter table public.discord_bot_messages enable row level security;
drop policy if exists "founders manage bot msgs" on public.discord_bot_messages;
create policy "founders manage bot msgs" on public.discord_bot_messages
  for all to authenticated using (public.is_founder()) with check (public.is_founder());

revoke all on public.discord_bot_messages from anon, authenticated;
grant select, insert, delete on public.discord_bot_messages to authenticated;

-- ---------- Founder-only Bot control (the bot site, /bot/) ----------
-- bot_host is written by the bot's helper (host.js). Founders can read it and
-- save the date they last logged in to the host. bot_commands holds button presses.
create table if not exists public.bot_host (
  id            text primary key,
  state         text not null default 'offline',
  wanted        text not null default 'running',
  started_at    timestamptz,
  crashes       integer not null default 0,
  version       text,
  logs          text not null default '',
  last_seen     timestamptz,
  host_login_at timestamptz
);
insert into public.bot_host (id) values ('rushed') on conflict (id) do nothing;

create table if not exists public.bot_commands (
  id           bigint generated always as identity primary key,
  action       text not null check (action in ('start','stop','restart','update')),
  status       text not null default 'pending' check (status in ('pending','running','done','error')),
  result       text,
  requested_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  done_at      timestamptz
);
create index if not exists bot_commands_pending_idx on public.bot_commands (status, id);

alter table public.bot_host enable row level security;
alter table public.bot_commands enable row level security;
drop policy if exists "founders read bot host" on public.bot_host;
drop policy if exists "founders save host login" on public.bot_host;
drop policy if exists "founders read bot commands" on public.bot_commands;
drop policy if exists "founders press bot buttons" on public.bot_commands;
create policy "founders read bot host" on public.bot_host
  for select to authenticated using (public.is_founder());
create policy "founders save host login" on public.bot_host
  for update to authenticated using (public.is_founder()) with check (public.is_founder());
create policy "founders read bot commands" on public.bot_commands
  for select to authenticated using (public.is_founder());
create policy "founders press bot buttons" on public.bot_commands
  for insert to authenticated with check (public.is_founder());

revoke all on public.bot_host, public.bot_commands from anon, authenticated;
grant select, update (host_login_at) on public.bot_host to authenticated;
grant select, insert (action) on public.bot_commands to authenticated;
grant select, insert, update, delete on public.bot_host, public.bot_commands to service_role;

-- ---------- AI app connections for the bot site (supabase/functions/bot-mcp) ----------
-- One row per approved connection. Deleting it disconnects that Claude straight away.
create table if not exists public.mcp_grants (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  client_name  text not null default 'Claude',
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
-- Hashes of sign-in codes and tokens. Nobody can read these from the website.
create table if not exists public.mcp_secrets (
  hash         text primary key,
  kind         text not null check (kind in ('code','access','refresh')),
  grant_id     uuid not null references public.mcp_grants(id) on delete cascade,
  client_hash  text not null,
  challenge    text,
  redirect_uri text,
  expires_at   timestamptz not null
);
create index if not exists mcp_secrets_grant_idx on public.mcp_secrets (grant_id);
create index if not exists mcp_secrets_expires_idx on public.mcp_secrets (expires_at);
create index if not exists mcp_grants_user_idx on public.mcp_grants (user_id);

alter table public.mcp_grants enable row level security;
alter table public.mcp_secrets enable row level security;
drop policy if exists "founders see claude connections" on public.mcp_grants;
drop policy if exists "founders remove claude connections" on public.mcp_grants;
create policy "founders see claude connections" on public.mcp_grants
  for select to authenticated using (public.is_founder());
create policy "founders remove claude connections" on public.mcp_grants
  for delete to authenticated using (public.is_founder());

revoke all on public.mcp_grants, public.mcp_secrets from anon, authenticated;
grant select, delete on public.mcp_grants to authenticated;
grant select, insert, update, delete on public.mcp_grants, public.mcp_secrets to service_role;

-- ---------- Founder-only Website Games (public read, founder write) ------
create table if not exists public.site_games (
  id          bigint generated always as identity primary key,
  universe_id bigint not null unique,
  place_id    bigint not null,
  name        text not null,
  label       text not null default 'RUSHED',
  url         text not null,
  genre       text,
  thumb_url   text,
  added_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists site_games_created_idx on public.site_games (created_at desc);

alter table public.site_games enable row level security;
drop policy if exists "anyone reads site games" on public.site_games;
drop policy if exists "founders manage site games" on public.site_games;
create policy "anyone reads site games" on public.site_games
  for select to anon, authenticated using (true);
create policy "founders manage site games" on public.site_games
  for all to authenticated using (public.is_founder()) with check (public.is_founder());

revoke all on public.site_games from anon, authenticated;
grant select on public.site_games to anon, authenticated;
grant insert, update, delete on public.site_games to authenticated;

-- ---------- Founder-only Website Groups (public read, founder write) -----
-- The Roblox groups shown as RUSHED branches on the public website.
-- The website rebuilds every 10 minutes and picks up changes then.
create table if not exists public.site_groups (
  id          bigint generated always as identity primary key,
  group_id    bigint not null unique,
  name        text not null,
  owner       text,          -- shown as the group's lead; empty = the Roblox group owner
  description text,          -- shown on the website; empty = the Roblox group description
  url         text not null,
  icon_url    text,
  added_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists site_groups_created_idx on public.site_groups (created_at);

alter table public.site_groups enable row level security;
drop policy if exists "anyone reads site groups" on public.site_groups;
drop policy if exists "founders manage site groups" on public.site_groups;
create policy "anyone reads site groups" on public.site_groups
  for select to anon, authenticated using (true);
create policy "founders manage site groups" on public.site_groups
  for all to authenticated using (public.is_founder()) with check (public.is_founder());

revoke all on public.site_groups from anon, authenticated;
grant select on public.site_groups to anon, authenticated;
grant insert, update, delete on public.site_groups to authenticated;

-- The groups that were built into the website before (added once, only if the table is empty).
insert into public.site_groups (group_id, name, url, owner, created_at, added_by)
select v.group_id, v.name, v.url, v.owner, v.created_at, null
  from (values
    (35022311::bigint,   'Toaster Productionz', 'https://www.roblox.com/communities/35022311/Toaster-Productionz', 'FatalQuackers', '2026-01-01 00:00:01+00'::timestamptz),
    (1054269862::bigint, 'To have Fun!!',       'https://www.roblox.com/communities/1054269862/To-have-Fun',      null,            '2026-01-01 00:00:02+00'::timestamptz),
    (947307338::bigint,  'Mine Ccu',            'https://www.roblox.com/communities/947307338/Mine-Ccu',          null,            '2026-01-01 00:00:03+00'::timestamptz),
    (336287683::bigint,  'GG Community!',       'https://www.roblox.com/communities/336287683/GG-Community',      null,            '2026-01-01 00:00:04+00'::timestamptz)
  ) as v(group_id, name, url, owner, created_at)
 where not exists (select 1 from public.site_groups);

do $$
declare tbl text;
begin
  foreach tbl in array array['profiles','discord_ticket_actions','discord_forms','discord_form_submissions','discord_bot_messages','site_games','site_groups'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
exception when others then null;
end $$;

-- =====================================================================
-- INCOME TRACKING (owners + Management can view, owners can edit)
-- ---------------------------------------------------------------------
-- * Roblox has no public revenue API, so "confirmed" earnings and received
--   payouts are entered by owners (from the Roblox Creator Hub / DevEx).
-- * Estimated revenue is read automatically from the PUBLIC game page on
--   creatorexchange.io (no login, no paid features). If CreatorExchange
--   blocks or rate-limits the request, the database stops asking for 24h
--   and owners use manual entry. Nothing is ever guessed: if a number
--   can't be read unambiguously, nothing is saved.
-- * Robux and USD are stored separately and never mixed or converted.
-- =====================================================================
create or replace function public.is_income_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'founder', false)
$$;

create table if not exists public.income_games (
  id                bigint generated always as identity primary key,
  universe_id       bigint not null unique,
  place_id          bigint,
  name              text not null,
  creator_name      text,
  thumb_url         text,
  ownership_pct     numeric(5,2) not null default 100 check (ownership_pct between 0 and 100),   -- RUSHED's stake in the game
  revenue_share_pct numeric(5,2) not null default 0   check (revenue_share_pct between 0 and 100), -- % of revenue paid to others first (devs, partners)
  share_note        text,
  cx_url            text,
  cx_auto           boolean not null default true,
  cx_status         text not null default 'waiting',   -- waiting | ok | no_data | not_found | blocked | error
  cx_note           text,
  cx_checked_at     timestamptz,
  cx_ok_at          timestamptz,
  cx_name           text,
  added_by          uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.income_entries (
  id              bigint generated always as identity primary key,
  game_id         bigint references public.income_games(id) on delete cascade,  -- null = studio-wide payout (e.g. a DevEx cash-out)
  kind            text not null check (kind in ('estimated','confirmed','payout')),
  currency        text not null check (currency in ('ROBUX','USD')),
  amount          numeric(18,2) not null check (amount >= 0),
  period_start    date not null,
  period_end      date not null,
  share_applied   boolean not null default false,   -- true = amount is already RUSHED's own share
  source          text not null check (source in ('creatorexchange','roblox_creator_hub','roblox_devex','payment_record','other')),
  source_detail   text,
  source_url      text,
  evidence        text,                              -- what the automatic reader saw (for checking)
  note            text,
  corrected       boolean not null default false,
  original_amount numeric(18,2),
  entered_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (period_end >= period_start),
  check (source <> 'other' or coalesce(trim(source_detail), '') <> '')
);
create index if not exists income_entries_game_idx on public.income_entries (game_id, period_start);
create unique index if not exists income_entries_cx_uniq on public.income_entries (game_id, period_start, kind, source) where source = 'creatorexchange';

create table if not exists public.income_settings (
  id            boolean primary key default true check (id),
  cx_enabled    boolean not null default true,
  blocked_until timestamptz,
  last_error    text,
  last_ok       timestamptz
);
insert into public.income_settings (id) values (true) on conflict do nothing;

create table if not exists public.income_cx_requests (   -- CreatorExchange page requests waiting for an answer
  id      bigint primary key,
  game_id bigint not null references public.income_games(id) on delete cascade,
  hop     smallint not null default 0,                     -- redirects followed so far
  sent_at timestamptz not null default now()
);
alter table public.income_cx_requests add column if not exists hop smallint not null default 0;

-- Remember who changed what; a person editing an amount marks it as a manual correction.
create or replace function public.income_entry_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if auth.uid() is not null and coalesce(current_setting('rushed.income_system', true), '') <> 'on' then
      new.updated_by := auth.uid();
      if new.amount is distinct from old.amount then
        new.corrected := true;
        new.original_amount := coalesce(old.original_amount, old.amount);
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists income_entry_touch on public.income_entries;
create trigger income_entry_touch before update on public.income_entries for each row execute function public.income_entry_touch();

create or replace function public.income_game_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists income_game_touch on public.income_games;
create trigger income_game_touch before update on public.income_games for each row execute function public.income_game_touch();

-- Activity log lines never include amounts (Scout Leads can read the log).
create or replace function public.income_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare gname text;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 or coalesce(current_setting('rushed.income_system', true), '') = 'on' then return null; end if;
  if tg_table_name = 'income_games' then
    perform log_activity(format('%s income tracking for %s', case tg_op when 'INSERT' then 'started' when 'DELETE' then 'stopped' else 'updated' end,
                                coalesce(new.name, old.name)));
  else
    select name into gname from income_games where id = coalesce(new.game_id, old.game_id);
    perform log_activity(format('%s %s income entry for %s', case tg_op when 'INSERT' then 'added' when 'DELETE' then 'deleted' else 'corrected' end,
                                case coalesce(new.kind, old.kind) when 'estimated' then 'an estimated' when 'confirmed' then 'a confirmed' else 'a payout' end,
                                coalesce(gname, 'the studio')));
  end if;
  return null;
end $$;
drop trigger if exists income_games_log on public.income_games;
create trigger income_games_log after insert or update or delete on public.income_games for each row execute function public.income_log();
drop trigger if exists income_entries_log on public.income_entries;
create trigger income_entries_log after insert or update or delete on public.income_entries for each row execute function public.income_log();

alter table public.income_games enable row level security;
alter table public.income_entries enable row level security;
alter table public.income_settings enable row level security;
alter table public.income_cx_requests enable row level security;
drop policy if exists "income viewers read games" on public.income_games;
drop policy if exists "founder manages income games" on public.income_games;
drop policy if exists "income viewers read entries" on public.income_entries;
drop policy if exists "founder manages income entries" on public.income_entries;
drop policy if exists "income viewers read settings" on public.income_settings;
drop policy if exists "founder changes income settings" on public.income_settings;
drop policy if exists "owners manage income games" on public.income_games;
drop policy if exists "owners manage income entries" on public.income_entries;
drop policy if exists "owners change income settings" on public.income_settings;
create policy "income viewers read games" on public.income_games for select to authenticated using (public.is_income_viewer());
create policy "founder manages income games" on public.income_games for all to authenticated using (public.is_founder()) with check (public.is_founder());
create policy "income viewers read entries" on public.income_entries for select to authenticated using (public.is_income_viewer());
create policy "founder manages income entries" on public.income_entries for all to authenticated using (public.is_founder()) with check (public.is_founder());
create policy "income viewers read settings" on public.income_settings for select to authenticated using (public.is_income_viewer());
create policy "founder changes income settings" on public.income_settings for update to authenticated using (public.is_founder()) with check (public.is_founder());
revoke all on public.income_games, public.income_entries, public.income_settings, public.income_cx_requests from anon, authenticated;
grant select, insert, update, delete on public.income_games, public.income_entries to authenticated;
grant select on public.income_settings to authenticated;
grant update (cx_enabled) on public.income_settings to authenticated;

-- Read the public daily revenue estimate (Robux) from a CreatorExchange game page.
-- The page embeds it as revenue_last_day: {"value": N, "percent_change": P} and dates it in kpiData.
-- Returns a null amount unless the value is read unambiguously.
drop function if exists public.income_cx_parse(text);
create or replace function public.income_cx_parse(html text, out amount numeric, out evidence text, out page_title text, out data_date date)
language plpgsql immutable set search_path = public as $$
declare txt text; m text[]; vals numeric[] := '{}'; snips text[] := '{}'; mult numeric; pos int; slice text; obj jsonb;
begin
  page_title := trim(substring(html from '(?i)<title[^>]*>([^<]*)</title>'));
  pos := strpos(coalesce(html, ''), 'kpiData');
  if pos > 0 then
    m := regexp_match(replace(substr(html, pos, 400), '\"', '"'), '"date"\s*:\s*"(\d{4}-\d{2}-\d{2})');
    begin data_date := m[1]::date; exception when others then data_date := null; end;
  end if;
  -- 1) the structured value the page is built from
  pos := strpos(coalesce(html, ''), 'revenue_last_day');
  if pos > 0 then
    m := regexp_match(replace(substr(html, pos, 300), '\"', '"'), '^revenue_last_day"\s*:\s*(\{[^}]{1,240}\}|null)');
    if m is null then
      evidence := 'Found revenue_last_day but could not read it, nothing saved.';
      return;
    end if;
    begin obj := m[1]::jsonb; exception when others then obj := null; end;
    if obj is not null and jsonb_typeof(obj -> 'value') = 'number' and (obj ->> 'value')::numeric between 0 and 1e10 then
      amount := round((obj ->> 'value')::numeric, 2);
      evidence := left('revenue_last_day: ' || obj::text || coalesce(' · date ' || data_date::text, ''), 300);
    end if;
    return;   -- the page says there is no estimate (or it is unreadable): never guess from other text
  end if;
  -- 2) fallback if the page layout changes: the visible stat ("Robux Rev." next to the number)
  txt := regexp_replace(html, '<script[^>]*>.*?</script>', ' ', 'gi');
  txt := regexp_replace(txt, '<style[^>]*>.*?</style>', ' ', 'gi');
  txt := regexp_replace(txt, '<noscript[^>]*>.*?</noscript>', ' ', 'gi');
  txt := regexp_replace(txt, '<img[^>]*alt="([^"]*)"[^>]*>', ' \1 ', 'gi');
  txt := regexp_replace(txt, '<[^>]+>', ' ', 'g');
  txt := replace(replace(replace(txt, '&nbsp;', ' '), '&amp;', '&'), '&#x27;', '''');
  txt := regexp_replace(txt, '\s+', ' ', 'g');
  for m in select regexp_matches(txt, 'Robux ?Rev\.? ?(?:\(1d\) ?)?(?:R\$ ?)?([0-9][0-9,]*(?:\.[0-9]+)?)([KMB])?(?![0-9.,]| ?%)', 'g')
           union all
           select regexp_matches(txt, '(?:^|[^0-9.,%-])([0-9][0-9,]*(?:\.[0-9]+)?)([KMB])? ?Robux ?Rev\.', 'g') loop
    mult := case m[2] when 'K' then 1e3 when 'M' then 1e6 when 'B' then 1e9 else 1 end;
    vals := vals || (replace(m[1], ',', '')::numeric * mult);
    snips := snips || left(substring(txt from greatest(1, position(m[1] in txt) - 40) for 90), 120);
  end loop;
  select array_agg(distinct x) into vals from unnest(vals) x;
  if cardinality(vals) = 1 and vals[1] < 1e10 then
    amount := vals[1];
    evidence := left(array_to_string(snips, ' | '), 300);
  elsif cardinality(vals) > 1 then
    evidence := 'Several different values found, nothing saved: ' || array_to_string(vals::text[], ', ');
  end if;
end $$;
revoke all on function public.income_cx_parse(text) from public, anon, authenticated;

drop function if exists public.income_cx_send(bigint);
create or replace function public.income_cx_send(gid bigint, hop smallint default 0) returns void
language plpgsql security definer set search_path = public as $$
declare g income_games; rid bigint;
begin
  select * into g from income_games where id = gid;
  if g.id is null or coalesce(g.cx_url, '') !~ '^https://creatorexchange\.io/roblox-game/[0-9]+' then return; end if;
  if exists (select 1 from income_cx_requests r where r.game_id = gid) then return; end if;
  rid := net.http_get(url := g.cx_url,
    headers := '{"Accept":"text/html","User-Agent":"RUSHED-Studio-Dashboard/1.0 (+https://fatalquackers.github.io/rushed/)"}'::jsonb,
    timeout_milliseconds := 20000);
  insert into income_cx_requests (id, game_id, hop) values (rid, gid, income_cx_send.hop) on conflict (id) do nothing;
  perform set_config('rushed.income_system', 'on', true);
  update income_games set cx_checked_at = now() where id = gid;
  perform set_config('rushed.income_system', 'off', true);
end $$;
revoke all on function public.income_cx_send(bigint, smallint) from public, anon, authenticated;

create or replace function public.income_cx_process() returns int
language plpgsql security definer set search_path = public as $$
declare q record; p record; done int := 0; yday date := ((now() at time zone 'utc')::date - 1); loc text; nurl text;
begin
  perform set_config('rushed.income_system', 'on', true);
  for q in select r.id, r.game_id, r.hop, h.status_code, h.content, h.error_msg, h.headers
             from income_cx_requests r join net._http_response h on h.id = r.id order by r.id loop
    done := done + 1;
    delete from income_cx_requests where id = q.id;
    -- CreatorExchange redirects to the game's proper address: follow it (max 3 times, CreatorExchange only).
    if q.status_code in (301, 302, 303, 307, 308) then
      loc := nullif(trim(coalesce(q.headers ->> 'location', q.headers ->> 'Location', '')), '');
      nurl := case when loc ~ '^/roblox-game/[0-9]+' then 'https://creatorexchange.io' || loc
                   when loc ~ '^https://creatorexchange\.io/roblox-game/[0-9]+' then loc end;
      if nurl is not null and q.hop < 3 then
        update income_games set cx_url = nurl where id = q.game_id;
        perform income_cx_send(q.game_id, (q.hop + 1)::smallint);
      else
        update income_games set cx_status = 'error', cx_note = 'CreatorExchange sent the request somewhere unexpected; nothing read.' where id = q.game_id;
      end if;
      continue;
    end if;
    if q.status_code in (401, 403, 429, 503) or coalesce(q.content, '') ~* 'cf-chl|challenge-platform|captcha|just a moment' then
      -- Protected or rate-limited: stop for a day, never try to get around it.
      update income_settings set blocked_until = now() + interval '24 hours',
             last_error = format('CreatorExchange answered %s. Automatic reading paused for 24 hours; use manual entry.', coalesce(q.status_code::text, 'a challenge page')) where id;
      update income_games set cx_status = 'blocked', cx_note = 'CreatorExchange refused automatic access. Add figures by hand.' where id = q.game_id;
      continue;
    end if;
    if q.status_code = 404 then
      update income_games set cx_status = 'not_found', cx_note = 'CreatorExchange has no page for this game.' where id = q.game_id;
      continue;
    end if;
    if q.status_code is distinct from 200 then
      update income_games set cx_status = 'error', cx_note = format('CreatorExchange answered %s %s', coalesce(q.status_code::text, 'nothing'), left(coalesce(q.error_msg, ''), 120)) where id = q.game_id;
      continue;
    end if;
    select * into p from income_cx_parse(q.content);
    update income_settings set last_ok = now() where id;
    if p.amount is null then
      update income_games set cx_status = 'no_data', cx_name = coalesce(nullif(p.page_title, ''), cx_name),
             cx_note = coalesce(p.evidence, 'The public page shows no readable revenue estimate for this game.') where id = q.game_id;
      continue;
    end if;
    insert into income_entries as e (game_id, kind, currency, amount, period_start, period_end, share_applied, source, source_detail, source_url, evidence, entered_by)
    select q.game_id, 'estimated', 'ROBUX', p.amount, coalesce(p.data_date, yday), coalesce(p.data_date, yday), false, 'creatorexchange',
           'CreatorExchange public estimate of the game''s revenue for one day', g.cx_url, p.evidence, null
      from income_games g where g.id = q.game_id
    on conflict (game_id, period_start, kind, source) where source = 'creatorexchange'
    do update set amount = excluded.amount, evidence = excluded.evidence, updated_at = now()
     where not e.corrected;   -- an owner's correction always wins
    update income_games set cx_status = 'ok', cx_ok_at = now(), cx_note = null, cx_name = coalesce(nullif(p.page_title, ''), cx_name) where id = q.game_id;
  end loop;
  delete from income_cx_requests where sent_at < now() - interval '30 minutes';
  perform set_config('rushed.income_system', 'off', true);
  return done;
end $$;
revoke all on function public.income_cx_process() from public, anon, authenticated;

-- Runs every minute: read answers, then ask about the 1 game checked longest ago (each game at most once an hour).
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

-- "Check now" button (owners). At most once every 10 minutes per game.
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

do $$ begin perform cron.unschedule('rushed-income-cx'); exception when others then null; end $$;
select cron.schedule('rushed-income-cx', '* * * * *', 'select public.income_tick()');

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
