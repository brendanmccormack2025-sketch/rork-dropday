-- TRYAL HOUR (Dec 13 2026): a daily event, 8-9 PM in each person's own time zone.
--
--   posts.tryal_hour / tryal_hour_date  set by a BEFORE INSERT trigger on root posts, from the time zone the app already
--                                       sends with every post (posts.poster_timezone; an unknown or missing zone = not a
--                                       Tryal Hour post). Never set by the app, never changed later.
--   tryal_hour_live()                   how many creators posted in Tryal Hour in the last 60 minutes (a count, no names),
--                                       for the live pill on the feed.
--   my_tryal_hour_summary(date)         the signed-in creator's own numbers for one night's Tryal Hour posts: posts, views,
--                                       likes, reactions (other people's only; their own never count), survived.
--
-- Nothing here changes who sees what: the feed (get_feed_engine), the stranger-only rules and the test are unchanged, and
-- no number is made up. Idempotent: safe to run again. Runs LAST (after migration-post-links.sql).

alter table public.posts add column if not exists tryal_hour boolean not null default false;
alter table public.posts add column if not exists tryal_hour_date date;
create index if not exists posts_tryal_hour_idx on public.posts (created_at desc) where tryal_hour;

-- The local hour and date for a time zone name; null for an unknown name (never an error).
create or replace function public.tryal_hour_local(p_tz text, p_at timestamptz default now())
returns table (local_hour integer, local_date date)
language plpgsql
stable
as $$
begin
  if p_tz is null or p_tz = '' then return; end if;
  return query select extract(hour from p_at at time zone p_tz)::int, (p_at at time zone p_tz)::date;
exception when others then
  return;   -- not a real time zone
end;
$$;

create or replace function public.tryal_hour_mark()
returns trigger
language plpgsql
as $$
declare
  h integer;
  d date;
begin
  new.tryal_hour := false;
  new.tryal_hour_date := null;
  if new.parent_post_id is not null then return new; end if;   -- reactions are not Tryal Hour posts
  select local_hour, local_date into h, d from public.tryal_hour_local(new.poster_timezone, now());
  if h = 20 then
    new.tryal_hour := true;
    new.tryal_hour_date := d;
  end if;
  return new;
end;
$$;

drop trigger if exists tryal_hour_mark on public.posts;
create trigger tryal_hour_mark before insert on public.posts
  for each row execute function public.tryal_hour_mark();

-- an update can never turn a post into (or out of) a Tryal Hour post
create or replace function public.tryal_hour_lock()
returns trigger
language plpgsql
as $$
begin
  new.tryal_hour := old.tryal_hour;
  new.tryal_hour_date := old.tryal_hour_date;
  return new;
end;
$$;
drop trigger if exists tryal_hour_lock on public.posts;
create trigger tryal_hour_lock before update of tryal_hour, tryal_hour_date on public.posts
  for each row execute function public.tryal_hour_lock();

create or replace function public.tryal_hour_live()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(distinct p.user_id)::int
  from public.posts p
  where p.tryal_hour
    and p.parent_post_id is null
    and p.created_at > now() - interval '60 minutes'
    and p.status in ('trial', 'survived')
    and p.moderation_status = 'active';
$$;

create or replace function public.my_tryal_hour_summary(p_date date default null)
returns table (night date, posts integer, views integer, likes integer, reactions integer, survived integer)
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select p.id, p.status, p.tryal_hour_date
    from public.posts p
    where p.user_id = auth.uid()
      and p.tryal_hour
      and p.parent_post_id is null
      and p.tryal_hour_date = coalesce(
        p_date,
        (select max(q.tryal_hour_date) from public.posts q where q.user_id = auth.uid() and q.tryal_hour)
      )
  )
  select
    (select max(tryal_hour_date) from mine),
    (select count(*)::int from mine),
    (select count(*)::int from public.post_view_stats v join mine m on m.id = v.post_id where v.viewer_id <> auth.uid()),
    (select count(*)::int from public.likes l join mine m on m.id = l.post_id where l.user_id <> auth.uid()),
    (select count(*)::int from public.posts r join mine m on m.id = r.parent_post_id
       where r.user_id <> auth.uid() and coalesce(r.moderation_status, 'active') = 'active'),
    (select count(*)::int from mine where status = 'survived')
  where auth.uid() is not null and exists (select 1 from mine);
$$;

revoke all on function public.tryal_hour_live() from public, anon;
revoke all on function public.my_tryal_hour_summary(date) from public, anon;
revoke all on function public.tryal_hour_local(text, timestamptz) from public, anon;
grant execute on function public.tryal_hour_live() to authenticated;
grant execute on function public.my_tryal_hour_summary(date) to authenticated;

notify pgrst, 'reload schema';
