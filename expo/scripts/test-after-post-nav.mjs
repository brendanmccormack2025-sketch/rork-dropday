/** After posting: close the camera/editor modals first, then go to the feed / reaction tree (lib/afterPostNav.ts). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AFTER_DISMISS_MS, leaveAfterPost } from "../lib/afterPostNav.ts";
const here = dirname(fileURLToPath(import.meta.url));
let failed = 0;
const eq = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : `\n      expected ${JSON.stringify(e)}\n      actual   ${JSON.stringify(a)}`}`); if (!ok) failed++; };
const fake = (canDismiss) => { const log = []; const q = []; return { log, q, router: { canDismiss: () => canDismiss, dismissAll: () => log.push("dismissAll"), navigate: (h) => log.push(`navigate ${h}`), replace: (h) => log.push(`replace ${h}`) }, later: (fn, ms) => q.push({ fn, ms }) }; };
{
  const f = fake(true);
  eq("modals open: close them", leaveAfterPost(f.router, "/(tabs)", f.later), "dismissed");
  eq("nothing else happens in the same moment", f.log, ["dismissAll"]);
  eq("the feed comes after the modals are gone", f.q.map((x) => x.ms), [AFTER_DISMISS_MS]);
  f.q[0].fn();
  eq("then the feed tab, by navigate (never replace)", f.log, ["dismissAll", "navigate /(tabs)"]);
}
{
  const f = fake(true);
  leaveAfterPost(f.router, "/post/abc/reaction-tree", f.later); f.q[0].fn();
  eq("a reaction goes back to its reaction tree", f.log, ["dismissAll", "navigate /post/abc/reaction-tree"]);
}
{
  const f = fake(false);
  eq("no modals to close: replace at once", [leaveAfterPost(f.router, "/(tabs)", f.later), f.log, f.q.length], ["replaced", ["replace /(tabs)"], 0]);
}
const edit = readFileSync(join(here, "../app/edit.tsx"), "utf8");
eq("the editor uses it after posting", /leaveAfterPost\(router as unknown as NavLike, reactionTreeId/.test(edit), true);
eq("no dismissAll + replace in the same moment after posting", /router\.dismissAll\(\);[\s\S]{0,200}router\.replace\("\/\(tabs\)"\);\s*\}\s*\}\s*catch \(navErr\)/.test(edit), false);
const feed = readFileSync(join(here, "../components/FeedItem.tsx"), "utf8");
eq("the upload overlay says what is happening", [/Uploading your video…/.test(feed), /Posting your post/.test(feed)], [true, false]);
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
