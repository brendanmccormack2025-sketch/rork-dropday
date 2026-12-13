import React, { useEffect, useState } from "react";
import { Alert, Modal, Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import AsyncStorage from "@react-native-async-storage/async-storage";

import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { supabase } from "@/lib/supabase";
import {
  nightKey,
  summaryDue,
  summaryHeadline,
  summaryLines,
  tryalHourLabel,
  tryalHourState,
  type TryalHourSummary,
} from "@/lib/tryalHour";

type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
const rpc = supabase as unknown as Rpc;

/** The clock, ticking every 30 s (enough for a minutes countdown). */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * The Tryal Hour pill under the feed header: a countdown most of the day, and while it is on (8-9 PM your time) a live
 * tangerine pill with the minutes left and how many creators posted in the last hour (a real count). Tapping it while
 * live opens the camera.
 */
export function TryalHourPill() {
  const router = useRouter();
  const now = useNow();
  const state = tryalHourState(now);
  const live = useQuery({
    queryKey: ["tryal-hour-live"],
    queryFn: async () => {
      const r = await rpc.rpc("tryal_hour_live");
      return r.error ? null : Number(r.data ?? 0);
    },
    enabled: state.live,
    refetchInterval: state.live ? 60_000 : false,
    staleTime: 30_000,
  });
  const label = tryalHourLabel(state, state.live ? live.data ?? null : null);

  const onPress = () => {
    if (state.live) {
      router.push("/camera" as never);
      return;
    }
    Alert.alert(
      "Tryal Hour",
      "Every night from 8 to 9 PM your time, creators post and watch together. Post something, watch a few others, and see what strangers think.",
    );
  };

  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={[styles.pill, state.live ? styles.pillLive : styles.pillIdle]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {state.live ? <View style={styles.dot} /> : null}
      <UiText style={[styles.pillText, state.live ? styles.pillTextLive : null]} numberOfLines={1}>
        {label}
      </UiText>
    </Pressable>
  );
}

/**
 * After a Tryal Hour you posted in: one card with your real numbers (people who watched, likes, video reactions,
 * survived), shown once per night, after 9 PM or the next day.
 */
export function TryalHourSummaryCard({ userId }: { userId: string | null | undefined }) {
  const now = useNow();
  const [summary, setSummary] = useState<TryalHourSummary | null>(null);
  const due = summaryDue(now);

  useEffect(() => {
    if (!userId || !due || summary) return;
    let cancelled = false;
    (async () => {
      const r = await rpc.rpc("my_tryal_hour_summary");
      if (cancelled || r.error) return;
      const row = (Array.isArray(r.data) ? r.data[0] : r.data) as TryalHourSummary | undefined;
      if (!row || !row.night || !(row.posts > 0)) return;
      // only last night's or tonight's, and only once
      const today = nightKey(new Date());
      const y = new Date();
      y.setDate(y.getDate() - 1);
      if (row.night !== today && row.night !== nightKey(y)) return;
      const seenKey = `tryal:thSummarySeen:${userId}`;
      if ((await AsyncStorage.getItem(seenKey).catch(() => null)) === row.night) return;
      if (!cancelled) setSummary(row);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, due, summary]);

  if (!summary) return null;
  const close = () => {
    void AsyncStorage.setItem(`tryal:thSummarySeen:${userId}`, summary.night).catch(() => {});
    setSummary(null);
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close">
        <Pressable style={styles.card} onPress={() => {}}>
          <UiText style={styles.cardKicker}>YOUR TRYAL HOUR</UiText>
          <UiText style={styles.cardTitle}>{summaryHeadline(summary)}</UiText>
          <View style={styles.lines}>
            {summaryLines(summary).map((l) => (
              <UiText key={l} style={styles.line}>
                {l}
              </UiText>
            ))}
          </View>
          <UiText style={styles.cardFoot}>Same time tomorrow: 8 PM. Try something different.</UiText>
          <Pressable onPress={close} style={styles.btn} accessibilityRole="button">
            <UiText style={styles.btnText}>See you at 8</UiText>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginLeft: 16,
    marginTop: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    maxWidth: "92%",
  },
  pillIdle: { backgroundColor: "rgba(0,0,0,0.35)" },
  pillLive: { backgroundColor: theme.accent },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#fff" },
  pillText: { color: "rgba(255,255,255,0.9)", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  pillTextLive: { color: "#fff", fontWeight: "800" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", padding: 24 },
  card: { width: "100%", maxWidth: 360, backgroundColor: "#F4F2EC", borderRadius: 22, padding: 22, gap: 10 },
  cardKicker: { color: theme.accent, fontSize: 12, fontWeight: "800", letterSpacing: 1 },
  cardTitle: { color: "#121212", fontSize: 22, fontWeight: "800" },
  lines: { gap: 4, marginTop: 2 },
  line: { color: "#121212", fontSize: 16, fontWeight: "600" },
  cardFoot: { color: "#6B6B6B", fontSize: 14, marginTop: 4 },
  btn: { marginTop: 6, backgroundColor: theme.accent, borderRadius: 999, paddingVertical: 13, alignItems: "center" },
  btnText: { color: "#fff", fontSize: 16, fontWeight: "800" },
});
