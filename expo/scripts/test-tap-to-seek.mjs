// Run-through: a tap on a clip puts the cursor exactly there and stops; the edit choice screen is clean and tappable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const src = readFileSync(new URL("../lib/tapToSeek.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { tapMsInClip } = await import("data:text/javascript," + encodeURIComponent(js));
assert.equal(tapMsInClip(2000, 4000, 200, 100), 4000, "the middle of a clip");
assert.equal(tapMsInClip(2000, 4000, 200, 0), 2000, "its first frame");
assert.equal(tapMsInClip(2000, 4000, 200, 250), 5999, "never past the clip (stays on it)");
assert.equal(tapMsInClip(2000, 4000, 200, -5), 2000, "never before it");
assert.equal(tapMsInClip(0, 300, 60, 30), 150, "a short clip drawn wider maps proportionally");

const edit = readFileSync(new URL("../app/edit.tsx", import.meta.url), "utf8");
assert.match(edit, /if \(atMs !== undefined\) \{[\s\S]{0,200}setIsPlaying\(false\);[\s\S]{0,400}handleSeekAny\(atMs\);/, "tap: stop and put the cursor there");
const tl = readFileSync(new URL("../components/TimelineEditor.tsx", import.meta.url), "utf8");
assert.equal((tl.match(/tapMsInClip\(/g) ?? []).length, 3, "every tap path (clip, timeline, seam handle) passes the exact moment");

const choice = readFileSync(new URL("../app/edit-choice.tsx", import.meta.url), "utf8");
assert.match(choice, /paddingTop: insets\.top \+ 8/, "the back button sits below the status bar");
assert.ok(!/titleAccent/.test(choice), "no red question mark in the title");
assert.ok(/ICONS\[o\.mode\]/.test(choice), "the option symbols and red outlines stay");
console.log("tap-to-seek: all checks passed");
// pinch to zoom on the simple timeline
const zsrc = readFileSync(new URL("../lib/timelineZoom.ts", import.meta.url), "utf8");
const zjs = ts.transpileModule(zsrc, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { clampZoom } = await import("data:text/javascript," + encodeURIComponent(zjs));
assert.deepEqual([clampZoom(0.5), clampZoom(3), clampZoom(20), clampZoom(NaN)], [1, 3, 8, 1]);
assert.match(tl, /<GestureDetector gesture=\{pinch\}>/, "the timeline can be pinched");
assert.match(tl, /return Math\.max\(end - start, \(MIN_CLIP_PX \/ PX_PER_SEC\) \* 1000\);/, "clip lengths never depend on the zoom");
console.log("tap-to-seek: zoom checks passed");
// drag the timeline under a fixed centre playhead (CapCut / TikTok)
assert.match(tl, /EDGE_PAD = Math\.max\(20, Math\.round\(e\.nativeEvent\.layout\.width \/ 2\)\)/, "half-width padding: every frame can sit under the centre");
assert.match(tl, /const playheadScreen = stripW > 0 \? stripW \/ 2/, "the playhead is fixed in the centre");
assert.match(tl, /onScrollBeginDrag=\{handleUserScrollBegin\}/, "dragging the strip is scrubbing");
assert.match(tl, /onSeekRef\.current\(Math\.max\(0, pxToMs\(x\)\)\)/, "the video follows the finger");
assert.match(edit, /onScrubStart=\{\(\) => \{[\s\S]{0,600}setIsPlaying\(false\);[\s\S]{0,200}isIsolatedRef\.current = false;/, "dragging the strip stops playback; the selected part stops holding the cursor");
assert.match(tl, /if \(Date\.now\(\) < settleUntilRef\.current\) return;/, "a late position never pulls the strip back after a drag");
assert.match(tl, /const ms = b\.ms \+ Math\.min\(300, Date\.now\(\) - b\.at\)/, "while playing the strip glides");
console.log("tap-to-seek: drag-the-timeline checks passed");
// the pinch's refs exist before the gesture is built; only the selected part moves
assert.ok(tl.indexOf("const zoomRef = useRef(1);") < tl.indexOf("const pinch = useMemo("), "zoomRef is declared before the pinch gesture (it crashed)");
assert.match(tl, /if \(layout\.clip\.id !== selectedClipId\) return;\n\s*triggerHaptic/, "only a selected clip can be long-press dragged");
assert.match(tl, /seams && !dragState && selectedClipId &&/, "edge handles only on the selected part");
console.log("tap-to-seek: selection-only checks passed");
// an edge drag on an AI edit: the red edge follows the finger, the cursor stays at the new edge, the part stays selected
assert.match(tl, /selectedLayout\.leftPx \+ leftTrimDragPx \+ seamEdgeShiftPx\("left"\)/, "the red left edge follows a seam drag");
assert.match(tl, /selectedLayout\.widthPx \+ seamEdgeShiftPx\("right"\)/, "the red right edge follows a seam drag");
assert.match(edit, /const successor = before \? selectionSuccessor/, "the dragged part stays selected");
assert.match(edit, /sourceToEdited\(buildSegments\(clipsRef\.current\), edge\.side === "left" \? landed/, "the cursor lands on the dragged edge");
console.log("tap-to-seek: edge-drag checks passed");
