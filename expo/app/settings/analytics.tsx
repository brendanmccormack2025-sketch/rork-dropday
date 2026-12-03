import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { BarChart3, ChevronLeft } from "lucide-react-native";

import { theme } from "@/constants/theme";
import UiText from "@/components/UiText";
import { supabase } from "@/lib/supabase";
import { fetchMyLinkTaps } from "@/lib/postLinkOpen";
import { useAuth } from "@/providers/AuthProvider";
import {
  VERDICT_LABEL,
  filterResults,
  pct,
  summarize,
  tipFor,
  type ResultFilter,
  type TrialResult,
} from "@/lib/trialResults";

const FILTERS: { key: ResultFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "survived", label: "Survived" },
  { key: "failed", label: "Didn't make it" },
  { key: "unjudged", label: "Not enough views" },
];

const VERDICT_COLOR = { survived: theme.success, failed: theme.danger, unjudged: theme.textMuted } as const;

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Settings → Analytics. Private: the creator's own posts that went on Tryal, survived or not, with what strangers did.
 * Failed posts are deleted from the app, but their numbers stay here (trial_results, migration-trial-results.sql).
 */
export default function AnalyticsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { user } = useAuth();
  const [filter, setFilter] = useState<ResultFilter>("all");

  const { data: rows = [], isLoading, isError } = useQuery({
    queryKey: ["trial-results", user?.id],
    enabled: !!user?.id,
    staleTime: 30_000,
    queryFn: async (): Promise<TrialResult[]> => {
      const { data, error } = await supabase
        .from("trial_results")
        .select("post_id, verdict, caption, thumbnail_url, posted_at, decided_at, strangers, watched, finished, liked, reacted, shared")
        .order("decided_at", { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      return (data ?? []) as TrialResult[];
    },
  });

  // link taps per post (post links): only posts that had a link have any
  const { data: taps = {} } = useQuery({
    queryKey: ["link-taps", user?.id],
    enabled: !!user?.id,
    staleTime: 30_000,
    queryFn: () => fetchMyLinkTaps(null),
  });

  const totals = useMemo(() => summarize(rows), [rows]);
  const shown = useMemo(() => filterResults(rows, filter), [rows, filter]);

  const renderItem = ({ item }: { item: TrialResult }) => {
    const tip = tipFor(item);
    const finishPct = pct(item.finished, item.strangers);
    const canOpen = item.verdict === "survived";
    return (
      <Pressable
        disabled={!canOpen}
        onPress={() => router.push(`/post/${item.post_id}/reaction-tree` as never)}
        style={({ pressed }) => [styles.card, pressed && canOpen && { opacity: 0.7 }]}
      >
        <View style={styles.cardTop}>
          {item.thumbnail_url && item.verdict !== "failed" ? (
            <Image source={{ uri: item.thumbnail_url }} style={styles.thumb} contentFit="cover" />
          ) : (
            <View style={[styles.thumb, styles.thumbEmpty]} />
          )}
          <View style={styles.cardInfo}>
            <View style={[styles.pill, { borderColor: VERDICT_COLOR[item.verdict] }]}>
              <UiText style={[styles.pillText, { color: VERDICT_COLOR[item.verdict] }]}>{VERDICT_LABEL[item.verdict]}</UiText>
            </View>
            <UiText style={styles.caption} numberOfLines={2}>
              {item.caption?.trim() ? item.caption : "No caption"}
            </UiText>
            <UiText style={styles.date}>Posted {shortDate(item.posted_at)} · decided {shortDate(item.decided_at)}</UiText>
          </View>
        </View>
        <View style={styles.stats}>
          <Stat value={item.strangers} label="saw it" />
          <Stat value={item.finished} label={finishPct === null ? "finished" : `finished (${finishPct}%)`} />
          <Stat value={item.liked} label="liked" />
          <Stat value={item.reacted} label="reacted" />
        </View>
        {taps[item.post_id] ? (
          <UiText style={styles.date}>
            {taps[item.post_id]} {taps[item.post_id] === 1 ? "person" : "people"} tapped your link
          </UiText>
        ) : null}
        {tip ? <UiText style={styles.tip}>{tip}</UiText> : null}
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      <SafeAreaView edges={["top"]} style={styles.safe}>
        <View style={styles.header}>
          <Pressable
            onPress={() => (navigation.canGoBack() ? router.back() : router.replace("/settings"))}
            style={styles.backBtn}
            hitSlop={8}
          >
            <ChevronLeft color={theme.text} size={22} strokeWidth={2.5} />
          </Pressable>
          <UiText style={styles.headerTitle}>Analytics</UiText>
          <View style={styles.headerSpacer} />
        </View>

        {isLoading ? (
          <View style={styles.centerWrap}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : isError ? (
          <View style={styles.centerWrap}>
            <UiText style={styles.emptyTitle}>Couldn't load your results</UiText>
            <UiText style={styles.emptySub}>Check your connection and try again.</UiText>
          </View>
        ) : rows.length === 0 ? (
          <View style={styles.centerWrap}>
            <BarChart3 color={theme.textDim} size={40} strokeWidth={1.5} />
            <UiText style={styles.emptyTitle}>No results yet</UiText>
            <UiText style={styles.emptySub}>
              Put a post on Tryal. When strangers have decided, you'll see here whether it survived and what they did.
            </UiText>
          </View>
        ) : (
          <FlatList
            data={shown}
            keyExtractor={(r) => r.post_id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
            ListHeaderComponent={
              <View style={styles.headWrap}>
                <View style={styles.summary}>
                  <Stat value={totals.survived} label="survived" big />
                  <Stat value={totals.failed} label="didn't make it" big />
                  <Stat value={totals.survivalRate === null ? "–" : `${totals.survivalRate}%`} label="survival rate" big />
                </View>
                <UiText style={styles.privateNote}>Only you can see this. Posts that didn't make it are removed from Tryal, but their numbers stay here.</UiText>
                <View style={styles.filters}>
                  {FILTERS.map((f) => (
                    <Pressable
                      key={f.key}
                      onPress={() => setFilter(f.key)}
                      style={[styles.chip, filter === f.key && styles.chipOn]}
                    >
                      <UiText style={[styles.chipText, filter === f.key && styles.chipTextOn]}>{f.label}</UiText>
                    </Pressable>
                  ))}
                </View>
              </View>
            }
            ListEmptyComponent={<UiText style={[styles.emptySub, { marginTop: 24 }]}>Nothing here yet.</UiText>}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

function Stat({ value, label, big }: { value: number | string; label: string; big?: boolean }) {
  return (
    <View style={styles.stat}>
      <UiText style={big ? styles.statValueBig : styles.statValue}>{String(value)}</UiText>
      <UiText style={styles.statLabel}>{label}</UiText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  safe: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingVertical: 10 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle: { color: theme.text, fontSize: 17, fontWeight: "900" as const, letterSpacing: -0.3 },
  headerSpacer: { width: 40 },
  listContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },

  headWrap: { gap: 12, marginBottom: 14 },
  summary: { flexDirection: "row", backgroundColor: theme.card, borderRadius: 16, paddingVertical: 14, borderWidth: 1, borderColor: "rgba(10,10,10,0.07)" },
  privateNote: { color: theme.textDim, fontSize: 12, lineHeight: 17 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: theme.border },
  chipOn: { backgroundColor: theme.text, borderColor: theme.text },
  chipText: { color: theme.textMuted, fontSize: 12, fontWeight: "700" as const },
  chipTextOn: { color: "#fff" },

  card: { backgroundColor: theme.card, borderRadius: 16, padding: 14, gap: 12, borderWidth: 1, borderColor: "rgba(10,10,10,0.07)" },
  cardTop: { flexDirection: "row", gap: 12 },
  thumb: { width: 54, height: 72, borderRadius: 10, backgroundColor: theme.bg },
  thumbEmpty: { borderWidth: 1, borderColor: theme.border },
  cardInfo: { flex: 1, gap: 5 },
  pill: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 11, fontWeight: "800" as const },
  caption: { color: theme.text, fontSize: 14, fontWeight: "700" as const },
  date: { color: theme.textDim, fontSize: 11 },
  stats: { flexDirection: "row" },
  stat: { flex: 1, alignItems: "center", gap: 2 },
  statValue: { color: theme.text, fontSize: 16, fontWeight: "900" as const },
  statValueBig: { color: theme.text, fontSize: 22, fontWeight: "900" as const },
  statLabel: { color: theme.textMuted, fontSize: 11, textAlign: "center" },
  tip: { color: theme.textMuted, fontSize: 12, lineHeight: 17, backgroundColor: theme.bg, borderRadius: 10, padding: 10 },

  centerWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 40 },
  emptyTitle: { color: theme.text, fontSize: 16, fontWeight: "900" as const, textAlign: "center" },
  emptySub: { color: theme.textDim, fontSize: 13, lineHeight: 19, textAlign: "center" },
});
