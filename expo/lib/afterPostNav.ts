/**
 * Leaving the camera/editor after posting.
 *
 * The camera, edit-choice and editor are full-screen modals on iOS. Closing them all (dismissAll) and, in the same
 * moment, replacing the screen underneath made iOS start a new screen while the old ones were still sliding away;
 * after that the next camera could not open properly ("after one post you can't take another clip"). So: close the
 * modals FIRST, and only once they are gone go to the feed tab (navigate, never replace: the tabs are not rebuilt) or to
 * the reaction tree.
 */
export const AFTER_DISMISS_MS = 550;

export type NavLike = {
  canDismiss: () => boolean;
  dismissAll: () => void;
  navigate: (href: string) => void;
  replace: (href: string) => void;
};

export function leaveAfterPost(
  router: NavLike,
  target: string,
  later: (fn: () => void, ms: number) => void = (fn, ms) => {
    setTimeout(fn, ms);
  },
): "dismissed" | "replaced" {
  let canDismiss = false;
  try {
    canDismiss = router.canDismiss();
  } catch {
    canDismiss = false;
  }
  if (!canDismiss) {
    router.replace(target);
    return "replaced";
  }
  router.dismissAll();
  later(() => {
    try {
      router.navigate(target);
    } catch {
      // already where we need to be
    }
  }, AFTER_DISMISS_MS);
  return "dismissed";
}
