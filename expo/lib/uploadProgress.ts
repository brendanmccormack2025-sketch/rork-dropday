/** When an upload's progress is worth showing (providers/PostsProvider.tsx): a whole-percent step, at most every
 *  PROGRESS_MIN_MS; the first value and 100 % always show. Keeps the feed from re-rendering on every network tick. */
export const PROGRESS_MIN_MS = 300;

export function shouldShowProgress(shown: { pct: number; at: number } | null, progress: number, now: number): boolean {
  const pct = Math.round(progress);
  if (!shown) return true;
  if (pct >= 100) return shown.pct < 100;
  if (pct < shown.pct - 20) return true; // a retry starts over: show it
  if (pct <= shown.pct) return false;
  return now - shown.at >= PROGRESS_MIN_MS;
}
