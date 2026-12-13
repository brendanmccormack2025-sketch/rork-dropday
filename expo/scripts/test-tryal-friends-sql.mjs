#!/usr/bin/env node
/**
 * TRYAL FRIENDS and OPEN MESSAGES (supabase/migration-tryal-friends.sql) on top of everything before it (sanctions last), run for
 * real on a scratch PostgreSQL. A stranger who liked or reacted to a creator's judged post gets the creator's new posts, testing ones
 * included, pushed to the top of the feed; never as a tester, never in the verdict; real life (contacts, email, hide list, added
 * friends) always wins. Messages: adults can message anyone who takes messages from everyone; never across the under-18 line. Skipped (not failed) on a machine without PostgreSQL.
 *   node --experimental-strip-types --no-warnings scripts/test-tryal-friends-sql.mjs
 * (harness copied from test-sanctions-sql.mjs: ACCOUNT SANCTIONS and OWNER ALERTS (supabase/migration-sanctions.sql) on top of everything before it, run for real on a scratch PostgreSQL (same
 * harness as test-stranger-only-sql.mjs). Admin-only offers, the creator's consent (full / strangers / decline), and the exposure
 * rule on every surface: the feed (Spotlight posts lead it, with a category label) and the profile badge; rotation, expiry, withdrawal.
 * Suspend (N days) / ban, unsuspend / unban, the log of every action, enforcement on posts, reactions, likes and messages (so every build
 * obeys), hiding of the account's posts, expiry, and the owner's alert for each new report (in-app and the push claim).
 * Skipped (not failed) on a machine without PostgreSQL.
 *   node --experimental-strip-types --no-warnings scripts/test-sanctions-sql.mjs
 * (the harness below is shared with the STRANGER-ONLY test: STRANGER-ONLY distribution (supabase/migration-stranger-only.sql, with migration-known-connections.sql), run for real on a scratch
 * PostgreSQL: Supabase's auth / vault / cron mocked, the app's schema and the migrations it builds on (engine, friends, known
 * connections, hide ended ...), then stranger-only twice. Multi-account scenarios: A and B contacts (phone and email, both
 * directions), A and B friends, A on B's hide list, strangers: proving the exclusion on the feed (every tier), Explore, creator
 * search and suggestions, sharing, and that the profile stays open; plus the trial rules (cap, no 'incomplete', failed posts
 * deleted, survived never). Skipped (not failed) on a machine without PostgreSQL.
 *   node --experimental-strip-types --no-warnings scripts/test-stranger-only-sql.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, chownSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


let failed = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got ${JSON.stringify(actual)}\n      want ${JSON.stringify(expected)}`}`);
}
const ok = (name, c) => eq(name, !!c, true);
const near = (name, a, b, tol = 1e-3) => { const g = Number(a); const o = Math.abs(g - b) <= tol; if (!o) failed++; console.log(`${o ? "PASS" : "FAIL"}  ${name}${o ? "" : `  got ${g} want ${b}`}`); };

const BIN = ["/usr/lib/postgresql/16/bin", "/usr/lib/postgresql/15/bin", "/usr/lib/postgresql/14/bin", "/usr/local/bin", "/usr/bin"].find((d) => existsSync(join(d, "initdb")));
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;
const run = (cmd, args, opts = {}) => spawnSync(asRoot && opts.asPostgres ? "runuser" : cmd, asRoot && opts.asPostgres ? ["-u", "postgres", "--", cmd, ...args] : args, { encoding: "utf8" });
const sqlDir = new URL("../supabase/", import.meta.url).pathname;


if (!BIN) {
  console.log("SKIP  PostgreSQL not installed on this machine: the database checks were not run");
} else {
  const dir = mkdtempSync(join(tmpdir(), "pgt-"));
  if (asRoot) chownSync(dir, Number(spawnSync("id", ["-u", "postgres"], { encoding: "utf8" }).stdout.trim()), -1);
  const data = join(dir, "data");
  const port = String(54800 + Math.floor(Math.random() * 500));
  const initdb = run(join(BIN, "initdb"), ["-D", data, "-A", "trust"], { asPostgres: true });
  const start = run(join(BIN, "pg_ctl"), ["-D", data, "-o", `-p ${port} -k ${dir}`, "-l", join(dir, "log"), "-w", "start"], { asPostgres: true });
  const psql = (db, sql, extra = []) => spawnSync("psql", ["-h", dir, "-p", port, "-U", "postgres", "-X", "-q", "-A", "-t", "-d", db, ...extra, "-c", sql], { encoding: "utf8" });
  const psqlFile = (db, file) => spawnSync("psql", ["-h", dir, "-p", port, "-U", "postgres", "-X", "-q", "-d", db, "-f", file], { encoding: "utf8" });
  const q = (sql) => psql("t", sql).stdout.trim();
  const Q = (sql) => { const r = psql("t", sql, ["-v", "ON_ERROR_STOP=1"]); if (r.status !== 0) console.log("SQL ERR:", r.stderr.split("\n").find((l) => /ERROR/.test(l)), "\n   in:", sql.slice(0, 200)); return r.stdout.trim(); };
  try {
    if (initdb.status !== 0 || start.status !== 0) {
      console.log("SKIP  could not start a scratch PostgreSQL: the database checks were not run");
    } else {
      psql("postgres", "create database t");
      psql("t", `
        do $$ begin
          if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
          if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
          if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
        end $$;
        create schema auth;
        create table auth.users (id uuid primary key default gen_random_uuid(), raw_user_meta_data jsonb, created_at timestamptz default now(), phone text, phone_confirmed_at timestamptz);
        create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
        grant usage on schema auth to anon, authenticated, service_role;
        grant usage on schema public to anon, authenticated, service_role;
        create schema extensions;
        create schema vault;
        create table vault.secrets (name text, secret text);
        create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
        insert into vault.secrets values ('trial_contact_pepper', 'test-pepper-0123456789-abcdefghijklmnop');
        create schema cron;
        create table cron.job (jobid serial primary key, jobname text, schedule text, command text);
        create function cron.schedule(n text, s text, c text) returns bigint language sql as $f$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint $f$;
        create function cron.unschedule(id bigint) returns boolean language sql as $f$ delete from cron.job where jobid = id returning true $f$;
        create function cron.unschedule(id integer) returns boolean language sql as $f$ delete from cron.job where jobid = id returning true $f$;`);
      const schemaPath = join(sqlDir, "schema.sql");
      psqlFile("t", schemaPath); psqlFile("t", schemaPath);
      // notifications is created in the dashboard (not in the repo's SQL): a minimal copy with the type check
      psql("t", `create table if not exists public.notifications (
          id uuid primary key default gen_random_uuid(), recipient_id uuid not null, actor_id uuid, type text not null, post_id uuid,
          read boolean default false, created_at timestamptz default now(),
          constraint notifications_type_check check (type in ('like','reaction','follow','follow_request','follow_accept','verdict_survived','verdict_archived','followed_post_survived')));
        create unique index if not exists notif_followed_once on public.notifications (recipient_id, post_id) where type = 'followed_post_survived';`);
      // the lifecycle migrations, oldest first (the pg_cron extension line is mocked above)
      for (const f of ["migration-survival-checkpoint", "migration-qualified-views", "migration-raw-views", "migration-moderation", "migration-age-gating", "migration-media-deletion", "migration-lifecycle", "migration-reaction-count"]) {
        const src = readFileSync(join(sqlDir, f + ".sql"), "utf8").replace(/^\s*create extension[^;]*;/gim, "");
        const p = join(dir, f + ".sql"); writeFileSync(p, src); if (asRoot) chownSync(p, Number(spawnSync("id", ["-u", "postgres"], { encoding: "utf8" }).stdout.trim()), -1);
        psqlFile("t", p);
      }
      ok("(base) the real legacy run_survival_checkpoint and trial_config exist", q("select to_regprocedure('public.run_survival_checkpoint()') is not null and to_regclass('public.trial_config') is not null") === "t");

      const migPath = join(sqlDir, "migration-trial-engine.sql");
      const m1 = psqlFile("t", migPath); const m2 = psqlFile("t", migPath);
      if (/ERROR/.test(m1.stderr + m2.stderr)) console.log((m1.stderr + m2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 5).join("\n"));
      eq("the migration applies cleanly, and again (idempotent)", [/ERROR/.test(m1.stderr), /ERROR/.test(m2.stderr)], [false, false]);
      eq("exactly one survival-checkpoint cron job, and one affinity job", [q("select count(*) from cron.job where jobname='survival-checkpoint'"), q("select count(*) from cron.job where jobname='trial-affinity'")], ["1", "1"]);

      const kc = join(sqlDir, "migration-known-connections.sql");
      const k1 = psqlFile("t", kc), k2 = psqlFile("t", kc);
      if (/ERROR/.test(k1.stderr + k2.stderr)) console.log((k1.stderr + k2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 5).join("\n"));
      eq("the known-connections migration applies cleanly, and again (idempotent)", [/ERROR/.test(k1.stderr), /ERROR/.test(k2.stderr)], [false, false]);
      const sp = join(sqlDir, "migration-survived-profile.sql");
      const s1 = psqlFile("t", sp), s2 = psqlFile("t", sp);
      if (/ERROR/.test(s1.stderr + s2.stderr)) console.log((s1.stderr + s2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 5).join("\n"));
      eq("the survived-profile migration applies cleanly, and again (idempotent)", [/ERROR/.test(s1.stderr), /ERROR/.test(s2.stderr)], [false, false]);
      const he = join(sqlDir, "migration-hide-ended.sql");
      const h1 = psqlFile("t", he), h2 = psqlFile("t", he);
      if (/ERROR/.test(h1.stderr + h2.stderr)) console.log((h1.stderr + h2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 5).join("\n"));
      eq("the hide-ended migration applies cleanly, and again (idempotent)", [/ERROR/.test(h1.stderr), /ERROR/.test(h2.stderr)], [false, false]);
      // ── the friends migration ──
      Q(`insert into vault.secrets values ('tryal_invite_secret', 'test-invite-secret-0123456789-abcdefghijklmnopqrstuvwxyz')`);
      const fm = join(sqlDir, "migration-friends-messages.sql");
      const f1 = psqlFile("t", fm), f2 = psqlFile("t", fm);
      if (/ERROR/.test(f1.stderr + f2.stderr)) console.log((f1.stderr + f2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 6).join("\n"));
      eq("the friends migration applies cleanly, and again (idempotent)", [/ERROR/.test(f1.stderr), /ERROR/.test(f2.stderr)], [false, false]);
      Q(`alter table auth.users add column if not exists email text`);
      // as in MIGRATIONS_ORDER.txt, known-connections runs right after (it adds the friends branch to the view)
      const kcPath = join(sqlDir, "migration-known-connections.sql");
      const kc1 = psqlFile("t", kcPath), kc2 = psqlFile("t", kcPath);
      eq("known-connections after friends applies cleanly, and again", [/ERROR/.test(kc1.stderr), /ERROR/.test(kc2.stderr)], [false, false]);


      // ── fixtures ──
      const U = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
      const P = (n) => `bbbbbbbb-0000-0000-0000-${String(n).padStart(12, "0")}`;
      const asUser = (uid, sql) => psql("t", `set role authenticated; set request.jwt.claim.sub='${uid}'; ${sql}`, ["-v", "ON_ERROR_STOP=1"]);
      const as = (uid, sql) => { const r = asUser(uid, sql); return { ok: r.status === 0, out: r.stdout.trim().split("\n").filter((l) => l && l !== "SET").pop() ?? "", err: r.stderr }; };
      const emailOf = (n) => `user${n}@example.test`;
      const mkUser = (n, birth = "1990-01-01") => Q(`insert into auth.users (id, raw_user_meta_data, email) values ('${U(n)}','{"username":"u${n}"}','${emailOf(n)}') on conflict do nothing; update public.profiles set birthdate='${birth}', display_name='Name${n}', created_at = now() - interval '100 hours' where id='${U(n)}'`);
      Q(`create or replace function auth.jwt() returns jsonb language sql stable as $f$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$`);
      Q(`create or replace function public.feed_blocked_ids() returns setof uuid language sql stable as $f$
           select blocked_id from public.user_blocks where blocker_id = auth.uid() union select blocker_id from public.user_blocks where blocked_id = auth.uid() $f$;`);

      // an OLD incomplete post and an OLD archived one exist before the migration: they must be left alone
      for (let i = 1; i <= 12; i++) mkUser(i);
      mkUser(13, "2012-06-01");                                    // a minor
      Q(`insert into public.posts (id, user_id, media_url, media_type) values ('${P(90)}','${U(1)}','u','video'), ('${P(91)}','${U(1)}','u','video');
         update public.posts set status='incomplete' where id='${P(90)}'; update public.posts set status='archived' where id='${P(91)}'`);
      Q(`insert into public.trial_post_state (post_id, decision, decided_at, posterior_mean) values ('${P(90)}','incomplete', now(), 0.2) on conflict (post_id) do update set decision='incomplete'`);

      // ── the stranger-only migration ──
      const so = join(sqlDir, "migration-stranger-only.sql");
      const o1 = psqlFile("t", so), o2 = psqlFile("t", so);
      if (/ERROR/.test(o1.stderr + o2.stderr)) console.log((o1.stderr + o2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the stranger-only migration applies cleanly, and again (idempotent)", [/ERROR/.test(o1.stderr), /ERROR/.test(o2.stderr)], [false, false]);
      eq("old incomplete / archived rows are left alone (new rule applies to new posts only)", q(`select string_agg(status, ',' order by status) from public.posts where id in ('${P(90)}','${P(91)}')`), "archived,incomplete");
      eq("the per-friend exception is gone", [q("select to_regclass('public.friend_test_optin') is null"), q("select to_regprocedure('public.set_friend_can_test(uuid,boolean)') is null")], ["t", "t"]);
      ok("the silence switch cannot be turned off any more (stranger-only is not a setting)", psql("t", "update public.trial_engine_config set build_in_silence = false").status !== 0);
      eq("the cap is a config value, 72 h by default", q("select max_test_hours from public.trial_engine_config"), "72");

      const NUM = (n) => `+1415555${String(1000 + n)}`;
      const wipe = () => Q(`delete from public.message_post_opens; delete from public.chat_messages; delete from public.chat_reads; delete from public.chat_conversations; delete from public.friend_requests; delete from public.friendships;
        delete from public.user_blocks; delete from public.hide_from_list; delete from public.contact_hashes; delete from public.contact_email_hashes; delete from public.user_phone_hash;
        delete from public.trial_assignments; delete from public.trial_post_state; delete from public.viewer_creator_affinity; delete from public.post_raw_views; delete from public.post_view_stats; delete from public.post_qualified_views;
        delete from public.likes; delete from public.notifications; delete from public.trial_media_delete_queue; delete from public.trial_bar_samples; delete from public.trial_results; delete from public.posts where id not in ('${P(90)}','${P(91)}')`);
      const feed = (uid, limit = 100) => as(uid, `select coalesce(string_agg(post_id::text, ',' order by "position"), '') from public.get_feed_engine(${limit}, 0) where post_id is not null`).out.split(",").filter(Boolean);
      const activate = () => {
        Q(`insert into public.posts (id, user_id, media_url, media_type) values ('${P(80)}','${U(12)}','u','video') on conflict do nothing; update public.posts set status='expired' where id='${P(80)}'`);
        for (let i = 1; i <= 13; i++) Q(`insert into public.post_raw_views (post_id, viewer_id) values ('${P(80)}','${U(i)}') on conflict do nothing`);
        Q("select public.trial_refresh_active()");
        Q(`update public.trial_engine_config set small_pool_everyone = 50, min_active = 0, min_active_fraction = 0, max_active_trials = 1000`);
      };
      const mkTrial = (n, creator) => Q(`insert into public.posts (id, user_id, media_url, media_type) values ('${P(n)}','${U(creator)}','https://x.supabase.co/storage/v1/object/public/drops/p${n}.mp4','video')`);
      const mkSurvived = (n, creator, hoursAgo = 1) => Q(`insert into public.posts (id, user_id, media_url, media_type) values ('${P(n)}','${U(creator)}','https://x.supabase.co/storage/v1/object/public/drops/p${n}.mp4','video');
        update public.posts set status='survived', survived_at = now() - interval '${hoursAgo} hours', distribution_started_at = now() - interval '${hoursAgo} hours', distribution_expires_at = null where id='${P(n)}'`);
      const setup = () => {
        wipe();
        // A=1 is the creator. B=2: A has B's phone. H=8: H has A's phone. E=5: A has E's email. C=3: friends with A. D=4: on A's hide list.
        // F=6, G=7, I=9, J=10, K=11, L=12: strangers.
        as(U(2), `select public.set_my_phone('${NUM(2)}')`); as(U(1), `select public.sync_my_contacts(array['${NUM(2)}'])`);
        as(U(1), `select public.set_my_phone('${NUM(1)}')`); as(U(8), `select public.sync_my_contacts(array['${NUM(1)}'])`);
        as(U(1), `select public.sync_my_contact_emails(array['${emailOf(5)}', 'Someone.Else@Example.Test'])`);
        Q(`insert into public.friendships (user_a, user_b) values ('${U(1)}','${U(3)}')`);
        Q(`insert into public.hide_from_list (owner_id, hidden_user_id) values ('${U(1)}','${U(4)}')`);
        activate();
      };
      const KNOWN = { B_phone: 2, C_friend: 3, D_hidden: 4, E_email: 5, H_reverse_phone: 8 };
      const STRANGERS = [6, 7, 9, 10, 11];


      // ── the spotlight migration, twice ──
      const sl = join(sqlDir, "migration-spotlight.sql");
      const l1 = psqlFile("t", sl), l2 = psqlFile("t", sl);
      if (/ERROR/.test(l1.stderr + l2.stderr)) console.log((l1.stderr + l2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the spotlight migration applies cleanly, and again (idempotent)", [/ERROR/.test(l1.stderr), /ERROR/.test(l2.stderr)], [false, false]);
      eq("the owner is an admin from the start; nothing else is", q("select count(*) from public.spotlight_admins"), "1");
      mkUser(14);
      Q(`insert into public.spotlight_admins (user_id) values ('${U(14)}')`);            // ADMIN = 14
      const ADMIN = U(14);
      const CAT = "creator_of_the_day";
      const ha = join(sqlDir, "migration-harassment.sql");
      const a1 = psqlFile("t", ha), a2 = psqlFile("t", ha);
      if (/ERROR/.test(a1.stderr + a2.stderr)) console.log((a1.stderr + a2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the harassment migration applies cleanly, and again (idempotent)", [/ERROR/.test(a1.stderr), /ERROR/.test(a2.stderr)], [false, false]);

      const pushMig = join(sqlDir, "migration-push.sql");
      const pu1 = psqlFile("t", pushMig), pu2 = psqlFile("t", pushMig);
      eq("the push migration applies (the owner alert's push goes through its claim function)", [/ERROR/.test(pu1.stderr), /ERROR/.test(pu2.stderr)], [false, false]);
      const rv = join(sqlDir, "migration-recovery.sql");
      const v1 = psqlFile("t", rv), v2 = psqlFile("t", rv);
      if (/ERROR/.test(v1.stderr + v2.stderr)) console.log((v1.stderr + v2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the recovery migration applies cleanly, and again (idempotent)", [/ERROR/.test(v1.stderr), /ERROR/.test(v2.stderr)], [false, false]);

      {
      const sn = join(sqlDir, "migration-sanctions.sql");
      const n1 = psqlFile("t", sn), n2 = psqlFile("t", sn);
      if (/ERROR/.test(n1.stderr + n2.stderr)) console.log((n1.stderr + n2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the sanctions migration applies cleanly, and again (idempotent)", [/ERROR/.test(n1.stderr), /ERROR/.test(n2.stderr)], [false, false]);
      eq("a suspension job is scheduled once", q("select count(*) from cron.job where jobname='sanctions-expire'"), "1");

      // ── the Tryal-friends migration, twice ──
      const tf = join(sqlDir, "migration-tryal-friends.sql");
      const t1 = psqlFile("t", tf), t2 = psqlFile("t", tf);
      if (/ERROR/.test(t1.stderr + t2.stderr)) console.log((t1.stderr + t2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the Tryal-friends migration applies cleanly, and again (idempotent)", [/ERROR/.test(t1.stderr), /ERROR/.test(t2.stderr)], [false, false]);

      // ── PER-POST TRYAL (migration-trial-per-post.sql) runs right after it; posts default to on Tryal, so everything below is unchanged ──
      const pp = join(sqlDir, "migration-trial-per-post.sql");
      const pp1 = psqlFile("t", pp), pp2 = psqlFile("t", pp);
      if (/ERROR/.test(pp1.stderr + pp2.stderr)) console.log((pp1.stderr + pp2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the per-post Tryal migration applies cleanly, and again (idempotent)", [/ERROR/.test(pp1.stderr), /ERROR/.test(pp2.stderr)], [false, false]);
      const tr = join(sqlDir, "migration-trial-results.sql");
      const tr1 = psqlFile("t", tr), tr2 = psqlFile("t", tr);
      if (/ERROR/.test(tr1.stderr + tr2.stderr)) console.log((tr1.stderr + tr2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the Tryal results migration applies cleanly, and again (idempotent)", [/ERROR/.test(tr1.stderr), /ERROR/.test(tr2.stderr)], [false, false]);
      const rd = join(sqlDir, "migration-tryal-rounds.sql");
      const rd1 = psqlFile("t", rd), rd2 = psqlFile("t", rd);
      if (/ERROR/.test(rd1.stderr + rd2.stderr)) console.log((rd1.stderr + rd2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
      eq("the rounds / Let-strangers-decide migration applies cleanly, and again (idempotent)", [/ERROR/.test(rd1.stderr), /ERROR/.test(rd2.stderr)], [false, false]);

      const supporter = (creator, viewer) => q(`select public.trial_is_supporter('${U(creator)}','${U(viewer)}')`);
      const readable = (viewer, post) => as(U(viewer), `select count(*) from public.posts where id='${P(post)}'`).out;
      const like = (viewer, post) => Q(`insert into public.likes (user_id, post_id) values ('${U(viewer)}','${P(post)}') on conflict do nothing`);
      const react = (viewer, n, parent) => Q(`insert into public.posts (id, user_id, media_url, media_type, parent_post_id) values ('${P(n)}','${U(viewer)}','u','video','${P(parent)}')`);
      // setup(): A=1 creator; B=2 / H=8 phone, E=5 email, D=4 hidden, C=3 an added friend. Strangers 6, 7, 9, 10, 11.
      const fanSetup = () => { setup(); mkSurvived(50, 1, 100); like(6, 50); react(7, 51, 50); like(2, 50); like(3, 50); like(4, 50); };

      // ── 1. who is a Tryal friend ──
      fanSetup();
      eq("a stranger who liked A's (judged) post, and one who reacted to it, are A's Tryal friends", [supporter(1, 6), supporter(1, 7)], ["t", "t"]);
      eq("it is one way: A is not their Tryal friend", [supporter(6, 1), supporter(7, 1)], ["f", "f"]);
      eq("real life always wins: a contact, an added friend and a hidden person who liked it are not Tryal friends", [supporter(1, 2), supporter(1, 3), supporter(1, 4)], ["f", "f", "f"]);
      eq("strangers who never engaged are not", [supporter(1, 9), supporter(1, 10)], ["f", "f"]);
      mkTrial(52, 1); like(9, 52); Q(`insert into public.post_raw_views (post_id, viewer_id) values ('${P(52)}','${U(9)}')`);
      eq("a like on a post still on trial does not make a Tryal friend (testers' likes always count)", supporter(1, 9), "f");
      ok("...and that tester's score counts for the post", q(`select count(*) from public.trial_post_scores('${P(52)}') s where s.viewer_id='${U(9)}'`) === "1");

      // ── 2. testing posts reach Tryal friends, never as testers, never in the verdict ──
      fanSetup();
      mkTrial(1, 1);
      eq("F (liked) gets A's testing post at the top of the feed; G (reacted) too", [feed(U(6))[0], feed(U(7))[0]], [P(1), P(1)]);
      ok("contacts, the hidden person, the added friend and email: still not in their feed", [2, 3, 4, 5, 8].every((n) => !feed(U(n)).includes(P(1))));
      ok("other strangers still get it", [9, 10, 11].every((n) => feed(U(n)).includes(P(1))));
      eq("F can open it (RLS); B, the contact who liked A's post, cannot", [readable(6, 1), readable(2, 1)], ["1", "0"]);
      ok("Tryal friends are never assigned as testers", q(`select count(*) from public.trial_assignments where post_id='${P(1)}' and viewer_id in ('${U(6)}','${U(7)}')`) === "0");
      as(U(6), `select public.record_view_progress('${P(1)}', 12000, 12000, true)`); like(6, 1);
      eq("F's watch and like never count toward the verdict (excluded as a fan)", [q(`select count(*) from public.trial_post_scores('${P(1)}') s where s.viewer_id='${U(6)}'`), q(`select excluded_reason from public.trial_post_score_details('${P(1)}') d where d.viewer_id='${U(6)}'`)], ["0", "known: fan"]);
      ok("once F has seen it, it is not pushed again", !feed(U(6)).includes(P(1)));
      eq("...but it stays readable for F", readable(6, 1), "1");

      // ── 3. survived posts, order ──
      fanSetup();
      mkSurvived(2, 1, 1); mkSurvived(3, 1, 80); mkTrial(4, 1);
      ok("F gets A's new testing post and fresh survived post first (newest first), and the older survived one later", (() => { const f = feed(U(6)); return f[0] === P(4) && f[1] === P(2) && f.includes(P(3)); })());
      ok("contacts and the hide list still get none of A's posts", [2, 4, 5, 8].every((n) => { const f = feed(U(n)); return !f.includes(P(2)) && !f.includes(P(3)) && !f.includes(P(4)); }));

      // ── 4. real life appears later; blocks ──
      fanSetup(); mkTrial(1, 1);
      as(U(6), `select public.set_my_phone('+14155559006')`); as(U(1), `select public.sync_my_contacts(array['${NUM(2)}', '+14155559006'])`);
      eq("A syncs contacts and F is in them: F is no longer a Tryal friend and loses A's testing post", [supporter(1, 6), String(feed(U(6)).includes(P(1))), readable(6, 1)], ["f", "false", "0"]);
      fanSetup(); mkTrial(1, 1);
      Q(`insert into public.hide_from_list (owner_id, hidden_user_id) values ('${U(1)}','${U(6)}')`);
      eq("A hides F: not a Tryal friend, nothing in the feed", [supporter(1, 6), String(feed(U(6)).includes(P(1)))], ["f", "false"]);
      fanSetup(); mkTrial(1, 1);
      Q(`insert into public.user_blocks (blocker_id, blocked_id) values ('${U(6)}','${U(1)}')`);
      ok("a block still wins", !feed(U(6)).includes(P(1)));

      // ── 5. open messages ──
      fanSetup();
      const msg = (from, to, body = "hey") => as(U(from), `select public.send_message('${U(to)}', '${body}')`);
      eq("two adult strangers can message each other (default: everyone)", [msg(9, 10).ok, msg(10, 9).ok], [true, true]);
      eq("...and it shows in both Messages lists", [as(U(9), `select count(*) from public.my_conversations()`).out, as(U(10), `select count(*) from public.my_conversations()`).out], ["1", "1"]);
      eq("messaging does not make anyone a friend or known", [q(`select count(*) from public.friendships where '${U(9)}' in (user_a, user_b)`), q(`select count(*) from public.known_connections where user_id='${U(9)}' and other_id='${U(10)}'`)], ["0", "0"]);
      ok("a Tryal friend who messages the creator still gets their posts", (() => { mkTrial(60, 1); return msg(6, 1).ok && feed(U(6)).includes(P(60)); })());
      ok("an adult cannot message an under-18 stranger, nor the other way round", !msg(9, 13).ok && !msg(13, 9).ok);
      eq("...the error is the generic one", msg(9, 13).err.includes("cannot message this person"), true);
      as(U(11), `select public.set_dm_policy('friends')`);
      ok("someone who chose 'friends' cannot be messaged by a stranger", !msg(9, 11).ok && msg(9, 11).err.includes("not taking messages"));
      as(U(10), `select public.set_dm_policy('nobody')`);
      ok("'nobody' stops even an existing conversation", !msg(9, 10).ok);
      as(U(10), `select public.set_dm_policy('everyone')`);
      eq("my_controls defaults to everyone; 'everyone' is a valid choice", [as(U(7), `select dm_policy from public.my_controls()`).out, as(U(10), `select dm_policy from public.my_controls()`).out], ["everyone", "everyone"]);
      Q(`insert into public.user_blocks (blocker_id, blocked_id) values ('${U(10)}','${U(9)}')`);
      ok("blocked: no messages either way", !msg(9, 10).ok && !msg(10, 9).ok);
      Q(`delete from public.user_blocks`);
      ok("friends (including under-18 friends) still message as before", (() => { Q(`insert into public.friendships (user_a, user_b) values ('${U(12)}','${U(13)}') on conflict do nothing`); return msg(12, 13).ok; })());

      // ── 6. re-running migrations can never put back the friends-only chat_conversation_for ──
      {
        const { FILES } = await import("./apply-migrations.mjs");
        const REDEFINED = ["chat_conversation_for", "my_conversations", "chat_messages_guard", "my_controls", "set_dm_policy", "get_feed_engine", "recovery_attach_boost", "trial_is_silenced", "trial_post_score_details", "posts_testing_readable"];
        const defs = () => q(`select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.proname, p.oid::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in (${REDEFINED.map((n) => `'${n}'`).join(",")})`);
        const before = defs();
        const lines = [];
        for (const f of FILES) { const r = psqlFile("t", join(sqlDir, f)); if (/ERROR/.test(r.stderr)) lines.push(f); }
        ok("(the re-run is the worst case: every file again, in apply-migrations order, errors and all)", true);

        const def = q(`select pg_get_functiondef('public.chat_conversation_for(uuid)'::regprocedure)`);
        eq("after re-applying the release's files in apply-migrations order, chat_conversation_for is still the open one (not 'you can only message friends')", [def.includes("you can only message friends"), def.includes("chat_check_stranger")], [false, true]);
        eq("...and every function migration-tryal-friends.sql redefines is exactly its version again (nothing reverted)", defs(), before);
        fanSetup();
        eq("...and two adult strangers can still message each other, an adult and a minor still cannot", [msg(9, 10).ok, msg(9, 13).ok], [true, false]);
      }

      // ── 7. LET STRANGERS DECIDE (migration-tryal-rounds.sql): switch OFF (on_trial = false) is tested too; known people may watch ──
      {
        setup();
        const mkOffAs = (n, creator) => as(U(creator), `insert into public.posts (id, user_id, media_url, media_type, on_trial) values ('${P(n)}','${U(creator)}','https://x.supabase.co/storage/v1/object/public/drops/p${n}.mp4','video', false)`);
        const mkOnAs = (n, creator) => as(U(creator), `insert into public.posts (id, user_id, media_url, media_type) values ('${P(n)}','${U(creator)}','https://x.supabase.co/storage/v1/object/public/drops/p${n}.mp4','video')`);
        ok("an app can post with the switch OFF", mkOffAs(60, 1).ok);
        ok("an app posting without the flag gets strangers-only (switch ON; old builds unchanged)", mkOnAs(61, 1).ok);
        eq("switch OFF: tested like any post (status trial), not live at once", q(`select status || ',' || on_trial || ',' || (survived_at is null) from public.posts where id='${P(60)}'`), "trial,false,true");
        eq("switch ON: tested, strangers only", q(`select status || ',' || on_trial from public.posts where id='${P(61)}'`), "trial,true");
        const has = (viewer, n) => feed(U(viewer)).includes(P(n));
        eq("known people (phone both ways, email, friend) get the switch-OFF post while it is tested", [has(2, 60), has(8, 60), has(5, 60), has(3, 60)], [true, true, true, true]);
        eq("...and can open it (the testing-post read rule lets them)", [readable(2, 60), readable(3, 60)], ["1", "1"]);
        eq("...but never someone on the hide list", [has(4, 60), readable(4, 60)], [false, "0"]);
        eq("...and never the switch-ON post", [has(2, 61), has(8, 61), has(5, 61), has(3, 61), has(4, 61), readable(2, 61)], [false, false, false, false, false, "0"]);
        ok("a known person gets it near the top of the feed", feed(U(3)).indexOf(P(60)) === 0);
        Q(`select public.trial_assign_cohort('${P(60)}', 1)`);
        eq("known people are never its testers", q(`select count(*) from public.trial_assignments where post_id='${P(60)}' and viewer_id in ('${U(2)}','${U(3)}','${U(4)}','${U(5)}','${U(8)}')`), "0");
        Q(`insert into public.post_view_stats (post_id, viewer_id, watch_ms, duration_ms, completed) values ('${P(60)}','${U(3)}', 9000, 10000, true) on conflict do nothing`);
        like(3, 60);
        eq("a friend who watched and liked it never counts toward the verdict", q(`select excluded::text from public.trial_post_score_details('${P(60)}') where viewer_id='${U(3)}'`), "true");
        ok("the choice cannot be switched after posting", (as(U(1), `update public.posts set on_trial = true where id='${P(60)}'`), true) && q(`select on_trial from public.posts where id='${P(60)}'`) === "f");
        Q(`select public.trial_apply_decision('${P(60)}', 'failed')`);
        eq("judged a failure by strangers: deleted, switch OFF or not", q(`select count(*) from public.posts where id='${P(60)}'`), "0");
        const rid = `cccccccc-0000-0000-0000-000000000001`;
        ok("a reaction is stored strangers-only (reactions follow their parent)", as(U(6), `insert into public.posts (id, user_id, media_url, media_type, parent_post_id, on_trial) values ('${rid}','${U(6)}','u','video','${P(61)}', false)`).ok && q(`select on_trial from public.posts where id='${rid}'`) === "t");
      }

      // ── 7b. ROUNDS OF VIEWS: survive the test (round 1), then climb 500 -> 5,000 -> ...; a failed round stops it, it stays up ──
      {
        setup();
        Q(`update public.tryal_rounds_config set round_sizes = '{50,4,6}', min_round_viewers = 2, round_hours = 72`);
        Q(`insert into public.posts (id, user_id, media_url, media_type) values ('${P(62)}','${U(1)}','u','video'), ('${P(63)}','${U(6)}','u','video'), ('${P(64)}','${U(6)}','u','video')`);
        ok("an app cannot start a climb itself", (as(U(1), `update public.posts set climb_status = 'climbing', climb_round = 9 where id='${P(62)}'`), true) && q(`select coalesce(climb_status,'none') from public.posts where id='${P(62)}'`) === "none");
        Q(`select public.trial_apply_decision('${P(62)}', 'survived')`);
        eq("surviving the test starts round 2 with its target", q(`select climb_status||','||climb_round||','||round_target||','||(round_started_at is not null) from public.posts where id='${P(62)}'`), "climbing,2,4,true");
        const has = (viewer, n) => feed(U(viewer)).includes(P(n));
        eq("climbing: strangers get it, known people (switch ON) never", [STRANGERS.every((v) => has(v, 62)), has(2, 62), has(3, 62), has(4, 62)], [true, false, false, false]);
        const watchNow = (post, viewer, liked) => {
          Q(`insert into public.post_raw_views (post_id, viewer_id) values ('${P(post)}','${U(viewer)}')`);
          Q(`insert into public.post_view_stats (post_id, viewer_id, watch_ms, duration_ms, completed) values ('${P(post)}','${U(viewer)}', 9000, 10000, true) on conflict do nothing`);
          if (liked) like(viewer, post);
        };
        watchNow(62, 6, true); watchNow(62, 7, true); watchNow(62, 9, true);
        watchNow(62, 2, true);   // a phone contact: never counts
        Q("select public.tryal_rounds_tick()");
        eq("3 of 4 strangers: the round is still open", q(`select climb_status||','||climb_round from public.posts where id='${P(62)}'`), "climbing,2");
        watchNow(62, 10, true);
        Q("select public.tryal_rounds_tick()");
        eq("4 strangers, strong response: it climbs to round 3", q(`select climb_status||','||climb_round||','||round_target from public.posts where id='${P(62)}'`), "climbing,3,6");
        eq("...and the strangers of round 2 do not count in round 3", q(`select count(*) from public.tryal_round_log where post_id='${P(62)}' and outcome='climbed'`), "1");
        for (const v of [6, 7, 9, 10, 11]) Q(`update public.post_raw_views set created_at = now() + interval '1 second' where post_id='${P(62)}' and viewer_id='${U(v)}'`);
        watchNow(62, 11, true);
        Q(`insert into public.post_raw_views (post_id, viewer_id) values ('${P(62)}','${U(12)}')`);
        Q("select public.tryal_rounds_tick()");
        eq("passing the last round: top", q(`select climb_status from public.posts where id='${P(62)}'`), "top");

        Q(`select public.trial_apply_decision('${P(63)}', 'survived')`);   // another creator (6): these strangers are not its fans
        for (const v of [7, 9, 10, 11]) { Q(`insert into public.post_raw_views (post_id, viewer_id) values ('${P(63)}','${U(v)}')`); Q(`insert into public.post_view_stats (post_id, viewer_id, watch_ms, duration_ms, completed) values ('${P(63)}','${U(v)}', 500, 10000, false) on conflict do nothing`); }
        Q("select public.tryal_rounds_tick()");
        eq("a round the strangers swipe past: it stops climbing but STAYS UP", q(`select climb_status||','||climb_round||','||status from public.posts where id='${P(63)}'`), "peaked,2,survived");
        ok("...and it is no longer pushed as climbing", !feed(U(11)).slice(0, 1).includes(P(63)));

        Q(`select public.trial_apply_decision('${P(64)}', 'survived')`);
        Q(`update public.posts set round_started_at = now() - interval '73 hours' where id='${P(64)}'`);
        Q("select public.tryal_rounds_tick()");
        eq("out of time with too few strangers: it stops, stays up", q(`select climb_status||','||status from public.posts where id='${P(64)}'`), "peaked,survived");
        eq("the app reads rounds through post_rounds", as(U(6), `select string_agg(climb_status||':'||climb_round, ',' order by climb_round) from public.post_rounds(array['${P(62)}','${P(63)}']::uuid[])`).out, "peaked:2,top:3");
        ok("apps cannot run the tick", !as(U(1), "select public.tryal_rounds_tick()").ok);
        Q(`update public.tryal_rounds_config set round_sizes = '{50,500,5000,50000,500000}', min_round_viewers = 5`);
      }

      // ── 8. TRYAL RESULTS: every verdict is kept for the creator, a failed post's too ──
      {
        setup();
        const mk = (n) => Q(`insert into public.posts (id, user_id, media_url, media_type, caption, thumbnail_url) values ('${P(n)}','${U(1)}','u','video','clip ${n}','https://x/t${n}.jpg')`);
        mk(70); mk(71);
        const watch = (post, viewer, completed) => Q(`insert into public.post_view_stats (post_id, viewer_id, watch_ms, duration_ms, completed) values ('${P(post)}','${U(viewer)}', 9000, 10000, ${completed}) on conflict do nothing`);
        watch(70, 6, true); watch(70, 7, false); watch(70, 9, true); watch(70, 2, true);   // 2 = a phone contact: never counts
        Q(`insert into public.likes (user_id, post_id) values ('${U(6)}','${P(70)}') on conflict do nothing`);
        watch(71, 10, false); watch(71, 11, false);
        Q(`select public.trial_apply_decision('${P(70)}', 'survived')`);
        Q(`select public.trial_apply_decision('${P(71)}', 'failed')`);
        eq("the failed post is deleted", q(`select count(*) from public.posts where id='${P(71)}'`), "0");
        eq("survived result: strangers, watched, finished, liked (the contact never counts)", q(`select verdict||','||strangers||','||watched||','||finished||','||liked||','||coalesce(caption,'') from public.trial_results where post_id='${P(70)}'`), "survived,3,3,2,1,clip 70");
        eq("failed result kept, caption kept, no thumbnail", q(`select verdict||','||strangers||','||finished||','||coalesce(caption,'')||','||(thumbnail_url is null) from public.trial_results where post_id='${P(71)}'`), "failed,2,0,clip 71,true");
        eq("the creator reads their own results", as(U(1), "select count(*) from public.trial_results").out, "2");
        eq("nobody else can", [as(U(6), "select count(*) from public.trial_results").out, as(U(2), "select count(*) from public.trial_results").out], ["0", "0"]);
        ok("an app cannot write results", !as(U(1), `insert into public.trial_results (post_id, creator_id, verdict) values (gen_random_uuid(), '${U(1)}', 'survived')`).ok);
        eq("a failure still sends no notification", q(`select count(*) from public.notifications where recipient_id='${U(1)}' and post_id='${P(71)}'`), "0");
        Q(`select public.trial_apply_decision('${P(70)}', 'survived')`);
        eq("one result per post", q(`select count(*) from public.trial_results where post_id='${P(70)}'`), "1");
      }

      // ── 9. NO SMS (migration-phone-auth.sql, Dec 3: Sign in with Apple instead of phone-only sign-up) ──
      {
        const ph = join(sqlDir, "migration-phone-auth.sql");
        const ph1 = psqlFile("t", ph), ph2 = psqlFile("t", ph);
        if (/ERROR/.test(ph1.stderr + ph2.stderr)) console.log((ph1.stderr + ph2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
        eq("the phone file applies cleanly, and again (idempotent)", [/ERROR/.test(ph1.stderr), /ERROR/.test(ph2.stderr)], [false, false]);
        eq("no phone requirement: the trigger is gone and the switch is off", [q(`select count(*) from pg_trigger where tgname = 'phone_auth_require'`), q(`select require_phone_signup from public.phone_auth_config`)], ["0", "f"]);
        const APPLEU = "dddddddd-0000-0000-0000-000000000003", NEWP = "dddddddd-0000-0000-0000-000000000002";
        const r = psql("t", `insert into auth.users (id, raw_user_meta_data, email) values ('${APPLEU}', '{}', 'abc123@privaterelay.appleid.com')`);
        eq("a new account without a phone (Sign in with Apple, relay email) is made", /ERROR/.test(r.stderr), false);
        eq("...with the placeholder username the app replaces", q(`select username like 'dropper_%' from public.profiles where id='${APPLEU}'`), "t");
        eq("an Apple relay address is hashed like any email, and matches nobody (no one's contacts hold it)", q(`select count(*) from public.known_connections where '${APPLEU}' in (user_id, other_id)`), "0");
        Q(`insert into auth.users (id, raw_user_meta_data, phone) values ('${NEWP}', '{"username":"phoneuser"}', '14155550123')`);
        Q(`update auth.users set phone_confirmed_at = now() where id='${NEWP}'`);
        eq("a phone confirmed by Supabase (if Phone auth is ever on) becomes the matching number", q(`select hash = public.trial_hash_phone('+14155550123') from public.user_phone_hash where user_id='${NEWP}'`), "t");
        as(NEWP, `select public.set_my_phone('+19998887777')`);
        eq("a typed number never replaces a confirmed one", q(`select hash = public.trial_hash_phone('+14155550123') from public.user_phone_hash where user_id='${NEWP}'`), "t");
        as(APPLEU, `select public.set_my_phone('+14155550199')`);
        eq("an Apple account's typed number (the optional step) is its matching number", q(`select hash = public.trial_hash_phone('+14155550199') from public.user_phone_hash where user_id='${APPLEU}'`), "t");
        eq("apps are never sent to a verify step", as(APPLEU, `select public.phone_auth_required()`).out, "f");
        Q(`delete from auth.users where id in ('${APPLEU}','${NEWP}')`);
      }

      // ── 10. POST LINKS (migration-post-links.sql): one promo link per post, read like the post, taps never in the test ──
      {
        // the live database already has an unrelated table called post_links: it must be left alone
        Q("create table if not exists public.post_links (id bigint primary key, something text)");
        const pl = join(sqlDir, "migration-post-links.sql");
        const pl1 = psqlFile("t", pl), pl2 = psqlFile("t", pl);
        if (/ERROR/.test(pl1.stderr + pl2.stderr)) console.log((pl1.stderr + pl2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
        eq("the post-links file applies cleanly, and again (idempotent)", [/ERROR/.test(pl1.stderr), /ERROR/.test(pl2.stderr)], [false, false]);
        setup();
        mkTrial(88, 1);
        const setLink = (uid, post, url, label = null, sp = false) => as(U(uid), `select public.set_post_link('${P(post)}', '${url}', ${label === null ? "null" : `'${label}'`}, ${sp})`);
        ok("the creator sets a link on their post", setLink(1, 88, "https://youtube.com/watch?v=abc123", "My full story", true).ok);
        ok("nobody else can", !setLink(6, 88, "https://evil.example").ok);
        ok("http (not https) is refused", !setLink(1, 88, "http://shop.example").ok);
        ok("a link shortener is refused", !setLink(1, 88, "https://bit.ly/xyz").ok);
        ok("a label over 24 characters is refused", !setLink(1, 88, "https://shop.example", "x".repeat(25)).ok);
        ok("a label with a filtered word is refused", !setLink(1, 88, "https://shop.example", "kys").ok);
        eq("the first link is kept", q(`select url||'|'||label||'|'||sponsored from public.post_promo_links where post_id='${P(88)}'`), "https://youtube.com/watch?v=abc123|My full story|true");
        const links = (uid) => as(U(uid), `select count(*) from public.post_links_for(array['${P(88)}']::uuid[])`).out;
        eq("a stranger the post is shown to sees its link", links(6), "1");
        Q(`update public.posts set moderation_status = 'hidden' where id = '${P(88)}'`);
        eq("a hidden post shows no link to others (its creator still sees it)", [links(6), links(1)], ["0", "1"]);
        Q(`update public.posts set moderation_status = 'active' where id = '${P(88)}'`);
        ok("apps cannot write links directly", !as(U(1), `insert into public.post_promo_links (post_id, url) values ('${P(88)}', 'https://x.example')`).ok);
        as(U(6), `select public.record_post_link_tap('${P(88)}')`); as(U(6), `select public.record_post_link_tap('${P(88)}')`);
        as(U(7), `select public.record_post_link_tap('${P(88)}')`); as(U(1), `select public.record_post_link_tap('${P(88)}')`);
        eq("taps: one per viewer, the creator's own never count", as(U(1), `select taps from public.my_post_link_taps(array['${P(88)}']::uuid[])`).out, "2");
        eq("only the creator reads the taps", as(U(6), `select count(*) from public.my_post_link_taps(null)`).out, "0");
        ok("taps never touch the verdict (no score rows from a tap)", q(`select count(*) from public.trial_post_scores('${P(88)}')`) === "0");
        ok("removing the link", setLink(1, 88, "").ok && q(`select count(*) from public.post_promo_links where post_id='${P(88)}'`) === "0");
        setLink(1, 88, "https://shop.example/hoodie");
        Q(`delete from public.posts where id='${P(88)}'`);
        eq("the unrelated post_links table is untouched", q("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='post_links'"), "id,something");
        eq("a deleted post takes its link and taps with it", q(`select (select count(*) from public.post_promo_links where post_id='${P(88)}')||','||(select count(*) from public.post_promo_link_taps where post_id='${P(88)}')`), "0,0");
      }

      // ── 11. TRYAL HOUR (migration-tryal-hour.sql): 8-9 PM in the poster's own time zone; counts and summary only ──
      {
        const th = join(sqlDir, "migration-tryal-hour.sql");
        const t1 = psqlFile("t", th), t2 = psqlFile("t", th);
        if (/ERROR/.test(t1.stderr + t2.stderr)) console.log((t1.stderr + t2.stderr).split("\n").filter((l) => /ERROR/.test(l)).slice(0, 8).join("\n"));
        eq("the Tryal Hour file applies cleanly, and again (idempotent)", [/ERROR/.test(t1.stderr), /ERROR/.test(t2.stderr)], [false, false]);
        // a fixed-offset zone where it is 8 PM right now, and one where it is not
        const norm = (o) => (o > 14 ? o - 24 : o < -12 ? o + 24 : o);
        const off = norm(20 - new Date().getUTCHours());
        const zone = (o) => (o === 0 ? "Etc/GMT" : `Etc/GMT${o > 0 ? "-" : "+"}${Math.abs(o)}`);
        const evening = zone(off), morning = zone(norm(off + 3));
        setup();
        const mk = (n, creator, tz, parent = null) => Q(`insert into public.posts (id, user_id, media_url, media_type, poster_timezone${parent ? ", parent_post_id" : ""}) values ('${P(n)}','${U(creator)}','https://x.supabase.co/storage/v1/object/public/drops/p${n}.mp4','video', ${tz === null ? "null" : `'${tz}'`}${parent ? `, '${P(parent)}'` : ""})`);
        mk(95, 1, evening); mk(96, 6, morning); mk(97, 7, "Not/AZone"); mk(98, 7, null); mk(99, 6, evening, 95);
        const flag = (n) => q(`select tryal_hour||','||coalesce(tryal_hour_date::text,'-') from public.posts where id='${P(n)}'`);
        ok("a post made at 8 PM in the poster's zone is a Tryal Hour post, dated that local night", flag(95).startsWith("true,") && flag(95) !== "true,-");
        eq("other hours, an unknown zone and no zone are not (and nothing fails)", [flag(96), flag(97), flag(98)], ["false,-", "false,-", "false,-"]);
        eq("a reaction is never a Tryal Hour post", flag(99), "false,-");
        Q(`update public.posts set tryal_hour = true where id='${P(96)}'`);
        eq("an update can't turn a post into one", flag(96), "false,-");
        eq("live count: creators who posted in Tryal Hour in the last hour (a count, no names)", as(U(6), `select public.tryal_hour_live()`).out, "1");
        Q(`insert into public.likes (user_id, post_id) values ('${U(6)}','${P(95)}'), ('${U(1)}','${P(95)}')`);
        Q(`insert into public.post_view_stats (post_id, viewer_id, watch_ms, duration_ms) values ('${P(95)}','${U(6)}',5000,8000), ('${P(95)}','${U(7)}',3000,8000)`);
        eq("my summary: 1 post, 2 views, 1 like (my own never counts), 1 reaction, 0 survived", as(U(1), `select posts||','||views||','||likes||','||reactions||','||survived from public.my_tryal_hour_summary()`).out, "1,2,1,1,0");
        eq("someone else gets no summary of my posts", as(U(6), `select count(*) from public.my_tryal_hour_summary()`).out, "0");
        ok("apps can't call the time-zone helper directly", !as(U(1), `select * from public.tryal_hour_local('UTC')`).ok);
      }

      ok("the new internals are not callable by apps", ["trial_is_supporter(gen_random_uuid(), gen_random_uuid())", "trial_supporter_creators(gen_random_uuid())", "trial_is_fan(gen_random_uuid(), gen_random_uuid())", "chat_check_stranger(gen_random_uuid(), gen_random_uuid())"].every((f) => !as(U(6), `select public.${f}`).ok));
      }
    }
  } finally {
    run(join(BIN, "pg_ctl"), ["-D", data, "-m", "immediate", "stop"], { asPostgres: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
