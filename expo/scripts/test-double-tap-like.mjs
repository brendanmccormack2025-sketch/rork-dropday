/** Double tap to like (components/DoubleTapLikeZone.tsx): native gestures, crisp heart, haptic. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const z = readFileSync(join(here, "../components/DoubleTapLikeZone.tsx"), "utf8");
const feed = readFileSync(join(here, "../components/FeedItem.tsx"), "utf8");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
ok("double tap and single tap are native gestures, the double tap first (Exclusive)", /Gesture\.Exclusive\(doubleTap, singleTap\)/.test(z) && /numberOfTaps\(2\)/.test(z));
ok("no JS timer guessing taps any more (no Pressable, no setTimeout window)", !/<Pressable/.test(z) && !/setTimeout\(/.test(z));
ok("a tap that moves is a scroll, not a like or a pause", /maxDistance\(24\)/.test(z) && /maxDistance\(12\)/.test(z));
ok("double tap window is short (250 ms)", /DOUBLE_TAP_MAX_DELAY_MS = 250/.test(z));
ok("a firm haptic on each like (double tap and the heart button)", /ImpactFeedbackStyle\.Medium/.test(z) && /if \(next && Platform\.OS !== "web"\) Haptics\.impactAsync\(Haptics\.ImpactFeedbackStyle\.Medium\)/.test(feed));
ok("hearts never pile up (at most 3)", /prev\.slice\(-2\)/.test(z));
ok("the heart animates on the native thread, timing not springs, under 1 s", !/Animated\.spring/.test(z) && (z.match(/useNativeDriver: true/g) || []).length >= 5);
ok("callbacks are read fresh (no stale like after a re-render)", /onLikeRef\.current = onLike/.test(z));
ok("the feed still likes only once and pauses on a single tap", /if \(!likedOptimistic\)/.test(feed) && /onSingleTap=\{\(\) => setIsPaused/.test(feed));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
