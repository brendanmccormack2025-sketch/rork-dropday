/**
 * Double tap from raw touches (components/DoubleTapLikeZone.tsx). Pure, so it is tested without a phone.
 * A tap = a short touch that barely moved. Two taps close in time and place = a double tap.
 */
export const TAP_MAX_MOVE_PT = 14;       // further than this is a swipe / scroll
export const TAP_MAX_HOLD_MS = 350;      // longer than this is a hold
export const DOUBLE_TAP_MAX_GAP_MS = 350; // first finger up -> second finger up
export const DOUBLE_TAP_MAX_DIST_PT = 60; // a relaxed thumb's two taps land this far apart

export type Tap = { px: number; py: number; t: number };

export function classifyTap(
  down: { px: number; py: number; t: number },
  up: { px: number; py: number; t: number },
): Tap | null {
  const moved = Math.hypot(up.px - down.px, up.py - down.py);
  if (moved > TAP_MAX_MOVE_PT) return null;
  if (up.t - down.t > TAP_MAX_HOLD_MS) return null;
  return { px: up.px, py: up.py, t: up.t };
}

export function isSecondTap(prev: Tap | null, tap: Tap): boolean {
  if (!prev) return false;
  if (tap.t - prev.t > DOUBLE_TAP_MAX_GAP_MS || tap.t < prev.t) return false;
  return Math.hypot(tap.px - prev.px, tap.py - prev.py) <= DOUBLE_TAP_MAX_DIST_PT;
}
