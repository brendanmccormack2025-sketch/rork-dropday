import React, { memo, useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { ChevronRight, Instagram, Link as LinkIcon, Music, Play, ShoppingBag, Ticket, Twitter, Youtube } from "lucide-react-native";

import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { KIND_TEXT, hostOf, linkKind, pillText, youtubeThumb, type LinkKind, type PostLink } from "@/lib/postLink";

function KindIcon({ kind, size, color }: { kind: LinkKind; size: number; color: string }) {
  const p = { size, color, strokeWidth: 2.4 };
  switch (kind) {
    case "youtube":
      return <Youtube {...p} />;
    case "shop":
      return <ShoppingBag {...p} />;
    case "music":
      return <Music {...p} />;
    case "tickets":
      return <Ticket {...p} />;
    case "instagram":
      return <Instagram {...p} />;
    case "x":
      return <Twitter {...p} />;
    case "tiktok":
      return <Music {...p} />;
    default:
      return <LinkIcon {...p} />;
  }
}

type Props = {
  link: PostLink;
  /** The last seconds of the video: the pill grows into the spotlight card. */
  spotlight: boolean;
  onPress: () => void;
};

/**
 * A post's promo link, above the username: a tangerine pill for the whole video, and in its last seconds a spotlight
 * card (YouTube still or the kind's icon, the creator's label, the site, a big button). Profile links stay the small
 * gray icons under the username.
 */
function PostLinkPill({ link, spotlight, onPress }: Props) {
  const kind = linkKind(link.url);
  const host = hostOf(link.url) ?? "";
  const thumb = useMemo(() => youtubeThumb(link.url), [link.url]);
  const grow = useRef(new Animated.Value(spotlight ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(grow, {
      toValue: spotlight ? 1 : 0,
      duration: spotlight ? 260 : 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [spotlight, grow]);

  if (!spotlight) {
    return (
      <View style={styles.pillRow}>
        <Pressable onPress={onPress} hitSlop={8} style={styles.pill} accessibilityRole="link" accessibilityLabel={`${pillText(link)}, ${host}`}>
          <KindIcon kind={kind} size={15} color="#fff" />
          <UiText style={styles.pillText} numberOfLines={1}>
            {pillText(link)}
          </UiText>
          <ChevronRight size={14} color="#fff" strokeWidth={2.6} />
        </Pressable>
        {link.sponsored && <UiText style={styles.sponsored}>Sponsored</UiText>}
      </View>
    );
  }

  const scale = grow.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] });
  return (
    <Animated.View style={[styles.cardWrap, { opacity: grow, transform: [{ scale }] }]}>
      <Pressable onPress={onPress} style={styles.card} accessibilityRole="link" accessibilityLabel={`${pillText(link)}, ${host}`}>
        {thumb ? (
          <View style={styles.thumbWrap}>
            <Image source={{ uri: thumb }} style={styles.thumb} contentFit="cover" />
            <View style={styles.playDot}>
              <Play size={18} color="#fff" fill="#fff" />
            </View>
          </View>
        ) : (
          <View style={[styles.thumbWrap, styles.iconTile]}>
            <KindIcon kind={kind} size={30} color={theme.accent} />
          </View>
        )}
        <View style={styles.cardText}>
          <UiText style={styles.cardTitle} numberOfLines={2}>
            {pillText(link)}
          </UiText>
          <UiText style={styles.cardHost} numberOfLines={1}>
            {link.sponsored ? `Sponsored · ${host}` : host}
          </UiText>
        </View>
        <View style={styles.cardBtn}>
          <UiText style={styles.cardBtnText}>{KIND_TEXT[kind].button}</UiText>
        </View>
      </Pressable>
    </Animated.View>
  );
}

export default memo(PostLinkPill);

const styles = StyleSheet.create({
  pillRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    maxWidth: 260,
    backgroundColor: theme.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  pillText: { color: "#fff", fontSize: 14, fontWeight: "800", flexShrink: 1 },
  sponsored: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 11,
    fontWeight: "700",
    textShadowColor: "rgba(0,0,0,0.5)",
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
  cardWrap: { marginBottom: 8, alignSelf: "stretch", maxWidth: 300 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 2,
    borderColor: theme.accent,
    padding: 8,
    gap: 6,
  },
  thumbWrap: { height: 92, borderRadius: 10, overflow: "hidden", backgroundColor: "#2a2622" },
  thumb: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 },
  playDot: {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: 38,
    height: 38,
    marginLeft: -19,
    marginTop: -19,
    borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  iconTile: { backgroundColor: "#FFF1E9", alignItems: "center", justifyContent: "center" },
  cardText: { paddingHorizontal: 2 },
  cardTitle: { color: "#1A1A1A", fontSize: 14, fontWeight: "800" },
  cardHost: { color: "#6B6B6B", fontSize: 12, marginTop: 1 },
  cardBtn: { backgroundColor: theme.accent, borderRadius: 999, paddingVertical: 9, alignItems: "center" },
  cardBtnText: { color: "#fff", fontSize: 14, fontWeight: "800" },
});
