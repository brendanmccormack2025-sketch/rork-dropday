/** Scorecard of two-player playback over cuts (app/edit.tsx), logged as gaplessSummary when playback stops. */
export type SeamStats = { swaps: number; hops: Record<string, number>; holds: number; maxHoldMs: number };

export function newSeamStats(): SeamStats {
  return { swaps: 0, hops: {}, holds: 0, maxHoldMs: 0 };
}

export function recordSeam(st: SeamStats, e: { kind: "swap" } & { heldMs: number } | { kind: "hop"; reason: string; heldMs: number }): void {
  if (e.kind === "swap") st.swaps += 1;
  else st.hops[e.reason] = (st.hops[e.reason] ?? 0) + 1;
  if (e.heldMs > 0) {
    st.holds += 1;
    st.maxHoldMs = Math.max(st.maxHoldMs, Math.round(e.heldMs));
  }
}

/** Null when no cut was crossed (nothing to report). `clean` = share of cuts crossed by a handover, in %. */
export function seamSummary(st: SeamStats): { cuts: number; swaps: number; hops: number; clean: number; byReason: Record<string, number>; holds: number; maxHoldMs: number } | null {
  const hops = Object.values(st.hops).reduce((n, v) => n + v, 0);
  const cuts = st.swaps + hops;
  if (cuts === 0) return null;
  return { cuts, swaps: st.swaps, hops, clean: Math.round((st.swaps / cuts) * 100), byReason: { ...st.hops }, holds: st.holds, maxHoldMs: st.maxHoldMs };
}
