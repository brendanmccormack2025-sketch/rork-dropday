-- TRYAL ROUNDS and "LET STRANGERS DECIDE" (the per-post switch, redefined). Run after migration-trial-results.sql (last in
-- MIGRATIONS_ORDER.txt). Idempotent.
--
-- 1. EVERY post is tested; strangers always decide. posts.on_trial is now the "Let strangers decide" switch:
--      on_trial = true  (switch ON)  -> unchanged: only strangers see it while it is tested (build in silence).
--      on_trial = false (switch OFF) -> ALSO tested by strangers (testers, verdict, survive / unjudged / deleted), but the
--                                       creator's known people (contacts, email matches, friends; never the hide list) may
--                                       see it too, near the top of their feed. Their likes, watches and reactions never count
--                                       (trial_post_score_details already excludes every known connection and Tryal friend).
--    Posts made before this migration with on_trial = false stay what they were (normal posts, live, never judged).
--
-- 2. ROUNDS OF VIEWS. Surviving the test is round 1. A post that survives starts climbing: round 2 is shown to up to
--    round_sizes[2] (500) fresh strangers, round 3 to round_sizes[3] (5,000), and so on. Each round is judged like the test,
--    on the strangers who first saw the post during that round: their mean score against the current bar, and enough of them
--    actively responding (like, share, video reaction; the engine's min_active / min_active_fraction). Pass -> the next round;
--    fail -> it stops climbing ('peaked') and STAYS UP (wins stay up; only a failed TEST deletes a post). A round that cannot
--    gather min_round_viewers strangers within round_hours also stops ('peaked'). The last round passed -> 'top'.
--    Climbing posts are shown to strangers right after the testing posts in get_feed_engine.
--    Numbers in tryal_rounds_config. tryal_rounds_tick() runs every 5 minutes (cron 'tryal-rounds').
--
-- Redefines: force_post_on_trial_choice (migration-trial-per-post.sql), posts_testing_readable (migration-tryal-friends.sql),
--            get_feed_engine (migration-trial-per-post.sql's version + the parts marked ROUNDS / LET STRANGERS DECIDE).
-- Adds: tryal_rounds_config, tryal_round_log, posts.climb_round / round_started_at / round_target / climb_status,
--       triggers tryal_climb_lock + tryal_climb_start, tryal_rounds_tick(), post_rounds(uuid[]) for the app.

-- ── 1. the switch: OFF is a tested post too ──
create or replace function public.force_post_on_trial_choice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- LET STRANGERS DECIDE: every post is tested now, whatever the switch says; the switch only decides whether the creator's
  -- known people may see it. Reactions follow their parent's rules.
  if new.parent_post_id is not null then
    new.on_trial := true;
  end if;
  return new;
end;
$$;
revoke all on function public.force_post_on_trial_choice() from public, anon, authenticated;

-- A testing post with the switch OFF is readable by the creator's known people (never the hide list).
create or replace function public.posts_testing_readable(p_post_id uuid, p_creator uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  opened boolean := false;
  strangers_only boolean;
begin
  if me is null then return false; end if;
  if me = p_creator then return true; end if;
  if not public.trial_is_silenced(p_creator, me) then return true; end if;
  if public.trial_is_supporter(p_creator, me) then return true; end if;   -- TRYAL FRIENDS
  -- LET STRANGERS DECIDE (switch OFF): known people may watch it; they never count
  select p.on_trial into strangers_only from public.posts p where p.id = p_post_id;
  if strangers_only is false and not public.trial_feed_hidden(p_creator, me) then return true; end if;
  if to_regclass('public.chat_messages') is not null then
    execute 'select exists (select 1 from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id
                             where m.post_id = $1 and m.sender_id = $2 and m.deleted_at is null and $3 in (c.user_a, c.user_b))'
      into opened using p_post_id, p_creator, me;
  end if;
  return opened;
end;
$$;
revoke all on function public.posts_testing_readable(uuid, uuid) from public, anon;
grant execute on function public.posts_testing_readable(uuid, uuid) to authenticated;

-- ── 2. rounds ──
create table if not exists public.tryal_rounds_config (
  id boolean primary key default true check (id),
  round_sizes integer[] not null default '{50,500,5000,50000,500000}',   -- round 1 = the test
  round_hours double precision not null default 72,                      -- a round's time limit
  min_round_viewers integer not null default 5                           -- fewer strangers than this in a round: it stops
);
insert into public.tryal_rounds_config (id) values (true) on conflict (id) do nothing;
alter table public.tryal_rounds_config enable row level security;
revoke all on public.tryal_rounds_config from anon, authenticated;

create table if not exists public.tryal_round_log (
  id bigserial primary key,
  post_id uuid not null,
  round integer not null,
  strangers integer not null,
  mean_score double precision,
  active integer not null,
  bar double precision,
  outcome text not null,           -- 'climbed' | 'peaked' | 'top' | 'stalled'
  at timestamptz not null default now()
);
alter table public.tryal_round_log enable row level security;
revoke all on public.tryal_round_log from anon, authenticated;

alter table public.posts add column if not exists climb_round integer;
alter table public.posts add column if not exists round_started_at timestamptz;
alter table public.posts add column if not exists round_target integer;
alter table public.posts add column if not exists climb_status text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_climb_status_check') then
    alter table public.posts add constraint posts_climb_status_check check (climb_status is null or climb_status in ('climbing', 'peaked', 'top'));
  end if;
end $$;
create index if not exists posts_climbing_idx on public.posts (round_started_at) where climb_status = 'climbing';

-- Apps can never set the climb (only the database does: the start trigger and the tick, which flag their session).
create or replace function public.tryal_climb_lock()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null and coalesce(current_setting('tryal.rounds', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      new.climb_round := null; new.round_started_at := null; new.round_target := null; new.climb_status := null;
    else
      new.climb_round := old.climb_round; new.round_started_at := old.round_started_at;
      new.round_target := old.round_target; new.climb_status := old.climb_status;
    end if;
  end if;
  return new;
end;
$$;

-- Surviving the test (round 1) starts round 2. Runs after the lock (trigger names sort: lock < start).
create or replace function public.tryal_climb_start()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sizes integer[];
begin
  if new.parent_post_id is null and old.status = 'trial' and new.status = 'survived' and new.climb_status is null then
    select round_sizes into sizes from public.tryal_rounds_config where id;
    if coalesce(cardinality(sizes), 0) >= 2 then
      new.climb_round := 2;
      new.round_started_at := now();
      new.round_target := sizes[2];
      new.climb_status := 'climbing';
    else
      new.climb_round := 1;
      new.climb_status := 'top';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.tryal_climb_start() from public, anon, authenticated;

drop trigger if exists tryal_climb_lock on public.posts;
create trigger tryal_climb_lock
  before insert or update of climb_round, round_started_at, round_target, climb_status on public.posts
  for each row execute function public.tryal_climb_lock();
drop trigger if exists tryal_climb_start on public.posts;
create trigger tryal_climb_start
  before update of status on public.posts
  for each row execute function public.tryal_climb_start();

-- Judge every climbing post whose round is complete (enough strangers) or out of time.
create or replace function public.tryal_rounds_tick()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.trial_engine_config := public.trial_cfg();
  rc public.tryal_rounds_config;
  p record;
  n integer;
  mean_s double precision;
  act integer;
  need_active integer;
  bar double precision := public.trial_current_bar();
  out_come text;
  decided integer := 0;
begin
  select * into rc from public.tryal_rounds_config where id;
  perform set_config('tryal.rounds', 'on', true);
  for p in
    select * from public.posts
    where climb_status = 'climbing' and parent_post_id is null
    order by round_started_at
    for update skip locked
  loop
    if p.moderation_status <> 'active' or p.media_deleted_at is not null or p.status not in ('survived', 'expired') then
      continue;
    end if;
    -- the strangers who FIRST saw the post during this round (the creator, known people and Tryal friends never count)
    select count(*), avg(d.score), count(*) filter (where d.liked or d.shared or d.reacted)
      into n, mean_s, act
    from public.trial_post_score_details(p.id) d
    join (select v.viewer_id, min(v.created_at) as first_at from public.post_raw_views v where v.post_id = p.id group by v.viewer_id) f
      on f.viewer_id = d.viewer_id
    where f.first_at >= p.round_started_at
      and (not d.excluded
           -- liking THIS post makes a stranger a Tryal friend of its creator; that must not take them out of the post's own
           -- round. Only a fan through the creator's OTHER posts is out (as in the test).
           or (d.excluded_reason = 'known: fan'
               and not exists (select 1 from public.likes l join public.posts o on o.id = l.post_id
                                where l.user_id = d.viewer_id and o.user_id = p.user_id and o.id <> p.id
                                  and o.parent_post_id is null and o.status not in ('trial', 'queued'))
               and not exists (select 1 from public.posts r join public.posts o on o.id = r.parent_post_id
                                where r.user_id = d.viewer_id and o.user_id = p.user_id and o.id <> p.id
                                  and o.parent_post_id is null and o.status not in ('trial', 'queued'))));
    need_active := greatest(cfg.min_active, ceil(cfg.min_active_fraction * n)::integer);

    out_come := null;
    if n >= p.round_target
       or (now() >= p.round_started_at + (rc.round_hours * interval '1 hour') and n >= rc.min_round_viewers) then
      if coalesce(mean_s, 0) >= bar - 1e-9 and act >= need_active then
        out_come := case when p.climb_round >= cardinality(rc.round_sizes) then 'top' else 'climbed' end;
      else
        out_come := 'peaked';
      end if;
    elsif now() >= p.round_started_at + (rc.round_hours * interval '1 hour') then
      out_come := 'stalled';   -- too few strangers this round: it stops climbing, stays up
    end if;
    continue when out_come is null;

    if out_come = 'climbed' then
      update public.posts
         set climb_round = p.climb_round + 1, round_started_at = now(), round_target = rc.round_sizes[p.climb_round + 1]
       where id = p.id;
    else
      update public.posts set climb_status = case when out_come = 'top' then 'top' else 'peaked' end where id = p.id;
    end if;
    insert into public.tryal_round_log (post_id, round, strangers, mean_score, active, bar, outcome)
    values (p.id, p.climb_round, n, mean_s, act, bar, out_come);
    decided := decided + 1;
  end loop;
  perform set_config('tryal.rounds', '', true);
  return decided;
end;
$$;
revoke all on function public.tryal_rounds_tick() from public, anon, authenticated;

-- The app reads a post's round with this (the posts select stays unchanged, so an app never breaks on a missing column).
create or replace function public.post_rounds(p_ids uuid[])
returns table (post_id uuid, climb_round integer, round_target integer, climb_status text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.climb_round, p.round_target, p.climb_status
  from public.posts p
  where p.id = any (coalesce(p_ids, '{}')) and p.climb_status is not null
    and p.moderation_status = 'active' and p.status in ('survived', 'expired')
  limit 300
$$;
revoke all on function public.post_rounds(uuid[]) from public, anon;
grant execute on function public.post_rounds(uuid[]) to authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'tryal-rounds';
    perform cron.schedule('tryal-rounds', '*/5 * * * *', 'select public.tryal_rounds_tick()');
  end if;
exception when others then
  raise notice 'could not schedule tryal-rounds (%): run select public.tryal_rounds_tick() to judge rounds', sqlerrm;
end $$;

-- ── 3. the feed ──
create or replace function public.get_feed_engine(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_seen uuid[] DEFAULT '{}'::uuid[])
 returns table (post_id uuid, "position" integer, page_rows integer, spotlight_category text)
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  me uuid := auth.uid();
  cfg public.trial_engine_config := public.trial_cfg();
  hide_mature boolean := false;
  seen uuid[] := coalesce(p_seen, '{}');
  use_seen boolean := coalesce(cardinality(p_seen), 0) > 0;
  assigned uuid[] := '{}';
  boosted uuid[] := '{}';
  front uuid[];
  a_count integer;
  take_front uuid[];
  rest_limit integer;
  rest_offset integer;
  rest_ids uuid[] := '{}';
  src_rows integer := 0;
  out_ids uuid[];
  avail integer;
  known_to_me uuid[] := '{}';   -- creators who know me (contacts, email, friends, their hide list): never in my feed
  dist_h double precision := 24;
  spot_front uuid[] := '{}';   -- SPOTLIGHT: active, consented, unseen picks this viewer is eligible for (a temporary boost)
  rec_posts uuid[] := '{}';    -- RECOVERY BOOST: the boosted posts of the moment (testing posts; they lead the viewer's assigned posts)
  full_spot uuid[] := '{}';    -- SPOTLIGHT: picked posts of a FULL spotlight: the one thing a known connection may get (never the hide list)
  known_front uuid[] := '{}';  -- LET STRANGERS DECIDE (switch OFF): new posts from people this viewer knows (never the hide list)
  supporting uuid[] := '{}';   -- TRYAL FRIENDS (migration-tryal-friends.sql): creators whose posts this viewer liked or reacted to
  friend_front uuid[] := '{}'; -- TRYAL FRIENDS: those creators' newest posts (testing or fresh survived) this viewer has not seen yet
  climbing uuid[] := '{}';     -- ROUNDS: survived posts climbing a round, shown to strangers who have not seen them yet
begin
  if me is null then
    return;
  end if;

  select coalesce(public.age_tier(pr.birthdate) in ('under_13', 'teen'), false) into hide_mature
  from public.profiles pr where pr.id = me;
  hide_mature := coalesce(hide_mature, false);
  known_to_me := public.trial_creators_who_know(me);
  supporting := public.trial_supporter_creators(me);
  select coalesce(max(c.value) filter (where c.key = 'distribution_hours'), 24)::double precision into dist_h from public.trial_config c;

  perform public.spotlight_expire();
  select coalesce(array_agg(sp.post_id), '{}') into full_spot
    from public.spotlight_picks sp
    where sp.status = 'full' and sp.ends_at > now() and not public.trial_feed_hidden(sp.creator_id, me);
  select coalesce(array_agg(x.post_id order by x.starts_at desc, x.post_id), '{}') into spot_front
  from (
    select sp.post_id, sp.starts_at
    from public.spotlight_picks sp
    join public.posts p on p.id = sp.post_id
    where sp.status in ('full', 'strangers') and sp.ends_at > now()
      and public.spotlight_eligible(sp.creator_id, sp.status, me)
      and p.parent_post_id is null and p.moderation_status = 'active' and p.media_deleted_at is null
      and (p.status = 'survived' or (p.status = 'expired' and p.survived_at is not null))
      and (not hide_mature or not p.is_mature)
      and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
      and not exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me)
      and not (p.id = any (seen))
  ) x;

  if coalesce(cardinality(supporting), 0) > 0 then
    select coalesce(array_agg(x.id order by x.created_at desc, x.id), '{}') into friend_front
    from (
      select p.id, p.created_at
      from public.posts p
      where p.user_id = any (supporting)
        and p.parent_post_id is null and p.moderation_status = 'active' and p.media_deleted_at is null
        and (p.status = 'trial'
             or (p.status = 'survived' and coalesce(p.survived_at, p.created_at) >= now() - (dist_h * interval '1 hour')))
        and (not hide_mature or not p.is_mature)
        and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
        and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
        and not exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me)
        and not (p.id = any (seen))
      order by p.created_at desc
      limit 20
    ) x;
  end if;

  -- LET STRANGERS DECIDE, switch OFF: a creator's posts reach the people they know -- contacts, email matches, friends -- while
  -- they are tested AND once they survived, newest first, each until seen. Never the hide list. They never count.
  if coalesce(cardinality(known_to_me), 0) > 0 then
    select coalesce(array_agg(x.id order by x.created_at desc, x.id), '{}') into known_front
    from (
      select p.id, p.created_at
      from public.posts p
      where p.user_id = any (known_to_me) and not p.on_trial
        and not public.trial_feed_hidden(p.user_id, me)
        and p.parent_post_id is null and p.moderation_status = 'active' and p.media_deleted_at is null
        and (p.status = 'trial'
             or (p.status = 'survived' and coalesce(p.survived_at, p.created_at) >= now() - (dist_h * interval '1 hour')))
        and (not hide_mature or not p.is_mature)
        and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
        and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
        and not exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me)
        and not (p.id = any (seen))
      order by p.created_at desc
      limit 20
    ) x;
  end if;

  perform public.recovery_expire();
  perform public.recovery_boost_assign(me);
  rec_posts := public.recovery_boosted_posts();

  if p_offset = 0 and not use_seen then
    begin
      perform public.trial_assign_on_demand(me);
    exception when others then
      null;
    end;
  end if;

  select coalesce(array_agg(x.post_id order by (x.post_id = any (rec_posts)) desc, x.rr, x.created_at, x.post_id), '{}') into assigned
  from (
    select t.post_id, p.created_at,
           row_number() over (partition by p.user_id order by p.created_at, p.id) as rr
    from public.trial_assignments t
    join public.posts p on p.id = t.post_id
    where t.viewer_id = me and t.released_at is null and p.status = 'trial' and p.parent_post_id is null and p.moderation_status = 'active'
      and p.user_id <> me and p.media_deleted_at is null
      and (not hide_mature or not p.is_mature)
      and not (p.user_id = any (known_to_me))
      and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
      and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
      and not public.trial_exposed(t.post_id, me)
      and not (t.post_id = any (seen))
  ) x;

  -- ROUNDS: climbing posts, to strangers who have never seen them (they are what the round is judged on), one per creator
  -- first, the higher round and the older round start first.
  select coalesce(array_agg(x.id order by x.rr, x.climb_round desc, x.round_started_at, x.id), '{}') into climbing
  from (
    select p.id, p.climb_round, p.round_started_at,
           row_number() over (partition by p.user_id order by p.climb_round desc, p.round_started_at, p.id) as rr
    from public.posts p
    where p.climb_status = 'climbing' and p.parent_post_id is null and p.moderation_status = 'active'
      and p.media_deleted_at is null and p.status in ('survived', 'expired')
      and p.user_id <> me
      and not (p.user_id = any (known_to_me))
      and not public.trial_is_silenced(p.user_id, me)
      and (not hide_mature or not p.is_mature)
      and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
      and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
      and not exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me)
      and not (p.id = any (seen))
    order by p.climb_round desc, p.round_started_at
    limit 20
  ) x;

  select coalesce(array_agg(x.id), '{}') into boosted
  from (
    select p.id from public.posts p
    join public.viewer_creator_affinity a on a.creator_id = p.user_id and a.viewer_id = me and a.score >= cfg.affinity_threshold
    where p.status = 'survived' and p.parent_post_id is null and p.moderation_status = 'active'
      and (p.distribution_expires_at is null or p.distribution_expires_at > now())
      and p.user_id <> me and p.media_deleted_at is null
      and (not hide_mature or not p.is_mature)
      and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
      and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
      and not public.trial_exposed(p.id, me)
      and not (p.id = any (seen))
      and (not (p.user_id = any (known_to_me)) or p.id = any (full_spot)
           or (not p.on_trial and not public.trial_feed_hidden(p.user_id, me)))
    order by a.score desc, p.survived_at desc nulls last
    limit cfg.affinity_feed_boost
  ) x;

  -- Spotlight, then Tryal friends, then the known people's switch-OFF posts, then the testing posts, then the climbing posts,
  -- then the creators the viewer engages with.
  front := spot_front
    || array(select f from unnest(friend_front) f where not (f = any (spot_front)))
    || array(select k from unnest(known_front) k where not (k = any (spot_front)) and not (k = any (friend_front)))
    || array(select a from unnest(assigned) a where not (a = any (spot_front)) and not (a = any (friend_front)) and not (a = any (known_front)))
    || array(select c from unnest(climbing) c where not (c = any (spot_front)) and not (c = any (friend_front)) and not (c = any (known_front)))
    || array(select b from unnest(boosted) b where not (b = any (assigned)) and not (b = any (spot_front)) and not (b = any (friend_front))
                                                  and not (b = any (known_front)) and not (b = any (climbing)));
  a_count := coalesce(cardinality(front), 0);

  if use_seen then
    take_front := front[1 : least(a_count, p_limit)];
    rest_limit := p_limit - coalesce(cardinality(take_front), 0);
    rest_offset := 0;
  elsif p_offset < a_count then
    take_front := front[p_offset + 1 : least(a_count, p_offset + p_limit)];
    rest_limit := p_limit - coalesce(cardinality(take_front), 0);
    rest_offset := 0;
  else
    take_front := '{}';
    rest_limit := p_limit;
    rest_offset := p_offset - a_count;
  end if;

  select coalesce(array_agg(x.id order by x.older, x.was_seen, x.creator_rank, x.score desc, x.survived_at desc nulls last, x.id), '{}')
    into rest_ids
  from (
    select p.id, p.survived_at, e.score, f.older,
           exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me) as was_seen,
           row_number() over (
             partition by p.user_id, f.older
             order by e.score desc, p.survived_at desc nulls last, p.id) as creator_rank
    from public.posts p
    cross join lateral (
      select (coalesce(p.survived_at, p.created_at) < now() - (dist_h * interval '1 hour')) as older
    ) f
    cross join lateral (
      select (select count(*) from public.likes l where l.post_id = p.id and l.user_id <> p.user_id)
             + cfg.survived_reaction_weight
               * (select count(distinct r.user_id) from public.posts r where r.parent_post_id = p.id and r.user_id <> p.user_id)
             as score
    ) e
    where (p.status = 'survived' or (p.status = 'expired' and p.survived_at is not null))
      and p.parent_post_id is null and p.moderation_status = 'active' and p.media_deleted_at is null
      and (not hide_mature or not p.is_mature)
      and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
      and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
      and p.user_id <> me
      and (not (p.user_id = any (known_to_me)) or p.id = any (full_spot)
           or (not p.on_trial and not public.trial_feed_hidden(p.user_id, me)))
      and not (p.id = any (front)) and not (p.id = any (seen))
  ) x;
  src_rows := coalesce(cardinality(rest_ids), 0);

  if use_seen then
    avail := a_count + src_rows;
    rest_ids := rest_ids[1 : greatest(rest_limit, 0)];
  else
    rest_ids := rest_ids[rest_offset + 1 : rest_offset + greatest(rest_limit, 0)];
    avail := coalesce(cardinality(take_front), 0) + coalesce(cardinality(rest_ids), 0);
  end if;

  out_ids := coalesce(take_front, '{}') || coalesce(rest_ids, '{}');
  if coalesce(cardinality(out_ids), 0) = 0 then
    return query select null::uuid, -1, avail, null::text;
    return;
  end if;
  return query
    select o.id, (p_offset + o.ord)::integer, avail,
           case when o.id = any (spot_front)
                then (select sp.category from public.spotlight_picks sp
                       where sp.post_id = o.id and sp.status in ('full', 'strangers') and sp.ends_at > now()
                       order by sp.starts_at desc limit 1)
           end
    from unnest(out_ids) with ordinality as o(id, ord);
end;
$function$;
