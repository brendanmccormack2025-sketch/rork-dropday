/**
 * Analytics (Settings -> Analytics): summary, filters and tips built from trial_results rows (lib/trialResults.ts),
 * the screen is wired from Settings, and it reads only trial_results. Database rules: scripts/test-tryal-friends-sql.mjs (8).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { filterResults, pct, summarize, tipFor, VERDICT_LABEL } from "../lib/trialResults.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), "utf8");
let failed = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`}`);
  if (!ok) failed++;
}
const row = (verdict, s, f, l = 0, r = 0, sh = 0) => ({ post_id: `${verdict}${s}${f}`, verdict, caption: null, thumbnail_url: null, posted_at: null, decided_at: "2026-11-29T00:00:00Z", strangers: s, watched: s, finished: f, liked: l, reacted: r, shared: sh });
const rows = [row("survived", 40, 25, 6), row("failed", 30, 3), row("failed", 20, 10), row("unjudged", 3, 1)];

eq("summary: counts, survival rate over judged posts only, strangers", summarize(rows), { total: 4, survived: 1, failed: 2, unjudged: 1, survivalRate: 33, strangers: 93 });
eq("no judged posts: no rate", summarize([row("unjudged", 2, 0)]).survivalRate, null);
eq("filters", [filterResults(rows, "all").length, filterResults(rows, "failed").length, filterResults(rows, "survived").length], [4, 2, 1]);
eq("pct", [pct(9, 42), pct(1, 0), pct(0, 5)], [21, null, 0]);
eq("tips: none for survived; early exits; watched but no reaction; close; too few views", [tipFor(rows[0]), tipFor(rows[1]), tipFor(rows[2]), tipFor(row("failed", 10, 5, 1)), tipFor(rows[3])],
  [null, "Most people left early. Try a stronger first 3 seconds.", "People watched but didn't react. Give them a reason to like or reply.", "Close. A sharper hook or a shorter cut could tip it over.", "Not enough strangers saw it to judge. Try posting when more people are on."]);
eq("labels say Tryal words, not Trial", Object.values(VERDICT_LABEL).some((v) => /\bTrial\b/.test(v)), false);
const screen = read("../app/settings/analytics.tsx"), settings = read("../app/settings.tsx");
eq("Settings opens Analytics", /router\.push\("\/settings\/analytics"/.test(settings) && /Analytics<\/UiText>/.test(settings), true);
eq("the screen reads trial_results and nothing writes it", [/from\("trial_results"\)/.test(screen), /\.(insert|update|delete|upsert)\(/.test(screen)], [true, false]);
eq("a failed post never shows a thumbnail", /item\.verdict !== "failed"/.test(screen), true);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
