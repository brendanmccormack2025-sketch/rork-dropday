// Run-through: the AI editor's 0-100%.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const src = readFileSync(new URL("../lib/aiEditProgress.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { aiEditPercent, aiEditLabel } = await import("data:text/javascript," + encodeURIComponent(js));
const min = 60000;
assert.equal(aiEditPercent("pauses", 0, min), 0, "starts at 0");
assert.ok(aiEditPercent("pauses", 1000, min) > 0, "moves within a second");
assert.ok(aiEditPercent("pauses", 10 * 60000, min) < 30, "the pauses phase never takes the next phase's share");
assert.ok(aiEditPercent("words", 0, min) >= 30 && aiEditPercent("words", 1e9, min) < 90, "words: 30..89");
assert.ok(aiEditPercent("plan", 1e9, min) < 100, "never 100 before it is done");
assert.equal(aiEditPercent("done", 0, min), 100);
let prev = -1; for (let t = 0; t < 60000; t += 500) { const p = aiEditPercent("words", t, min); assert.ok(p >= prev, "only forward"); prev = p; }
assert.equal(aiEditLabel("words"), "Listening to your words");
const edit = readFileSync(new URL("../app/edit.tsx", import.meta.url), "utf8");
assert.match(edit, /accessibilityRole="progressbar"/, "a real progress bar is shown");
assert.match(edit, /setAiPercent\(\(prev\) => Math\.max\(prev, p\)\)/, "the shown percentage never goes back");
console.log("ai-edit-progress: all checks passed");
