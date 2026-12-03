// The AI editor's 0-100% (so nobody thinks the app froze while it analyses). The work has three phases with no native
// progress of their own: listening for pauses (loudness), transcribing the words, planning the cuts. Each phase fills its
// own share of the bar on an easing curve sized to the video's length, so the number keeps moving, never reaches the
// next phase's share early, and never shows 100 until everything is done.
export type AiEditPhase = "pauses" | "words" | "plan" | "done";

const SHARE: Record<Exclude<AiEditPhase, "done">, [number, number]> = {
  pauses: [0, 30],
  words: [30, 90],
  plan: [90, 99],
};

/** How long a phase usually takes for a video of this length (ms): the curve's time constant. */
export function expectedPhaseMs(phase: Exclude<AiEditPhase, "done">, videoMs: number): number {
  const minutes = Math.max(0.1, videoMs / 60000);
  if (phase === "pauses") return 800 + 1500 * minutes;
  if (phase === "words") return 2500 + 12000 * minutes;
  return 600;
}

export function aiEditPercent(phase: AiEditPhase, phaseElapsedMs: number, videoMs: number): number {
  if (phase === "done") return 100;
  const [from, to] = SHARE[phase];
  const tau = expectedPhaseMs(phase, videoMs);
  const f = 1 - Math.exp(-Math.max(0, phaseElapsedMs) / tau);
  // at most 95% of the phase's share: the rest only comes when the phase really ends
  return Math.floor(from + (to - from) * Math.min(0.95, f));
}

/** The words shown next to the number. */
export function aiEditLabel(phase: AiEditPhase): string {
  if (phase === "pauses") return "Finding pauses";
  if (phase === "words") return "Listening to your words";
  if (phase === "plan") return "Making your cuts";
  return "Done";
}
