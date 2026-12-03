import { Alert } from "react-native";
import * as WebBrowser from "expo-web-browser";

import { supabase } from "@/lib/supabase";
import { hostOf } from "@/lib/postLink";

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };

/**
 * Tapping a post link: first the real site it goes to ("This opens youtube.com"), then the page inside the app.
 * `onOpen` / `onClose` pause and resume the video around it. A tap is recorded for the creator's numbers (never
 * for the stranger test; the creator's own taps never count, the server decides).
 */
export function openPostLink(opts: { postId: string; url: string; isOwner: boolean; onOpen?: () => void; onClose?: () => void }): void {
  const host = hostOf(opts.url) ?? opts.url;
  Alert.alert("Leaving Tryal", `This opens ${host}.`, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Open",
      onPress: () => {
        if (!opts.isOwner) {
          (supabase as unknown as Rpc).rpc("record_post_link_tap", { p_post_id: opts.postId }).then(null, () => {});
        }
        opts.onOpen?.();
        WebBrowser.openBrowserAsync(opts.url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET })
          .catch(() => {})
          .finally(() => opts.onClose?.());
      },
    },
  ]);
}

/** The links of a list of posts (one request per page of the feed). Empty when the database does not have them yet. */
export async function fetchPostLinks(ids: string[]): Promise<Record<string, { url: string; label: string | null; sponsored: boolean }>> {
  const out: Record<string, { url: string; label: string | null; sponsored: boolean }> = {};
  if (ids.length === 0) return out;
  try {
    const r = await (supabase as unknown as Rpc).rpc("post_links_for", { p_ids: ids });
    if (r.error) return out;
    for (const row of (r.data ?? []) as Array<{ post_id: string; url: string; label: string | null; sponsored: boolean }>) {
      out[row.post_id] = { url: row.url, label: row.label, sponsored: !!row.sponsored };
    }
  } catch {
    // links are extra: never block the feed
  }
  return out;
}

/** The creator saves (or removes, with an empty url) the link of their post. Throws the server's message on refusal. */
export async function savePostLink(postId: string, link: { url: string; label: string | null; sponsored: boolean } | null): Promise<void> {
  const r = await (supabase as unknown as Rpc).rpc("set_post_link", {
    p_post_id: postId,
    p_url: link?.url ?? "",
    p_label: link?.label ?? null,
    p_sponsored: link?.sponsored ?? false,
  });
  if (r.error) throw new Error(r.error.message);
}

/** The creator's link taps per post (Settings -> Analytics). */
export async function fetchMyLinkTaps(ids: string[] | null): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  try {
    const r = await (supabase as unknown as Rpc).rpc("my_post_link_taps", { p_ids: ids });
    if (r.error) return out;
    for (const row of (r.data ?? []) as Array<{ post_id: string; taps: number }>) out[row.post_id] = row.taps;
  } catch {
    // numbers only
  }
  return out;
}
