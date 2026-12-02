/** Feed watchdog (components/FeedItem.tsx + lib/feedStall.ts). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { feedStallAction } from "../lib/feedStall.ts";
const here = dirname(fileURLToPath(import.meta.url));
const f = readFileSync(join(here, "../components/FeedItem.tsx"), "utf8");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
ok("ready but not playing: start it", feedStallAction("readyToPlay", false) === "play");
ok("waiting for data: only logged (network)", feedStallAction("loading", false) === "wait" && feedStallAction("readyToPlay", true) === "wait");
ok("logged with the player state and whether an upload is running, at most 2 per post", /recordMetric\("feedStall", \{[\s\S]*uploading: uploadingNowRef\.current,[\s\S]*\}\)/.test(f) && /feedStallsRef\.current >= 2/.test(f));
ok("only the post on screen, never one's own uploading post", /if \(!isPlayableVideo \|\| !active \|\| isPaused \|\| post\._optimistic\) return;/.test(f));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
