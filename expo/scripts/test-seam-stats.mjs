/** Two-player playback over cuts: standby kept loaded for one-file timelines; scorecard per playback. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newSeamStats, recordSeam, seamSummary } from "../lib/seamStats.ts";
const here = dirname(fileURLToPath(import.meta.url));
const edit = readFileSync(join(here, "../app/edit.tsx"), "utf8");
let failed = 0;
const eq = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : `\n      expected ${JSON.stringify(e)}\n      actual   ${JSON.stringify(a)}`}`); if (!ok) failed++; };
const st = newSeamStats();
eq("nothing crossed: nothing to report", seamSummary(st), null);
recordSeam(st, { kind: "swap", heldMs: 0 });
recordSeam(st, { kind: "swap", heldMs: 40 });
recordSeam(st, { kind: "hop", reason: "no-standby", heldMs: 0 });
recordSeam(st, { kind: "swap", heldMs: 0 });
eq("3 clean handovers of 4 cuts, one jump and why, one wait", seamSummary(st), { cuts: 4, swaps: 3, hops: 1, clean: 75, byReason: { "no-standby": 1 }, holds: 1, maxHoldMs: 40 });
eq("the second player keeps the one file loaded even while a clip is selected", /const geUri = isVideo && geSameSource \? clips\[0\]!\.uri : null;/.test(edit), true);
eq("swaps and hops are counted, and the scorecard is sent when playback stops", [/recordSeam\(geStatsRef\.current, \{ kind: "swap"/.test(edit), /recordSeam\(geStatsRef\.current, \{ kind: "hop", reason: action\.reason/.test(edit), /if \(!isPlaying\) flushSeamStats\(\);/.test(edit), /recordMetric\("gaplessSummary"/.test(edit)], [true, true, true, true]);
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
