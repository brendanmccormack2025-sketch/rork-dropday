/**
 * How many camera screens are alive. iOS has one camera: a new camera that starts while the previous one is still
 * shutting down (right after a post, the old camera closes as the new one opens) can be left with a black preview
 * that still reports "ready" — the old one releases the hardware after the new one took it. So a new camera waits,
 * briefly, until it is the only one.
 */
let live = 0;
let seq = 0;
const listeners = new Set<() => void>();

export const WAIT_FOR_PREVIOUS_MAX_MS = 1500;
/** Extra pause after the previous camera is gone, so its hardware release has landed. */
export const AFTER_PREVIOUS_MS = 250;

export function acquireCamera(): { n: number; othersAlive: number; release: () => void } {
  live += 1;
  seq += 1;
  const n = seq;
  let released = false;
  return {
    n,
    othersAlive: live - 1,
    release: () => {
      if (released) return;
      released = true;
      live = Math.max(0, live - 1);
      listeners.forEach((l) => l());
    },
  };
}

export function othersAlive(): number {
  return Math.max(0, live - 1);
}

export function onCameraReleased(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** For tests. */
export function _resetCameraInstancesForTests(): void {
  live = 0;
  seq = 0;
  listeners.clear();
}
