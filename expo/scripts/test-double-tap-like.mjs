/** Double tap to like (components/DoubleTapLikeZone.tsx + lib/doubleTap.ts): raw touches, forgiving, felt. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyTap, isSecondTap, DOUBLE_TAP_MAX_GAP_MS } from "../lib/doubleTap.ts";
const here = dirname(fileURLToPath(import.meta.url));
const z = readFileSync(join(here, "../components/DoubleTapLikeZone.tsx"), "utf8");
const feed = readFileSync(join(here, "../components/FeedItem.tsx"), "utf8");
let failed = 0;
const ok = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) failed++; };
const tap = (px, py, t, dur = 80, move = 0) => classifyTap({ px, py, t: t - dur }, { px: px + move, py, t });

const a = tap(100, 300, 1000), b = tap(130, 320, 1250);
ok("two quick taps near each other are a double tap", !!a && !!b && isSecondTap(a, b));
ok("a relaxed thumb: second tap 50 pt away, 0.33 s later, still counts", isSecondTap(tap(100, 300, 1000), tap(140, 330, 1330)));
ok("too slow apart is two single taps", !isSecondTap(tap(100, 300, 1000), tap(100, 300, 1000 + DOUBLE_TAP_MAX_GAP_MS + 1)));
ok("far apart is two single taps", !isSecondTap(tap(100, 300, 1000), tap(300, 600, 1200)));
ok("a swipe is not a tap", tap(100, 300, 1000, 80, 40) === null);
ok("a hold is not a tap", tap(100, 300, 1000, 600) === null);
ok("a first tap alone does nothing", !isSecondTap(null, a));
ok("raw touches (onTouchStart / onTouchEnd), no recogniser or Pressable that loses the first tap to the scroll", /onTouchStart=\{onTouchStart\}/.test(z) && /onTouchEnd=\{onTouchEnd\}/.test(z) && !/GestureDetector|<Pressable/.test(z));
ok("two fingers are never a like", /touches\.length > 1/.test(z));
ok("a firm haptic on each like (double tap and the heart button)", /ImpactFeedbackStyle\.Medium/.test(z) && /if \(next && Platform\.OS !== "web"\) Haptics\.impactAsync\(Haptics\.ImpactFeedbackStyle\.Medium\)/.test(feed));
ok("hearts never pile up (at most 3)", /prev\.slice\(-2\)/.test(z));
ok("the heart animates on the native thread, timing not springs", !/Animated\.spring/.test(z) && (z.match(/useNativeDriver: true/g) || []).length >= 5);
ok("the feed likes only once, and a single tap does not pause", /if \(!likedOptimistic\)/.test(feed) && !/onSingleTap=/.test(feed));
console.log(failed ? `\n${failed} failed` : "\nall passed"); process.exit(failed ? 1 : 0);
