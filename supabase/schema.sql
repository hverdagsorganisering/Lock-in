-- Lockinn: databaseoppsett for innlogging og synkronisering.
-- Lim inn alt dette i Supabase → SQL Editor → New query, og trykk Run.
-- Trygt å kjøre flere ganger.

-- Alt brukeren lagrer: fag, økter, kort, notater osv. Én rad per ting.
create table if not exists public.items (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  kind       text        not null check (char_length(kind) <= 20),
  id         text        not null check (char_length(id) <= 80),
  data       jsonb,
  deleted    boolean     not null default false,
  synced_at  timestamptz not null default clock_timestamp(),
  primary key (user_id, kind, id),
  constraint items_size check (pg_column_size(data) <= 200000)
);
create index if not exists items_user_synced on public.items (user_id, synced_at);

-- Innstillinger (timer, mål, skala osv.). Én rad per bruker.
create table if not exists public.state (
  user_id    uuid        primary key default auth.uid() references auth.users(id) on delete cascade,
  data       jsonb       not null default '{}'::jsonb,
  synced_at  timestamptz not null default clock_timestamp(),
  constraint state_size check (pg_column_size(data) <= 200000)
);

-- AI-bruk per bruker per dag, for kvoten.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null,
  n       int  not null default 0,
  primary key (user_id, day)
);

-- synced_at settes alltid av databasen, så nye endringer kan hentes trygt
create or replace function public.touch_synced() returns trigger
language plpgsql as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.touch_synced();
drop trigger if exists state_touch on public.state;
create trigger state_touch before insert or update on public.state
  for each row execute function public.touch_synced();

-- Hver bruker ser og endrer bare sine egne data
alter table public.items    enable row level security;
alter table public.state    enable row level security;
alter table public.ai_usage enable row level security;

drop policy if exists "egne ting" on public.items;
create policy "egne ting" on public.items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "egne innstillinger" on public.state;
create policy "egne innstillinger" on public.state for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "egen AI-bruk" on public.ai_usage;
create policy "egen AI-bruk" on public.ai_usage for select to authenticated
  using (user_id = auth.uid());

revoke all on public.items, public.state, public.ai_usage from anon;
grant select, insert, update, delete on public.items, public.state to authenticated;
grant select on public.ai_usage to authenticated;

-- AI-kvote: teller opp én bruk og sier om brukeren er under dagens grense.
-- Kalles av AI-serveren med brukerens egen innlogging.
create or replace function public.ai_take(daily_limit int default 40)
returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  used int;
  lim int := least(greatest(coalesce(daily_limit, 40), 1), 200);
begin
  if uid is null then
    return json_build_object('ok', false, 'reason', 'login_required');
  end if;
  insert into ai_usage (user_id, day, n) values (uid, (now() at time zone 'Europe/Oslo')::date, 1)
  on conflict (user_id, day) do update set n = ai_usage.n + 1
  returning n into used;
  if used > lim then
    return json_build_object('ok', false, 'reason', 'daily_limit', 'used', used - 1, 'limit', lim);
  end if;
  return json_build_object('ok', true, 'used', used, 'limit', lim);
end $$;
revoke all on function public.ai_take(int) from public, anon;
grant execute on function public.ai_take(int) to authenticated;

-- «Slett kontoen min»: fjerner brukeren og alt som hører til.
create or replace function public.delete_me()
returns void
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'ikke innlogget'; end if;
  delete from public.items    where user_id = uid;
  delete from public.state    where user_id = uid;
  delete from public.ai_usage where user_id = uid;
  delete from auth.users      where id = uid;
end $$;
revoke all on function public.delete_me() from public, anon;
grant execute on function public.delete_me() to authenticated;

-- Sanntid: endringer vises med en gang på brukerens andre enheter
do $$ begin
  begin alter publication supabase_realtime add table public.items; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.state; exception when duplicate_object then null; end;
end $$;
