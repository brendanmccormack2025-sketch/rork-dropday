// The clip the playhead is on, for the simple Cuts toolbar (Split / Delete work without selecting anything first).
// At an exact boundary the later clip wins (the playhead sits at its first frame); past the end, the last clip.
export function clipUnderPlayheadBy<T>(
  clips: readonly T[],
  atMs: number,
  durationOf: (c: T) => number,
): { clip: T; idx: number; startMs: number } | null {
  let start = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i]!;
    const end = start + Math.max(0, durationOf(c));
    if (atMs < end || i === clips.length - 1) return { clip: c, idx: i, startMs: start };
    start = end;
  }
  return null;
}
