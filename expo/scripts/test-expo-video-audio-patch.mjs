/** The expo-video patch that keeps the camera's record session (scripts/patch-expo-video-audio.js). */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { patch, MARK } = require("./patch-expo-video-audio.js");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
const sample = `  private func setAudioSession() {
    let audioSession = AVAudioSession.sharedInstance()
    let isOutputtingAudio = videoPlayers.allObjects.contains { player in
      player.isPlaying && !player.isMuted
    }
    let anyPlayerShowsNotification = videoPlayers.allObjects.contains { player in
      player.showNowPlayingNotification
    }

    let shouldMixOverride = audioMixingMode == .mixWithOthers
`;
const once = patch(sample);
ok("patches the session setter", once.status === "patched" && once.src.includes("if audioSession.category == .playAndRecord && !isOutputtingAudio {"));
ok("the guard sits after isOutputtingAudio is known and before the category is changed", once.src.indexOf(MARK) > once.src.indexOf("let isOutputtingAudio") && once.src.indexOf(MARK) < once.src.indexOf("shouldMixOverride"));
const twice = patch(once.src);
ok("running it again changes nothing", twice.status === "already" && twice.src === once.src);
ok("an expo-video that changed shape is reported, not silently skipped", patch("nothing here").status === "anchor-missing");
const pkg = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
ok("runs on install and on EAS builds", /patch-expo-video-audio\.js/.test(pkg.scripts.postinstall) && /patch-expo-video-audio\.js/.test(pkg.scripts["eas-build-post-install"]));
const cam = readFileSync(join(here, "../app/camera.tsx"), "utf8");
ok("the camera switches to record mode when it comes into view, waits for the screen behind it to go quiet, and never changes it while recording", /useFocusEffect\(\s*useCallback\(\(\) => \{\s*let cancelled = false;\s*enterRecordingMode\(\);/.test(cam) && /if \(!isRecordingRef\.current\) await ensureRecordingAudio\(\);/.test(cam) && /restorePlaybackMode\(\);/.test(cam) && !/ensureRecordingAudio/.test(readFileSync(join(here, "../hooks/useCameraRecorder.ts"), "utf8")));
ok("the camera waits 250 ms after it comes into view (the feed pausing could freeze a running preview)", /CAMERA_AUDIO_SETTLE_MS = 250;/.test(readFileSync(join(here, "../lib/audioSession.ts"), "utf8")) && /setAudioReady\(true\)/.test(cam));
ok("the camera's microphone is off while something is on top of it or the audio is settling; the camera itself is never switched off (black preview)", /mute=\{!isFocused \|\| !audioReady\}/.test(cam) && !/active=\{/.test(cam) && /const isFocused = useIsFocused\(\)/.test(cam));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
