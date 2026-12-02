// Run-through: the Cuts playhead jump detector, and the hidden player parked on every edit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const src = readFileSync(new URL("../lib/playheadJump.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { isUnexpectedJump } = await import("data:text/javascript," + encodeURIComponent(js));
const base = { playing: true, sinceOkMs: 5000, totalMs: 10000 };
assert.equal(isUnexpectedJump({ ...base, prevMs: 6000, nextMs: 200 }), true, "a jump back to the start while playing");
assert.equal(isUnexpectedJump({ ...base, prevMs: 6000, nextMs: 6100 }), false, "normal progress");
assert.equal(isUnexpectedJump({ ...base, prevMs: 6000, nextMs: 5800 }), false, "small wobble");
assert.equal(isUnexpectedJump({ ...base, prevMs: 6000, nextMs: 200, sinceOkMs: 100 }), false, "right after a seek or edit");
assert.equal(isUnexpectedJump({ ...base, prevMs: 6000, nextMs: 200, playing: false }), false, "paused");
assert.equal(isUnexpectedJump({ ...base, prevMs: 9900, nextMs: 0 }), false, "looping at the end");

const edit = readFileSync(new URL("../app/edit.tsx", import.meta.url), "utf8");
assert.match(edit, /const clip = next\[seg\.index\]!;\n    parkStandbyPlayer\(\);/, "an edit parks the hidden player");
assert.match(edit, /recordMetric\("playheadJump"/, "jumps are reported");
console.log("playhead-jump: all checks passed");
assert.match(edit, /const frame = \(\) => \{\n      const segs = currentSegs\(\);/, "the two-player loop reads the piece table of the live clips");
assert.match(edit, /virtualSegsRef\.current = segs;\n    activeIndexRef\.current = seg\.index;/, "an edit switches the piece table in the same instant");
console.log("playhead-jump: live piece table checks passed");
assert.match(edit, /if \(!isPlaying \|\| previewMode \|\| \(step !== "cuts" && step !== "edit"\)\) return;/, "the watchdog never restarts a live player while the rendered file plays");
assert.match(edit, /activeSlotRef\.current === 0 && !previewModeRef\.current\) onVideoStatus/, "a live player never moves the cursor during the rendered preview");
assert.match(edit, /if \(playerA\.playing\) playerA\.pause\(\);\n        if \(playerB\.playing\) playerB\.pause\(\);/, "only one video plays in the rendered preview");
console.log("playhead-jump: one-video checks passed");
