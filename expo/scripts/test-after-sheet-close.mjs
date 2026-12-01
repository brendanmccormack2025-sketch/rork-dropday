/**
 * The post sheet opens the camera / editor only after it has finished closing (lib/afterSheetClose.ts), so iOS never
 * gets a full-screen modal presented while the sheet is still dismissing (that froze the screen).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHEET_CLOSE_FALLBACK_MS, createAfterSheetClose } from "../lib/afterSheetClose.ts";

const here = dirname(fileURLToPath(import.meta.url));
let failed = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`}`);
  if (!ok) failed++;
}
const fakeTimers = () => {
  const timers = [];
  return { timers, schedule: (fn, ms) => { const t = { fn, ms, cancelled: false }; timers.push(t); return t; }, cancel: (t) => { t.cancelled = true; }, fire: () => timers.filter((t) => !t.cancelled).forEach((t) => t.fn()) };
};

{
  const ft = fakeTimers(); const a = createAfterSheetClose(ft.schedule, ft.cancel); const log = [];
  a.queue(() => log.push("push"), () => log.push("close"));
  eq("the sheet closes first; nothing opens yet", log, ["close"]);
  a.onDismiss();
  eq("it opens when the sheet has finished closing", log, ["close", "push"]);
  ft.fire();
  eq("...and only once (the fallback timer was cancelled)", log, ["close", "push"]);
}
{
  const ft = fakeTimers(); const a = createAfterSheetClose(ft.schedule, ft.cancel); const log = [];
  a.queue(() => log.push("push"), () => {});
  eq("fallback waits a short moment", ft.timers[0].ms, SHEET_CLOSE_FALLBACK_MS);
  ft.fire();
  eq("no onDismiss (Android): the fallback opens it", log, ["push"]);
  a.onDismiss();
  eq("a late onDismiss does not open it twice", log, ["push"]);
}
{
  const ft = fakeTimers(); const a = createAfterSheetClose(ft.schedule, ft.cancel); const log = [];
  eq("first tap queues", a.queue(() => log.push("a"), () => {}), true);
  eq("a second tap while waiting is ignored", a.queue(() => log.push("b"), () => {}), false);
  a.onDismiss();
  eq("only the first runs", log, ["a"]);
  eq("after it ran, a new tap works again", a.queue(() => log.push("c"), () => {}), true);
}
{
  const ft = fakeTimers(); const a = createAfterSheetClose(ft.schedule, ft.cancel);
  a.onDismiss();
  eq("closing the sheet with nothing queued does nothing", a.isWaiting(), false);
}
const sheet = readFileSync(join(here, "../components/PostChoiceSheet.tsx"), "utf8");
eq("the sheet never opens a screen right after onClose()", /onClose\(\);\s*\n\s*router\.push/.test(sheet), false);
eq("camera and editor both wait for the sheet", (sheet.match(/afterCloseRef\.current\.queue\(/g) || []).length, 2);
eq("the Modal reports its dismissal", /onDismiss=\{\(\) => afterCloseRef\.current\.onDismiss\(\)\}/.test(sheet), true);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
