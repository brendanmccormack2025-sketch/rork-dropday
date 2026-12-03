import React, { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Switch, TextInput, View } from "react-native";

import UiText from "@/components/UiText";
import PostLinkPill from "@/components/PostLinkPill";
import { theme } from "@/constants/theme";
import { KIND_TEXT, LABEL_MAX, cleanLabel, linkKind, normalizePostLink, type PostLink } from "@/lib/postLink";

type Props = {
  visible: boolean;
  value: PostLink | null;
  onSave: (link: PostLink | null) => void;
  onClose: () => void;
};

/**
 * "Add a link" on the Post screen: paste a link, Tryal picks the icon and button text; an optional label of your own
 * (24 characters) and a Sponsored switch for paid promotions. One link per post.
 */
export default function PostLinkSheet({ visible, value, onSave, onClose }: Props) {
  const [url, setUrl] = useState(value?.url ?? "");
  const [label, setLabel] = useState(value?.label ?? "");
  const [sponsored, setSponsored] = useState(value?.sponsored ?? false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) return;
    setUrl(value?.url ?? "");
    setLabel(value?.label ?? "");
    setSponsored(value?.sponsored ?? false);
    setError(null);
  }, [visible, value]);

  const parsed = useMemo(() => (url.trim() ? normalizePostLink(url) : null), [url]);
  const preview: PostLink | null = parsed && "url" in parsed ? { url: parsed.url, label: cleanLabel(label), sponsored } : null;
  const placeholderLabel = preview ? KIND_TEXT[linkKind(preview.url)].pill : "Shop now";

  const save = () => {
    const r = normalizePostLink(url);
    if ("error" in r) {
      setError(r.error);
      return;
    }
    onSave({ url: r.url, label: cleanLabel(label), sponsored });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <UiText style={styles.title}>Add a link</UiText>
          <UiText style={styles.hint}>Promote your YouTube video, shop, music or tickets. It shows on your post and gets the spotlight in its last seconds.</UiText>

          <TextInput
            value={url}
            onChangeText={(t) => {
              setUrl(t);
              setError(null);
            }}
            placeholder="youtube.com/watch?v=..."
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
            accessibilityLabel="Link"
          />
          <TextInput
            value={label}
            onChangeText={(t) => setLabel(t.slice(0, LABEL_MAX))}
            placeholder={`Label (optional): ${placeholderLabel}`}
            placeholderTextColor={theme.textMuted}
            maxLength={LABEL_MAX}
            style={styles.input}
            accessibilityLabel="Label"
          />
          <View style={styles.row}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <UiText style={styles.rowLabel}>Sponsored</UiText>
              <UiText style={styles.rowHint}>Turn on if you're paid to promote it.</UiText>
            </View>
            <Switch
              value={sponsored}
              onValueChange={setSponsored}
              trackColor={{ false: theme.border, true: theme.accent }}
              thumbColor="#fff"
              ios_backgroundColor={theme.border}
              accessibilityLabel="Sponsored"
            />
          </View>

          {error ? <UiText style={styles.error}>{error}</UiText> : null}
          {preview ? (
            <View style={styles.previewBox}>
              <PostLinkPill link={preview} spotlight={false} onPress={() => {}} />
            </View>
          ) : null}

          <View style={styles.buttons}>
            {value ? (
              <Pressable onPress={() => onSave(null)} style={[styles.btn, styles.btnGhost]} accessibilityRole="button">
                <UiText style={styles.btnGhostText}>Remove</UiText>
              </Pressable>
            ) : (
              <Pressable onPress={onClose} style={[styles.btn, styles.btnGhost]} accessibilityRole="button">
                <UiText style={styles.btnGhostText}>Cancel</UiText>
              </Pressable>
            )}
            <Pressable onPress={save} style={[styles.btn, styles.btnMain]} accessibilityRole="button">
              <UiText style={styles.btnMainText}>Save link</UiText>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: theme.bgElevated, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 34, gap: 12 },
  title: { color: theme.text, fontSize: 20, fontWeight: "800" },
  hint: { color: theme.textMuted, fontSize: 14, lineHeight: 20 },
  input: {
    color: theme.text,
    fontSize: 16,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  row: { flexDirection: "row", alignItems: "center" },
  rowLabel: { color: theme.text, fontSize: 15, fontWeight: "700" },
  rowHint: { color: theme.textMuted, fontSize: 13 },
  error: { color: theme.danger, fontSize: 14 },
  previewBox: { backgroundColor: "#2a2622", borderRadius: 12, padding: 12 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 4 },
  btn: { flex: 1, borderRadius: 999, paddingVertical: 13, alignItems: "center" },
  btnGhost: { borderWidth: 1, borderColor: theme.border },
  btnGhostText: { color: theme.text, fontSize: 15, fontWeight: "700" },
  btnMain: { backgroundColor: theme.accent },
  btnMainText: { color: "#fff", fontSize: 15, fontWeight: "800" },
});
