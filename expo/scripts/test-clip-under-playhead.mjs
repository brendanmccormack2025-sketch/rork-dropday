// Run-through of the simple Cuts toolbar's target: the clip the playhead is on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const src = readFileSync(new URL("../lib/clipUnderPlayhead.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { clipUnderPlayheadBy } = await import("data:text/javascript," + encodeURIComponent(js));
const d = (c) => c.d;
const clips = [{ id: "a", d: 1000 }, { id: "b", d: 2000 }, { id: "c", d: 500 }];

assert.equal(clipUnderPlayheadBy([], 0, d), null);
assert.equal(clipUnderPlayheadBy(clips, 0, d).clip.id, "a");
assert.equal(clipUnderPlayheadBy(clips, 999, d).clip.id, "a");
assert.deepEqual(clipUnderPlayheadBy(clips, 1000, d), { clip: clips[1], idx: 1, startMs: 1000 });
assert.equal(clipUnderPlayheadBy(clips, 3200, d).clip.id, "c");
assert.equal(clipUnderPlayheadBy(clips, 99999, d).clip.id, "c");

const edit = readFileSync(new URL("../app/edit.tsx", import.meta.url), "utf8");
assert.match(edit, /onPress=\{handleSplitNow\}/, "Split is always on the toolbar");
assert.match(edit, /accessibilityLabel="Delete"/, "Delete is on the toolbar");
assert.match(edit, /onPress=\{cutsUndoDecisions \? handleUndoDecisions : handleUndo\}/, "Undo is on the toolbar");
assert.doesNotMatch(edit, /onPress=\{handleTrim\}/, "no Trim mode button");
assert.doesNotMatch(edit, /Delete this part<\/UiText>/, "no separate Delete this part row");
console.log("clip-under-playhead: all checks passed");
