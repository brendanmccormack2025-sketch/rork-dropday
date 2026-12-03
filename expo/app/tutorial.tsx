import React, { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { EyeOff, Scissors, ShieldCheck, TrendingUp, Users, Video } from "lucide-react-native";

import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { useAuth } from "@/providers/AuthProvider";
import { TUTORIAL_PAGES, tutorialKey, type TutorialPage } from "@/lib/tutorial";

const ICONS: Record<TutorialPage["icon"], typeof Users> = { users: Users, eye: EyeOff, climb: TrendingUp, shield: ShieldCheck, scissors: Scissors, video: Video };

/** "How Tryal works": swipe through six cards. Skip any time. Opened once after sign-up, and from Settings. */
export default function Tutorial() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const [page, setPage] = useState(0);
  const last = page === TUTORIAL_PAGES.length - 1;

  const finish = async () => {
    if (user?.id) await AsyncStorage.setItem(tutorialKey(user.id), "1").catch(() => {});
    if (from === "settings" && router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };

  const next = () => {
    if (last) return void finish();
    scrollRef.current?.scrollTo({ x: (page + 1) * width, animated: true });
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
      <View style={styles.top}>
        <Pressable onPress={() => void finish()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Skip">
          <UiText weight={700} style={styles.skip}>{last ? "" : "Skip"}</UiText>
        </Pressable>
      </View>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
        style={{ flex: 1 }}
      >
        {TUTORIAL_PAGES.map((p) => {
          const Icon = ICONS[p.icon];
          return (
            <View key={p.title} style={[styles.page, { width }]}>
              <View style={styles.iconCircle}>
                <Icon color={theme.accent} size={44} strokeWidth={2} />
              </View>
              <UiText weight={800} style={styles.title} accessibilityRole="header">{p.title}</UiText>
              <UiText style={styles.body}>{p.body}</UiText>
            </View>
          );
        })}
      </ScrollView>
      <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of ${TUTORIAL_PAGES.length}`}>
        {TUTORIAL_PAGES.map((p, i) => (
          <View key={p.title} style={[styles.dot, i === page && styles.dotOn]} />
        ))}
      </View>
      <Pressable onPress={next} style={({ pressed }) => [styles.cta, pressed && { opacity: 0.85 }]} accessibilityRole="button">
        <UiText weight={700} style={styles.ctaText}>{last ? (from === "settings" ? "Done" : "Start posting") : "Next"}</UiText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  top: { height: 40, paddingHorizontal: 24, alignItems: "flex-end", justifyContent: "center" },
  skip: { color: theme.textMuted, fontSize: 15 },
  page: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 36, gap: 18 },
  iconCircle: { width: 104, height: 104, borderRadius: 52, backgroundColor: "rgba(255,95,21,0.1)", alignItems: "center", justifyContent: "center", marginBottom: 8 },
  title: { color: theme.text, fontSize: 30, lineHeight: 36, letterSpacing: -0.6, textAlign: "center" },
  body: { color: theme.textMuted, fontSize: 17, lineHeight: 25, textAlign: "center" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8, marginBottom: 20 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.border },
  dotOn: { width: 22, backgroundColor: theme.accent },
  cta: { marginHorizontal: 24, minHeight: 54, borderRadius: 999, backgroundColor: theme.accent, alignItems: "center", justifyContent: "center" },
  ctaText: { color: "#fff", fontSize: 17 },
});
