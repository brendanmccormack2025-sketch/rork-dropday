import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Check, ChevronLeft } from "lucide-react-native";

import CaptionsExplainer from "@/components/CaptionsExplainer";
import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { getAutoEditEnabled } from "@/lib/autoEditSettings";
import { recordBreadcrumb } from "@/lib/clientErrors";
import {
  EDIT_FEATURES,
  EDIT_OPTIONS,
  appliesNothing,
  choiceFor,
  encodeEditChoice,
  needsTranscription,
  type EditChoice,
  type EditFeature,
  type EditMode,
} from "@/lib/editChoice";
import { needsSpeechPrimer, primeSpeechPermission, skipSpeechPrimer } from "@/lib/speechPermission";

/**
 * Between picking / recording a video and the editor: how should it be edited? Nothing runs on the video here; the
 * editor starts only the edits chosen (lib/editChoice.ts). The source is untouched either way: back from the editor
 * returns here to choose again, and the editor's own "Keep original" and undo still work.
 * Params are passed through to /edit unchanged, plus `edit`.
 */
export default function EditChoiceScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  // The screen's own insets (not SafeAreaView): in a full-screen modal SafeAreaView could report no top inset, which
  // put the back button under the clock where it could not be tapped.
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<Record<string, string>>();
  const [mode, setMode] = useState<EditMode | null>(null);
  const [custom, setCustom] = useState<Record<EditFeature, boolean>>({ silence: true, cleanup: true, captions: true });
  const [autoSilence, setAutoSilence] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [primerFor, setPrimerFor] = useState<EditChoice | null>(null);

  useEffect(() => {
    // "Auto-edit my videos" (Settings) stays the default for pause removal in the AI edit and in Customize.
    getAutoEditEnabled()
      .then((on) => {
        setAutoSilence(on);
        setCustom((c) => ({ ...c, silence: on }));
      })
      .catch(() => {});
  }, []);

  // Back from the editor: the screen can be used again (to change the choice).
  useFocusEffect(
    useCallback(() => {
      busyRef.current = false;
      setBusy(false);
    }, []),
  );

  const openEditor = useCallback(
    (choice: EditChoice) => {
      const effective = choice.mode === "custom" && appliesNothing(choice) ? choiceFor("original") : choice;
      recordBreadcrumb("editChoice: open editor", { edit: encodeEditChoice(effective) });
      const { edit: _old, ...pass } = params;
      router.push({ pathname: "/edit", params: { ...pass, edit: encodeEditChoice(effective) } });
    },
    [params, router],
  );

  const onContinue = useCallback(async () => {
    if (!mode || busyRef.current) return; // one request at a time
    busyRef.current = true;
    setBusy(true);
    const choice = choiceFor(mode, custom, autoSilence);
    try {
      // Captions and cleanup need on-device speech recognition: the one-time explainer + system prompt comes here,
      // before the editor, and only when an edit that needs it was chosen.
      if (needsTranscription(choice) && (await needsSpeechPrimer())) {
        setPrimerFor(choice);
        return; // continues in afterPrimer
      }
      openEditor(choice);
    } catch {
      openEditor(choice);
    }
  }, [mode, custom, autoSilence, openEditor]);

  const afterPrimer = useCallback(
    async (allow: boolean) => {
      const choice = primerFor;
      setPrimerFor(null);
      if (allow) await primeSpeechPermission();
      else await skipSpeechPrimer(); // the editor still opens; it works without speech
      if (choice) openEditor(choice);
    },
    [primerFor, openEditor],
  );

  const back = () => {
    if (busyRef.current) return;
    if (navigation.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };

  const customChoice = choiceFor("custom", custom, autoSilence);
  const continueLabel =
    mode === "original" || (mode === "custom" && appliesNothing(customChoice))
      ? "Continue with original"
      : mode
        ? "Start editing"
        : "Choose an option";

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <Pressable onPress={back} style={styles.backBtn} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft color={theme.text} size={26} strokeWidth={2.2} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <UiText weight={800} style={styles.title}>
          How should we edit?
        </UiText>
        <UiText style={styles.subtitle}>Your original is always kept. You can come back and change this.</UiText>

        <View style={styles.list}>
          {EDIT_OPTIONS.map((o) => {
            const selected = mode === o.mode;
            return (
              <View key={o.mode} style={[styles.option, selected && styles.optionSelected]}>
                <Pressable
                  onPress={() => !busy && setMode(o.mode)}
                  style={({ pressed }) => [styles.optionHead, pressed && { opacity: 0.7 }]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: busy }}
                  accessibilityLabel={o.title}
                  accessibilityHint={o.body}
                >
                  <View style={styles.optionCopy}>
                    <UiText weight={700} style={styles.optionTitle}>
                      {o.title}
                    </UiText>
                    <UiText style={styles.optionBody}>{o.body}</UiText>
                  </View>
                  <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <Check color="#fff" size={13} strokeWidth={3} /> : null}</View>
                </Pressable>
                {o.mode === "custom" && selected ? (
                  <View style={styles.features}>
                    {EDIT_FEATURES.map((f) => (
                      <View key={f.key} style={styles.feature}>
                        <View style={{ flex: 1, gap: 2 }}>
                          <UiText weight={700} style={styles.featureTitle}>
                            {f.title}
                          </UiText>
                          <UiText style={styles.featureBody}>{f.body}</UiText>
                        </View>
                        <Switch
                          value={custom[f.key]}
                          onValueChange={(v) => setCustom((c) => ({ ...c, [f.key]: v }))}
                          disabled={busy}
                          trackColor={{ true: theme.accent, false: theme.border }}
                          thumbColor="#fff"
                          ios_backgroundColor={theme.border}
                          accessibilityLabel={f.title}
                        />
                      </View>
                    ))}
                    {appliesNothing(customChoice) ? <UiText style={styles.featureNote}>Nothing selected: your video stays as it is.</UiText> : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
        <UiText style={styles.footnote}>Edits happen on your phone. Nothing is uploaded until you post.</UiText>
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          onPress={() => void onContinue()}
          disabled={!mode || busy}
          style={({ pressed }) => [styles.cta, (!mode || busy) && styles.ctaDisabled, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !mode || busy, busy }}
        >
          {busy ? <ActivityIndicator color="#fff" /> : <UiText weight={700} style={styles.ctaText}>{continueLabel}</UiText>}
        </Pressable>
      </View>
      <CaptionsExplainer visible={primerFor !== null} onContinue={() => void afterPrimer(true)} onNotNow={() => void afterPrimer(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  header: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  backBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24 },
  title: { fontSize: 28, lineHeight: 34, letterSpacing: -0.6, color: theme.text },
  subtitle: { fontSize: 15, lineHeight: 21, color: theme.textMuted, marginTop: 6, marginBottom: 24 },
  list: { gap: 10 },
  option: { backgroundColor: theme.card, borderRadius: 16, borderWidth: 1.5, borderColor: theme.border, overflow: "hidden" },
  optionSelected: { borderColor: theme.text },
  optionHead: { flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 18, paddingVertical: 16 },
  optionCopy: { flex: 1, gap: 4 },
  optionTitle: { fontSize: 16, color: theme.text },
  optionBody: { fontSize: 14, lineHeight: 19, color: theme.textMuted },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: theme.border, alignItems: "center", justifyContent: "center" },
  radioOn: { backgroundColor: theme.text, borderColor: theme.text },
  features: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, marginHorizontal: 18, paddingVertical: 4 },
  feature: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  featureTitle: { fontSize: 15, color: theme.text },
  featureBody: { fontSize: 13, lineHeight: 18, color: theme.textMuted },
  featureNote: { fontSize: 13, color: theme.textDim, paddingBottom: 10 },
  footnote: { fontSize: 12, color: theme.textDim, textAlign: "center", marginTop: 20 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  cta: { backgroundColor: theme.accent, borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center" },
  ctaDisabled: { opacity: 0.35 },
  ctaText: { color: "#fff", fontSize: 16 },
});
