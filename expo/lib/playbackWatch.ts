/** Editor playback watchdog timing (app/edit.tsx): "playing" with no movement for STUCK_MS is stuck. */
export const WATCH_EVERY_MS = 700;
export const STUCK_MS = 2100;
export function playbackWatchTicks(stuckMs: number, everyMs: number): number {
  return Math.max(2, Math.ceil(stuckMs / everyMs));
}
