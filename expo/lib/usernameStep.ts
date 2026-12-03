/** New accounts from Sign in with Apple get a placeholder username (dropper_xxxxxxxx); they pick a real one first. */
export const PLACEHOLDER_PREFIX = "dropper_";

export function needsUsername(username: string | null | undefined): boolean {
  return !username || username.startsWith(PLACEHOLDER_PREFIX);
}

/** null = fine, otherwise the message to show. Letters, numbers, dots and underscores; 3-24 characters. */
export function usernameProblem(raw: string): string | null {
  const u = raw.trim();
  if (u.length < 3) return "At least 3 characters.";
  if (u.length > 24) return "At most 24 characters.";
  if (!/^[A-Za-z0-9._]+$/.test(u)) return "Only letters, numbers, dots and underscores.";
  if (u.toLowerCase().startsWith(PLACEHOLDER_PREFIX)) return "Pick a different username.";
  return null;
}
