// The Cuts playhead jumping backwards while playing, with nothing that asked for it (no seek, edit or replay):
// the "cursor moving around like crazy" glitch. Detected so a report says which player and state caused it.
export const JUMP_BACK_MIN_MS = 400;
export const JUMP_GRACE_MS = 600;
export const JUMP_REPORTS_MAX = 6;

export function isUnexpectedJump(a: { prevMs: number; nextMs: number; playing: boolean; sinceOkMs: number; totalMs: number }): boolean {
  if (!a.playing || a.sinceOkMs < JUMP_GRACE_MS) return false;
  // looping back at the end of the video is the replay, not a glitch
  if (a.prevMs >= a.totalMs - 300 && a.nextMs <= 300) return false;
  return a.prevMs - a.nextMs >= JUMP_BACK_MIN_MS;
}
