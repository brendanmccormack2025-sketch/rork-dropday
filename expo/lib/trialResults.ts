/**
 * Analytics (Settings -> Analytics): the creator's own Tryal verdicts, read from trial_results
 * (supabase/migration-trial-results.sql; RLS lets a creator read only their own rows). A failed post is deleted, but its
 * result stays here; nobody else ever sees it, and no notification is sent for a failure.
 */

export type TrialVerdict = "survived" | "failed" | "unjudged";

export type TrialResult = {
  post_id: string;
  verdict: TrialVerdict;
  caption: string | null;
  thumbnail_url: string | null;
  posted_at: string | null;
  decided_at: string;
  strangers: number;
  watched: number;
  finished: number;
  liked: number;
  reacted: number;
  shared: number;
};

export type ResultFilter = "all" | TrialVerdict;

export const VERDICT_LABEL: Record<TrialVerdict, string> = {
  survived: "Survived",
  failed: "Didn't make it",
  unjudged: "Not enough views",
};

export function filterResults(rows: TrialResult[], f: ResultFilter): TrialResult[] {
  return f === "all" ? rows : rows.filter((r) => r.verdict === f);
}

/** Totals for the top of the screen. Survival rate counts only judged posts (survived + failed). */
export function summarize(rows: TrialResult[]) {
  const survived = rows.filter((r) => r.verdict === "survived").length;
  const failed = rows.filter((r) => r.verdict === "failed").length;
  const unjudged = rows.filter((r) => r.verdict === "unjudged").length;
  const judged = survived + failed;
  const strangers = rows.reduce((n, r) => n + (r.strangers || 0), 0);
  return {
    total: rows.length,
    survived,
    failed,
    unjudged,
    survivalRate: judged > 0 ? Math.round((survived / judged) * 100) : null,
    strangers,
  };
}

/** Share of strangers who did something, as a whole percent; null when nobody saw it. */
export function pct(part: number, whole: number): number | null {
  if (!whole || whole <= 0) return null;
  return Math.round((Math.max(0, part) / whole) * 100);
}

/**
 * One short, private tip for a post that did not survive (or got too few views). Built only from the post's own numbers;
 * never names anyone.
 */
export function tipFor(r: TrialResult): string | null {
  if (r.verdict === "survived") return null;
  if (r.verdict === "unjudged") return "Not enough strangers saw it to judge. Try posting when more people are on.";
  const finishRate = pct(r.finished, r.strangers) ?? 0;
  const responders = r.liked + r.reacted + r.shared;
  if (finishRate < 30) return "Most people left early. Try a stronger first 3 seconds.";
  if (responders === 0) return "People watched but didn't react. Give them a reason to like or reply.";
  return "Close. A sharper hook or a shorter cut could tip it over.";
}
