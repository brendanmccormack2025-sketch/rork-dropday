import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Camera, Images, X } from "lucide-react-native";
import { useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import * as Haptics from "expo-haptics";

import UiText from "@/components/UiText";
import PostingBlockedView from "@/components/PostingBlockedView";
import { theme } from "@/constants/theme";
import { parseCreatorStatus, postingBlock } from "@/lib/creatorStatus";
import { usePosts } from "@/providers/PostsProvider";
import { MAX_VIDEO_SECONDS } from "@/hooks/useCameraRecorder";
import { launchLibraryWithRetry } from "@/lib/pickerRetry";
import { wantsEditChoice } from "@/lib/editChoice";
import { createAfterSheetClose } from "@/lib/afterSheetClose";
import { PICKER_ERROR_MESSAGES, classifyPickerError } from "@/lib/pickerErrors";

/** Mirrors the Clip shape the camera flow hands to /edit — same pipeline. */
type PickedClip = {
  id: string;
  uri: string;
  type: "image" | "video";
  durationMs?: number;
};

let clipSeq = 0;
function newClipId(): string {
  clipSeq += 1;
  return `clip-${Date.now()}-${clipSeq}`;
}

type PostChoiceSheetProps = {
  visible: boolean;
  onClose: () => void;
};

export default function PostChoiceSheet({ visible, onClose }: PostChoiceSheetProps) {
  const router = useRouter();
  const [isPicking, setIsPicking] = useState<boolean>(false);
  const [isRetrying, setIsRetrying] = useState<number>(0);

  // The camera and the editor open only after this sheet has finished closing (lib/afterSheetClose.ts): opening them
  // while it is still sliding away is what froze the screen.
  const afterCloseRef = useRef(createAfterSheetClose());

  const openCamera = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    afterCloseRef.current.queue(() => router.push("/camera"), onClose);
  }, [onClose, router]);

  // The error alert's "Try again" reopens the picker.
  const openLibraryRef = useRef<(photoCompatible?: boolean) => void>(() => {});

  // photoCompatible: the retry after an unreadable photo. Only photos are offered and
  // iOS converts them to a readable (JPEG) representation; video options are untouched.
  // Cancel while "Getting your video..." is showing: the native pick cannot be
  // aborted, so its result is ignored. pendingRef stops a new pick until it ends.
  const cancelledRef = useRef(false);
  const pendingRef = useRef(false);

  const openLibrary = useCallback(async (photoCompatible?: boolean) => {
    if (isPicking || pendingRef.current) return;
    cancelledRef.current = false;
    pendingRef.current = true;
    setIsPicking(true);
    setIsRetrying(0);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photo library access needed",
          "Allow access to your photo library to import a photo or video for your post.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Open Settings",
              onPress: () => {
                if (Platform.OS === "ios") {
                  Linking.openURL("app-settings:").catch(() => {});
                } else {
                  Linking.openSettings().catch(() => {});
                }
              },
            },
          ],
        );
        return;
      }

      const result = await launchLibraryWithRetry({
        mediaTypes: photoCompatible ? ["images"] : ["images", "videos"],
        // Videos: hand over the file exactly as it is in Photos ("Current"). The default ("Automatic") lets iOS
        // convert an iPhone's HEVC video to H.264 first, which took a long time for longer clips; the editor reads
        // HEVC fine, like the camera's own recordings. A photo that failed to read is retried as "Compatible".
        preferredAssetRepresentationMode: photoCompatible
          ? ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible
          : ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
        allowsMultipleSelection: false,
        quality: 1,
        videoMaxDuration: MAX_VIDEO_SECONDS,
        // Without this, iCloud-hosted assets fail with PHPhotosErrorDomain 3164
        // (NETWORK_ACCESS_REQUIRED) — the native default is false.
        shouldDownloadFromNetwork: true,
      }, (attempt) => setIsRetrying(attempt));
      if (cancelledRef.current || result.canceled || result.assets.length === 0) return;

      const asset = result.assets[0];
      const isVideo = asset.type === "video";

      // Keep the editing pipeline identical to camera content: videos longer
      // than the camera's hard cap can't be produced by the recorder, so
      // reject them here instead of feeding /edit something new.
      // expo-image-picker returns duration in MILLISECONDS — compare against
      // the cap converted to ms, not the raw seconds value.
      if (isVideo && (asset.duration ?? 0) > MAX_VIDEO_SECONDS * 1000) {
        Alert.alert(
          "Video too long",
          `Clips can be up to ${MAX_VIDEO_SECONDS / 60} minutes. Trim the video in your photo library and try again.`,
        );
        return;
      }

      const clip: PickedClip = {
        id: newClipId(),
        uri: asset.uri,
        type: isVideo ? "video" : "image",
        ...(isVideo && asset.duration
          ? { durationMs: Math.round(asset.duration) } // already milliseconds
          : {}),
      };

      // A video: how to edit it is chosen first (nothing is edited before that). A photo goes straight to the editor.
      afterCloseRef.current.queue(
        () =>
          router.push({
            pathname: wantsEditChoice({ clips: [clip] }) ? "/edit-choice" : "/edit",
            params: { clips: JSON.stringify([clip]) },
          }),
        onClose,
      );
    } catch (e) {
      if (__DEV__) console.log("[PostChoiceSheet] picker error:", e);
      const kind = classifyPickerError(e);
      if (kind === "cancelled" || cancelledRef.current) return;
      const buttons =
        kind === "no_permission"
          ? [
              { text: "Cancel", style: "cancel" as const },
              {
                text: "Open Settings",
                onPress: () => {
                  if (Platform.OS === "ios") Linking.openURL("app-settings:").catch(() => {});
                  else Linking.openSettings().catch(() => {});
                },
              },
            ]
          : [
              { text: "Cancel", style: "cancel" as const },
              {
                text: "Try again",
                onPress: () => openLibraryRef.current(kind === "unreadable_photo"),
              },
            ];
      Alert.alert("Library", PICKER_ERROR_MESSAGES[kind], buttons);
    } finally {
      pendingRef.current = false;
      setIsPicking(false);
      setIsRetrying(0);
    }
  }, [isPicking, onClose, router]);
  openLibraryRef.current = openLibrary;

  // A graduated or restricted creator cannot start a new post: the entry shows why instead of the options.
  const { myProfile } = usePosts();
  const block = postingBlock(parseCreatorStatus(myProfile?.creator_status));

  // The speech permission (captions and AI cleanup need it) is asked on the edit-choice screen, and only when an edit
  // that needs it is chosen (app/edit-choice.tsx).
  const choose = useCallback(async (which: "camera" | "library") => {
    if (which === "camera") openCamera();
    else void openLibrary();
  }, [openCamera, openLibrary]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
      onDismiss={() => afterCloseRef.current.onDismiss()}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          {block ? (
            <PostingBlockedView block={block} onClose={onClose} />
          ) : (
          <>
          <UiText weight={800} style={styles.title}>
            Create
          </UiText>

          <Pressable
            onPress={() => void choose("camera")}
            style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
            android_ripple={null}
          >
            <View style={styles.optionIcon}>
              <Camera color={theme.accent} size={22} />
            </View>
            <View style={styles.optionCopy}>
              <UiText weight={700} style={styles.optionTitle}>
                Camera
              </UiText>
              <UiText style={styles.optionSubtitle}>Record a new post</UiText>
            </View>
          </Pressable>

          <Pressable
            onPress={() => void choose("library")}
            disabled={isPicking}
            style={({ pressed }) => [
              styles.option,
              pressed && styles.optionPressed,
              isPicking && styles.optionDisabled,
            ]}
            android_ripple={null}
          >
            <View style={styles.optionIcon}>
              {isPicking ? (
                <ActivityIndicator color={theme.accent} size="small" />
              ) : (
                <Images color={theme.accent} size={22} />
              )}
            </View>
            <View style={styles.optionCopy}>
              <UiText weight={700} style={styles.optionTitle}>
                Camera Roll
              </UiText>
              <UiText style={styles.optionSubtitle}>
                {isPicking
                  ? isRetrying >= 3
                    ? "Almost there…"
                    : isRetrying >= 2
                    ? "Still downloading, trying again…"
                    : "Downloading from iCloud…"
                  : "Choose a photo or video from your library"}
              </UiText>
            </View>
          </Pressable>

          {isPicking && (
            <View style={styles.gettingOverlay}>
              <ActivityIndicator color={theme.accent} />
              <UiText weight={700} style={styles.gettingText}>
                Getting your video...
              </UiText>
              <Pressable
                onPress={() => {
                  cancelledRef.current = true;
                  setIsPicking(false);
                  setIsRetrying(0);
                }}
                hitSlop={10}
              >
                <UiText weight={700} style={styles.cancelText}>
                  Cancel
                </UiText>
              </Pressable>
            </View>
          )}

          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.cancel, pressed && styles.optionPressed]}
            android_ripple={null}
          >
            <X color={theme.textDim} size={18} />
            <UiText weight={700} style={styles.cancelText}>
              Cancel
            </UiText>
          </Pressable>
          </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10, 10, 10, 0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 36,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.border,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.border,
    marginBottom: 14,
  },
  title: {
    fontSize: 26,
    letterSpacing: -0.5,
    color: theme.text,
    marginBottom: 14,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: theme.bg,
    marginBottom: 10,
    minHeight: 76,
  },
  optionPressed: {
    opacity: 0.7,
  },
  optionDisabled: {
    opacity: 0.6,
  },
  optionIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(232,41,28,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  optionCopy: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    fontSize: 17,
    color: theme.text,
  },
  optionSubtitle: {
    fontSize: 13,
    color: theme.textDim,
  },
  cancel: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    minHeight: 48,
  },
  gettingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    backgroundColor: theme.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  gettingText: {
    fontSize: 16,
    color: theme.text,
  },
  cancelText: {
    fontSize: 15,
    color: theme.textDim,
  },
});
