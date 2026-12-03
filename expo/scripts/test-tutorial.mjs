// Run-through: the "How Tryal works" tutorial.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { TUTORIAL_PAGES, tutorialKey } = await import("../lib/tutorial.ts");
assert.equal(TUTORIAL_PAGES.length, 6, "six cards");
assert.ok(TUTORIAL_PAGES.every((p) => p.title.length <= 32 && p.body.length <= 160), "short enough to read in a glance");
const all = TUTORIAL_PAGES.map((p) => p.title + " " + p.body).join(" ");
for (const w of ["strangers", "survives", "rounds", "Let strangers decide", "AI", "video reaction", "Analytics"]) assert.ok(all.includes(w), `covers: ${w}`);
assert.ok(!/\bTrial\b/.test(all), "says Tryal, never Trial");
assert.equal(tutorialKey("u1"), "tutorial_seen:u1");
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
assert.match(read("../app/onboarding-contacts.tsx"), /"\/tutorial"/, "after the contacts step");
assert.match(read("../app/onboarding-phone.tsx"), /"\/tutorial"/, "or after the phone step");
assert.match(read("../app/_layout.tsx"), /tutorialKey\(id\)/, "existing accounts see it once");
assert.match(read("../app/settings.tsx"), /How Tryal works/, "and it is in Settings");
assert.match(read("../app/tutorial.tsx"), /Skip/, "skippable");
console.log("tutorial: all checks passed");
