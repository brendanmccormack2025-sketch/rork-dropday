/**
 * Feed scrubbing: a post plays as pieces (trim ranges) of its file(s). The scrub bar works on the EDITED timeline (what
 * the viewer sees, cuts removed); these map that timeline to a piece and a position in the file and back.
 *
 * Pure; erasable TypeScript only so the Node tests can run it.
 */

export type Piece = { trimStartMs: number; trimEndMs: number };

/**
 * The pieces a post plays. No trims: the whole file. A trim end of 0 (or past the file) means "to the end of the
 * file", as in the feed player.
 */
export function feedPieces(trims: Piece[] | null | undefined, sourceMs: number, segmentCount = 1): Piece[] {
  if (!trims || trims.length === 0) return [{ trimStartMs: 0, trimEndMs: Math.max(0, sourceMs) }];
  return trims.slice(0, Math.max(1, segmentCount)).map((t) => {
    const end = t.trimEndMs > 0 && Number.isFinite(t.trimEndMs) ? (sourceMs > 0 ? Math.min(t.trimEndMs, sourceMs) : t.trimEndMs) : sourceMs;
    return { trimStartMs: Math.max(0, t.trimStartMs), trimEndMs: Math.max(t.trimStartMs, end) };
  });
}

export function totalMs(pieces: Piece[]): number {
  return pieces.reduce((s, p) => s + Math.max(0, p.trimEndMs - p.trimStartMs), 0);
}

/** A position on the edited timeline -> the piece and the position in its file. Clamped to the post. */
export function editedToSource(editedMs: number, pieces: Piece[]): { seg: number; srcMs: number } {
  if (pieces.length === 0) return { seg: 0, srcMs: 0 };
  let left = Math.max(0, editedMs);
  for (let i = 0; i < pieces.length; i++) {
    const len = Math.max(0, pieces[i]!.trimEndMs - pieces[i]!.trimStartMs);
    if (left < len || i === pieces.length - 1) {
      return { seg: i, srcMs: pieces[i]!.trimStartMs + Math.min(left, Math.max(0, len - 1)) };
    }
    left -= len;
  }
  return { seg: 0, srcMs: pieces[0]!.trimStartMs };
}

/** The piece being played and the position in its file -> the edited timeline. */
export function sourceToEdited(seg: number, srcMs: number, pieces: Piece[]): number {
  let before = 0;
  for (let i = 0; i < Math.min(seg, pieces.length); i++) before += Math.max(0, pieces[i]!.trimEndMs - pieces[i]!.trimStartMs);
  const p = pieces[seg];
  if (!p) return before;
  return before + Math.min(Math.max(0, srcMs - p.trimStartMs), Math.max(0, p.trimEndMs - p.trimStartMs));
}

/**
 * Whether a post can be scrubbed: one file (a single segment, or pieces cut from the same file). Posts built from
 * several different files would need the other file loaded first; they play as before, without a scrub bar.
 */
export function canScrub(segmentUrls: string[]): boolean {
  return segmentUrls.length > 0 && new Set(segmentUrls).size === 1;
}

/** "0:04" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
