/**
 * Tryal Hour: a daily event, 8-9 PM in the person's own time (the phone's clock and zone). The server marks a post as a
 * Tryal Hour post from the zone the app sends with it (migration-tryal-hour.sql); this file only decides what the app
 * shows. Pure; erasable TypeScript only so the Node tests can run it.
 */

export const TRYAL_HOUR_START = 20; // 8 PM
export const TRYAL_HOUR_MINUTES = 60;

export type TryalHourState =
  | { live: true; minutesLeft: number }
  | { live: false; minutesUntil: number };

/** Live now (and minutes left), or minutes until tonight's (or tomorrow's) Tryal Hour starts. Local time. */
export function tryalHourState(now: Date): TryalHourState {
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = TRYAL_HOUR_START * 60;
  const end = start + TRYAL_HOUR_MINUTES;
  if (mins >= start && mins < end) return { live: true, minutesLeft: Math.max(1, end - mins) };
  const until = mins < start ? start - mins : 24 * 60 - mins + start;
  return { live: false, minutesUntil: until };
}

/** "3h 12m", "45m". */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** The pill on the feed. */
export function tryalHourLabel(state: TryalHourState, postingNow: number | null): string {
  if (state.live) {
    const who = postingNow && postingNow > 0 ? ` · ${postingNow} ${postingNow === 1 ? "creator" : "creators"} posting` : "";
    return `TRYAL HOUR · LIVE · ${formatDuration(state.minutesLeft)} left${who}`;
  }
  return `Tryal Hour in ${formatDuration(state.minutesUntil)}`;
}

/** The local night a date belongs to, "2026-12-13" (the key the summary is shown once for). */
export function nightKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Whether the summary of the most recent Tryal Hour may show now: after tonight's has ended, or the next day. */
export function summaryDue(now: Date): boolean {
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= TRYAL_HOUR_START * 60 + TRYAL_HOUR_MINUTES || mins < TRYAL_HOUR_START * 60;
}

export const TRYAL_HOUR_NOTIFICATION = {
  title: "Tryal Hour starts now",
  body: "You've got something to post. Let's see what you've got.",
};

export const TRYAL_HOUR_RESULTS_NOTIFICATION = {
  title: "Your Tryal Hour results are in",
  body: "See how strangers reacted to what you posted tonight.",
};

/** After posting while Tryal Hour is live: the nudge to watch others too, so the event has viewers, not just posters. */
export const TRYAL_HOUR_POSTED_BANNER = "You're in Tryal Hour. Now watch 3 other creators. They're waiting on strangers too.";

export type TryalHourSummary = { night: string; posts: number; views: number; likes: number; reactions: number; survived: number };

/** The summary card's lines, only real numbers (nothing made up). */
export function summaryLines(s: TryalHourSummary): string[] {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const lines = [
    plural(s.views, "person watched", "people watched"),
    plural(s.likes, "like", "likes"),
    plural(s.reactions, "video reaction", "video reactions"),
  ];
  if (s.survived > 0) lines.push(plural(s.survived, "post survived", "posts survived"));
  return lines;
}

/** One line of encouragement that fits the numbers. */
export function summaryHeadline(s: TryalHourSummary): string {
  if (s.reactions > 0 || s.likes > 0) return "Strangers reacted to your work.";
  if (s.views > 0) return "Strangers watched. Try a stronger first second tomorrow.";
  return "It's still being shown to strangers. Keep going.";
}
