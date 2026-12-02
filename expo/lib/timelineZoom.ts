// Pinch-to-zoom range of the Cuts timeline: 1x (the whole video at the normal scale) to 8x (short pieces easy to hit).
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 8;
export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return ZOOM_MIN;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}
