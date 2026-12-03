// POST LINKS: one promo link per post, a tangerine pill above the username and a spotlight card in the last seconds.
// Run: node --experimental-strip-types --no-warnings scripts/test-post-link.mjs
import { readFileSync } from "node:fs";
import {
  BLOCKED_HOSTS, KIND_TEXT, LABEL_MAX, SPOTLIGHT_MS, cleanLabel, hostOf, inSpotlight, linkKind, normalizePostLink, pillText, youtubeId, youtubeThumb,
} from "../lib/postLink.ts";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};
const ok = (name, c) => eq(name, !!c, true);
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// what the creator types
eq("a bare address gets https://", normalizePostLink("myshop.com/hoodie"), { url: "https://myshop.com/hoodie" });
eq("http is upgraded to https", normalizePostLink("http://myshop.com"), { url: "https://myshop.com" });
eq("spaces around it are fine", normalizePostLink("  https://youtu.be/abc12345  "), { url: "https://youtu.be/abc12345" });
ok("empty, spaces inside, no dot, other schemes: refused", ["", "my shop.com", "localhost", "ftp://x.com", "javascript:alert(1)"].every((t) => "error" in normalizePostLink(t)));
ok("link shorteners are refused (they hide where the link goes)", ["https://bit.ly/x", "bit.ly/x", "https://t.co/x", "https://www.tinyurl.com/x"].every((t) => "error" in normalizePostLink(t)));
const sql = read("../supabase/migration-post-links.sql");
ok("the app and the database refuse the same shorteners", BLOCKED_HOSTS.every((h) => sql.includes(`'${h}'`)));

// what kind of link it is
eq("kinds", ["https://www.youtube.com/watch?v=abc", "https://youtu.be/abc", "https://open.spotify.com/track/1", "https://www.etsy.com/listing/1", "https://myshop.myshopify.com/p", "https://www.eventbrite.com/e/1", "https://instagram.com/x", "https://www.tiktok.com/@x", "https://x.com/x", "https://example.com"].map(linkKind),
  ["youtube", "youtube", "music", "shop", "shop", "tickets", "instagram", "tiktok", "x", "web"]);
eq("the site name shown before leaving", [hostOf("https://www.youtube.com/watch?v=1"), hostOf("https://m.youtube.com/x"), hostOf("https://Shop.Example.com:443/x")], ["youtube.com", "youtube.com", "shop.example.com"]);
eq("YouTube video ids (watch, youtu.be, shorts)", [youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1"), youtubeId("https://youtu.be/dQw4w9WgXcQ"), youtubeId("https://youtube.com/shorts/dQw4w9WgXcQ"), youtubeId("https://youtube.com/@channel")], ["dQw4w9WgXcQ", "dQw4w9WgXcQ", "dQw4w9WgXcQ", null]);
eq("YouTube's own still (free, no key)", youtubeThumb("https://youtu.be/dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

// the words
eq("the pill: the creator's label, else the kind's text", [pillText({ url: "https://youtu.be/abc12345", label: null, sponsored: false }), pillText({ url: "https://youtu.be/abc12345", label: "My full story", sponsored: false })], ["Watch on YouTube", "My full story"]);
eq("labels are trimmed and cut to 24", [cleanLabel("  hi   there "), cleanLabel(""), cleanLabel("x".repeat(30))?.length], ["hi there", null, LABEL_MAX]);
ok("every kind has pill and button text", Object.values(KIND_TEXT).every((t) => t.pill && t.button));
ok("no user-facing text says Trial", !/\bTrial\b/.test(JSON.stringify(KIND_TEXT)));

// the spotlight moment
eq("the last 4 seconds of a 20 s video", [inSpotlight(15900, 20000), inSpotlight(16000, 20000), inSpotlight(19999, 20000)], [false, true, true]);
eq("a 6 s video: only its second half", [inSpotlight(2900, 6000), inSpotlight(3000, 6000)], [false, true]);
eq("no length yet: no card", inSpotlight(0, 0), false);
eq("4 seconds", SPOTLIGHT_MS, 4000);

// wiring
const item = read("../components/FeedItem.tsx");
ok("the feed shows the link above the username (not on posts still uploading)", /\{link && !post\._optimistic \? <PostLinkPill link=\{link\} spotlight=\{linkSpotlight\} onPress=\{handleOpenLink\} \/> : null\}\s*<View style=\{styles\.userRow\}>/.test(item));
ok("the spotlight follows the playing position", /inSpotlight\(edited, total\)/.test(item));
ok("profile links stay the small icons under the username", /<CreatorLinkIcons profile=\{post\.profile\}/.test(item));
const open = read("../lib/postLinkOpen.ts");
ok("one tap opens the link in Safari (no browser inside Tryal: no unrestricted web access)", !/Alert\.alert/.test(open) && /Linking\.openURL/.test(open) && !/openBrowserAsync/.test(open));
ok("the creator's own taps are not recorded; taps are never part of the test", /if \(!opts\.isOwner\)/.test(open) && !/trial_post_scores|view_progress/.test(open));
ok("one request per page of the feed, and an error never blocks it", /post_links_for/.test(open) && /fetchPostLinks/.test(read("../components/FeedListView.tsx")));
const provider = read("../providers/PostsProvider.tsx");
ok("the link is saved right after the post; a refusal never fails the post", /await savePostLink\(insData\.id as string, input\.link\);[\s\S]{0,120}catch/.test(provider));
const edit = read("../app/edit.tsx");
ok("the Post screen has 'Add a link' (root posts only)", /\{!reactingTo && \(\s*<Pressable[\s\S]{0,200}setLinkSheetOpen\(true\)/.test(edit) && /link: reactingTo \? null : postLink/.test(edit));
ok("Settings -> Analytics shows link taps", /tapped your link/.test(read("../app/settings/analytics.tsx")));
ok("the migration runs last", read("../supabase/MIGRATIONS_ORDER.txt").trim().split("\n").filter((l) => l.trim() && !l.startsWith("#")).pop() === "migration-post-links.sql");

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
