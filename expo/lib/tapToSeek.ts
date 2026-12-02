// Tapping a clip on the Cuts timeline puts the cursor exactly where the finger landed (and stops there), so the
// creator can split, delete or trim at that point. A clip drawn wider than its length (very short clips) maps the
// tap proportionally; the result never leaves the clip.
export function tapMsInClip(startMs: number, durationMs: number, widthPx: number, xInClipPx: number): number {
  if (!(widthPx > 0) || !(durationMs > 0)) return Math.max(0, startMs);
  const f = Math.min(1, Math.max(0, xInClipPx / widthPx));
  // a hair inside the clip's end, so the cursor is ON this clip and not at the next one's first frame
  return Math.max(0, startMs + Math.min(durationMs - 1, f * durationMs));
}
