-- POST LINKS (Dec 3 2026): one link per post, for promoting (a YouTube video, a shop, music, tickets ...).
-- The feed shows it as a tangerine pill above the username and, in the last 4 seconds of the video, as a bigger
-- spotlight card. Profile links (Instagram, TikTok, YouTube, website) are unchanged.
--
-- Tables are post_promo_links / post_promo_link_taps: a table called post_links already exists in the live database
-- (not from this repo) and is left untouched.
--
--   post_promo_links      one row per post: url (https only, no link shorteners), label (<= 24 characters, word
--                         filter), sponsored (shows a "Sponsored" tag). Readable by whoever can read the post (RLS
--                         goes through posts' own RLS), written only through set_post_link.
--   set_post_link         the creator sets or removes the link of their own post; a sanctioned account cannot.
--   post_links_for        the links of a list of posts (the feed asks once per page).
--   post_promo_link_taps  who tapped which link (one row per viewer and post; the creator's own taps never count).
--   record_post_link_tap  called by the app on a tap. Taps NEVER count toward the stranger test.
--   my_post_link_taps     the creator's tap counts for their own posts (Settings -> Analytics).
--
-- Idempotent: safe to run again. Runs LAST (after migration-phone-auth.sql).

create table if not exists public.post_promo_links (
  post_id    uuid primary key references public.posts (id) on delete cascade,
  url        text not null check (url ~* '^https://[^\s/$.?#][^\s]*$' and length(url) <= 500),
  label      text check (label is null or length(label) <= 24),
  sponsored  boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.post_promo_links enable row level security;
drop policy if exists post_promo_links_read on public.post_promo_links;
-- the post's own RLS decides (known people, testing, unjudged ... are all handled there)
create policy post_promo_links_read on public.post_promo_links for select
  using (exists (select 1 from public.posts p where p.id = post_promo_links.post_id));
revoke insert, update, delete on table public.post_promo_links from anon, authenticated;
grant select on table public.post_promo_links to authenticated;

create table if not exists public.post_promo_link_taps (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.post_promo_link_taps enable row level security;
revoke all on table public.post_promo_link_taps from anon, authenticated;

-- link shorteners hide where a link goes: refused
create or replace function public.post_link_host_blocked(p_url text)
returns boolean
language sql
immutable
as $$
  select lower(substring(p_url from '^https://(?:www\.)?([^/:?#]+)')) = any (array[
    'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'cutt.ly', 'rebrand.ly', 'shorturl.at',
    'rb.gy', 'tiny.cc', 'bl.ink', 'lnkd.in', 's.id', 'v.gd', 'qr.ae', 'adf.ly', 'shorte.st', 't.ly'
  ]);
$$;

create or replace function public.set_post_link(p_post_id uuid, p_url text, p_label text default null, p_sponsored boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  u text := btrim(coalesce(p_url, ''));
  l text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.user_id = me) then
    raise exception 'Only the creator of a post can change its link.' using errcode = '42501';
  end if;
  if exists (select 1 from public.account_sanction_of(me)) then
    raise exception 'Your account cannot do this right now.' using errcode = '42501';
  end if;
  if u = '' then
    delete from public.post_promo_links where post_id = p_post_id;
    return;
  end if;
  if u !~* '^https://[^\s/$.?#][^\s]*$' or length(u) > 500 then
    raise exception 'Use a full https:// link.' using errcode = '22023';
  end if;
  if public.post_link_host_blocked(u) then
    raise exception 'Link shorteners are not allowed. Paste the full link.' using errcode = '22023';
  end if;
  if l is not null and length(l) > 24 then
    raise exception 'Keep the label to 24 characters.' using errcode = '22023';
  end if;
  perform public.text_check(l);
  insert into public.post_promo_links (post_id, url, label, sponsored)
  values (p_post_id, u, l, coalesce(p_sponsored, false))
  on conflict (post_id) do update set url = excluded.url, label = excluded.label, sponsored = excluded.sponsored;
end;
$$;

-- The links of the posts a viewer has in their feed. Security definer: the feed (get_feed_engine) is what decides who
-- sees a post, and a viewer only asks for ids it was given; a link is never shown for a post that is hidden, failed or
-- (for anyone but its creator) unjudged.
create or replace function public.post_links_for(p_ids uuid[])
returns table (post_id uuid, url text, label text, sponsored boolean)
language sql
stable
security definer
set search_path = public
as $$
  select l.post_id, l.url, l.label, l.sponsored
  from public.post_promo_links l
  join public.posts p on p.id = l.post_id
  where l.post_id = any (p_ids)
    and auth.uid() is not null
    and (p.user_id = auth.uid() or (p.status in ('trial', 'survived') and p.moderation_status = 'active'));
$$;

create or replace function public.record_post_link_tap(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then return; end if;
  -- only a post this viewer can see, never the creator's own
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.user_id <> me) then return; end if;
  insert into public.post_promo_link_taps (post_id, user_id) values (p_post_id, me) on conflict do nothing;
end;
$$;

create or replace function public.my_post_link_taps(p_ids uuid[] default null)
returns table (post_id uuid, taps integer)
language sql
stable
security definer
set search_path = public
as $$
  select t.post_id, count(*)::int
  from public.post_promo_link_taps t
  join public.posts p on p.id = t.post_id and p.user_id = auth.uid()
  where p_ids is null or t.post_id = any (p_ids)
  group by t.post_id;
$$;

revoke all on function public.set_post_link(uuid, text, text, boolean) from public, anon;
revoke all on function public.record_post_link_tap(uuid) from public, anon;
revoke all on function public.my_post_link_taps(uuid[]) from public, anon;
revoke all on function public.post_links_for(uuid[]) from public, anon;
grant execute on function public.set_post_link(uuid, text, text, boolean) to authenticated;
grant execute on function public.record_post_link_tap(uuid) to authenticated;
grant execute on function public.my_post_link_taps(uuid[]) to authenticated;
grant execute on function public.post_links_for(uuid[]) to authenticated;

-- the API sees the new functions right away
notify pgrst, 'reload schema';
