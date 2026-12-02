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
ok("the camera re-applies recording mode when ready and when it comes back into view", /if \(isCameraReady\) void ensureRecordingAudio\(\)/.test(cam) && /useFocusEffect\(\s*useCallback\(\(\) => \{\s*void ensureRecordingAudio\(\);/.test(cam));
ok("the camera's microphone is off while something is on top of it; the camera itself is never switched off (black preview)", /mute=\{!isFocused\}/.test(cam) && !/active=\{/.test(cam) && /const isFocused = useIsFocused\(\)/.test(cam));
ok("leaving the camera's view gives the phone back to playback; coming back re-enables recording", /void ensureRecordingAudio\(\);\s*return \(\) => restorePlaybackMode\(\);/.test(cam));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
