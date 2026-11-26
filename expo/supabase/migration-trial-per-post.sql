-- PER-POST TRYAL: stranger-only testing becomes something the creator turns on per post ("Put it on Tryal").
--
-- Run after migration-tryal-friends.sql (last in MIGRATIONS_ORDER.txt). Idempotent.
--
--   posts.on_trial (default true, so builds that never send it behave exactly as before)
--     true  -> unchanged: stranger-only testing, verdict, survive / unjudged / deleted, known people never see it.
--     false -> a NORMAL post: no test and no verdict, never deleted. It goes live at once (stored as status 'survived' with
--              survived_at = posted time, so every existing feed / profile / sharing path serves it), the client shows no
--              SURVIVED badge for it. It may reach the creator's known people (contacts, email matches, friends) -- they get it
--              near the top of their feed -- but NEVER anyone on the creator's hide list. Strangers see it in the normal
--              survived tiers. It never takes a testing slot, never gets testers, never feeds the bar, never uses a Recovery Boost.
--
-- Redefines: get_feed_engine (migration-tryal-friends.sql's version + the parts marked PER-POST TRYAL),
--            recovery_attach_boost (migration-recovery.sql's version + one guard).
-- Adds: posts.on_trial, trigger force_post_defaults_on_trial (fires right after force_post_defaults, before
--       trg_set_checkpoint_at / zz_trial_queue / zzz_trial_cap_checkpoint, which all skip non-'trial' posts).

alter table public.posts add column if not exists on_trial boolean not null default true;

create or replace function public.force_post_on_trial_choice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  dist_hours numeric;
begin
  if new.parent_post_id is not null then
    new.on_trial := true;            -- reactions follow their parent's rules
    return new;
  end if;
  if new.on_trial then return new; end if;
  select coalesce(max(value) filter (where key = 'distribution_hours'), 24) into dist_hours from public.trial_config;
  new.status                  := 'survived';
  new.survived_at             := coalesce(new.created_at, now());
  new.distribution_started_at := new.survived_at;
  new.distribution_expires_at := new.survived_at + (dist_hours * interval '1 hour');
  new.testing_started_at      := null;
  new.checkpoint_at           := null;
  return new;
end;
$$;
revoke all on function public.force_post_on_trial_choice() from public, anon, authenticated;

-- A post's choice is made once, at posting: it cannot be switched afterwards by an app.
create or replace function public.lock_post_on_trial()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null and new.on_trial is distinct from old.on_trial then
    new.on_trial := old.on_trial;
  end if;
  return new;
end;
$$;

-- name sorts right after force_post_defaults (which sets status 'trial') and before trg_set_checkpoint_at
drop trigger if exists force_post_defaults_on_trial on public.posts;
create trigger force_post_defaults_on_trial
  before insert on public.posts
  for each row execute function public.force_post_on_trial_choice();
drop trigger if exists lock_post_on_trial on public.posts;
create trigger lock_post_on_trial
  before update of on_trial on public.posts
  for each row execute function public.lock_post_on_trial();

-- ── the feed ──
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
  known_front uuid[] := '{}';  -- PER-POST TRYAL: new normal posts from people this viewer knows (never the hide list)
  supporting uuid[] := '{}';   -- TRYAL FRIENDS (migration-tryal-friends.sql): creators whose posts this viewer liked or reacted to
  friend_front uuid[] := '{}'; -- TRYAL FRIENDS: those creators' newest posts (testing or fresh survived) this viewer has not seen yet
begin
  -- (No legacy path: the dashboard get_feed is not stranger-aware, so it is never used.)
  if me is null then
    return;
  end if;

  select coalesce(public.age_tier(pr.birthdate) in ('under_13', 'teen'), false) into hide_mature
  from public.profiles pr where pr.id = me;
  hide_mature := coalesce(hide_mature, false);
  -- STRANGER-ONLY: decided here, in the database, before any content is returned. Known people never get a creator's posts,
  -- testing OR survived (they can still open the creator's profile on purpose).
  known_to_me := public.trial_creators_who_know(me);
  -- TRYAL FRIENDS: creators whose (already judged) posts this viewer liked or reacted to, never someone who knows the viewer.
  supporting := public.trial_supporter_creators(me);
  select coalesce(max(c.value) filter (where c.key = 'distribution_hours'), 24)::double precision into dist_h from public.trial_config c;

  -- SPOTLIGHT (migration-spotlight.sql). Only with the creator's consent, decided here like every other exposure rule:
  --  * full: the picked post may also reach known connections (friends, contacts) -- but never someone on the creator's hide list;
  --  * strangers: the boost only goes to eligible strangers.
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

  -- TRYAL FRIENDS: pushed to the top (after Spotlight), newest first, each only until this viewer has seen it. They are never
  -- assigned as testers and never count toward a verdict (trial_is_silenced / trial_post_score_details below): strangers decide.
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

  -- PER-POST TRYAL (migration-trial-per-post.sql): a creator's NORMAL posts (not put on Tryal) reach the people they know --
  -- contacts, email matches, friends -- right after Tryal friends, newest first, each until seen. Never the hide list.
  if coalesce(cardinality(known_to_me), 0) > 0 then
    select coalesce(array_agg(x.id order by x.created_at desc, x.id), '{}') into known_front
    from (
      select p.id, p.created_at
      from public.posts p
      where p.user_id = any (known_to_me) and not p.on_trial
        and not public.trial_feed_hidden(p.user_id, me)
        and p.parent_post_id is null and p.moderation_status = 'active' and p.media_deleted_at is null
        and p.status = 'survived' and coalesce(p.survived_at, p.created_at) >= now() - (dist_h * interval '1 hour')
        and (not hide_mature or not p.is_mature)
        and not exists (select 1 from public.feed_blocked_ids() b(id) where b.id = p.user_id)
        and not exists (select 1 from public.reports r where r.reporter_id = me and r.target_type = 'post' and r.target_id = p.id)
        and not exists (select 1 from public.post_raw_views v where v.post_id = p.id and v.viewer_id = me)
        and not (p.id = any (seen))
      order by p.created_at desc
      limit 20
    ) x;
  end if;

  -- RECOVERY BOOST (migration-recovery.sql): eligible FRESH strangers are assigned a boosted post; it then leads their assigned posts.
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
           or (not p.on_trial and not public.trial_feed_hidden(p.user_id, me)))   -- PER-POST TRYAL
    order by a.score desc, p.survived_at desc nulls last
    limit cfg.affinity_feed_boost
  ) x;

  -- The Spotlight posts this viewer is eligible for come FIRST (before the testing posts), each only until it has been seen;
  -- then new posts from the viewer's Tryal friends, then the testing posts, then the creators the viewer engages with.
  front := spot_front
    || array(select f from unnest(friend_front) f where not (f = any (spot_front)))
    || array(select k from unnest(known_front) k where not (k = any (spot_front)) and not (k = any (friend_front)))
    || array(select a from unnest(assigned) a where not (a = any (spot_front)) and not (a = any (friend_front)))
    || array(select b from unnest(boosted) b where not (b = any (assigned)) and not (b = any (spot_front)) and not (b = any (friend_front))
                                                  and not (b = any (known_front)));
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

  -- SURVIVED POSTS of STRANGERS, after every testing post. Fresh ones first (survived within the distribution window); then,
  -- when the feed would otherwise run dry, older survived posts (they are never deleted). Never the viewer's own posts and
  -- never a creator who knows the viewer. Each tier: unseen before seen, every creator's best before anyone's second, most
  -- liked first. When nothing is left the app shows "all caught up".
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
           or (not p.on_trial and not public.trial_feed_hidden(p.user_id, me)))   -- PER-POST TRYAL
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

-- ── Recovery Boost: only a post on Tryal ──
create or replace function public.recovery_attach_boost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.recovery_config;
  o public.recovery_offers;
begin
  if new.parent_post_id is not null or not new.on_trial then return new; end if;   -- PER-POST TRYAL: only a post on Tryal uses the boost
  select * into cfg from public.recovery_config where id;
  select * into o from public.recovery_offers where creator_id = new.user_id and status = 'accepted' order by accepted_at limit 1;
  if not found or new.id = any (o.incident_post_ids) then return new; end if;
  update public.recovery_offers
     set status = 'used', boost_post_id = new.id, boost_started_at = now(), boost_ends_at = now() + (cfg.boost_hours * interval '1 hour')
   where id = o.id;
  return new;
end;
$$;
