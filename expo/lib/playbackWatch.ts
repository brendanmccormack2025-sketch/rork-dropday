/** Editor playback watchdog timing (app/edit.tsx): "playing" with no movement for STUCK_MS is stuck. */
export const WATCH_EVERY_MS = 350;
export const STUCK_MS = 1050;
export function playbackWatchTicks(stuckMs: number, everyMs: number): number {
  return Math.max(2, Math.ceil(stuckMs / everyMs));
}

/** The last 18 characters of a file uri: enough to tell files apart in a log. */
export function shortUri(uri: string | null | undefined): string | null {
  if (!uri) return null;
  return uri.length > 18 ? uri.slice(-18) : uri;
}

/** Replay can play the loaded player at once when every clip is the same file (a seek never changes the player). */
export function replayPlaysDirectly(clipUris: string[]): boolean {
  return clipUris.length > 0 && new Set(clipUris).size === 1;
}
