/** useVideoStatusFeed: one "loaded" report per source, even when iOS never leaves readyToPlay between two sources. */
import { attachStatusFeed } from "../hooks/useVideoStatusFeed.ts";
let failed = 0;
const eq = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : `\n      expected ${JSON.stringify(e)}\n      actual   ${JSON.stringify(a)}`}`); if (!ok) failed++; };
const fakePlayer = () => {
  const ls = {};
  return {
    status: "idle", duration: 0,
    addListener(ev, fn) { (ls[ev] ||= []).push(fn); return { remove() { ls[ev] = ls[ev].filter((f) => f !== fn); } }; },
    fire(ev, payload = {}) { (ls[ev] || []).forEach((f) => f(payload)); },
    count(ev) { return (ls[ev] || []).length; },
  };
};
{
  const p = fakePlayer(); const loads = [];
  const off = attachStatusFeed(p, () => ({ onLoad: (i) => loads.push(i.durationMillis) }));
  // first take
  p.fire("sourceChange"); p.status = "loading"; p.fire("statusChange", { status: "loading" });
  p.duration = 5.265; p.status = "readyToPlay"; p.fire("statusChange", { status: "readyToPlay" }); p.fire("sourceLoad");
  eq("first source: one load report", loads, [5265]);
  // the joined video replaces it and iOS goes straight from ready to ready (the logged bug)
  p.fire("sourceChange"); p.duration = 12.467; p.fire("sourceLoad");
  eq("joined video with NO loading status in between: reported anyway", loads, [5265, 12467]);
  // buffering on the same source does not report a new load
  p.status = "loading"; p.fire("statusChange", { status: "loading" }); p.status = "readyToPlay"; p.fire("statusChange", { status: "readyToPlay" });
  eq("buffering on the same source reports again, as it always did (a cut video waits for it)", loads, [5265, 12467, 12467]);
  // a new source that does go through loading: still exactly one report
  p.fire("sourceChange"); p.status = "loading"; p.fire("statusChange", { status: "loading" });
  p.duration = 3; p.status = "readyToPlay"; p.fire("statusChange", { status: "readyToPlay" }); p.fire("sourceLoad");
  eq("normal load: one report, not two (statusChange and sourceLoad)", loads, [5265, 12467, 12467, 3000]);
  // sourceLoad while still loading waits for the ready status
  p.fire("sourceChange"); p.status = "loading"; p.duration = 2; p.fire("sourceLoad");
  eq("loaded metadata but not ready yet: no report yet", loads.length, 4);
  p.status = "readyToPlay"; p.fire("statusChange", { status: "readyToPlay" });
  eq("...then reported when ready", loads, [5265, 12467, 12467, 3000, 2000]);
  off();
  eq("unsubscribes everything", ["statusChange", "sourceChange", "sourceLoad", "playingChange", "timeUpdate", "playToEnd"].map((e) => p.count(e)), [0, 0, 0, 0, 0, 0]);
}
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
