/**
 * Post links: one link per post for promoting something (a YouTube video, a shop, music, tickets ...). The feed shows it
 * as a tangerine pill above the username and, in the last SPOTLIGHT_MS of the video, as a bigger spotlight card.
 * The database (migration-post-links.sql) enforces the same rules: https only, no link shorteners, label <= 24.
 *
 * Pure; erasable TypeScript only so the Node tests can run it.
 */

export type PostLink = { url: string; label: string | null; sponsored: boolean };

export type LinkKind = "youtube" | "shop" | "music" | "tickets" | "instagram" | "tiktok" | "x" | "web";

/** How long the spotlight card shows at the end of the video. */
export const SPOTLIGHT_MS = 4000;
export const LABEL_MAX = 24;

/** Hide where a link goes: refused (same list as post_link_host_blocked in SQL). */
export const BLOCKED_HOSTS = [
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rebrand.ly", "shorturl.at",
  "rb.gy", "tiny.cc", "bl.ink", "lnkd.in", "s.id", "v.gd", "qr.ae", "adf.ly", "shorte.st", "t.ly",
];

const KINDS: Array<{ kind: LinkKind; hosts: RegExp }> = [
  { kind: "youtube", hosts: /(^|\.)(youtube\.com|youtu\.be)$/ },
  { kind: "music", hosts: /(^|\.)(spotify\.com|music\.apple\.com|soundcloud\.com|audiomack\.com|tidal\.com|bandcamp\.com)$/ },
  { kind: "tickets", hosts: /(^|\.)(eventbrite\.[a-z.]+|ticketmaster\.[a-z.]+|dice\.fm|seetickets\.[a-z.]+|stubhub\.[a-z.]+|axs\.com|tixr\.com|posh\.vip|partiful\.com)$/ },
  { kind: "shop", hosts: /(^|\.)(myshopify\.com|shopify\.com|etsy\.com|amazon\.[a-z.]+|amzn\.to|depop\.com|gumroad\.com|ebay\.[a-z.]+|stockx\.com|grailed\.com|poshmark\.com|bigcartel\.com|squarespace\.com|stan\.store|teespring\.com|spring\.com|redbubble\.com|vinted\.[a-z.]+)$/ },
  { kind: "instagram", hosts: /(^|\.)instagram\.com$/ },
  { kind: "tiktok", hosts: /(^|\.)tiktok\.com$/ },
  { kind: "x", hosts: /(^|\.)(x\.com|twitter\.com)$/ },
];

/** The text on the pill, and on the spotlight card's button. */
export const KIND_TEXT: Record<LinkKind, { pill: string; button: string }> = {
  youtube: { pill: "Watch on YouTube", button: "Watch now" },
  shop: { pill: "Shop now", button: "Shop now" },
  music: { pill: "Listen now", button: "Listen now" },
  tickets: { pill: "Get tickets", button: "Get tickets" },
  instagram: { pill: "Follow on Instagram", button: "Open Instagram" },
  tiktok: { pill: "Follow on TikTok", button: "Open TikTok" },
  x: { pill: "Follow on X", button: "Open X" },
  web: { pill: "Open link", button: "Open link" },
};

/** "youtube.com" from "https://www.youtube.com/watch?v=..." (lower case, no www.), or null. */
export function hostOf(url: string): string | null {
  const m = /^https:\/\/([^/:?#\s]+)/i.exec(url.trim());
  if (!m) return null;
  return m[1]!.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
}

/**
 * What the creator typed -> a link we accept, or an error to show. A bare "myshop.com/hoodie" gets https:// in front;
 * http:// is upgraded; anything else, shorteners and spaces are refused.
 */
export function normalizePostLink(raw: string): { url: string } | { error: string } {
  let s = (raw ?? "").trim();
  if (!s) return { error: "Paste a link." };
  if (/\s/.test(s)) return { error: "A link can't have spaces." };
  if (/^http:\/\//i.test(s)) s = `https://${s.slice(7)}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  if (!/^https:\/\//i.test(s)) return { error: "Use a normal web link (https://)." };
  const host = hostOf(s);
  if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { error: "That doesn't look like a web link." };
  if (BLOCKED_HOSTS.includes(host)) return { error: "Link shorteners aren't allowed. Paste the full link." };
  if (s.length > 500) return { error: "That link is too long." };
  return { url: s };
}

export function linkKind(url: string): LinkKind {
  const host = hostOf(url);
  if (!host) return "web";
  return KINDS.find((k) => k.hosts.test(host))?.kind ?? "web";
}

/** The YouTube video id of a watch, short, shorts or youtu.be link, else null. */
export function youtubeId(url: string): string | null {
  const host = hostOf(url);
  if (!host) return null;
  let m: RegExpExecArray | null = null;
  if (host === "youtu.be") m = /^https:\/\/[^/]+\/([A-Za-z0-9_-]{6,})/i.exec(url);
  else if (/(^|\.)youtube\.com$/.test(host)) {
    m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(url) ?? /\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,})/.exec(url);
  }
  return m ? m[1]! : null;
}

/** YouTube's own still for the video (free, no API key), or null. */
export function youtubeThumb(url: string): string | null {
  const id = youtubeId(url);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

/** A label: trimmed, at most LABEL_MAX characters, null when empty. */
export function cleanLabel(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, LABEL_MAX) : null;
}

/** What the pill says: the creator's label if they wrote one, else the text for the kind of link. */
export function pillText(link: PostLink): string {
  return link.label ?? KIND_TEXT[linkKind(link.url)].pill;
}

/**
 * Whether the spotlight card shows at this point of the video: its last SPOTLIGHT_MS, or only the second half of a
 * video shorter than 8 s (so a short clip is still seen before the card covers part of it).
 */
export function inSpotlight(positionMs: number, durationMs: number): boolean {
  if (!(durationMs > 0)) return false;
  return positionMs >= Math.max(durationMs / 2, durationMs - SPOTLIGHT_MS);
}
