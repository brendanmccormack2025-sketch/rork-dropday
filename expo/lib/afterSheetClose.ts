/**
 * Run a navigation only once a React Native <Modal> sheet has finished closing.
 *
 * On iOS a sheet is its own presented screen. Presenting the camera (or the editor) as a full-screen modal while that
 * sheet is still sliding away makes iOS refuse the second presentation: the app looks frozen (touches dead, nothing
 * opens). So the action waits for the sheet's onDismiss; a fallback timer runs it if onDismiss never comes (Android has
 * no onDismiss). It runs exactly once, and a second tap while one is waiting is ignored.
 */
export const SHEET_CLOSE_FALLBACK_MS = 450;

export function createAfterSheetClose(
  schedule: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
  cancel: (handle: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
) {
  let pending: (() => void) | null = null;
  let timer: unknown = null;
  const run = () => {
    const fn = pending;
    pending = null;
    if (timer !== null) cancel(timer);
    timer = null;
    fn?.();
  };
  return {
    /** Queue `fn`, then close the sheet. Returns false (and does nothing) when an action is already waiting. */
    queue(fn: () => void, closeSheet: () => void): boolean {
      if (pending) return false;
      pending = fn;
      closeSheet();
      timer = schedule(run, SHEET_CLOSE_FALLBACK_MS);
      return true;
    },
    /** The sheet's onDismiss. */
    onDismiss: run,
    isWaiting: () => pending !== null,
  };
}
