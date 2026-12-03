/**
 * The iPhone's audio session, set only when it really needs to change. Recording (the camera) switches it to
 * record + play; playback screens put it back. Setting it again while a video plays makes iOS stutter that video,
 * so a screen coming back into view only restores playback mode when the camera changed it since.
 */
import { setAudioModeAsync } from "expo-audio";

let recordingMode = false;

/**
 * How long the camera waits after it comes into view before it starts (or turns its microphone on): the screen it
 * came from pauses its videos just after, and a pause under a running camera could reset the phone to playback-only
 * and freeze the preview.
 */
export const CAMERA_AUDIO_SETTLE_MS = 250;

/** The camera is recording-ready (called when it mounts). */
export function enterRecordingMode(): void {
  recordingMode = true;
  setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true }).catch(() => {});
}

/**
 * Right before each recording: put the session back in record + play and WAIT for it. expo-video sets the session to
 * playback-only every time any video starts, stops or is muted (VideoManager.setAppropriateAudioSessionOrWarn), and
 * after a post the feed and editor videos stopping can land after the camera's own enterRecordingMode — then iOS
 * refuses to record ("Couldn't record").
 */
export async function ensureRecordingAudio(): Promise<void> {
  recordingMode = true;
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
  } catch {
    // the recording's own retry reports a failure
  }
}

/** Back to playback (the camera closing, or a playback screen while the camera's mode is still set). */
export function restorePlaybackMode(): void {
  if (!recordingMode) return;
  recordingMode = false;
  setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
}

/** Force plain playback (no recording), even if this module thinks it is already there: used to unstick a player. */
export async function ensurePlaybackAudio(): Promise<void> {
  recordingMode = false;
  try {
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
  } catch {
    // diagnostics follow
  }
}

/** For tests. */
export function isRecordingMode(): boolean {
  return recordingMode;
}
