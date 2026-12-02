/** Trim handles and the frame between them are the signature red (components/TimelineEditor.tsx). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const t = readFileSync(join(here, "../components/TimelineEditor.tsx"), "utf8");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
ok("handles are red bars", /trimHandleBar: \{[^}]*backgroundColor: theme\.accent/.test(t));
ok("a red frame joins the handles along the kept part", /trimFrame: \{[^}]*borderColor: theme\.accent/.test(t) && /styles\.trimFrame,\s*\{\s*left: trimLeftScreen \+ TRIM_HANDLE_W \/ 2,/.test(t));
ok("the frame never takes touches (dragging the handles still works)", /pointerEvents="none"\s*style=\{\[\s*styles\.trimFrame/.test(t));
ok("thicker while dragging", /isTrimming !== null && styles\.trimFrameActive/.test(t));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
