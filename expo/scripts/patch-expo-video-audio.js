#!/usr/bin/env node
/**
 * Patches expo-video (iOS) so it never takes the microphone away from the camera.
 *
 * Problem: expo-video's VideoManager.setAudioSession() switches the shared AVAudioSession to .playback every time ANY
 * player changes (play, pause, mute, a new player), even a muted hidden feed player. When the camera is open with its
 * microphone (category .playAndRecord), that switch makes iOS interrupt the capture session: the preview freezes on
 * its last frame and recording fails. It showed up after posting, when the feed behind the camera swaps in the new
 * post and builds new players.
 *
 * Fix: while the session is .playAndRecord (the camera set it) and no video is audibly playing, leave it alone. When
 * the camera closes, the app puts the session back to playback itself (lib/audioSession.ts restorePlaybackMode), and
 * expo-video manages it as before.
 *
 * Native change: needs a new EAS build. Idempotent. Run by postinstall (local) and eas-build-post-install (EAS).
 */
const fs = require("fs");
const path = require("path");

const MARK = "PATCHED_TRYAL_KEEP_RECORDING_SESSION";
const file = path.join(__dirname, "..", "node_modules", "expo-video", "ios", "VideoManager.swift");

function patch(src) {
  if (src.includes(MARK)) return { src, status: "already" };
  const anchor = /( *)let anyPlayerShowsNotification = videoPlayers\.allObjects\.contains \{ player in\n\s*player\.showNowPlayingNotification\n\s*\}\n/;
  const m = src.match(anchor);
  if (!m) return { src, status: "anchor-missing" };
  const indent = m[1];
  const guard =
    `${indent}// ${MARK}: the camera owns a record session; a paused or muted video must not take it away\n` +
    `${indent}if audioSession.category == .playAndRecord && !isOutputtingAudio {\n` +
    `${indent}  return\n` +
    `${indent}}\n`;
  return { src: src.replace(anchor, (whole) => whole + guard), status: "patched" };
}

module.exports = { patch, MARK };

if (require.main === module) {
  if (!fs.existsSync(file)) {
    console.log("[patch-expo-video-audio] VideoManager.swift not found, skipping");
    process.exit(0);
  }
  const { src, status } = patch(fs.readFileSync(file, "utf8"));
  if (status === "anchor-missing") {
    console.error("[patch-expo-video-audio] could not find the place to patch (expo-video changed?)");
    process.exit(1);
  }
  if (status === "patched") fs.writeFileSync(file, src);
  console.log(`[patch-expo-video-audio] ${status === "patched" ? "patched" : "already patched, skipping"}`);
}
