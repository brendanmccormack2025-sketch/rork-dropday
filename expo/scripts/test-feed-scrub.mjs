// Feed: every post starts from the beginning when it comes on screen, and a thin bar at the bottom can be dragged to
// rewind or skip. Run: node --experimental-strip-types --no-warnings scripts/test-feed-scrub.mjs
import { readFileSync } from "node:fs";
import { canScrub, clock, editedToSource, feedPieces, sourceToEdited, totalMs } from "../lib/feedScrub.ts";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};
const ok = (name, c) => eq(name, !!c, true);

// a plain file
const one = feedPieces(null, 12000);
eq("no trims: the whole file is one piece", one, [{ trimStartMs: 0, trimEndMs: 12000 }]);
eq("4 s in", editedToSource(4000, one), { seg: 0, srcMs: 4000 });
eq("past the end is clamped to the last frame", editedToSource(99999, one), { seg: 0, srcMs: 11999 });
eq("before the start is 0", editedToSource(-5, one), { seg: 0, srcMs: 0 });

// the AI edit from the log: one file, three kept pieces
const ai = feedPieces(
  [{ trimStartMs: 510, trimEndMs: 8390 }, { trimStartMs: 9350, trimEndMs: 10650 }, { trimStartMs: 14690, trimEndMs: 15890 }],
  17335,
  3,
);
eq("edited length = the kept pieces only", totalMs(ai), 7880 + 1300 + 1200);
eq("start of the post = the first kept frame", editedToSource(0, ai), { seg: 0, srcMs: 510 });
eq("just into the second piece", editedToSource(7880, ai), { seg: 1, srcMs: 9350 });
eq("inside the third piece", editedToSource(7880 + 1300 + 500, ai), { seg: 2, srcMs: 15190 });
eq("and back again", sourceToEdited(2, 15190, ai), 7880 + 1300 + 500);
eq("a trim end of 0 means the end of the file", feedPieces([{ trimStartMs: 1000, trimEndMs: 0 }], 5000), [{ trimStartMs: 1000, trimEndMs: 5000 }]);
for (const t of [0, 1234, 7879, 7880, 9000, 10379]) {
  const s = editedToSource(t, ai);
  eq(`round trip at ${t} ms`, sourceToEdited(s.seg, s.srcMs, ai), t);
}

ok("one file (or pieces of one file) can be scrubbed", canScrub(["a"]) && canScrub(["a", "a", "a"]));
ok("pieces of different files cannot (the bar is not shown)", !canScrub(["a", "b"]) && !canScrub([]));
eq("time label", [clock(0), clock(4200), clock(65000)], ["0:00", "0:04", "1:05"]);

// wiring in the feed
const item = readFileSync(new URL("../components/FeedItem.tsx", import.meta.url), "utf8");
ok("a post that comes back on screen starts from the beginning", /restart: the post starts from the beginning/.test(item) && /jumpTo\(0\)/.test(item));
ok("nothing plays while the bar is held", /!scrubbing &&/.test(item));
ok("the bar is only drawn for posts that can be scrubbed", /scrubbable && \(\s*<FeedScrubBar/.test(item));
ok("a jump stops a seam in progress and parks the other player", /stopSeamTimer\(\);[\s\S]{0,400}idle\.pause\(\)/.test(item));
const bar = readFileSync(new URL("../components/FeedScrubBar.tsx", import.meta.url), "utf8");
ok("the bar grows while held and shows the time", /HELD_HEIGHT/.test(bar) && /clock\(/.test(bar));
ok("the bar keeps the touch (the feed does not scroll while dragging it)", /onPanResponderTerminationRequest: \(\) => false/.test(bar));

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
