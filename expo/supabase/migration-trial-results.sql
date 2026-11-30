-- TRYAL RESULTS: a private record of every verdict, for the creator's Analytics screen (Settings -> Analytics).
--
-- Run after migration-trial-per-post.sql (last in MIGRATIONS_ORDER.txt). Idempotent.
--
-- When a post on Tryal gets its verdict (survived, failed, or not enough views), its numbers are copied into trial_results
-- FIRST, so a failed post's result survives its deletion. Only the creator can read their own rows (RLS); nobody else is
-- ever told a post failed, and failures still send no notification (the creator looks them up in Analytics).
--   strangers = strangers who saw it (the verdict's audience: known people, Tryal friends and the creator never count)
--   watched   = watched 6 s or half;  finished = watched to the end;  liked / reacted / shared = strangers who did
-- A failed post keeps its caption and date only (its video and thumbnail are deleted with it).
--
-- Redefines: trial_apply_decision (migration-stranger-only.sql's version + the one marked line).
-- Adds: table trial_results, function trial_record_result.

create table if not exists public.trial_results (
  post_id     uuid primary key,                       -- no foreign key: a failed post is deleted, its result is kept
  creator_id  uuid not null references auth.users (id) on delete cascade,
  verdict     text not null check (verdict in ('survived', 'failed', 'unjudged')),
  caption     text,
  thumbnail_url text,
  posted_at   timestamptz,
  decided_at  timestamptz not null default now(),
  strangers   integer not null default 0,
  watched     integer not null default 0,
  finished    integer not null default 0,
  liked       integer not null default 0,
  reacted     integer not null default 0,
  shared      integer not null default 0
);
create index if not exists trial_results_creator_idx on public.trial_results (creator_id, decided_at desc);

alter table public.trial_results enable row level security;
drop policy if exists trial_results_own on public.trial_results;
create policy trial_results_own on public.trial_results
  for select to authenticated using (creator_id = auth.uid());
revoke all on public.trial_results from anon;
revoke insert, update, delete on public.trial_results from authenticated;
grant select on public.trial_results to authenticated;

create or replace function public.trial_record_result(p_post_id uuid, p_decision text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_decision not in ('survived', 'failed', 'unjudged') then return; end if;
  insert into public.trial_results (post_id, creator_id, verdict, caption, thumbnail_url, posted_at,
                                    strangers, watched, finished, liked, reacted, shared)
  select p.id, p.user_id, p_decision, p.caption, case when p_decision = 'failed' then null else p.thumbnail_url end, p.created_at,
         coalesce(d.strangers, 0), coalesce(d.watched, 0), coalesce(d.finished, 0),
         coalesce(d.liked, 0), coalesce(d.reacted, 0), coalesce(d.shared, 0)
  from public.posts p
  left join lateral (
    select count(*)                         as strangers,
           count(*) filter (where x.meaningful) as watched,
           count(*) filter (where x.completed)  as finished,
           count(*) filter (where x.liked)      as liked,
           count(*) filter (where x.reacted)    as reacted,
           count(*) filter (where x.shared)     as shared
    from public.trial_post_score_details(p.id) x
    where not x.excluded
  ) d on true
  where p.id = p_post_id and p.parent_post_id is null and p.status = 'trial'
  on conflict (post_id) do nothing;
end;
$$;
revoke all on function public.trial_record_result(uuid, text) from public, anon, authenticated;

create or replace function public.trial_apply_decision(p_post_id uuid, p_decision text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  creator uuid;
  dist_hours numeric;
  mean double precision;
begin
  -- TRYAL RESULTS: keep the creator's numbers for their Analytics screen BEFORE anything else happens (a failed post is deleted below)
  perform public.trial_record_result(p_post_id, p_decision);
  select user_id into creator from public.posts where id = p_post_id;
  select posterior_mean into mean from public.trial_post_state where post_id = p_post_id;
  if p_decision = 'survived' then
    select coalesce(max(value) filter (where key = 'distribution_hours'), 24) into dist_hours from public.trial_config;
    update public.posts
       set status = 'survived', survived_at = now(), distribution_started_at = now(),
           distribution_expires_at = now() + (dist_hours * interval '1 hour')
     where id = p_post_id and status = 'trial';
    insert into public.notifications (recipient_id, actor_id, type, post_id) values (creator, creator, 'verdict_survived', p_post_id);
  elsif p_decision = 'failed' then
    -- the number behind the bar stays (no post, no person); the post is deleted; nobody is told
    if mean is not null then
      insert into public.trial_bar_samples (decision, posterior_mean) values ('failed', mean);
    end if;
    perform public.trial_delete_failed_post(p_post_id);
  elsif p_decision = 'unjudged' then
    -- the cap came with too few strangers to judge it: no verdict, no bar sample, nothing deleted; only the creator keeps it
    update public.posts set status = 'unjudged' where id = p_post_id and status = 'trial';
    if found then
      insert into public.notifications (recipient_id, actor_id, type, post_id) values (creator, creator, 'verdict_unjudged', p_post_id);
    end if;
  elsif p_decision = 'incomplete' then
    -- not produced by the engine any more (a borderline post stays on trial until the cap); kept for old callers
    update public.posts set status = 'incomplete' where id = p_post_id and status = 'trial';
  end if;
  -- a testing slot just freed up: the creator's oldest queued post starts its trial
  perform public.trial_start_next_queued(creator);
end;
$$;
revoke all on function public.trial_apply_decision(uuid, text) from public, anon, authenticated;
