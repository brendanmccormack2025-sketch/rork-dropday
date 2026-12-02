/** Editor playback: plain playback audio on open, and a watchdog that logs + unsticks a frozen player. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STUCK_MS, WATCH_EVERY_MS, playbackWatchTicks } from "../lib/playbackWatch.ts";
const here = dirname(fileURLToPath(import.meta.url));
const edit = readFileSync(join(here, "../app/edit.tsx"), "utf8");
const audio = readFileSync(join(here, "../lib/audioSession.ts"), "utf8");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
ok("stuck = about 2 s without movement (3 samples)", playbackWatchTicks(STUCK_MS, WATCH_EVERY_MS) === 3);
ok("never fewer than 2 samples", playbackWatchTicks(100, 700) === 2);
ok("the editor puts the phone in plain playback on open and when the video is ready", /useEffect\(\(\) => \{\s*void ensurePlaybackAudio\(\);\s*\}, \[\]\);/.test(edit) && /if \(videoReady\) void ensurePlaybackAudio\(\);/.test(edit));
ok("ensurePlaybackAudio always applies (not skipped by the module's own flag)", /export async function ensurePlaybackAudio[\s\S]*?recordingMode = false;\s*try \{\s*await setAudioModeAsync\(\{ allowsRecording: false/.test(audio));
ok("a stuck player is logged with both players' state, then unstuck", /kind: "playbackStuck"/.test(edit) && /a: snap\(playerA\),\s*b: snap\(playerB\)/.test(edit) && /await ensurePlaybackAudio\(\);\s*try \{\s*active\.play\(\);/.test(edit));
ok("the result of the try is logged; at most 3 tries per editor", /kind: "playbackRecovered"/.test(edit) && /stuckTriesRef\.current >= 3/.test(edit));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
