/** Upload progress is throttled so the feed is not re-rendered on every network tick (lib/uploadProgress.ts). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { shouldShowProgress, PROGRESS_MIN_MS } from "../lib/uploadProgress.ts";
const here = dirname(fileURLToPath(import.meta.url));
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
ok("the first value shows", shouldShowProgress(null, 0, 0));
ok("the same whole percent does not re-render", !shouldShowProgress({ pct: 12, at: 0 }, 12.4, 1000));
ok("a new percent too soon waits", !shouldShowProgress({ pct: 12, at: 1000 }, 13, 1000 + PROGRESS_MIN_MS - 1));
ok("a new percent after the pause shows", shouldShowProgress({ pct: 12, at: 1000 }, 13, 1000 + PROGRESS_MIN_MS));
ok("100 % always shows, once", shouldShowProgress({ pct: 97, at: 1000 }, 100, 1001) && !shouldShowProgress({ pct: 100, at: 1000 }, 100, 5000));
ok("a retry starting over shows", shouldShowProgress({ pct: 80, at: 1000 }, 0, 1001));
ok("at most about 3 updates a second", PROGRESS_MIN_MS >= 300);
const prov = readFileSync(join(here, "../providers/PostsProvider.tsx"), "utf8");
ok("the provider drops progress updates that would not show", /if \(!shouldShowProgress\(shown, progress, now\)\) return;/.test(prov));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
