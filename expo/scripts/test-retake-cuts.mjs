#!/usr/bin/env node
/**
 * Tests the retake cuts (lib/autoEdit/retakeCuts.ts): a line said again keeps only its last take.
 *
 *   node --experimental-strip-types --no-warnings scripts/test-retake-cuts.mjs
 */
import { planRetakeCuts, sharedWords } from "../lib/autoEdit/retakeCuts.ts";
import { CUT_TYPES, DECISION_TYPES, keepRangesOf, newEditState } from "../lib/autoEdit/decisions.ts";
import { cutsRows } from "../lib/autoEdit/editPanel.ts";

let failed = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got ${JSON.stringify(actual)}\n      want ${JSON.stringify(expected)}`}`);
}

// A real clip: the "I want Tryal to make..." line three times, the "strangers" line twice.
const raw = [
  ["Maybe", 780, 980], ["you", 1040, 1120], ["don't", 1220, 1420], ["need", 1460, 1620], ["more", 1660, 1820], ["confidence.", 1880, 2480],
  ["Maybe", 2800, 2980], ["you", 3020, 3100], ["just", 3160, 3300], ["need", 3360, 3460], ["a", 3520, 3580], ["safer", 3660, 3960], ["place", 4019, 4280], ["to", 4340, 4440], ["start.", 4560, 4980],
  ["People", 8680, 8920], ["always", 8980, 9200], ["say,", 9280, 9480], ["\"Just", 9620, 9860], ["post", 9920, 10180], ["the", 10240, 10320], ["video.", 10360, 10740],
  ["I", 18460, 18500], ["want", 18560, 18720], ["Trial", 18780, 19080], ["to", 19120, 19180], ["make", 19240, 19380], ["that", 19440, 19600], ["first", 19680, 19880], ["step", 19920, 20220], ["easier.", 20320, 20760],
  ["You", 21240, 21320], ["can", 21360, 21500], ["put", 21540, 21660], ["out", 21700, 21820], ["your", 21860, 21940], ["content", 22020, 22500], ["in", 22540, 22640], ["front", 22700, 22820], ["of", 22860, 22940], ["strangers,", 23020, 23500],
  ["somewhere...", 28620, 29040],
  ["I", 34340, 34400], ["want", 34440, 34580], ["Trial", 34680, 34980], ["to", 35020, 35080], ["make", 35120, 35280], ["that", 35320, 35400], ["experience", 35440, 36000], ["feel", 36080, 36240], ["more...", 36300, 36540],
  ["I", 40580, 40620], ["want", 40660, 40780], ["Trial", 40860, 41080], ["to", 41120, 41180], ["make", 41240, 41380], ["that", 41420, 41580], ["first", 41660, 41860], ["step", 41920, 42140], ["feel", 42220, 42400], ["more", 42440, 42640], ["easy.", 42740, 43100],
  ["You", 43680, 43740], ["can", 43760, 43940], ["put", 44000, 44120], ["your", 44160, 44260], ["content", 44340, 44720], ["in", 44740, 44820], ["front", 44860, 44960], ["of", 45000, 45060], ["strangers,", 45140, 45680], ["personal.", 50720, 51220],
];
const words = raw.map(([text, startMs, endMs]) => ({ text, startMs, endMs }));
const cuts = planRetakeCuts(words);
eq("two cuts: the first and second takes of the line", cuts.map((d) => [d.sourceStartMs, d.sourceEndMs]), [[18340, 34280], [34220, 40520]]);
eq("every cut is a retakeCut, applied, from the AI", cuts.map((d) => [d.type, d.state, d.origin]), [["retakeCut", "applied", "ai"], ["retakeCut", "applied", "ai"]]);
const kept = keepRangesOf(newEditState("file:///a.mov", cuts), 53439);
const keptWords = words.filter((w) => kept.some((k) => w.startMs >= k.startMs && w.endMs <= k.endMs)).map((w) => w.text).join(" ");
eq("the last take of each line stays", keptWords.includes("I want Trial to make that first step feel more easy. You can put your content in front of strangers,"), true);
eq("the earlier takes are gone", ["easier.", "experience", "out"].some((t) => keptWords.split(" ").includes(t)), false);
eq("two sentences sharing only their opening are not retakes", keptWords.startsWith("Maybe you don't need more confidence. Maybe you just need"), true);

// One skipped word still matches; a short shared opening does not.
const k = (s) => s.split(" ");
eq("one extra word in the earlier take is allowed", sharedWords(k("you can put out your content x you can put your content"), 0, 7), 5);
eq("two shared words are not enough", sharedWords(k("maybe you don't need maybe you just need"), 0, 4), 2);

// No pause before the repeat: a refrain said in one breath is not a retake.
const refrain = [["I", 0, 100], ["will", 120, 300], ["not", 320, 500], ["give", 520, 700], ["up,", 720, 900], ["I", 950, 1050], ["will", 1070, 1250], ["not", 1270, 1450], ["give", 1470, 1650], ["up.", 1670, 1900]]
  .map(([text, startMs, endMs]) => ({ text, startMs, endMs }));
eq("a refrain with no pause is kept", planRetakeCuts(refrain).length, 0);

// Your recording: "I just downloaded trial" three times, the recognizer stretching each word over the pause after it.
const stretched = [
  ["I", 300, 420], ["just", 420, 700], ["downloaded", 700, 1250], ["trial", 1250, 2300],
  ["I", 2300, 2420], ["just", 2420, 2700], ["downloaded", 2700, 3250], ["trial", 3250, 4400],
  ["I", 4400, 4520], ["just", 4520, 4800], ["downloaded", 4800, 5350], ["trial", 5350, 5900], ["and", 5950, 6100], ["it's", 6150, 6300], ["great.", 6350, 6800],
].map(([text, startMs, endMs]) => ({ text, startMs, endMs }));
eq("stretched word times alone hide the pause", planRetakeCuts(stretched).length, 0);
const audioPauses = [{ startMs: 1700, endMs: 2280 }, { startMs: 3700, endMs: 4380 }];
eq("the audio's pauses find both earlier takes", planRetakeCuts(stretched, audioPauses).map((d) => [d.sourceStartMs, d.sourceEndMs]), [[180, 2240], [2300, 4340]]);
eq("a short breath in the audio is not a pause", planRetakeCuts(stretched, [{ startMs: 2100, endMs: 2280 }]).length, 0);
eq("a refrain stays even with audio data that shows no pause", planRetakeCuts(refrain, [{ startMs: 900, endMs: 950 }]).length, 0);

// The model knows the new kind of cut, and the Cuts sheet shows a switch for it.
eq("retakeCut is a decision type and a cut type", [DECISION_TYPES.includes("retakeCut"), CUT_TYPES.includes("retakeCut")], [true, true]);
eq("Cuts sheet row", cutsRows(newEditState("file:///a.mov", cuts), { owner: false }).find((r) => r.id === "retakes"), { id: "retakes", label: "Repeated takes", types: ["retakeCut"], count: 2, enabled: true });

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
