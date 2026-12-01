/** perfWatch: time in the background is not counted as a stall (lib/perfWatch.ts). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "../lib/perfWatch.ts"), "utf8");
let failed = 0;
const eq = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : ` expected ${JSON.stringify(e)} got ${JSON.stringify(a)}`}`); if (!ok) failed++; };
// tickLag copied out of the module (it imports react-native, which node cannot load)
const body = src.match(/export function tickLag\(([^)]*)\)[^{]*\{([\s\S]*?)\n\}/);
const tickLag = new Function("now", "expected", "wasBackground", body[2].replace(/: number|: boolean/g, ""));
eq("on time: no lag", tickLag(1000, 1000, false), 0);
eq("late while open: lag", tickLag(51000, 1000, false), 50000);
eq("after the background: not a stall", tickLag(51000, 1000, true), null);
eq("a stall of 3 s or more is reported at once", /lagMs >= STALL_MS\) void recordMetric\("jsStall"/.test(src) && /STALL_MS = 3000/.test(src), true);
eq("background time is kept separately", /bgSec/.test(src), true);
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
