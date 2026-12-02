/** Editor playback watchdog timing (app/edit.tsx): "playing" with no movement for STUCK_MS is stuck. */
export const WATCH_EVERY_MS = 700;
export const STUCK_MS = 2100;
export function playbackWatchTicks(stuckMs: number, everyMs: number): number {
  return Math.max(2, Math.ceil(stuckMs / everyMs));
}

/** The active player already holds the expected file and has loaded it: the editor may treat the video as ready. */
export function readyRescueApplies(loadedUri: string | null, expectedUri: string | null, status: string): boolean {
  return !!expectedUri && loadedUri === expectedUri && status === "readyToPlay";
}
