/**
 * Retake cuts: when the creator says a line, pauses and says it again, only the last take stays.
 *
 * A take is a run of transcript words. An earlier take is cut when, within MAX_TAKE_MS of its first word, a later run
 * starts after a pause of at least MIN_PAUSE_MS and repeats at least MIN_MATCH_WORDS of it in order (one extra or
 * missing word allowed, so "you can put out your content" and "you can put your content" match). The cut runs from
 * just before the earlier take's first word to just before the retake's first word, so a take abandoned halfway goes
 * too. Takes chain: a line said three times keeps only the third.
 *
 * The pause is read from the words, or, because on-device recognition often stretches a word's end over the silence
 * after it, from the audio: a silence of at least MIN_AUDIO_PAUSE_MS between the last word's start and the retake.
 *
 * Two different sentences that only share their first words ("Maybe you don't..." / "Maybe you just...") are not
 * retakes: fewer than MIN_MATCH_WORDS match.
 *
 * Pure; erasable TypeScript only (see decisions.ts).
 */
import type { Word } from "../transcription/types.ts";
import { makeDecision, type Decision } from "./decisions.ts";

/** Words the two takes must share, in order, to count as one line said twice. */
export const MIN_MATCH_WORDS = 4;
/** A retake starts this long after the earlier take's first word at most. */
export const MAX_TAKE_MS = 30000;
/** The silence before a retake: the creator stopped and started the line again. */
export const MIN_PAUSE_MS = 500;
/** A silence in the audio this long before the retake also counts as the pause (word end times can hide it). */
export const MIN_AUDIO_PAUSE_MS = 300;
/** How far before the earlier take's first word the cut starts (never into the word before it). */
const LEAD_MS = 120;
/** How far before the retake's first word the cut ends, so its first sound is kept. */
const TAIL_MS = 60;

const key = (w: Word) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, "");

/** Words the run at a repeats, in order, in the run at b (one skipped word allowed on either side); a's run ends before b. */
export function sharedWords(keys: string[], a: number, b: number): number {
  if (!keys[a] || keys[a] !== keys[b]) return 0;
  let p = a;
  let q = b;
  let matched = 0;
  let skipped = false;
  while (p < b && q < keys.length) {
    if (keys[p] && keys[p] === keys[q]) {
      matched++;
      p++;
      q++;
    } else if (!skipped && p + 1 < b && keys[p + 1] && keys[p + 1] === keys[q]) {
      skipped = true;
      p++;
    } else if (!skipped && q + 1 < keys.length && keys[p] && keys[p] === keys[q + 1]) {
      skipped = true;
      q++;
    } else {
      break;
    }
  }
  return matched;
}

export type PauseRange = { startMs: number; endMs: number };

/** True when the creator paused before word j: by the word times, or by a silence in the audio. */
function pausedBefore(list: Word[], j: number, silences: PauseRange[]): boolean {
  const prev = list[j - 1]!;
  const next = list[j]!;
  if (next.startMs - prev.endMs >= MIN_PAUSE_MS) return true;
  return silences.some((s) => Math.min(s.endMs, next.startMs) - Math.max(s.startMs, prev.startMs) >= MIN_AUDIO_PAUSE_MS);
}

export function planRetakeCuts(words: Word[], silences: PauseRange[] = []): Decision[] {
  const list = words.filter((w) => w.endMs > w.startMs).slice().sort((x, y) => x.startMs - y.startMs);
  const keys = list.map(key);
  const out: Decision[] = [];
  let i = 0;
  while (i < list.length) {
    let retake = -1;
    for (let j = i + 1; j < list.length && list[j]!.startMs - list[i]!.startMs <= MAX_TAKE_MS; j++) {
      if (pausedBefore(list, j, silences) && sharedWords(keys, i, j) >= MIN_MATCH_WORDS) {
        retake = j;
        break;
      }
    }
    if (retake < 0) {
      i++;
      continue;
    }
    const first = list[i]!;
    const before = i > 0 ? list[i - 1]!.endMs : 0;
    const start = Math.max(before, first.startMs - LEAD_MS, 0);
    const end = Math.max(start, list[retake]!.startMs - TAIL_MS);
    if (end > start) {
      const text = list.slice(i, Math.min(retake, i + 6)).map((w) => w.text).join(" ");
      out.push(makeDecision("retakeCut", start, end, { payload: { text, words: retake - i } }));
    }
    i = retake;
  }
  return out;
}
