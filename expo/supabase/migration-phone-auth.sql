-- VERIFIED PHONE NUMBERS FOR MATCHING. Run after migration-tryal-rounds.sql (last in MIGRATIONS_ORDER.txt). Idempotent.
--
-- Dec 3 2026: phone-only sign-up (texted codes) was DROPPED to avoid SMS costs; Sign in with Apple is the main way in
-- (no database rule). This file now only REMOVES the phone requirement (if an earlier version of it was run) and keeps
-- the two harmless parts: a phone confirmed by Supabase (if Phone auth is ever turned on) becomes the matching number,
-- and set_my_phone never replaces a confirmed number. phone_auth_required() is false, so no app shows the verify step.
--
-- (Earlier description, no longer in force:)
--
--  * The verified number IS the number used for contact matching: when Supabase confirms a phone (sign-up, sign-in, or an
--    older account adding one), its hash is saved in user_phone_hash (trigger on auth.users). An app can no longer replace
--    it with a typed, unverified number: set_my_phone uses the verified number when there is one.
--  * New accounts without a phone are refused (email / Apple / Google sign-ups from any build). Existing accounts keep
--    signing in as before; the app then asks them to verify a number once. phone_auth_config.require_phone_signup turns
--    the rule off (e.g. to create a test account by email in the dashboard).
--  * App Review: add the demo account's number as a test number with a fixed code in Supabase (Auth > Providers > Phone >
--    Test phone numbers), and give the reviewer the number and the code.

create table if not exists public.phone_auth_config (
  id boolean primary key default true check (id),
  require_phone_signup boolean not null default false
);
insert into public.phone_auth_config (id) values (true) on conflict (id) do nothing;
alter table public.phone_auth_config alter column require_phone_signup set default false;
update public.phone_auth_config set require_phone_signup = false;   -- no SMS: nobody is required to have a phone
alter table public.phone_auth_config enable row level security;
revoke all on public.phone_auth_config from anon, authenticated;

-- ── the verified number becomes the matching number ──
create or replace function public.phone_auth_sync_hash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.phone, '') <> '' and new.phone_confirmed_at is not null then
    begin
      insert into public.user_phone_hash (user_id, hash)
      values (new.id, public.trial_hash_phone('+' || ltrim(new.phone, '+')))
      on conflict (user_id) do update set hash = excluded.hash, updated_at = now();
    exception when others then
      raise warning 'phone hash not saved for %: %', new.id, sqlerrm;   -- never blocks a sign-in
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.phone_auth_sync_hash() from public, anon, authenticated;

drop trigger if exists phone_auth_sync_hash on auth.users;
create trigger phone_auth_sync_hash
  after insert or update of phone, phone_confirmed_at on auth.users
  for each row execute function public.phone_auth_sync_hash();

-- ── new accounts need a phone ──
create or replace function public.phone_auth_require()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  required boolean;
begin
  select require_phone_signup into required from public.phone_auth_config where id;
  if coalesce(required, true)
     and coalesce(new.phone, '') = ''
     and coalesce((to_jsonb(new) ->> 'is_anonymous')::boolean, false) = false then
    raise exception 'Sign up with your phone number.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.phone_auth_require() from public, anon, authenticated;

-- not attached any more (no phone requirement); the function stays for a possible return of Phone auth
drop trigger if exists phone_auth_require on auth.users;

-- ── a typed number never replaces a verified one ──
create or replace function public.set_my_phone(p_e164 text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  verified text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select '+' || ltrim(u.phone, '+') into verified from auth.users u
   where u.id = auth.uid() and coalesce(u.phone, '') <> '' and u.phone_confirmed_at is not null;
  insert into public.user_phone_hash (user_id, hash) values (auth.uid(), public.trial_hash_phone(coalesce(verified, p_e164)))
  on conflict (user_id) do update set hash = excluded.hash, updated_at = now();
end;
$$;
revoke all on function public.set_my_phone(text) from public, anon;
grant execute on function public.set_my_phone(text) to authenticated;

-- ── accounts that already have a confirmed phone get its hash now ──
do $$
declare
  u record;
begin
  for u in select id, phone from auth.users where coalesce(phone, '') <> '' and phone_confirmed_at is not null loop
    begin
      insert into public.user_phone_hash (user_id, hash) values (u.id, public.trial_hash_phone('+' || ltrim(u.phone, '+')))
      on conflict (user_id) do update set hash = excluded.hash, updated_at = now();
    exception when others then
      raise warning 'phone hash not saved for %: %', u.id, sqlerrm;
    end;
  end loop;
end $$;

-- ── the app asks before sending anyone to the verify step (no migration or the rule off: nobody is stopped) ──
create or replace function public.phone_auth_required()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select coalesce((select require_phone_signup from public.phone_auth_config where id), false) $$;
revoke all on function public.phone_auth_required() from public, anon;
grant execute on function public.phone_auth_required() to authenticated;
