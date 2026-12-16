// TRYAL HOUR: 8-9 PM in each person's own time. Run: node --experimental-strip-types --no-warnings scripts/test-tryal-hour.mjs
import { readFileSync } from "node:fs";
import {
  formatDuration, nightKey, summaryDue, summaryHeadline, summaryLines, tryalHourLabel, tryalHourState,
  TRYAL_HOUR_NOTIFICATION, TRYAL_HOUR_POSTED_BANNER,
} from "../lib/tryalHour.ts";
import { routeFromPushData } from "../lib/pushCore.ts";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};
const ok = (name, c) => eq(name, !!c, true);
const at = (h, m) => new Date(2026, 11, 13, h, m, 0);
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// the window
eq("8:00 PM: live, 60 minutes left", tryalHourState(at(20, 0)), { live: true, minutesLeft: 60 });
eq("8:59 PM: live, 1 minute left", tryalHourState(at(20, 59)), { live: true, minutesLeft: 1 });
eq("9:00 PM: over, 23 hours until tomorrow's", tryalHourState(at(21, 0)), { live: false, minutesUntil: 23 * 60 });
eq("4:48 PM: 3h 12m until it starts", tryalHourState(at(16, 48)), { live: false, minutesUntil: 192 });
eq("countdown text", [formatDuration(192), formatDuration(45), formatDuration(120)], ["3h 12m", "45m", "2h"]);
eq("pill while live, with the real count", tryalHourLabel({ live: true, minutesLeft: 42 }, 7), "TRYAL HOUR · LIVE · 42m left · 7 creators posting");
eq("no count yet: no number shown", tryalHourLabel({ live: true, minutesLeft: 42 }, null), "TRYAL HOUR · LIVE · 42m left");
eq("one creator", tryalHourLabel({ live: true, minutesLeft: 5 }, 1), "TRYAL HOUR · LIVE · 5m left · 1 creator posting");
eq("pill the rest of the day", tryalHourLabel({ live: false, minutesUntil: 192 }, 9), "Tryal Hour in 3h 12m");

// the summary
eq("summary shows any time except during Tryal Hour (after 9 PM, or the next day for last night)", [summaryDue(at(19, 59)), summaryDue(at(20, 30)), summaryDue(at(21, 0)), summaryDue(at(9, 0))], [true, false, true, true]);
eq("night key", nightKey(at(21, 5)), "2026-12-13");
const s = { night: "2026-12-13", posts: 1, views: 23, likes: 4, reactions: 1, survived: 0 };
eq("summary lines: real numbers only", summaryLines(s), ["23 people watched", "4 likes", "1 video reaction"]);
eq("a survived post is added", summaryLines({ ...s, survived: 1 }).at(-1), "1 post survived");
eq("headline fits the numbers", [summaryHeadline(s), summaryHeadline({ ...s, likes: 0, reactions: 0 }), summaryHeadline({ ...s, views: 0, likes: 0, reactions: 0 })], [
  "Strangers reacted to your work.",
  "Strangers watched. Try a stronger first second tomorrow.",
  "It's still being shown to strangers. Keep going.",
]);
ok("no user-facing text says Trial", ![TRYAL_HOUR_NOTIFICATION.title, TRYAL_HOUR_NOTIFICATION.body, TRYAL_HOUR_POSTED_BANNER].some((t) => /\bTrial\b/.test(t)));

// notifications
const notify = read("../lib/tryalHourNotify.ts");
ok("the 8 PM reminder repeats daily on the phone's own clock, with a fixed id (no duplicates)", /SchedulableTriggerInputTypes\.DAILY, hour: TRYAL_HOUR_START, minute: 0/.test(notify) && /identifier: DAILY_ID/.test(notify) && /cancelScheduledNotificationAsync\(DAILY_ID\)/.test(notify));
ok("off = nothing scheduled; no permission = nothing scheduled", /if \(!\(await getTryalHourNotify\(\)\)\) \{\s*await N\.cancelScheduledNotificationAsync\(RESULTS_ID\)/.test(notify) && /if \(!perm\.granted\) return;/.test(notify));
ok("a tapped Tryal Hour notification opens the feed", routeFromPushData({ route: "/" }) === "/");
ok("opens are counted", /tryalHourOpen/.test(read("../lib/push.ts")));
ok("the app schedules it on every start, after the push permission", /registerForPush\(id\)\.then\(\(\) => syncTryalHourNotification\(\)\)/.test(read("../app/_layout.tsx")));
ok("Settings → Notifications has the Tryal Hour switch", /row\("Tryal Hour", tryalHour/.test(read("../app/settings/notifications.tsx")));

// the feed
const feed = read("../app/(tabs)/index.tsx");
ok("the pill sits under the feed header", /<TryalHourPill \/>/.test(feed));
ok("no countdown: the pill shows only while Tryal Hour is on", /if \(!state\.live\) return null;/.test(read("../components/TryalHour.tsx")));
ok("posting during Tryal Hour nudges you to watch others and schedules tonight's results", /bannerTryalHour \? TRYAL_HOUR_POSTED_BANNER/.test(feed) && /if \(live\) void scheduleTryalHourResults\(\)/.test(feed));
ok("the summary card is on the feed", /<TryalHourSummaryCard userId=\{user\?\.id\} \/>/.test(feed));
const sql = read("../supabase/migration-tryal-hour.sql");
ok("the server, not the app, decides what a Tryal Hour post is", /create trigger tryal_hour_mark before insert on public\.posts/.test(sql) && /create trigger tryal_hour_lock before update/.test(sql));
ok("the feed engine and stranger-only rules are not touched", !/get_feed_engine|known_connections/.test(sql.replace(/^--.*$/gm, "")));

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
