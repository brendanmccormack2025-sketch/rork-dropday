/** What the feed watchdog (components/FeedItem.tsx) does with a post that should play but has not moved. */
export type FeedStallAction = "play" | "wait";

/** Ready but not playing = nothing is holding it, start it. Anything else (loading / waiting for data) = the network. */
export function feedStallAction(status: string, playing: boolean): FeedStallAction {
  return status === "readyToPlay" && !playing ? "play" : "wait";
}
