import { rememberedLatency, saveLatency } from "@/lib/autoEdit/latencyMemory";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { reactionTooLong } from "@/lib/cameraSegments";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Share,
  Switch,
  TouchableOpacity,
  View,
  Dimensions,
  Keyboard,
} from "react-native";
import UiText from "@/components/UiText";
import { FadeView, PlayIndicator, PreviewStatusChip } from "@/components/EditorChromeBits";
import EditorTransport from "@/components/EditorTransport";
import { CHROME_AWAKE_MS, chromeFade, newTextPlacement, overlayScreenRect, toolColumnLeft } from "@/lib/editorFade";
import { CAPTIONS_EDIT_BAR_HEIGHT, E_BAR, E_NEXT, E_READY, E_TOOLS, E_TOP_BAR, captionLift, chromeVisibility, editorRects } from "@/lib/editorChrome";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReAnimated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useRouter, useLocalSearchParams, useNavigation } from "expo-router";
import { VideoView, useVideoPlayer, createVideoPlayer, type VideoPlayer } from "expo-video";
import { useVideoStatusFeed, type VideoPlaybackStatus } from "@/hooks/useVideoStatusFeed";
import { documentDirectory, getInfoAsync, makeDirectoryAsync, copyAsync, deleteAsync, readDirectoryAsync } from "@/lib/fileSystemCompat";
import { draftLeftovers, stagedCopiesToDelete } from "@/lib/storageCleanupCore";
import { leaveAfterPost, type NavLike } from "@/lib/afterPostNav";
import { STUCK_MS, WATCH_EVERY_MS, playbackWatchTicks, replayPlaysDirectly, shortUri } from "@/lib/playbackWatch";
import { newSeamStats, recordSeam, seamSummary } from "@/lib/seamStats";
import { ensurePlaybackAudio } from "@/lib/audioSession";
import { waitForFileReady } from "@/lib/waitForFileReady";
import * as Haptics from "expo-haptics";
import {
  Play,
  ArrowLeft,
  Type,
  Trash2,
  Scissors,
  Split,
  Undo2,
  Redo2,
  Pencil,
  Sparkles,
  Captions,
  Grid3x3,
} from "lucide-react-native";

import { getThumbnailAsync } from "expo-video-thumbnails";
import { showAlert } from "@/lib/showAlert";
import { supabase } from "@/lib/supabase";
import { OWNER_USER_ID, isDebugOwner, isInternalTester } from "@/constants/debug";
import CaptionsExplainer from "@/components/CaptionsExplainer";
import CaptionEditBar from "@/components/CaptionEditBar";
import { changeCaptionDraft, discardCaptionDraft, finishCaptionDraft, startCaptionDraft, type CaptionDraft } from "@/lib/captionDraft";
import CaptionPreview from "@/components/CaptionPreview";
import FeedSafeZones from "@/components/FeedSafeZones";
import { defaultCaptionStyle } from "@/lib/transcription/captionStyle";
import { guidesVisible } from "@/lib/guides";
import { cancelTextEdit, textOverlaysForSave } from "@/lib/textOverlayStyle";
import { MERGE_FAILED_TEXT, MERGE_PREPARING_TEXT, MERGE_TRY_AGAIN_TEXT, mergeVideoClips, shouldMerge } from "@/lib/mergeClips";
import { renderMerge } from "@/lib/mergeNative";
import { captionLookKey, drawCaptionsLive, lookSignature } from "@/lib/previewFreshness";
import { backAction, initialStep, nextStep, selectionBarSide, stepLayout, videoTapAction, type EditorStep } from "@/lib/editorFlow";
import { DEFAULT_TEXT_OVERLAY_POS, TEXT_MAX_WIDTH, VIDEO_ASPECT, computeCoverCrop, feedAspect, fitFrame, frameToFrac } from "@/lib/feedLayout";
import { useCaptions } from "@/lib/transcription/useCaptions";
import { applyPlayerDuration, fileLengthMs, setFileLengthMs } from "@/lib/clipBounds";
import { blocksAutoCuts, cutRangesOf, describeClips, summarizePlan } from "@/lib/autoEdit/planSummary";
import { measureClips, probeFileLengthMs } from "@/lib/clipMeasure";
import { buildRenderEdit, renderForPost, renderSkipReason, renderTimeoutMs, type RenderedEdit } from "@/lib/renderAtPost";
import { formatRenderStats, recordRenderStats, reportRender } from "@/lib/renderReport";
import type { CaptionStyle } from "@/lib/editModel";
import type { WordEdits } from "@/lib/transcription/captionLines";
import { settleCaptionsForPost } from "@/lib/postWait";
import { aiEditorFeatures } from "@/lib/autoEdit/rollout";
import { postRenderSource } from "@/lib/renderSignature";
import CaptionStyleSheet, { type CaptionLookPatch } from "@/components/CaptionStyleSheet";
import { resetCaptionLook, usableCaptionStyle, withCaptionLook } from "@/lib/transcription/captionStyle";
import { supportedFontNames, supportsCaptionFont, supportsTextOutline, supportsTextOverlays } from "@/modules/video-render";
import { RENDER_FINAL_IDLE_MS, RenderAhead, type AheadState } from "@/lib/renderAhead";
import { cancelRender } from "@/modules/video-render";
import { recordClientError, recordBreadcrumb, recordMetric } from "@/lib/clientErrors";
import { POST_FAILED_TEXT, renderWithCaptionFallback, safePost, type RenderStepResult } from "@/lib/safePost";
import type { EditOverlay } from "@/lib/editModel";
import { stageExportFallback, startPostExport } from "@/lib/exportEdit";
import { AUTO_EDIT_WINDOW_MS, autoEdit, mergeKeepRanges, planSilenceTrim } from "@/lib/ai/autoEdit";
import { analysis } from "@/lib/autoEdit/analysis";
import {
  mergePlan,
  newEditState,
  renderClipsOf,
  clearCaptionStyle,
  setCaptionEdits,
  setCaptionStyle,
  setCategoryEnabled,
  appliedCutRanges,
  mapNonCutDecisions,
  protectionReport,
  setStates,
  type Decision,
  type EditState,
} from "@/lib/autoEdit/decisions";
import CutsSheet from "@/components/CutsSheet";
import CaptionsSheet from "@/components/CaptionsSheet";
import MarkerSheet from "@/components/MarkerSheet";
import { MANUAL_EDIT_CONFIRM_MESSAGE, guardManualEdits, timelineMatchesState } from "@/lib/autoEdit/confirm";
import { addManualCut, addSplit, protectedRangesOf } from "@/lib/autoEdit/decisions";
import { planRangeCut } from "@/lib/autoEdit/rangeCut";
import { buildSegments, editedToSource, playbackTick, segmentAtEdited, sourceToEdited } from "@/lib/autoEdit/virtualTimeline";
import { clipLoopOf, loopOfSegment, loopTick, playheadOnSelect, selectionSuccessor } from "@/lib/autoEdit/clipLoop";
import { GAPLESS_DEFAULTS, gaplessTick, learnLatency, playPressed, previewSourceFor, type StandbyState } from "@/lib/autoEdit/gaplessPlan";
import PlaybackControls from "@/components/PlaybackControls";
import { LAST_PART_MESSAGE, markerAction, planDeletePart, undoThisCut } from "@/lib/autoEdit/deletePart";
import { analysisSource, loadLoudnessChecked } from "@/lib/mergeTiming";
import { AUTO_EDIT_STALL_MS, transcriptionGate } from "@/lib/captionsGate";
import { exitPreviewPlan, isPlayingWholeSource } from "@/lib/autoEdit/noCuts";
import { enforceMergedSource, pinMergedLength, playerUris } from "@/lib/mergedSource";
import { resetPlayer } from "@/lib/playerReset";
import { blockForKind, postingBlockedKind } from "@/lib/creatorStatus";
import type { PlaybackDebug } from "@/lib/autoEdit/debugText";
import { adaptPlayer } from "@/lib/playerResetNative";
import { DURATION_TOLERANCE_MS, joinTimesMs, verifyJoins } from "@/lib/mergeVerify";
import { createVerifyPlayer } from "@/lib/mergeVerifyNative";
import { aiBoundariesOf, describeEdgeDrag, reshapeCutAtEdge } from "@/lib/autoEdit/reshape";
import { buildSeamHandles, remapOverlayTimes, type SeamEdgeInfo } from "@/lib/autoEdit/seams";
import { allCategoriesOff, cutCategoriesOff, cutsRows, cutsSummary, setCutsRowEnabled, type CutsRow } from "@/lib/autoEdit/editPanel";
import { CAPTION_TOOLS, toolbarMode, type CaptionToolId } from "@/lib/editorToolbar";
import { formatAiDebug } from "@/lib/autoEdit/debugText";
import { canRedo as canRedoDecisions, canUndo as canUndoDecisions, emptyHistory, mapHistory, pushEdit, redoEdit, undoEdit, type EditHistory } from "@/lib/autoEdit/history";
import {
  buildCutMarkers,
  buildDebugMarkers,
  mapOutputPosition,
  reapplyMarker,
  restoreMarker,
  type TimelineMarker,
} from "@/lib/autoEdit/markers";
import { planSelectionSeek, previewModeFor } from "@/lib/previewSelection";
import { buildAiEditState } from "@/lib/autoEdit/plan";
import { checkAlignment, type Alignment } from "@/lib/autoEdit/alignment";
import { planLaughProtection } from "@/lib/autoEdit/laughProtection";
import { addUserSoundCut, planUmCuts, type UmCutReport } from "@/lib/autoEdit/umCuts";
import { planStretchedUms, type StretchedReport } from "@/lib/autoEdit/stretchedUms";
import { analyzeAdjacent, type AdjacentFinding } from "@/lib/autoEdit/adjacentSounds";
import { analyzeUnexplained, blockUmsOverlapping, nonWordStretchReport, silenceThresholdDb, speechMedianDb, type ClassifiedSound, type NonWordStretch } from "@/lib/autoEdit/classifySound";
import { planFillerCuts } from "@/lib/autoEdit/fillerCuts";
import { MIN_AUDIO_PAUSE_MS, planRetakeCuts } from "@/lib/autoEdit/retakeCuts";
import { emphasisLogEntries, planEmphasis } from "@/lib/autoEdit/emphasisMoments";
import { planHookTrim } from "@/lib/autoEdit/hookTrim";
import { silenceCutsFromDetection } from "@/lib/autoEdit/silenceCuts";
import { keepRangesToClips } from "@/lib/editModel";
import { SENSITIVITY_PRESETS, detectSilences, type Sensitivity } from "@/lib/silenceDetection";
import { needsTranscription, parseEditChoice } from "@/lib/editChoice";
import { guardSilenceCutsAgainstWords } from "@/lib/autoEdit/wordGuard";
import { getAutoEditEnabled, getAutoEditSensitivity, getIncludeTextInSave, getSaveEditedToRoll, setAutoEditSensitivity, setIncludeTextInSave, setSaveEditedToRoll } from "@/lib/autoEditSettings";
import { theme } from "@/constants/theme";
import { useAuth } from "@/providers/AuthProvider";
import {
  usePosts,
  type Post,
  type DraftClip,
  type DraftProject,
  type TextOverlay,
} from "@/providers/PostsProvider";
import TimelineEditor, { effectiveDurationMs } from "@/components/TimelineEditor";
import { clipUnderPlayheadBy } from "@/lib/clipUnderPlayhead";
import { aiEditLabel, aiEditPercent, type AiEditPhase } from "@/lib/aiEditProgress";
import { JUMP_REPORTS_MAX, isUnexpectedJump } from "@/lib/playheadJump";

const clipUnderPlayhead = (clips: readonly DraftClip[], atMs: number) => clipUnderPlayheadBy(clips, atMs, effectiveDurationMs);
import GuardedTimeline from "@/components/GuardedTimeline";
import { useUndoRedo } from "@/hooks/useUndoRedo";
import TextOverlayEditor from "@/components/TextOverlayEditor";
import PostLinkSheet from "@/components/PostLinkSheet";
import type { PostLink } from "@/lib/postLink";
import { Link as LinkIcon } from "lucide-react-native";
import { NEW_TEXT_FONT_SIZE, appearancePatch, applyTextEdit, cycleLook, editorStateOf, resolveAppearance, type EditorAppearance } from "@/lib/textLook";
import DraggableTextOverlay, {
  BG_STYLES,
} from "@/components/DraggableTextOverlay";

/** Auto-edit (silence trimming) switches. */
const AUTO_TRIM_OWNER_ONLY = false;
const AUTO_EDIT_ENABLED = true;

const DRAG_EDGE_MARGIN = 0.01;
/** Lead time (ms) before a clip's expected end to start preloading the next clip. */
const PRELOAD_LEAD_MS = 500;
function clampNormalised(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get("window");

// ── Helpers ──────────────────────────────────────────────────────────────────

function triggerHaptic(style: Haptics.ImpactFeedbackStyle) {
  if (Platform.OS !== "web") {
    Haptics.impactAsync(style).catch(() => {});
  }
}

function newClipId() {
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** What the timeline plays: source + trim range per clip (ids and durations ignored). */
function clipsSignature(list: DraftClip[]): string {
  return JSON.stringify(
    list.map((c) => [c.uri, c.trimStartMs ?? 0, c.trimEndMs ?? c.durationMs ?? 0]),
  );
}

/** True when the clips play the same source ranges as `expected` (within tolMs on each edge). */
function sameRanges(
  list: DraftClip[],
  expected: Array<{ trimStartMs: number; trimEndMs: number }>,
  fallbackEndMs: number,
  tolMs = 60,
): boolean {
  if (list.length !== expected.length) return false;
  return list.every((c, i) => {
    const start = c.trimStartMs ?? 0;
    const end = c.trimEndMs && c.trimEndMs > 0 ? c.trimEndMs : (c.durationMs ?? fallbackEndMs);
    return (
      Math.abs(start - expected[i]!.trimStartMs) <= tolMs && Math.abs(end - expected[i]!.trimEndMs) <= tolMs
    );
  });
}

/** Minimum ms from either trim edge required to allow a split */
const MIN_SPLIT_EDGE_MS = 200;

function newOverlayId() {
  return `ov_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** A round translucent button on the full-screen editor (top row). */
function EditorRoundButton({ label, onPress, disabled, dim, children }: { label: string; onPress: () => void; disabled?: boolean; dim?: boolean; children: React.ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.eRound, (disabled || dim) && { opacity: 0.4 }]}
    >
      {children}
    </Pressable>
  );
}

/** A tool of the slim column on the right of the full-screen editor: a round button and its label. */
function EditorToolButton({ label, onPress, dim, children }: { label: string; onPress: () => void; dim?: boolean; children: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} hitSlop={4} accessibilityRole="button" accessibilityLabel={label} style={[styles.eTool, dim && { opacity: 0.5 }]}>
      <View style={styles.eRound}>{children}</View>
      <UiText style={styles.eToolLabel}>{label}</UiText>
    </Pressable>
  );
}

// ── Screen ───────────────────────────────────────────────────────────────────

/** Cancel the native render; a failing native call must never throw out of a timer or a button. */
function safeCancelRender(): void {
  try {
    cancelRender();
  } catch (e) {
    void recordClientError(e, { kind: "cancelRender" });
  }
}

/** JSON.stringify that cannot throw (circular errors, undefined). */
function safeStringify(value: unknown, max = 500): string {
  try {
    return (JSON.stringify(value, null, 2) ?? String(value)).slice(0, max);
  } catch {
    return String(value).slice(0, max);
  }
}

/** "Post without captions?": resolves true only when the creator confirms. */
function askPostWithoutCaptions(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (Platform.OS === "web") {
        resolve(typeof window !== "undefined" && typeof window.confirm === "function" && window.confirm("Post without captions?"));
        return;
      }
      Alert.alert(
        "Post without captions?",
        "The captions could not be added to your video.",
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Post without captions", onPress: () => resolve(true) },
        ],
        { cancelable: false },
      );
    } catch {
      resolve(false);
    }
  });
}

/** No caption edits (a stable object, so memos do not rerun). */
const NO_EDITS: WordEdits = {};

export default function EditScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { user, session } = useAuth();
  const { createPost, saveDraftProject, deleteDraftProject, draftProjects, draftsLoaded, addOptimisticPost, updateOptimisticProgress } =
    usePosts();
  const {
    clips: clipsJson,
    videoUrl: nativeVideoUrl,
    draftId,
    reactingTo,
    rootDropId,
    edit: editParam,
  } = useLocalSearchParams<{
    clips: string;
    videoUrl?: string;
    draftId?: string;
    reactingTo?: string;
    rootDropId?: string;
    /** The choice made on the edit-choice screen (lib/editChoice.ts); missing = the old automatic behaviour. */
    edit?: string;
  }>();
  // Only the edits the creator chose run (Keep original: none). Read once: the choice does not change while open.
  const editChoice = useMemo(() => parseEditChoice(editParam), [editParam]);

  const _editMountT0 = useRef<number>(Date.now());

  // ── Initialize clips ─────────────────────────────────────────────────────
  const initialClips: DraftClip[] = useMemo(() => {
    if (draftId) {
      const draft = draftProjects.find((d) => d.id === draftId);
      if (draft) {
        return draft.clips;
      }
    }
    if (nativeVideoUrl && !clipsJson) {
      return [{ id: newClipId(), uri: nativeVideoUrl, type: "video" as const }];
    }
    try {
      const parsed = JSON.parse(clipsJson ?? "[]") as DraftClip[];
      return parsed.map((c) => ({
        ...c,
        trimStartMs: c.trimStartMs ?? 0,
        trimEndMs: c.trimEndMs ?? c.durationMs,
      }));
    } catch (e) {
      console.error("[edit] Failed to parse clipsJson:", e);
      return [];
    }
  }, [clipsJson, nativeVideoUrl, draftId, draftProjects]);

  const [clips, setClips] = useState<DraftClip[]>(initialClips);
  // Merge first: several video clips are concatenated into ONE file before anything else, so the single-source
  // AI pipeline runs unchanged. The originals are kept (never deleted here).
  const [mergeUi, setMergeUi] = useState<{ kind: "idle" } | { kind: "merging"; progress: number } | { kind: "failed"; message: string }>(
    () => (shouldMerge(initialClips, { isDraft: !!draftId }) ? { kind: "merging", progress: 0 } : { kind: "idle" }),
  );
  const originalClipsRef = useRef<DraftClip[]>(initialClips);
  const partsCount = () => originalClipsRef.current.length;
  // The merged file once the merge has finished (what the analysis may run on).
  const mergedRef = useRef<{ uri: string; durationMs: number } | null>(null);
  const mergeStartedRef = useRef(false);
  // The editor's three steps: Cuts -> full-screen editor -> Post. One component, so nothing is lost moving between them.
  const [step, setStep] = useState<EditorStep>(() =>
    initialStep({ isDraft: !!draftId, isVideo: initialClips[0]?.type !== "image" }),
  );
  // ── Frame measurement ────────────────────────────────────────────────────
  const [previewAreaSize, setPreviewAreaSize] = useState({
    w: SCREEN_W,
    h: step === "edit" ? SCREEN_H : 400,
  });
  // The preview is the feed's shape, filled the way the feed fills it (see lib/feedLayout.ts).
  // In the full-screen editor the video IS the screen (same crop as the feed); on the Cuts screen it is a small
  // feed-shaped frame.
  const frameDims = useMemo(
    () => (step === "edit" ? previewAreaSize : fitFrame(previewAreaSize.w, previewAreaSize.h, feedAspect(SCREEN_W, SCREEN_H))),
    [previewAreaSize, step],
  );
  const feedCrop = useMemo(
    () => computeCoverCrop(frameDims.w, frameDims.h, VIDEO_ASPECT),
    [frameDims],
  );
  // The safe-zone guides: on only while an overlay or caption is dragged or pinched; centred = on the middle line.
  const [guideGesture, setGuideGesture] = useState({ active: false, centered: false });
  const handleGestureState = useCallback((active: boolean, centered: boolean) => {
    setGuideGesture((prev) => (prev.active === active && prev.centered === centered ? prev : { active, centered }));
  }, []);

  // The auto-edit decisions behind the clips (see lib/autoEdit/decisions.ts).
  const editStateRef = useRef<{ state: EditState; durationMs: number } | null>(null);
  const [editModel, setEditModelView] = useState<{ state: EditState; durationMs: number } | null>(null);
  const setEditModel = useCallback((m: { state: EditState; durationMs: number } | null) => {
    editStateRef.current = m;
    setEditModelView(m);
  }, []);
  // Undo/redo of the creator's own AI-edit actions (see lib/autoEdit/history.ts).
  const historyRef = useRef<EditHistory>(emptyHistory());
  const [, setHistoryTick] = useState(0);
  // The Cuts sheet (the old Review sheet and AI edits panel in one) and the Captions panel.
  const [cutsOpen, setCutsOpen] = useState(false);
  const [captionsPanelOpen, setCaptionsPanelOpen] = useState(false);
  const [captionsSheetH, setCaptionsSheetH] = useState(0);
  const [styleSheetH, setStyleSheetH] = useState(0);
  const [keyboardH, setKeyboardH] = useState(0);
  // A caption being edited from the video: which line and the draft. The text field is the bar above the keyboard
  // (CaptionEditBar), not a field on the video, so nothing the keyboard covers is needed to see what is typed.
  const [captionDraft, setCaptionDraft] = useState<CaptionDraft | null>(null);
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(showEvent, (e) => setKeyboardH(e.endCoordinates.height));
    const b = Keyboard.addListener(hideEvent, () => setKeyboardH(0));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  // A caption is selected: the bottom toolbar shows its actions (nothing floats over the video).
  const [captionSelected, setCaptionSelected] = useState(false);
  const [captionEditRequest, setCaptionEditRequest] = useState(0);
  const [markerSheet, setMarkerSheet] = useState<TimelineMarker | null>(null);
  // Owner debug: emphasis proposals and method-2 filler candidates (never applied).
  const [aiDebug, setAiDebug] = useState<{
    proposals: Decision[];
    candidates: ClassifiedSound[];
    alignment: Alignment | null;
    speechBaselineDb: number;
    umReport: UmCutReport;
    stretched?: StretchedReport;
    adjacent?: AdjacentFinding[];
    stretches?: NonWordStretch[];
  } | null>(null);

  useEffect(() => {
    if (draftId) {
      const draft = draftProjects.find((d) => d.id === draftId);
      if (draft?.clips.length) setClips(draft.clips);
      if (draft?.editState && clipsSignature(draft.clips) === draft.editState.clipsSig) {
        setEditModel({ state: draft.editState.state, durationMs: draft.editState.durationMs });
      }
    }
  }, [draftId, draftProjects, setEditModel]);

  // ── Text overlays ────────────────────────────────────────────────────────
  const [textOverlays, setTextOverlays] = useState<TextOverlay[]>(() => {
    if (draftId) {
      const draft = draftProjects.find((d) => d.id === draftId);
      if (draft?.textOverlays?.length) {
        return draft.textOverlays.map((ov) => ({
          ...ov,
          backgroundStyle: ov.backgroundStyle ?? "none-white",
        }));
      }
    }
    return [];
  });

  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  // "Save to camera roll": on by default, remembered per user.
  const [saveToRoll, setSaveToRoll] = useState(true);
  const saveToRollRef = useRef(true);
  saveToRollRef.current = saveToRoll;
  useEffect(() => {
    let alive = true;
    void getSaveEditedToRoll(user?.id).then((v) => {
      if (alive) setSaveToRoll(v);
    });
    return () => {
      alive = false;
    };
  }, [user?.id]);
  // "Include text in saved video": on by default, remembered per user; only offered by builds that can draw it.
  const [includeText, setIncludeText] = useState(true);
  const includeTextRef = useRef(true);
  includeTextRef.current = includeText;
  useEffect(() => {
    let alive = true;
    void getIncludeTextInSave(user?.id).then((v) => {
      if (alive) setIncludeText(v);
    });
    return () => {
      alive = false;
    };
  }, [user?.id]);
  const [textEditorVisible, setTextEditorVisible] = useState(false);
  // Any touch on the editor wakes the top bar and the tool column to full strength for a moment (they only step back
  // while the video plays and nothing was touched).
  const [chromeAwake, setChromeAwake] = useState(false);
  const chromeAwakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeChrome = useCallback(() => {
    setChromeAwake(true);
    if (chromeAwakeTimer.current) clearTimeout(chromeAwakeTimer.current);
    chromeAwakeTimer.current = setTimeout(() => setChromeAwake(false), CHROME_AWAKE_MS);
  }, []);
  useEffect(() => () => {
    if (chromeAwakeTimer.current) clearTimeout(chromeAwakeTimer.current);
  }, []);
  const [editingOverlayId, setEditingOverlayId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const selectedClipIdRef = useRef<string | null>(null);
  selectedClipIdRef.current = selectedClipId;
  // The precision timeline (and its own Split / Delete toolbar) is the one on screen.
  const [precisionOn, setPrecisionOn] = useState(false);
  // A clip is selected on the Cuts screen: it plays (and loops) on its own until the creator taps off.
  const clipMode = step === "cuts" && precisionOn && selectedClipId !== null;
  const clipModeRef = useRef(false);
  clipModeRef.current = clipMode;
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [isMature, setIsMature] = useState<boolean>(false);
  // No follower system: new posts are always created with follower_visibility false.
  const followerVisibility = false;
  // Per-post Tryal: off by default; when on, only strangers see it and it has to survive.
  const [onTrial, setOnTrial] = useState<boolean>(false);
  // the post's promo link (root posts only): a tangerine pill on the post, spotlighted in its last seconds
  const [postLink, setPostLink] = useState<PostLink | null>(null);
  const [linkSheetOpen, setLinkSheetOpen] = useState(false);

  // ── Drag-to-trash tracking ───────────────────────────────────────────────
  const [dragOverlayInfo, setDragOverlayInfo] = useState<{
    id: string;
    isDragging: boolean;
    centerX: number;
    centerY: number;
  } | null>(null);

  // ── Undo / Redo ─────────────────────────────────────────────────────────
  const { canUndo, canRedo, undo, redo, pushSnapshot, pushRedo } = useUndoRedo();
  const trimNeedsSnapshotRef = useRef(false);
  const textEditSnapshotTakenRef = useRef(false);

  useEffect(() => {
    textEditSnapshotTakenRef.current = false;
  }, [selectedOverlayId]);

  // ── Playback ──────────────────────────────────────────────────────────────
  // Dual-player preload: two Video instances swap roles so the next clip is
  // already loaded when the current one ends, avoiding a cold-load stall.
  // expo-video players: slot A holds the active clip, slot B preloads the
  // next one. Sources are swapped via replace() — useVideoPlayer only reads
  // its initial argument.
  const playerA = useVideoPlayer(null, (p) => {
    p.timeUpdateEventInterval = 0.2;
  });
  const playerB = useVideoPlayer(null, (p) => {
    p.timeUpdateEventInterval = 0.2;
  });
  // Clips cut from one source file (auto-edit, split) share a uri and play on one
  // player with a seek at each seam. Overshooting trimEnd plays cut-out footage,
  // so report position more often and trigger the seam closer to trimEnd.
  const hasSharedClipUris = useMemo(
    () => new Set(clips.map((c) => c.uri)).size < clips.length,
    [clips],
  );
  const hasSharedClipUrisRef = useRef(hasSharedClipUris);
  useEffect(() => {
    hasSharedClipUrisRef.current = hasSharedClipUris;
    const interval = hasSharedClipUris ? 0.05 : 0.2;
    playerA.timeUpdateEventInterval = interval;
    playerB.timeUpdateEventInterval = interval;
  }, [hasSharedClipUris, playerA, playerB]);
  const videoRefA = useRef<VideoPlayer | null>(null);
  const videoRefB = useRef<VideoPlayer | null>(null);
  const videoRef = useRef<VideoPlayer | null>(null);
  // URIs the players were last asked to load (replace() dedupe)
  // The last player reset (Keep original / undo), for the owner's debug text.
  const lastResetRef = useRef<PlaybackDebug["lastReset"] | undefined>(undefined);
  /** A load that was started but dropped before reaching the player (see the replace effects). */
  const PLAYER_LOAD_PENDING = "\u0000pending";
  const loadedAUriRef = useRef<string | null>(null);
  const loadedBUriRef = useRef<string | null>(null);
  // What each player was REALLY handed (set when replace() runs, after the file check), and the file it has finished
  // loading since (set by its load event). loadedXUriRef is only the request: it changes before the player does.
  const appliedAUriRef = useRef<string | null>(null);
  const appliedBUriRef = useRef<string | null>(null);
  const loadedOkAUriRef = useRef<string | null>(null);
  const loadedOkBUriRef = useRef<string | null>(null);
  // Keep imperative player refs in sync with the player instances
  useEffect(() => {
    videoRefA.current = playerA;
    videoRefB.current = playerB;
  }, [playerA, playerB]);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const activeSlotRef = useRef<0 | 1>(0);
  const hotSwapRef = useRef<boolean>(false);
  useEffect(() => {
    activeSlotRef.current = activeSlot;
    videoRef.current = activeSlot === 0 ? videoRefA.current : videoRefB.current;
  }, [activeSlot]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // ── Render-ahead (internal accounts): render the timeline in the background and
  // play that ONE finished file in the preview while it matches the timeline.
  const aheadRef = useRef<RenderAhead | null>(null);
  const [aheadState, setAheadState] = useState<AheadState>({ kind: "idle" });
  // Auto-captions (owner only): after silence detection finishes, transcribe on-device,
  // then render-ahead starts with the captions in it.
  const [autoEditRunning, setAutoEditRunning] = useState(false);
  const [autoEditFinished, setAutoEditFinished] = useState(false);
  // The silence-cut step took too long: it stops holding the transcript back (and is logged).
  const [autoEditStalled, setAutoEditStalled] = useState(false);
  const firstClip0 = clips[0];
  const autoEditPossible =
    AUTO_EDIT_ENABLED &&
    editChoice.silence &&
    !reactingTo &&
    !rootDropId &&
    !draftId &&
    clips.length === 1 &&
    firstClip0?.type === "video" &&
    (firstClip0.durationMs ?? 0) > 0 &&
    (firstClip0.trimStartMs ?? 0) === 0 &&
    !((firstClip0.trimEndMs ?? 0) > 0 && (firstClip0.trimEndMs ?? 0) < (firstClip0.durationMs ?? 0) - 50);
  // Hook trim and filler cuts are planned from the transcript; render-ahead waits for them.
  const [planDone, setPlanDone] = useState(false);
  // The AI editor (captions, ums, hook trim) is for everyone. Root posts only: a reaction is not rendered at
  // post time, so captions could not be burned in.
  const isRootPost = !reactingTo && !rootDropId;
  const features = aiEditorFeatures({ userId: user?.id, isRootPost });
  // Caption size/position and word edits live in the edit state (undo/redo); with no model (several source
  // files) they live here.
  const [localCaption, setLocalCaption] = useState<{ style?: CaptionStyle; edits?: WordEdits }>({});
  const captionEditsHandlerRef = useRef<(next: WordEdits) => void>(() => {});
  const storedCaptionStyle = editModel ? editModel.state.captionStyle : localCaption.style;
  // A font the build cannot render is not used: the preview never shows what the render cannot produce.
  const captionStyle = useMemo(() => usableCaptionStyle(storedCaptionStyle, supportsCaptionFont, supportedFontNames), [storedCaptionStyle]);
  const [styleSheetOpen, setStyleSheetOpen] = useState(false);
  const captions = useCaptions(
    features.transcription,
    clips,
    transcriptionGate({ merge: mergeUi.kind, autoEditPossible, autoEditRunning, autoEditFinished, autoEditStalled }).ready,
    captionStyle,
    {
      wordEdits: editModel ? (editModel.state.captionEdits ?? NO_EDITS) : (localCaption.edits ?? NO_EDITS),
      onWordEdits: (next) => captionEditsHandlerRef.current(next),
      initialOn: editChoice.captions,
      // Keep original / no transcript-based edit chosen: speech is analyzed only if the creator turns captions on.
      onlyWhenOn: !needsTranscription(editChoice),
    },
  );
  // Captions are still on their way: transcription running, or the AI plan not finished.
  const planPending = !!captions.transcribedUri && !!captions.words && !planDone;
  const captionsBusy = captions.pending || planPending;
  // ── AI edit progress (0-100%) ──
  // Only when an AI edit was chosen; the phase follows what is actually running. The percentage only moves forward.
  const aiChosen = editChoice.explicit && (editChoice.silence || editChoice.cleanup || editChoice.captions);
  const aiPhase: AiEditPhase = autoEditRunning ? "pauses" : captions.pending ? "words" : planPending ? "plan" : "done";
  const aiPhaseRef = useRef<{ phase: AiEditPhase; since: number }>({ phase: "done", since: Date.now() });
  if (aiPhaseRef.current.phase !== aiPhase) aiPhaseRef.current = { phase: aiPhase, since: Date.now() };
  const [aiPercent, setAiPercent] = useState(0);
  const [aiShown, setAiShown] = useState(false);
  useEffect(() => {
    if (!aiChosen) return;
    if (aiPhase === "done") {
      if (!aiShown) return;
      setAiPercent(100);
      const t = setTimeout(() => setAiShown(false), 700);
      return () => clearTimeout(t);
    }
    setAiShown(true);
    const videoMs = clipsRef.current.reduce((n, c) => n + (c.durationMs ?? 0), 0);
    const tick = () => {
      const { phase, since } = aiPhaseRef.current;
      const p = aiEditPercent(phase, Date.now() - since, videoMs);
      setAiPercent((prev) => Math.max(prev, p));
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiChosen, aiPhase]);
  const captionsBusyRef = useRef(false);
  captionsBusyRef.current = captionsBusy;
  const [finishingCaptions, setFinishingCaptions] = useState(false);
  const skipCaptionsForPostRef = useRef(false);
  const finishingCaptionsRef = useRef(false);
  // A post failed: the editor stays as it is and offers "Couldn't post. Try again." with Retry.
  const [postFailed, setPostFailed] = useState(false);
  // After a cancelled or failed Post the background renders (suspended while Post owned them) start again.
  const resumeRenders = () => {
    aheadRef.current?.resume();
    finalRef.current?.resume();
  };
  const captionsOnRef = useRef(false);
  captionsOnRef.current = isRootPost && captions.captionsOn;
  const executePostRef = useRef<() => Promise<void>>(async () => {});
  const captionOverlaysRef = useRef(captions.overlays);
  captionOverlaysRef.current = captions.overlays;
  // Two background renders, one native render at a time between them:
  //  - the PREVIEW (cuts only) is what the editor plays; the editor draws the captions itself over it, so a
  //    caption edit, move or style never re-renders it;
  //  - the FINAL (cuts + captions burned in) starts after ~2 s with no edit and is what Post uses; any edit
  //    cancels it.
  const finalRef = useRef<RenderAhead | null>(null);
  useEffect(() => {
    const ahead = new RenderAhead({ includeCaptions: false });
    aheadRef.current = ahead;
    const off = ahead.subscribe(setAheadState);
    const final = new RenderAhead({ includeCaptions: true, requireCaptions: true, idleMs: RENDER_FINAL_IDLE_MS });
    finalRef.current = final;
    return () => {
      off();
      ahead.dispose();
      final.dispose();
      if (aheadRef.current === ahead) aheadRef.current = null;
      if (finalRef.current === final) finalRef.current = null;
    };
  }, []);
  // No cut is active (Keep original / every cut category off) and the timeline is the source file: it is played
  // directly. The cuts-only preview is not rendered for it and the editor never waits for one.
  const noCuts = isPlayingWholeSource(clips, editModel?.state, editModel?.durationMs ?? 0);
  useEffect(() => {
    const args = {
      clips,
      isRoot: !reactingTo && !rootDropId,
      userId: user?.id,
      hold: captionsBusy || mergeUi.kind !== "idle",
    };
    // The preview render is skipped when there is nothing cut (isRoot false = "not eligible", so it goes idle and
    // drops any render in flight); the final render for Post below is unaffected (captions are still burned in).
    aheadRef.current?.update({ ...args, isRoot: args.isRoot && !noCuts });
    // The preview render (cuts only) starts after ~2 s with no edit and any edit cancels it. The final render (captions
    // burned in, for Post) waits until the Cuts screen is left, so only one render competes with playback.
    finalRef.current?.update({ ...args, hold: args.hold || step === "cuts", captions: captions.overlays });
  }, [clips, reactingTo, rootDropId, user?.id, captions.overlays, captionsBusy, mergeUi.kind, noCuts, step]);
  const aheadReady = aheadState.kind === "ready" ? aheadState : null;
  const aheadSignature = aheadRef.current?.signatureOf(clips) ?? null;
  const aheadMatches = !!aheadReady && aheadReady.signature === aheadSignature;
  // The rendered file plays while it matches the timeline. Selecting a clip is not an edit and does not
  // leave it (see lib/previewSelection.ts); a trim or cut changes the clips, so the render stops matching.
  // The two players always work and are what plays while editing. A finished render-ahead file for exactly this
  // timeline plays instead when playback starts on it (never swapped in mid-playback); any edit makes it stale and the
  // players are back at once. Nothing ever waits for it.
  const renderedWasPlayingRef = useRef(false);
  if (!isPlaying) renderedWasPlayingRef.current = aheadMatches;
  const previewMode =
    !clipMode &&
    previewModeFor({ aheadMatches, selectedClipId }) &&
    previewSourceFor({ aheadMatches, isPlaying, renderedWasPlaying: renderedWasPlayingRef.current }) === "rendered";
  const previewModeRef = useRef(false);
  previewModeRef.current = previewMode;
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  // When the playhead last moved on purpose (a seek, an edit, a replay): a jump right after one is expected.
  const lastJumpOkAtRef = useRef(0);
  useEffect(() => {
    if (isPlaying) setPlayEnded(false);
  }, [isPlaying]);
  // Play while the render-ahead is waiting or rendering: do not start the glitchy
  // live playback; wait for the rendered file (or "Play rough preview").
  const [pendingPlay, setPendingPlay] = useState(false);
  const [roughPlay, setRoughPlay] = useState(false);
  const aheadBusy = aheadState.kind === "waiting" || aheadState.kind === "rendering";
  // Playback never waits for a render: the two players play at once.
  const waitForPreview = false;
  const waitForPreviewRef = useRef(false);
  waitForPreviewRef.current = waitForPreview;
  const renderStartedAtRef = useRef(0);
  useEffect(() => {
    if (aheadState.kind === "rendering" && aheadState.progress === 0) renderStartedAtRef.current = Date.now();
  }, [aheadState]);
  useEffect(() => {
    if (waitForPreview && isPlaying) {
      setIsPlaying(false);
      setPendingPlay(true);
    }
  }, [waitForPreview, isPlaying]);
  useEffect(() => {
    if (pendingPlay && !waitForPreview) {
      setPendingPlay(false);
      setIsPlaying(true);
    }
  }, [pendingPlay, waitForPreview]);
  useEffect(() => {
    if (!isPlaying) setRoughPlay(false);
  }, [isPlaying]);
  const playerR = useVideoPlayer(null, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.05;
  });
  const [positionMs, setPositionMs] = useState<number>(0);
  // The edit played to its end: playback stopped there and the replay button shows.
  const [playEnded, setPlayEnded] = useState(false);
  const playEndedRef = useRef(false);
  playEndedRef.current = playEnded;
  const pendingSeekRef = useRef<number | null>(null);
  const segmentOffsetRef = useRef<number>(0);
  const activeIndexRef = useRef<number>(0);
  const durationSetRef = useRef<boolean>(false);
  const lastPositionUpdate = useRef<number>(0);
  const clipsRef = useRef(clips);
  const safeSeekActiveRef = useRef<boolean>(false);

  // Stable ref for save-draft only (Post calls executePost directly — see
  // handlePostPress — to avoid the stale-ref race where executePostRef.current
  // lagged one render behind the latest `clips` closure after a trim edit.)
  const executeSaveDraftRef = useRef<() => Promise<void>>(async () => {});

  // Stable refs for undo/redo handlers
  const clipsForUndoRef = useRef(clips);
  useEffect(() => { clipsForUndoRef.current = clips; }, [clips]);
  const textOverlaysForUndoRef = useRef(textOverlays);
  useEffect(() => { textOverlaysForUndoRef.current = textOverlays; }, [textOverlays]);

  // ── Trim tracking ───────────────────────────────────────────────────────
  const trimStartRef = useRef<number>(0);
  const trimEndRef = useRef<number>(0);
  const trimSeekDoneRef = useRef<boolean>(false);
  const trimEndHandledRef = useRef<boolean>(false);
  const trimGenerationRef = useRef<number>(0);
  const prevTrimStartRef = useRef<number>(0);
  const prevTrimEndRef = useRef<number>(0);
  useEffect(() => {
    const clip = clips[activeIndex];
    const newTrimStart = clip?.trimStartMs ?? 0;
    const newTrimEnd = clip?.trimEndMs ?? (clip?.durationMs ?? 0);
    const oldTrimStart = prevTrimStartRef.current;
    const oldTrimEnd = prevTrimEndRef.current;
    const trimStartChanged = newTrimStart !== oldTrimStart;
    const trimEndChanged = newTrimEnd !== oldTrimEnd;
    if (trimStartChanged || trimEndChanged) {
      trimGenerationRef.current += 1;
    }
    trimStartRef.current = newTrimStart;
    trimEndRef.current = newTrimEnd;
    prevTrimStartRef.current = newTrimStart;
    prevTrimEndRef.current = newTrimEnd;
    if (!clip || clip.type !== "video" || !durationSetRef.current) return;
    if (trimStartChanged && newTrimStart > 0) {
      trimSeekDoneRef.current = false;
      trimEndHandledRef.current = false;
    } else if (trimStartChanged && oldTrimStart > 0 && newTrimStart === 0) {
      trimSeekDoneRef.current = false;
      trimEndHandledRef.current = false;
      segmentOffsetRef.current = 0;
      lastPositionUpdate.current = 0;
    } else if (trimEndChanged) {
      trimEndHandledRef.current = false;
    }
  }, [activeIndex, clips]);

  useEffect(() => {
    if (!isPlaying) {
      trimEndHandledRef.current = false;
      trimGenerationRef.current += 1;
    }
  }, [isPlaying]);

  useEffect(() => {
    clipsRef.current = clips;
  }, [clips]);
  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  // ── Probe all clip durations on mount ─────────────────────────────────────
  // The timeline renders clip widths from effectiveDurationMs, which depends
  // on clip.durationMs. Camera clips arrive with durationMs=undefined, so the
  // timeline shows minimum-width placeholders until each clip plays and
  // onVideoStatus populates the duration. This probe loads metadata for every
  // clip up front so the timeline renders at correct width immediately.
  useEffect(() => {
    let cancelled = false;
    const clipsToProbe = clipsRef.current.filter(
      (c) => c.type === "video" && (c.durationMs === undefined || c.durationMs === 0),
    );
    if (clipsToProbe.length === 0) return;

    // Use detached expo-video players to load video metadata without
    // rendering a view. Each waits for readyToPlay, reads the duration,
    // then releases the player.
    (async () => {
      try {
        const results = await Promise.all(
          clipsToProbe.map(async (clip) => {
            let player: VideoPlayer | null = null;
            try {
              // the file's real length first (native track timing); the player's own report only when that is not available
              const real = await probeFileLengthMs(clip.uri);
              if (real && real > 0) {
                setFileLengthMs(clip.uri, real);
                return { id: clip.id, durationMs: real };
              }
              player = createVideoPlayer({ uri: clip.uri });
              const status = await new Promise<"readyToPlay" | "error" | "timeout">((resolve) => {
                const timeout = setTimeout(() => {
                  sub.remove();
                  resolve("timeout");
                }, 8000);
                const sub = player!.addListener("statusChange", ({ status: s }) => {
                  if (s === "readyToPlay" || s === "error") {
                    clearTimeout(timeout);
                    sub.remove();
                    resolve(s);
                  }
                });
              });
              const dur =
                status === "readyToPlay" && player.status === "readyToPlay"
                  ? Math.round((player.duration || 0) * 1000)
                  : 0;
              return { id: clip.id, durationMs: dur };
            } catch (e) {
              console.warn(`[edit] Duration probe failed for clip ${clip.id.slice(-8)}:`, (e as Error)?.message);
              return { id: clip.id, durationMs: 0 };
            } finally {
              player?.release();
            }
          }),
        );
        if (cancelled) return;
        const valid = results.filter((r) => r.durationMs > 0);
        if (valid.length === 0) return;
        setClips((prev) => {
          let changed = false;
          const next = prev.map((c) => {
            const probed = valid.find((r) => r.id === c.id);
            if (!probed) return c;
            changed = true;
            return {
              ...c,
              durationMs: probed.durationMs,
              trimEndMs: c.trimEndMs !== undefined && c.trimEndMs > 0
                ? Math.min(c.trimEndMs, probed.durationMs)
                : probed.durationMs,
            };
          });
          return changed ? next : prev;
        });
      } catch (e) {
        console.warn("[edit] Duration probe batch failed:", (e as Error)?.message);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // mount only — probe once for all initial clips

  const currentPlayingClipUriRef = useRef<string | null>(null);
  useEffect(() => {
    const clip = clips[activeIndex];
    if (!clip || clip.type !== "video") return;
    if (currentPlayingClipUriRef.current === clip.uri) return;
    currentPlayingClipUriRef.current = clip.uri;
    if (hotSwapRef.current) return; // hot swap: next clip already loaded & ready
    pendingSeekRef.current = clip.trimStartMs ?? 0;
    durationSetRef.current = false;
    lastPositionUpdate.current = 0;
    setVideoReady(false);
    videoRetryCountRef.current = 0;
    preloadArmedRef.current = false;
    preloadReadyRef.current = false;
    setPreloadSource(undefined);
  }, [activeIndex, clips]);

  const selectedClipIdxRef = useRef<number>(-1);
  useEffect(() => {
    selectedClipIdxRef.current = clips.findIndex((c) => c.id === selectedClipId);
  }, [clips, selectedClipId]);

  const lastSelectionSeekRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedClipId) {
      lastSelectionSeekRef.current = null;
      return;
    }
    const seek = planSelectionSeek({
      clips,
      clipId: selectedClipId,
      activeIndex: activeIndexRef.current,
      previewMode: previewModeRef.current,
      durationOf: effectiveDurationMs,
    });
    if (!seek) return;
    if (seek.kind === "rendered") {
      // Rendered preview: only move the rendered file to the clip's start (output time); no live
      // player, no play-state change, and the render stays valid.
      if (lastSelectionSeekRef.current === selectedClipId) return;
      lastSelectionSeekRef.current = selectedClipId;
      playerR.currentTime = seek.outputMs / 1000;
      setPositionMs(seek.outputMs);
      return;
    }
    segmentOffsetRef.current = seek.outputMs;
    durationSetRef.current = false;
    lastPositionUpdate.current = 0;
    pendingSeekRef.current = seek.sourceMs;
    setActiveIndex(seek.index);
    setIsPlaying(true);
  }, [selectedClipId, clips, playerR]);

  const totalDurationMs = useMemo(() => {
    let total = 0;
    for (const c of clips) {
      total += effectiveDurationMs(c);
    }
    return total;
  }, [clips]);

  // how far the editor got, for crashes that leave no report (uploaded at the next launch)
  useEffect(() => {
    recordBreadcrumb("editor: opened", { clips: clips.length, ms: Math.round(totalDurationMs), reaction: !!reactingTo });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeClip: DraftClip | undefined = clips[activeIndex];
  const isVideo = activeClip?.type === "video";
  // Android's back button walks the steps back: Post -> editor -> Cuts -> leave.
  const stepRef = useRef<EditorStep>(step);
  stepRef.current = step;
  const backRef = useRef<(fromHardware?: boolean) => boolean>(() => false);
  const isVideoRef = useRef(isVideo);
  isVideoRef.current = isVideo;
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      // The same decision as the Back button (sheets close first); leaving the editor is left to the navigator.
      return backRef.current(true);
    });
    return () => sub.remove();
  }, []);
  const displayPosition = isVideo ? Math.min(positionMs, totalDurationMs) : 0;

  const videoSource = useMemo(() => {
    const uri = activeClip?.uri;
    return uri ? { uri } : undefined;
  }, [activeClip?.uri, activeClip?.type]);

  // Validate file on disk — skip data: URIs (inline base64, always valid on web)
  useEffect(() => {
    const uri = activeClip?.uri;
    if (!uri) return;

    // Data URIs (data:image/png;base64,...) contain inline data — they're always valid,
    // and expo-file-system can't stat them on web. Skip the disk check entirely.
    // Blob URIs (blob:https://...) are the web picker's output — in-memory data,
    // also unstat-able. Skip them too.
    if (uri.startsWith("data:") || uri.startsWith("blob:")) {
      return;
    }

    getInfoAsync(uri).then((info) => {
      if (!info.exists) {
        console.error(`[edit] videoSource — FILE DOES NOT EXIST: ${uri.slice(0, 80)}`);
      } else if ((info.size ?? 0) === 0) {
        console.error(`[edit] videoSource — FILE IS EMPTY (0 bytes): ${uri.slice(0, 80)}`);
      }
    }).catch((e) => {
      console.error(`[edit] videoSource — could not stat file: ${uri.slice(0, 60)}`, (e as Error)?.message ?? e);
    });
  }, [activeClip?.uri, activeClip?.type]);

  const canSplit = useMemo(() => {
    if (!selectedClipId) return false;
    const idx = clips.findIndex((c) => c.id === selectedClipId);
    if (idx < 0) return false;
    const clip = clips[idx]!;
    if (clip.type !== "video") return false;
    let clipTimelineStart = 0;
    for (let i = 0; i < idx; i++) {
      clipTimelineStart += effectiveDurationMs(clips[i]!);
    }
    const effDur = effectiveDurationMs(clip);
    const clipTimelineEnd = clipTimelineStart + effDur;
    if (positionMs <= clipTimelineStart + 1 || positionMs >= clipTimelineEnd - 1) {
      return false;
    }
    const effectiveOffset = positionMs - clipTimelineStart;
    const trimStart = clip.trimStartMs ?? 0;
    const trimEnd = clip.trimEndMs ?? clip.durationMs ?? 0;
    const sourceSplit = trimStart + effectiveOffset;
    return (
      sourceSplit - trimStart >= MIN_SPLIT_EDGE_MS &&
      trimEnd - sourceSplit >= MIN_SPLIT_EDGE_MS
    );
  }, [selectedClipId, clips, positionMs]);

  const isTrimmed =
    (activeClip?.trimStartMs ?? 0) > 0 ||
    (activeClip?.trimEndMs ?? 0) < (activeClip?.durationMs ?? Infinity);

  const isIsolatedRef = useRef(false);
  useEffect(() => {
    isIsolatedRef.current = selectedClipId !== null;
  }, [selectedClipId]);

  // ── Video error state ────────────────────────────────────────────────────
  const [videoLoadError, setVideoLoadError] = useState<string | null>(null);

  const maxVideoRetries = 2;
  const videoRetryCountRef = useRef<number>(0);
  const [videoKey, setVideoKey] = useState<number>(0);
  // Bumped on retry so the replace() effects re-fire — see handleVideoLoadError.
  const [videoLoadNonce, setVideoLoadNonce] = useState<number>(0);
  const [videoReady, setVideoReady] = useState<boolean>(false);

  // Preload slot state — the inactive Video loads the upcoming clip so the
  // swap at segment end is instant instead of a cold load.
  const [preloadSource, setPreloadSource] = useState<{ uri: string } | undefined>(undefined);
  const preloadArmedRef = useRef<boolean>(false);
  // Two players on the same source, parked and swapped by the scheduler (lib/autoEdit/gaplessPlan.ts).
  const geOnRef = useRef(false);
  const preloadReadyRef = useRef<boolean>(false);
  const preloadExpectedUriRef = useRef<string | null>(null);

  // Replace player sources when the active/preload clip changes
  useEffect(() => {
    const target = activeSlot === 0 ? videoSource : preloadSource;
    const targetUri = target?.uri ?? null;
    if (loadedAUriRef.current !== targetUri) {
      loadedAUriRef.current = targetUri;
      let cancelled = false;
      // Wait for the file to be fully written before handing it to the player —
      // recordAsync/picker URIs can still be finalizing at navigation time.
      let applied = false;
      void (async () => {
        const ready = targetUri ? await waitForFileReady(targetUri) : true;
        if (cancelled) return;
        applied = true;
        appliedAUriRef.current = ready && target ? target.uri : null;
        loadedOkAUriRef.current = null;
        playerA.replace(ready && target ? { uri: target.uri } : null);
      })();
      return () => {
        cancelled = true;
        // Re-run before the file check finished (a draft: the second player is armed at once): the load was dropped,
        // so forget it, or the re-run sees "already loaded" and the player stays black.
        if (!applied && loadedAUriRef.current === targetUri) loadedAUriRef.current = PLAYER_LOAD_PENDING;
      };
    }
  }, [activeSlot, videoSource, preloadSource, playerA, videoLoadNonce]);

  useEffect(() => {
    const target = activeSlot === 1 ? videoSource : preloadSource;
    const targetUri = target?.uri ?? null;
    if (loadedBUriRef.current !== targetUri) {
      loadedBUriRef.current = targetUri;
      let cancelled = false;
      let applied = false;
      void (async () => {
        const ready = targetUri ? await waitForFileReady(targetUri) : true;
        if (cancelled) return;
        applied = true;
        appliedBUriRef.current = ready && target ? target.uri : null;
        loadedOkBUriRef.current = null;
        playerB.replace(ready && target ? { uri: target.uri } : null);
      })();
      return () => {
        cancelled = true;
        // Re-run before the file check finished (a draft: the second player is armed at once): the load was dropped,
        // so forget it, or the re-run sees "already loaded" and the player stays black.
        if (!applied && loadedBUriRef.current === targetUri) loadedBUriRef.current = PLAYER_LOAD_PENDING;
      };
    }
  }, [activeSlot, videoSource, preloadSource, playerB, videoLoadNonce]);

  // Playback control (mirrors the old shouldPlay/isMuted props)
  useEffect(() => {
    playerA.muted = activeSlot !== 0;
    if (activeSlot === 0 && isPlaying && videoReady && !previewMode) {
      playerA.play();
    } else {
      playerA.pause();
    }
    playerB.muted = activeSlot !== 1;
    if (activeSlot === 1 && isPlaying && videoReady && !previewMode) {
      playerB.play();
    } else {
      playerB.pause();
    }
  }, [playerA, playerB, activeSlot, isPlaying, videoReady, previewMode]);


  // Rendered-file preview: load/unload the file, play or pause it with the editor's
  // play state, and report its position (= output time) as the playhead.
  const previewUriRef = useRef<string | null>(null);
  const positionMsRef = useRef(0);
  positionMsRef.current = positionMs;
  const previewUri = previewMode ? aheadReady!.uri : null;
  useEffect(() => {
    if (previewUri) {
      playerR.loop = false;
      if (previewUriRef.current !== previewUri) {
        previewUriRef.current = previewUri;
        // A fresh item, ready, then ONE seek to the playhead (a seek before the file is ready is ignored), then play
        // if the editor is playing: the same clean state an app resume leaves (also when undo brings the cuts back).
        void resetPlayer({ player: adaptPlayer(playerR), uri: previewUri, seekToMs: positionMsRef.current }).then(() => {
          if (previewUriRef.current === previewUri && isPlayingRef.current) playerR.play();
        });
      } else {
        playerR.currentTime = Math.max(0, positionMsRef.current) / 1000;
      }
    } else if (previewUriRef.current) {
      previewUriRef.current = null;
      playerR.pause();
      playerR.replace(null);
    }
  }, [previewUri, playerR]);
  useEffect(() => {
    if (!previewMode) return;
    if (playerR.muted) playerR.muted = false;
    if (isPlaying) {
      if (!playerR.playing) playerR.play();
    } else {
      playerR.pause();
    }
  }, [previewMode, isPlaying, playerR]);
  const lastPreviewPosRef = useRef(0);
  useVideoStatusFeed(playerR, {
    onStatus: (s) => {
      if (!previewModeRef.current || !s.isLoaded) return;
      // only ONE video plays: a live player started by anything while the rendered file plays is stopped at once
      try {
        if (playerA.playing) playerA.pause();
        if (playerB.playing) playerB.pause();
      } catch {
        // released
      }
      if (s.didJustFinish) {
        stopAtEnd();
        return;
      }
      const now = Date.now();
      if (now - lastPreviewPosRef.current < 100) return;
      lastPreviewPosRef.current = now;
      setPositionMs(s.positionMillis);
    },
  });

  // Reset playback state whenever the Video component remounts due to an edit
  // (videoKey bump or activeClip.uri change) — prevents auto-play stutter on load.
  const activeClipUri = activeClip?.uri ?? null;
  useEffect(() => {
    if (hotSwapRef.current) {
      return; // hot swap: keep playing, next clip is ready
    }
    setIsPlaying(false);
    setVideoReady(false);
  }, [videoKey, activeClipUri]);

  // Clear the hot-swap guard after the reset effects above have run this commit.
  useEffect(() => {
    hotSwapRef.current = false;
  }, [activeSlot, activeIndex]);

  const handleVideoLoadError = useCallback((errorMsg: string) => {
    const isAssetError =
      errorMsg.includes("isPlayable") ||
      errorMsg.includes("AVAsset") ||
      errorMsg.includes("not supported") ||
      // expo-video's native loader error — the old expo-av classifier didn't
      // match this string, so every player-open failure skipped the retry.
      errorMsg.includes("Cannot Open") ||
      errorMsg.includes("Failed to load the player item");
    if (isAssetError && videoRetryCountRef.current < maxVideoRetries) {
      videoRetryCountRef.current += 1;
      console.warn(
        `[edit] Video load error (attempt ${videoRetryCountRef.current}/${maxVideoRetries}): ${errorMsg} — retrying...`,
      );
      setVideoReady(false);
      setTimeout(() => {
        // Reset the replace() dedupe refs so the swap effects re-fire — under
        // expo-video the persistent player owns the media item, so remounting
        // the Video view (videoKey) alone never re-attempts the load.
        loadedAUriRef.current = null;
        loadedBUriRef.current = null;
        setVideoKey((k) => k + 1);
        setVideoLoadNonce((n) => n + 1);
      }, 500);
      return;
    }
    console.error(
      `[edit] Video load failed after ${videoRetryCountRef.current} retries: ${errorMsg}`,
    );
    setVideoLoadError("Video failed to process, please try recording again.");
    setIsPlaying(false);
  }, []);

  // Playing to the end stops there (nothing loops) and shows replay.
  const stopAtEnd = useCallback(() => {
    const total = clipsRef.current.reduce((sum, c) => sum + effectiveDurationMs(c), 0);
    try {
      videoRef.current?.pause();
      (activeSlotRef.current === 0 ? videoRefB : videoRefA).current?.pause();
      playerR.pause();
    } catch {
      // a player that is gone cannot be paused
    }
    trimEndHandledRef.current = true;
    setIsPlaying(false);
    setPlayEnded(true);
    setPositionMs(total);
  }, []);

  // ── Playback status handler ───────────────────────────────────────────────
  const onVideoStatus = useCallback((status: VideoPlaybackStatus) => {
    // Error variant has isLoaded=false and an optional error field.
    // Check this BEFORE the isLoaded guard so errors aren't silently swallowed.
    if (!status.isLoaded && status.error) {
      console.error("[edit] Video playback error:", status.error);
      handleVideoLoadError(status.error);
      return;
    }

    if (!status.isLoaded) return;

    const sourceDur =
      typeof status.durationMillis === "number" ? status.durationMillis : 0;
    const posMillis = status.positionMillis ?? 0;

    // Two-player playback (gapless) owns the seams: this handler only reports where the playhead is.
    if (geOnRef.current || clipModeRef.current) {
      const t = Date.now();
      if (t - lastPositionUpdate.current >= 100) {
        lastPositionUpdate.current = t;
        const c = clipsRef.current[activeIndexRef.current];
        const within = Math.max(0, posMillis - trimStartRef.current);
        setPositionMs(segmentOffsetRef.current + (c ? Math.min(effectiveDurationMs(c), within) : within));
      }
      return;
    }

    // Preload arming: when playback nears the clip's end, source the next clip
    // into the inactive slot so it's ready to swap in without a cold-load stall.
    if (
      status.isPlaying &&
      !preloadArmedRef.current &&
      sourceDur > 0 &&
      !isIsolatedRef.current &&
      clipsRef.current.length > 1
    ) {
      const endMs =
        trimEndRef.current > 0 && trimEndRef.current < sourceDur
          ? trimEndRef.current
          : sourceDur;
      if (posMillis >= endMs - PRELOAD_LEAD_MS) {
        const curIdx = activeIndexRef.current;
        const curClips = clipsRef.current;
        const nextIdx = curIdx < curClips.length - 1 ? curIdx + 1 : 0;
        const nextClip = curClips[nextIdx];
        if (
          nextClip &&
          nextClip.type === "video" &&
          nextClip.uri !== currentPlayingClipUriRef.current
        ) {
          preloadArmedRef.current = true;
          preloadReadyRef.current = false;
          preloadExpectedUriRef.current = nextClip.uri;
          setPreloadSource({ uri: nextClip.uri });
        }
      }
    }

    // Persist the real video duration to the clip so the timeline
    // shows correct widths instead of the minimum fallback (~450 ms).
    if (sourceDur > 0) {
      const idx = activeIndexRef.current;
      const currentClips = clipsRef.current;
      const clip = currentClips[idx];
      // A file whose length is known (measured, or the merged file's verified render length) keeps that length: a status
      // event can still belong to the PREVIOUS clip's player while a new clip loads, and must not rewrite it. Only a file
      // nobody measured takes the player's number (see applyPlayerDuration).
      const fixed = clip && clip.type === "video" ? applyPlayerDuration(clip, sourceDur) : null;
      if (fixed) {
        const updated = [...currentClips];
        updated[idx] = fixed;
        setClips(updated);
      }
    }

    if (!durationSetRef.current && sourceDur > 0) {
      durationSetRef.current = true;
      if (pendingSeekRef.current !== null) {
        const sp = pendingSeekRef.current;
        pendingSeekRef.current = null;
        trimSeekDoneRef.current = true;
        if (videoRef.current) videoRef.current.currentTime = sp / 1000;
        return;
      }
    }

    if (sourceDur > 0) {
      const tStart = trimStartRef.current;
      const tEnd = trimEndRef.current;
      if (!trimSeekDoneRef.current && tStart > 0) {
        trimSeekDoneRef.current = true;
        if (!safeSeekActiveRef.current) {
          safeSeekActiveRef.current = true;
          if (videoRef.current) {
            videoRef.current.currentTime = tStart / 1000;
          }
          safeSeekActiveRef.current = false;
        }
        return;
      }
      if (!safeSeekActiveRef.current && trimSeekDoneRef.current && tStart > 0 && posMillis < tStart - 100) {
        safeSeekActiveRef.current = true;
        if (videoRef.current) {
          videoRef.current.currentTime = tStart / 1000;
        }
        safeSeekActiveRef.current = false;
        return;
      }
      const tEndClamped = tEnd > 0 ? Math.min(tEnd, sourceDur > 0 ? sourceDur : tEnd) : (sourceDur > 0 ? sourceDur : 0);
      if (!safeSeekActiveRef.current && trimSeekDoneRef.current && tEndClamped > 0 && posMillis > tEndClamped + 150) {
        safeSeekActiveRef.current = true;
        trimEndHandledRef.current = true;
        if (videoRef.current) {
          videoRef.current.muted = true;
          videoRef.current.currentTime = tStart / 1000;
          videoRef.current.muted = false;
        }
        safeSeekActiveRef.current = false;
        trimEndHandledRef.current = false;
        return;
      }
    }

    const clipPos = posMillis - trimStartRef.current;
    const pos = segmentOffsetRef.current + Math.max(0, clipPos);
    const now = Date.now();
    if (now - lastPositionUpdate.current >= 200) {
      lastPositionUpdate.current = now;
      setPositionMs(pos);
    }

    const trimEnd = trimEndRef.current;
    const effectiveTrimEnd = trimEnd > 0 && sourceDur > 0
      ? Math.min(trimEnd, sourceDur)
      : trimEnd > 0 ? trimEnd : sourceDur;
    if (
      !status.didJustFinish &&
      !trimEndHandledRef.current &&
      sourceDur > 0 &&
      effectiveTrimEnd > 0 &&
      status.positionMillis >= effectiveTrimEnd - (hasSharedClipUrisRef.current ? 60 : 120)
    ) {
      trimEndHandledRef.current = true;
      if (isIsolatedRef.current) {
        if (videoRef.current) {
          videoRef.current.muted = true;
          videoRef.current.currentTime = trimStartRef.current / 1000;
          videoRef.current.muted = false;
        }
        trimEndHandledRef.current = false;
      } else if (clipsRef.current.length === 1) {
        stopAtEnd();
      } else {
        advanceToNextClip();
      }
      return;
    }

    if (
      sourceDur > 0 &&
      posMillis >= sourceDur - 60 &&
      trimEndRef.current >= sourceDur - 50
    ) {
      advanceToNextClip();
      return;
    }

    // Auto-loop: when the player fires didJustFinish (end of file reached),
    // restart playback instead of letting the video stop at the last frame.
    if (status.didJustFinish) {
      const tStart = trimStartRef.current;
      if (isIsolatedRef.current) {
        // Isolated mode: loop the selected clip
        if (videoRef.current) {
          videoRef.current.currentTime = tStart / 1000;
          videoRef.current.play();
        }
      } else {
        // Multi-clip or single: advance loops automatically
        advanceToNextClip();
      }
      return;
    }
  }, [handleVideoLoadError, stopAtEnd]);

  // ── Preload slot handlers ──────────────────────────────────────────────────
  // The inactive slot tracks readiness AND positions itself at the upcoming
  // clip's trimStart so the hot-swap lands at the correct playback position.
  const onPreloadLoad = useCallback((slot: 0 | 1, loaded: boolean, hadError: boolean) => {
    // The second player of the two-player playback is parked by its own scheduler, not at the first clip's start.
    if (geOnRef.current && loaded) {
      preloadReadyRef.current = true;
      return;
    }
    if (loaded) {
      const expectedUri = preloadExpectedUriRef.current;
      if (!expectedUri) {
        preloadReadyRef.current = true;
        return;
      }
      const clip = clipsRef.current.find((c) => c.uri === expectedUri);
      const trimStart = clip?.trimStartMs ?? 0;
      const vRef = slot === 0 ? videoRefA.current : videoRefB.current;
      // ALWAYS seek to trimStart (even when 0) so the preload slot is at the
      // correct starting position. Without this, the player can inherit a stale
      // position from a previous clip that used this slot, causing the new clip
      // to start near its end instead of from the beginning.
      if (vRef) {
        preloadReadyRef.current = false;
        vRef.currentTime = trimStart / 1000;
        preloadReadyRef.current = true;
      } else {
        preloadReadyRef.current = true;
      }
    } else if (hadError) {
      preloadReadyRef.current = false;
    }
  }, []);

  // Per-slot dispatch: only the active slot runs the full playback logic; the
  // inactive slot just updates preload readiness.
  const onStatusSlot0 = useCallback(
    (s: VideoPlaybackStatus) => { if (activeSlotRef.current === 0 && !previewModeRef.current) onVideoStatus(s); },
    [onVideoStatus],
  );
  const onStatusSlot1 = useCallback(
    (s: VideoPlaybackStatus) => { if (activeSlotRef.current === 1 && !previewModeRef.current) onVideoStatus(s); },
    [onVideoStatus],
  );

  // onReadyForDisplay only drives the active slot's readiness; the inactive
  // slot's readiness is managed solely by onPreloadLoad (+ seek completion)
  // so preloadReadyRef never flips true before the trimStart seek finishes.
  const onReadySlot0 = useCallback(() => {
    if (activeSlotRef.current === 0) setVideoReady(true);
  }, []);
  const onReadySlot1 = useCallback(() => {
    if (activeSlotRef.current === 1) setVideoReady(true);
  }, []);

  const onLoadSlot0 = useCallback((_info: { durationMillis: number }) => {
    loadedOkAUriRef.current = appliedAUriRef.current;
    if (activeSlotRef.current === 0) {
      videoRetryCountRef.current = 0;
      setVideoLoadError(null);
      setVideoReady(true);
    } else {
      onPreloadLoad(0, true, false);
    }
  }, [onPreloadLoad]);
  const onLoadSlot1 = useCallback((_info: { durationMillis: number }) => {
    loadedOkBUriRef.current = appliedBUriRef.current;
    if (activeSlotRef.current === 1) {
      videoRetryCountRef.current = 0;
      setVideoLoadError(null);
      setVideoReady(true);
    } else {
      onPreloadLoad(1, true, false);
    }
  }, [onPreloadLoad]);

  const onErrorSlot0 = useCallback((err: string) => {
    if (activeSlotRef.current === 0) handleVideoLoadError(err);
    else preloadReadyRef.current = false;
  }, [handleVideoLoadError]);
  const onErrorSlot1 = useCallback((err: string) => {
    if (activeSlotRef.current === 1) handleVideoLoadError(err);
    else preloadReadyRef.current = false;
  }, [handleVideoLoadError]);

  // expo-video player event feeds → per-slot status handlers
  useVideoStatusFeed(playerA, {
    onStatus: onStatusSlot0,
    onLoad: onLoadSlot0,
    onError: onErrorSlot0,
  });
  useVideoStatusFeed(playerB, {
    onStatus: onStatusSlot1,
    onLoad: onLoadSlot1,
    onError: onErrorSlot1,
  });

  // Re-entrancy guard: prevents advanceToNextClip from being called again
  // before the new clip has started playing. The old player can fire stale
  // didJustFinish/status events after the source changes, causing cascading
  // advances that skip clips.
  const isAdvancingRef = useRef<boolean>(false);

  /**
   * Guard time after a clip change: `maxMs`, but never longer than half of the
   * shortest kept piece (minimum 60 ms), so pieces of 350 ms or more are
   * handled on time.
   */
  const seamGuardMs = (maxMs: number): number => {
    let shortest = Infinity;
    for (const c of clipsRef.current) shortest = Math.min(shortest, effectiveDurationMs(c));
    return Math.max(60, Math.min(maxMs, shortest / 2));
  };

  const advanceToNextClip = useCallback(() => {
    if (isAdvancingRef.current) {
      return;
    }
    isAdvancingRef.current = true;
    // Safety-net: release the guard after 500ms so a legitimate future advance
    // is never permanently blocked. All stale events from the old player fire
    // within this window.
    setTimeout(() => {
      if (isAdvancingRef.current) {
        isAdvancingRef.current = false;
      }
    }, seamGuardMs(500));

    const selIdx = selectedClipIdxRef.current;
    if (isIsolatedRef.current && selIdx >= 0 && selIdx < clipsRef.current.length && selIdx === activeIndexRef.current) {
      // Auto-loop: restart the selected clip instead of stopping
      isAdvancingRef.current = false;
      setIsPlaying(true);
      const clip = clipsRef.current[selIdx];
      const tStart = clip?.trimStartMs ?? 0;
      if (videoRef.current) {
        videoRef.current.currentTime = tStart / 1000;
        videoRef.current.play();
      }
      setPositionMs(segmentOffsetRef.current);
      return;
    }

    const currentClips = clipsRef.current;
    const currentIdx = activeIndexRef.current;
    const c = currentClips[currentIdx];
    const dur = c ? effectiveDurationMs(c) : 0;
    segmentOffsetRef.current += Math.max(0, dur);
    if (currentIdx < currentClips.length - 1) {
      const nextIdx = currentIdx + 1;
      const nextClip = currentClips[nextIdx];
      const sameUri =
        currentPlayingClipUriRef.current === (nextClip?.uri ?? null);

      if (
        !sameUri &&
        nextClip?.type === "video" &&
        preloadReadyRef.current &&
        preloadExpectedUriRef.current === nextClip?.uri
      ) {
        const newSlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
        trimStartRef.current = nextClip?.trimStartMs ?? 0;
        trimEndRef.current = nextClip?.trimEndMs ?? (nextClip?.durationMs ?? 0);
        prevTrimStartRef.current = trimStartRef.current;
        prevTrimEndRef.current = trimEndRef.current;
        trimEndHandledRef.current = true; // keep true to block stale didJustFinish
        // Only trust the preloaded player's position if preloadReadyRef is true,
        // which now also guarantees the trimStart seek completed (onPreloadLoad).
        // Otherwise let onVideoStatus's seek path handle it.
        trimSeekDoneRef.current = preloadReadyRef.current;
        trimGenerationRef.current += 1;
        pendingSeekRef.current = null;
        durationSetRef.current = true;
        lastPositionUpdate.current = 0;

        const incomingVideo = newSlot === 0 ? videoRefA.current : videoRefB.current;
        videoRef.current = incomingVideo;
        activeSlotRef.current = newSlot;
        currentPlayingClipUriRef.current = nextClip?.uri ?? null;

        // Arm the next preload (clip after the one we're swapping into) on the
        // slot we're leaving, which becomes the new inactive slot.
        const afterIdx = nextIdx < currentClips.length - 1 ? nextIdx + 1 : 0;
        const afterClip = currentClips[afterIdx];
        if (
          afterClip &&
          afterClip.type === "video" &&
          afterClip.uri !== (nextClip?.uri ?? null)
        ) {
          preloadArmedRef.current = true;
          preloadReadyRef.current = false;
          preloadExpectedUriRef.current = afterClip.uri;
          setPreloadSource({ uri: afterClip.uri });
        } else {
          preloadArmedRef.current = false;
          preloadReadyRef.current = false;
          preloadExpectedUriRef.current = null;
          setPreloadSource(undefined);
        }

        hotSwapRef.current = true; // prevents state-reset effects from stalling
        activeIndexRef.current = nextIdx;
        setActiveSlot(newSlot);
        setActiveIndex(nextIdx);
        setPositionMs(segmentOffsetRef.current);
        setVideoReady(true);
        setIsPlaying(true);

        if (incomingVideo) incomingVideo.muted = false;
        // ALWAYS seek to trimStart (or 0) before playing — the preload slot may
        // have inherited a stale position from a previous clip. Without this
        // seek, the new clip can start near its end and freeze.
        const seekTarget = trimStartRef.current;
        if (incomingVideo) {
          incomingVideo.currentTime = seekTarget / 1000;
          incomingVideo.play();
        }
        // Reset trimEndHandledRef after the seek so the
        // end-of-segment check can fire for the new clip. It was set to
        // true above to block stale didJustFinish from the old player.
        trimEndHandledRef.current = false;
        return;
      }

      trimStartRef.current = nextClip?.trimStartMs ?? 0;
      trimEndRef.current = nextClip?.trimEndMs ?? (nextClip?.durationMs ?? 0);
      prevTrimStartRef.current = trimStartRef.current;
      prevTrimEndRef.current = trimEndRef.current;
      trimEndHandledRef.current = true; // keep true to block stale didJustFinish
      trimGenerationRef.current += 1;
      // Set hotSwapRef so the [videoKey, activeClipUri] effect doesn't reset
      // isPlaying=false / videoReady=false. The cold-load path IS an auto-
      // advance — the new clip should start playing as soon as it loads.
      hotSwapRef.current = true;

      if (sameUri) {
        currentPlayingClipUriRef.current = nextClip?.uri ?? null;
        pendingSeekRef.current = null;
        lastPositionUpdate.current = 0;
        const leavingTrimEnd = c?.trimEndMs ?? (c?.durationMs ?? 0);
        const arrivingTrimStart = nextClip?.trimStartMs ?? 0;
        if (arrivingTrimStart > leavingTrimEnd) {
          trimSeekDoneRef.current = true;
          safeSeekActiveRef.current = true;
          if (videoRef.current) {
            videoRef.current.currentTime = arrivingTrimStart / 1000;
          }
          safeSeekActiveRef.current = false;
        } else {
          trimSeekDoneRef.current = true;
        }
      } else {
        // Different URI: the source will change on the same Video component.
        // Set a pending seek so onVideoStatus seeks to trimStart (or 0) once
        // the new source loads. Without this, the player inherits a stale
        // position from the previous clip and can start near the end.
        currentPlayingClipUriRef.current = nextClip?.uri ?? null;
        pendingSeekRef.current = trimStartRef.current; // seek to 0 if no trim
        lastPositionUpdate.current = 0;
        trimSeekDoneRef.current = false;
        durationSetRef.current = false; // force duration re-load for new clip
      }

      // Reset trimEndHandledRef after a short delay so the end-of-segment
      // check can fire for the new clip. It was set to true above to block
      // stale didJustFinish from the old player.
      setTimeout(() => {
        trimEndHandledRef.current = false;
      }, seamGuardMs(300));

      activeIndexRef.current = nextIdx;
      setActiveIndex(nextIdx);
      setPositionMs(segmentOffsetRef.current);
      setIsPlaying(true);
    } else {
      // The last clip has played: stop at the end of the edit; the replay button starts it again from 0.
      stopAtEnd();
    }
  }, []);

  // ── Seek ──────────────────────────────────────────────────────────────────
  const handleSeek = useCallback((targetMs: number) => {
    lastJumpOkAtRef.current = Date.now();
    setPlayEnded(false);
    // the parked second player is for the old position: it is parked again for the new one
    geStandbyRef.current = null;
    geHeldSince.current = null;
    const currentClips = clipsRef.current;
    let cumulative = 0;
    let targetIdx = 0;
    let clipStart = 0;

    for (let i = 0; i < currentClips.length; i++) {
      const dur = effectiveDurationMs(currentClips[i]!);
      if (targetMs >= cumulative - 0.5 && targetMs < cumulative + dur + 0.5) {
        targetIdx = i;
        clipStart = cumulative;
        break;
      }
      if (i === currentClips.length - 1 && targetMs >= cumulative) {
        targetIdx = i;
        clipStart = cumulative;
      }
      cumulative += dur;
    }

    const posInEffectiveClip = targetMs - clipStart;
    const trimStart = currentClips[targetIdx]?.trimStartMs ?? 0;
    const sourcePos = posInEffectiveClip + trimStart;

    segmentOffsetRef.current = clipStart;
    durationSetRef.current = false;
    lastPositionUpdate.current = 0;
    trimEndHandledRef.current = false;

    if (targetIdx !== activeIndexRef.current) {
      // The same source file (every clip of the cuts): the player is already on it, so it seeks at once instead of
      // waiting for its next progress event.
      const sameSource = currentPlayingClipUriRef.current === currentClips[targetIdx]!.uri && !!videoRef.current;
      currentPlayingClipUriRef.current = currentClips[targetIdx]!.uri;
      pendingSeekRef.current = sameSource ? null : sourcePos;
      if (sameSource) {
        durationSetRef.current = true;
        videoRef.current!.currentTime = sourcePos / 1000;
      }
      activeIndexRef.current = targetIdx;
      trimStartRef.current = trimStart;
      trimEndRef.current = currentClips[targetIdx]?.trimEndMs ?? (currentClips[targetIdx]?.durationMs ?? 0);
      prevTrimStartRef.current = trimStart;
      prevTrimEndRef.current = trimEndRef.current;
      trimEndHandledRef.current = false;
      trimSeekDoneRef.current = sameSource;
      trimGenerationRef.current += 1;
      setActiveIndex(targetIdx);
      setIsPlaying(false);
      setPositionMs(targetMs);
    } else {
      // This is the one seek: a pending seek left by replaceClips (to the clip start) must not seek again afterwards.
      pendingSeekRef.current = null;
      if (videoRef.current) videoRef.current.currentTime = sourcePos / 1000;
      setIsPlaying(false);
      setPositionMs(targetMs);
    }
  }, []);

  // In rendered-file preview a seek moves that one player; otherwise the live seek.
  const handleSeekAny = useCallback(
    (targetMs: number) => {
      if (previewModeRef.current) {
        playerR.currentTime = Math.max(0, targetMs) / 1000;
        setPositionMs(targetMs);
        setIsPlaying(false);
      } else {
        handleSeek(targetMs);
      }
    },
    [handleSeek, playerR],
  );

  // Leaving rendered-file preview (an edit, or a clip selected): put the live
  // players at the same output time and keep the play state.
  const wasPreviewRef = useRef(false);
  // True from the moment a decision change replaces the clips until it has seeked and resumed playback itself.
  const commitInFlightRef = useRef(false);
  useEffect(() => {
    if (!previewMode && wasPreviewRef.current) {
      // A decision change (Keep original, undo, a cut) seeks and resumes by itself: leaving the preview must not
      // seek and restore the play state a second time, or the later of the two wins and playback stays paused.
      const plan = exitPreviewPlan({ commitInFlight: commitInFlightRef.current, isPlaying: isPlayingRef.current });
      if (plan.seek) handleSeek(positionMsRef.current);
      if (plan.resumeTo !== null) {
        const resumeTo = plan.resumeTo;
        setTimeout(() => setIsPlaying(resumeTo), 60);
      }
    }
    wasPreviewRef.current = previewMode;
  }, [previewMode, handleSeek]);

  // Replay: the whole edit from 0, playing.
  const handleReplay = useCallback(() => {
    lastJumpOkAtRef.current = Date.now();
    setPlayEnded(false);
    if (previewModeRef.current) {
      playerR.currentTime = 0;
      setPositionMs(0);
      setIsPlaying(true);
      return;
    }
    // a selected clip is replayed from its own start, the whole video from 0
    const own = clipModeRef.current ? virtualSegsRef.current.find((sg) => sg.id === selectedClipIdRef.current) : undefined;
    handleSeek(own ? own.outStartMs : 0);
    // One video file (a single recording or the joined takes): the seek above stayed in the player that is already
    // loaded, so play it straight away instead of waiting a round trip for the play state (that wait made replay slow).
    if (replayPlaysDirectly(clipsRef.current.map((c) => c.uri))) {
      const active = activeSlotRef.current === 0 ? playerA : playerB;
      try {
        active.play();
      } catch {
        // the play state below still starts it
      }
      setIsPlaying(true);
      return;
    }
    setTimeout(() => setIsPlaying(true), 60);
  }, [handleSeek, playerR, playerA, playerB]);

  const togglePlay = useCallback(() => {
    if (playPressed({ isPlaying: isPlayingRef.current, ended: playEndedRef.current }) === "replay") {
      handleReplay();
      return;
    }
    if (pendingPlay) {
      setPendingPlay(false);
      return;
    }
    if (!isPlaying && waitForPreviewRef.current) {
      setPendingPlay(true);
      return;
    }
    if (previewModeRef.current) {
      setIsPlaying((p) => !p);
      return;
    }
    if (!activeClip) return;
    if (!isPlaying) {
      if (!clipModeRef.current && isIsolatedRef.current && selectedClipId !== null && selectedClipId === activeClip.id && isTrimmed) {
        handleSeek(segmentOffsetRef.current);
        setTimeout(() => setIsPlaying(true), 60);
        return;
      }
      if (!clipModeRef.current && displayPosition >= totalDurationMs - 120) {
        handleSeek(0);
        setTimeout(() => setIsPlaying(true), 60);
        return;
      }
    }
    setIsPlaying((p) => !p);
  }, [activeClip, isPlaying, pendingPlay, selectedClipId, isTrimmed, displayPosition, totalDurationMs, handleSeek, handleReplay]);

  // The Cuts screen's playback: the player plays the SOURCE and the edit list says what to skip. This loop watches the
  // player every frame (the progress events come every 50 ms) and, a moment before a kept range ends, hands over to
  // the next one: a seek past the removed part, decided from the precomputed segment table. Nothing is rendered.
  const geSameSource = clips.length > 1 && clips.every((c) => c.type === "video" && c.uri === clips[0]!.uri);
  const [geFailed, setGeFailed] = useState(false);
  const geEligible = isVideo && geSameSource && !previewMode && !clipMode && (step === "cuts" || step === "edit") && !geFailed;
  const gaplessOn = geEligible && videoReady;
  const virtualActive = step === "cuts" && isPlaying && videoReady && !previewMode && clips.length > 1 && !gaplessOn && !clipMode;

  // ── Playback watchdog (Cuts / edit): "playing" but the picture does not move ──
  // If the play button says playing and the active player's time has not moved for STUCK_MS, log exactly what both
  // players report, then try to unstick it: plain playback audio session + play() again. Logged once per try
  // (playbackStuck / playbackRecovered), at most 3 tries per editor.
  const stuckTriesRef = useRef(0);
  // The editor plays video: make sure the phone is in plain playback when it opens and when the video is loaded (the
  // camera underneath may have left it in record mode, where these players can stall).
  useEffect(() => {
    void ensurePlaybackAudio();
  }, []);
  useEffect(() => {
    if (videoReady) void ensurePlaybackAudio();
  }, [videoReady]);
  useEffect(() => {
    // The rendered file plays on its own player: the live players are paused ON PURPOSE then, and restarting one
    // played the source under the rendered file (two videos at once, the cursor fighting between them).
    if (!isPlaying || previewMode || (step !== "cuts" && step !== "edit")) return;
    const ticks = playbackWatchTicks(STUCK_MS, WATCH_EVERY_MS);
    let lastT = -1;
    let still = 0;
    const id = setInterval(() => {
      const active = activeSlotRef.current === 0 ? playerA : playerB;
      let t = -1;
      try {
        t = active.currentTime;
      } catch {
        return;
      }
      still = Math.abs(t - lastT) < 0.02 ? still + 1 : 0;
      lastT = t;
      if (still < ticks || stuckTriesRef.current >= 3) return;
      still = 0;
      stuckTriesRef.current += 1;
      const snap = (p: VideoPlayer) => {
        try {
          return { status: p.status, playing: p.playing, t: Math.round(p.currentTime * 1000), dur: Math.round((p.duration || 0) * 1000), muted: p.muted };
        } catch {
          return null;
        }
      };
      void recordClientError(new Error("editor playback stuck"), {
        kind: "playbackStuck",
        try: stuckTriesRef.current,
        step,
        activeSlot: activeSlotRef.current,
        a: snap(playerA),
        b: snap(playerB),
        videoReady,
        gaplessOn,
        virtualActive,
        clips: clips.length,
        sameUri: new Set(clips.map((c) => c.uri)).size === 1,
        previewMode,
        // which file each player really holds (short names), and which one the editor expects
        expected: shortUri(videoSource?.uri ?? null),
        aRequested: shortUri(loadedAUriRef.current),
        aApplied: shortUri(appliedAUriRef.current),
        aLoaded: shortUri(loadedOkAUriRef.current),
        bRequested: shortUri(loadedBUriRef.current),
        bApplied: shortUri(appliedBUriRef.current),
        bLoaded: shortUri(loadedOkBUriRef.current),
        clipUris: clips.map((c) => shortUri(c.uri)),
        merged: shortUri(mergedRef.current?.uri ?? null),
      });
      void (async () => {
        await ensurePlaybackAudio();
        try {
          active.play();
        } catch {
          // reported below
        }
        setTimeout(() => {
          let after = -1;
          try {
            after = active.currentTime;
          } catch {
            // ignore
          }
          void recordClientError(new Error(after - t > 0.05 ? "editor playback recovered" : "editor playback still stuck"), {
            kind: "playbackRecovered",
            ok: after - t > 0.05,
            try: stuckTriesRef.current,
            fromMs: Math.round(t * 1000),
            toMs: Math.round(after * 1000),
          });
        }, 1500);
      })();
    }, WATCH_EVERY_MS);
    return () => clearInterval(id);
  }, [isPlaying, step, playerA, playerB, videoReady, gaplessOn, virtualActive, clips, previewMode, videoSource]);

  // ── Gapless playback: two players on the same source ──────────────────────
  // A plays piece N while B is parked at piece N+1's start; at the boundary they swap (opacity and mute only) and A is
  // parked for N+2. The scheduler (gaplessPlan.ts) decides from the players' own times, every frame.
  const slotA = useSharedValue(1);
  const slotB = useSharedValue(0);
  const slotAStyle = useAnimatedStyle(() => ({ opacity: slotA.value }));
  const slotBStyle = useAnimatedStyle(() => ({ opacity: slotB.value }));
  useEffect(() => {
    slotA.value = activeSlot === 0 ? 1 : 0;
    slotB.value = activeSlot === 1 ? 1 : 0;
  }, [activeSlot, slotA, slotB]);
  // The second player keeps the file loaded whenever every piece comes from ONE file, not only while two-player
  // playback is on: selecting a clip (after a split or a trim) switched it off and unloaded the file, so the first cuts
  // after that had no standby and were jumped with a seek (the stutter after an edit).
  const geUri = isVideo && geSameSource ? clips[0]!.uri : null;
  const gePreloadSet = useRef(false);
  useEffect(() => {
    if (geUri) {
      gePreloadSet.current = true;
      setPreloadSource((prev) => (prev?.uri === geUri ? prev : { uri: geUri }));
    } else if (gePreloadSet.current) {
      gePreloadSet.current = false;
      preloadArmedRef.current = false;
      preloadReadyRef.current = false;
      preloadExpectedUriRef.current = null;
      setPreloadSource(undefined);
    }
  }, [geUri]);
  const geStandbyRef = useRef<StandbyState | null>(null);
  const geHeldSince = useRef<number | null>(null);
  // Scorecard of one stretch of two-player playback (logged as gaplessSummary when it stops): clean handovers, jumps
  // over a cut by reason, and the waits at a cut.
  const geStatsRef = useRef(newSeamStats());
  const geLatency = useRef<number>(rememberedLatency());
  useEffect(() => {
    geOnRef.current = gaplessOn;
    if (!gaplessOn) {
      geStandbyRef.current = null;
      geHeldSince.current = null;
      return;
    }
    let raf = 0;
    let alive = true;
    // The piece table always matches the clips the bookkeeping uses (clipsRef changes at once on an edit; the memoized
    // table only at the next render, and a frame in between used a mismatched pair: a jump to the wrong piece).
    let segsOf: DraftClip[] | null = null;
    let segsNow: ReturnType<typeof buildSegments> = [];
    const currentSegs = () => {
      if (segsOf !== clipsRef.current) {
        segsOf = clipsRef.current;
        segsNow = buildSegments(segsOf);
        virtualSegsRef.current = segsNow;
      }
      return segsNow;
    };
    // The bookkeeping of the playback follows the piece that is playing now.
    const applyActive = (index: number) => {
      const seg = currentSegs()[index];
      const clip = seg ? clipsRef.current[seg.index] : undefined;
      if (!seg || !clip) return;
      activeIndexRef.current = seg.index;
      trimStartRef.current = clip.trimStartMs ?? 0;
      trimEndRef.current = clip.trimEndMs ?? (clip.durationMs ?? 0);
      prevTrimStartRef.current = trimStartRef.current;
      prevTrimEndRef.current = trimEndRef.current;
      segmentOffsetRef.current = seg.outStartMs;
      setActiveIndex(seg.index);
    };
    const frame = () => {
      const segs = currentSegs();
      if (segs.length < 2 || isIsolatedRef.current || commitInFlightRef.current) return;
      const aSlot = activeSlotRef.current;
      const A = aSlot === 0 ? playerA : playerB;
      const B = aSlot === 0 ? playerB : playerA;
      const playing = isPlayingRef.current;
      const now = Date.now();
      const a = A.currentTime * 1000;
      const b = B.currentTime * 1000;
      const sb = geStandbyRef.current;
      const bLoaded = B.status === "readyToPlay";
      // a standby that was started and is paused again with the editor resumes with it
      if (playing && sb?.playing && !B.playing) B.play();
      const ready = !!sb && bLoaded && (sb.playing || (now - sb.preparedAt >= GAPLESS_DEFAULTS.readyAfterMs && Math.abs(b - sb.prepMs) < 150));
      const action = gaplessTick({
        segs,
        activeIndex: activeIndexRef.current,
        aMs: a,
        bMs: b,
        standby: sb ? { ...sb, ready } : null,
        nowMs: now,
        playing,
        heldMs: geHeldSince.current === null ? 0 : now - geHeldSince.current,
        params: { latencyMs: geLatency.current },
      });
      switch (action.kind) {
        case "advanceWithin":
          applyActive(action.toIndex);
          break;
        case "prepare":
          if (!bLoaded) break;
          B.pause();
          B.muted = true;
          B.currentTime = action.seekMs / 1000;
          geStandbyRef.current = { index: action.toIndex, prepMs: action.seekMs, preparedAt: now, playing: false };
          break;
        case "startStandby":
          if (sb) {
            B.muted = true;
            B.play();
            sb.playing = true;
          }
          break;
        case "swap": {
          recordSeam(geStatsRef.current, { kind: "swap", heldMs: geHeldSince.current === null ? 0 : now - geHeldSince.current });
          const newSlot: 0 | 1 = aSlot === 0 ? 1 : 0;
          const start = segs[action.toIndex]!.srcStartMs;
          // late = the active player had to wait for it; early = it was already past the start
          geLatency.current = learnLatency(geLatency.current, b - start - (geHeldSince.current === null ? 0 : now - geHeldSince.current)); saveLatency(geLatency.current);
          // the picture first (opacity), then the sound: the new player is already playing, muted
          if (newSlot === 1) {
            slotB.value = 1;
            slotA.value = 0;
          } else {
            slotA.value = 1;
            slotB.value = 0;
          }
          B.muted = false;
          A.muted = true;
          A.pause();
          activeSlotRef.current = newSlot;
          videoRef.current = B;
          applyActive(action.toIndex);
          geStandbyRef.current = null;
          geHeldSince.current = null;
          setActiveSlot(newSlot);
          break;
        }
        case "hold":
          if (geHeldSince.current === null) geHeldSince.current = now;
          A.pause();
          break;
        case "hop":
          recordSeam(geStatsRef.current, { kind: "hop", reason: action.reason, heldMs: geHeldSince.current === null ? 0 : now - geHeldSince.current });
          // the cut costs a seek: say why, so a recording of a stall can be explained
          recordBreadcrumb(`gapless: hop over a cut (${action.reason})`, { reason: action.reason, piece: action.toIndex, heldMs: geHeldSince.current === null ? 0 : Math.round(now - geHeldSince.current), latencyMs: geLatency.current });
          if (sb?.playing) B.pause();
          A.currentTime = action.seekToSourceMs / 1000;
          if (!A.playing) A.play();
          applyActive(action.toIndex);
          geStandbyRef.current = null;
          geHeldSince.current = null;
          break;
        case "end":
          geHeldSince.current = null;
          stopAtEnd();
          break;
        default:
          break;
      }
    };
    const tick = () => {
      if (!alive) return;
      try {
        frame();
      } catch (e) {
        // two-player playback is switched off for this session; the single-player path takes over
        geOnRef.current = false;
        setGeFailed(true);
        void recordClientError(e instanceof Error ? e : new Error(String(e)), { kind: "gaplessPlayback" });
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      flushSeamStats();
      geOnRef.current = false;
      geStandbyRef.current = null;
      geHeldSince.current = null;
      // the hidden player may be running (started for the next cut): it must not keep playing under the active one
      try {
        (activeSlotRef.current === 0 ? playerB : playerA).pause();
        (activeSlotRef.current === 0 ? playerB : playerA).muted = true;
      } catch {
        // released on unmount
      }
    };
  }, [gaplessOn, playerA, playerB, slotA, slotB, stopAtEnd]);

  // Two-player playback switching off while playing (a part was selected, an edit landed) may leave the active player
  // paused: it had paused itself waiting at a cut ("hold"). Nothing else would start it again (the play state did not
  // change), so the playback watchdog had to: a ~1 s freeze on every tap of the timeline. Start it here instead.
  const prevGaplessOnRef = useRef(gaplessOn);
  useEffect(() => {
    const was = prevGaplessOnRef.current;
    prevGaplessOnRef.current = gaplessOn;
    if (!was || gaplessOn) return;
    if (!isPlayingRef.current || previewModeRef.current || commitInFlightRef.current) return;
    const active = activeSlotRef.current === 0 ? playerA : playerB;
    const standby = activeSlotRef.current === 0 ? playerB : playerA;
    try {
      standby.pause();
      standby.muted = true;
      active.muted = false;
      if (!active.playing) active.play();
    } catch {
      // the watchdog still covers it
    }
  }, [gaplessOn, playerA, playerB]);

  // The seam scorecard is sent whenever playback stops (and when two-player playback ends).
  const flushSeamStats = useCallback(() => {
    const st = geStatsRef.current;
    geStatsRef.current = newSeamStats();
    const summary = seamSummary(st);
    if (summary) void recordMetric("gaplessSummary", { ...summary, byReason: JSON.stringify(summary.byReason), pieces: virtualSegsRef.current.length });
  }, []);
  useEffect(() => {
    if (!isPlaying) flushSeamStats();
  }, [isPlaying, flushSeamStats]);
  // Pausing stops the playhead exactly where the player stopped, not at its last (up to 200 ms old) progress event.
  useEffect(() => {
    if (isPlaying || stepRef.current !== "cuts" || previewModeRef.current || commitInFlightRef.current) return;
    const ms = samplePlayheadMs();
    if (ms !== null && Math.abs(ms - positionMsRef.current) > 5) setPositionMs(ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);
  const virtualSegs = useMemo(() => buildSegments(clips), [clips]);
  const virtualSegsRef = useRef(virtualSegs);
  virtualSegsRef.current = virtualSegs;
  // The piece table of the clips the playback bookkeeping uses right now (clipsRef), not of the last render.
  const liveSegsRef = useRef<{ of: DraftClip[] | null; segs: ReturnType<typeof buildSegments> }>({ of: null, segs: [] });
  const liveSegs = useCallback(() => {
    const c = liveSegsRef.current;
    if (c.of !== clipsRef.current) {
      c.of = clipsRef.current;
      c.segs = buildSegments(c.of);
    }
    return c.segs;
  }, []);
  // Evidence for the "cursor jumps back" glitch: an unexpected backwards jump while playing on Cuts is reported with
  // the state of both players (a few per session).
  const jumpPrevRef = useRef(0);
  const jumpReportsRef = useRef(0);
  useEffect(() => {
    const prev = jumpPrevRef.current;
    jumpPrevRef.current = positionMs;
    if (step !== "cuts" || jumpReportsRef.current >= JUMP_REPORTS_MAX) return;
    if (!isUnexpectedJump({ prevMs: prev, nextMs: positionMs, playing: isPlayingRef.current, sinceOkMs: Date.now() - lastJumpOkAtRef.current, totalMs: totalDurationMs })) return;
    jumpReportsRef.current += 1;
    let aMs = -1;
    let bMs = -1;
    let aPlaying = false;
    let bPlaying = false;
    try {
      aMs = Math.round(playerA.currentTime * 1000);
      bMs = Math.round(playerB.currentTime * 1000);
      aPlaying = playerA.playing;
      bPlaying = playerB.playing;
    } catch {
      // released
    }
    const segs = liveSegs();
    void recordMetric("playheadJump", {
      fromMs: Math.round(prev),
      toMs: Math.round(positionMs),
      totalMs: Math.round(totalDurationMs),
      activeSlot: activeSlotRef.current,
      gapless: geOnRef.current,
      clipMode: clipModeRef.current,
      isolated: isIsolatedRef.current,
      preview: previewModeRef.current,
      activeIndex: activeIndexRef.current,
      segOffset: Math.round(segmentOffsetRef.current),
      trimStart: Math.round(trimStartRef.current),
      aMs,
      bMs,
      aPlaying,
      bPlaying,
      standby: geStandbyRef.current ? `${geStandbyRef.current.index}@${Math.round(geStandbyRef.current.prepMs)}${geStandbyRef.current.playing ? "p" : ""}` : "none",
      pieces: segs.map((g) => `${Math.round(g.srcStartMs)}-${Math.round(g.srcEndMs)}`).join(","),
      selected: selectedClipIdRef.current ? 1 : 0,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionMs]);
  useEffect(() => {
    if (!virtualActive) return;
    let raf = 0;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      try {
        const p = videoRef.current;
        if (p && !isAdvancingRef.current && !trimEndHandledRef.current && !safeSeekActiveRef.current && !isIsolatedRef.current && !commitInFlightRef.current) {
          const r = playbackTick({ segs: liveSegs(), activeIndex: activeIndexRef.current, sourceMs: p.currentTime * 1000 });
          if (r.kind === "advance" || r.kind === "end") {
            trimEndHandledRef.current = true;
            advanceToNextClip();
          }
        }
      } catch {
        // the status events still handle the seams
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [virtualActive, advanceToNextClip]);

  // ── Clip operations ───────────────────────────────────────────────────────
  const handleClipUpdate = useCallback(
    (clipId: string, updates: Partial<DraftClip>) => {
      if (selectedClipId && trimNeedsSnapshotRef.current) {
        trimNeedsSnapshotRef.current = false;
        pushSnapshot(clips, textOverlays);
      }
      setClips((prev) => {
        const next = prev.map((c) =>
          c.id === clipId ? { ...c, ...updates } : c,
        );
        clipsRef.current = next;

        // If the updated clip is currently preloading in the inactive slot
        // (i.e. it's the upcoming clip), the preloaded player may be parked at
        // the OLD trimStart. Re-seek it to the new trimStart so the hot-swap
        // lands at the right position. We re-derive the trimStart from `next`
        // because `updates` may only contain one of trimStartMs/trimEndMs.
        const updatedClip = next.find((c) => c.id === clipId);
        const isActiveClip = updatedClip
          ? activeIndexRef.current >= 0 &&
            next[activeIndexRef.current]?.id === updatedClip.id
          : false;
        if (
          updatedClip &&
          !isActiveClip &&
          updatedClip.uri === preloadExpectedUriRef.current &&
          updatedClip.type === "video"
        ) {
          const newTrimStart = updatedClip.trimStartMs ?? 0;
          // Figure out which slot is inactive right now.
          const inactiveSlot: 0 | 1 =
            activeSlotRef.current === 0 ? 1 : 0;
          const vRef =
            inactiveSlot === 0 ? videoRefA.current : videoRefB.current;
          if (vRef) {
            preloadReadyRef.current = false; // block hot-swap until seek done
            vRef.currentTime = newTrimStart / 1000;
            preloadReadyRef.current = true;
          }
        }

        return next;
      });
    },
    [selectedClipId, clips, textOverlays, pushSnapshot],
  );

  const handleSelectClip = useCallback((clipId: string, atMs?: number) => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    // A tap at a point of a clip: the cursor goes exactly there and playback stops, ready to split, delete or trim
    // there. The clip is selected (its red edges show) and stays selected on a second tap at another point.
    if (atMs !== undefined) {
      const idx = clips.findIndex((c) => c.id === clipId);
      if (idx < 0) return;
      setIsPlaying(false);
      selectedClipIdxRef.current = idx;
      isIsolatedRef.current = true;
      if (clipId !== selectedClipId) trimNeedsSnapshotRef.current = true;
      setSelectedClipId(clipId);
      setSelectedOverlayId(null);
      handleSeekAny(atMs);
      return;
    }
    const nextId = clipId === selectedClipId ? null : clipId;
    const idx = nextId ? clips.findIndex((c) => c.id === nextId) : -1;
    selectedClipIdxRef.current = idx;
    isIsolatedRef.current = nextId !== null;
    setSelectedClipId(nextId);
    setSelectedOverlayId(null);
    if (clipId !== selectedClipId) {
      trimNeedsSnapshotRef.current = true;
    }
    // A tapped clip plays at once from its own start, and only it (it loops until tapped off): playback no longer
    // carries on through the rest of the video and only meets the clip seconds later.
    if (idx >= 0) {
      let start = 0;
      for (let i = 0; i < idx; i++) start += effectiveDurationMs(clips[i]!);
      handleSeek(start);
      setTimeout(() => setIsPlaying(true), 66);
    }
  }, [selectedClipId, clips, handleSeek, handleSeekAny]);

  const handleTrim = useCallback(() => {
    if (!selectedClipId) {
      const target = clips[activeIndex];
      if (target) {
        setSelectedClipId(target.id);
        trimNeedsSnapshotRef.current = true;
      }
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      return;
    }
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
  }, [selectedClipId, clips, activeIndex]);

  const handleDeselectAndPreview = useCallback(
    (positionMs?: number) => {
      selectedClipIdxRef.current = -1;
      isIsolatedRef.current = false;
      setSelectedClipId(null);
      trimEndHandledRef.current = false;
      if (positionMs !== undefined) {
        handleSeek(positionMs);
        setTimeout(() => setIsPlaying(true), 66);
      } else if (!isPlaying) {
        setIsPlaying(true);
      }
    },
    [isPlaying, handleSeek],
  );

  const handleTrimRelease = useCallback(() => {
    if (!selectedClipId) return;
    const idx = clips.findIndex((c) => c.id === selectedClipId);
    if (idx < 0) return;
    trimNeedsSnapshotRef.current = true;
    if (!isPlaying) {
      handleSeek(segmentOffsetRef.current);
      setTimeout(() => setIsPlaying(true), 66);
    }
  }, [selectedClipId, clips, handleSeek, isPlaying]);

  const handleSplitClip = useCallback(() => {
    if (!canSplit || !selectedClipId) return;
    pushSnapshot(clips, textOverlays);
    const idx = clips.findIndex((c) => c.id === selectedClipId);
    if (idx < 0) return;
    const clip = clips[idx]!;
    if (clip.type !== "video") return;

    let clipTimelineStart = 0;
    for (let i = 0; i < idx; i++) {
      clipTimelineStart += effectiveDurationMs(clips[i]!);
    }

    const effectiveOffset = positionMs - clipTimelineStart;
    const trimStart = clip.trimStartMs ?? 0;
    const trimEnd = clip.trimEndMs ?? clip.durationMs ?? 0;
    const sourceSplit = trimStart + effectiveOffset;

    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);

    const clipA: DraftClip = {
      ...clip,
      id: newClipId(),
      trimStartMs: trimStart,
      trimEndMs: sourceSplit,
    };
    const clipB: DraftClip = {
      ...clip,
      id: newClipId(),
      trimStartMs: sourceSplit,
      trimEndMs: trimEnd,
    };

    const newClips = [
      ...clips.slice(0, idx),
      clipA,
      clipB,
      ...clips.slice(idx + 1),
    ];

    setClips(newClips);
    setSelectedClipId(null);
    clipsRef.current = newClips;
    selectedClipIdxRef.current = -1;
    isIsolatedRef.current = false;
    safeSeekActiveRef.current = false;

    const oldActive = activeIndexRef.current;

    if (oldActive === idx) {
      const playheadInClip = positionMs - clipTimelineStart;
      const clipAEff = effectiveDurationMs(clipA);
      const inClipA = playheadInClip < clipAEff;

      if (inClipA) {
        trimStartRef.current = clipA.trimStartMs ?? 0;
        trimEndRef.current = clipA.trimEndMs ?? (clipA.durationMs ?? 0);
        segmentOffsetRef.current = clipTimelineStart;
        activeIndexRef.current = idx;
        setActiveIndex(idx);
      } else {
        trimStartRef.current = clipB.trimStartMs ?? 0;
        trimEndRef.current = clipB.trimEndMs ?? (clipB.durationMs ?? 0);
        segmentOffsetRef.current = clipTimelineStart + clipAEff;
        activeIndexRef.current = idx + 1;
        setActiveIndex(idx + 1);
      }

      prevTrimStartRef.current = trimStartRef.current;
      prevTrimEndRef.current = trimEndRef.current;
      trimEndHandledRef.current = inClipA;
      trimSeekDoneRef.current = true;
      durationSetRef.current = true;
      pendingSeekRef.current = null;
      lastPositionUpdate.current = 0;
      trimGenerationRef.current += 1;
      setPositionMs(positionMs);
    } else if (oldActive > idx) {
      activeIndexRef.current = oldActive + 1;
      setActiveIndex(oldActive + 1);
    }
  }, [canSplit, selectedClipId, clips, textOverlays, positionMs, pushSnapshot]);

  const handleReorderClips = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      pushSnapshot(clips, textOverlays);
      triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);

      const next = [...clips];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return;
      next.splice(toIndex, 0, moved);

      clipsRef.current = next;

      const oldActive = activeIndexRef.current;
      if (oldActive === fromIndex) {
        activeIndexRef.current = toIndex;
      } else if (fromIndex < oldActive && toIndex >= oldActive) {
        activeIndexRef.current = oldActive - 1;
      } else if (fromIndex > oldActive && toIndex <= oldActive) {
        activeIndexRef.current = oldActive + 1;
      }

      const selIdx = selectedClipIdxRef.current;
      if (selIdx === fromIndex) {
        selectedClipIdxRef.current = toIndex;
      } else if (fromIndex < selIdx && toIndex >= selIdx) {
        selectedClipIdxRef.current = selIdx - 1;
      } else if (fromIndex > selIdx && toIndex <= selIdx) {
        selectedClipIdxRef.current = selIdx + 1;
      }

      let cumulative = 0;
      const newActiveIdx = activeIndexRef.current;
      for (let i = 0; i < newActiveIdx; i++) {
        cumulative += effectiveDurationMs(next[i]!);
      }
      segmentOffsetRef.current = cumulative;

      const newActiveClip = next[newActiveIdx];
      trimStartRef.current = newActiveClip?.trimStartMs ?? 0;
      trimEndRef.current = newActiveClip?.trimEndMs ?? (newActiveClip?.durationMs ?? 0);
      prevTrimStartRef.current = trimStartRef.current;
      prevTrimEndRef.current = trimEndRef.current;
      trimEndHandledRef.current = false;
      trimGenerationRef.current += 1;

      if (newActiveClip) {
        currentPlayingClipUriRef.current = newActiveClip.uri;
      }

      safeSeekActiveRef.current = false;
      setActiveIndex(newActiveIdx);
      setClips(next);
    },
    [clips, textOverlays, pushSnapshot],
  );

  // ── Text overlay operations ───────────────────────────────────────────────

  const handleTapTextTool = useCallback(() => {
    if (selectedOverlayId) {
      setEditingOverlayId(selectedOverlayId);
    } else {
      setEditingOverlayId(null);
    }
    setTextEditorVisible(true);
  }, [selectedOverlayId]);

  // Done in the text editor: the text and its look (font, color, style, outline, shadow) are stored on the overlay, in
  // one undo step (pushSnapshot), and travel with drafts and the post like every other overlay field.
  const handleTextEditorDone = useCallback(
    (text: string, appearance: EditorAppearance) => {
      setTextEditorVisible(false);
      pushSnapshot(clips, textOverlays);
      const { overlays, created } = applyTextEdit(
        textOverlays,
        editingOverlayId,
        text,
        appearance,
        (): TextOverlay => {
          // placed and sized inside the area left of the tool column
          const spot = newTextPlacement({ text, fontSize: NEW_TEXT_FONT_SIZE, frameW: frameDims.w, maxWidth: (frameDims.w / feedCrop.visibleW) * TEXT_MAX_WIDTH });
          return {
            id: newOverlayId(),
            text,
            x: frameToFrac(spot.centerPx, 0, frameDims.w, frameDims.h, feedCrop).x,
            y: DEFAULT_TEXT_OVERLAY_POS.y,
            fontSize: NEW_TEXT_FONT_SIZE,
            ...(spot.scale < 1 ? { scale: spot.scale } : {}),
            rotation: 0,
            color: "#FFFFFF",
            backgroundStyle: "none-white",
          };
        },
      );
      setTextOverlays(overlays);
      if (created) setSelectedOverlayId(created.id);
      setEditingOverlayId(null);
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    },
    [editingOverlayId, clips, textOverlays, pushSnapshot, frameDims, feedCrop],
  );

  const handleTextEditorCancel = useCallback(() => {
    setTextEditorVisible(false);
    setEditingOverlayId(null);
  }, []);

  const handleSelectOverlay = useCallback(
    (overlayId: string) => {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      if (selectedOverlayId === overlayId) {
        setEditingOverlayId(overlayId);
        setTextEditorVisible(true);
      } else {
        setSelectedOverlayId(overlayId);
        setSelectedClipId(null);
      }
    },
    [selectedOverlayId],
  );

  const handleOverlayUpdate = useCallback(
    (id: string, patch: Partial<TextOverlay>) => {
      setTextOverlays((prev) =>
        prev.map((ov) => (ov.id === id ? { ...ov, ...patch } : ov)),
      );
    },
    [],
  );

  const handleDeleteOverlay = useCallback((overlayId?: string) => {
    const id = overlayId ?? selectedOverlayId;
    if (!id) return;
    pushSnapshot(clips, textOverlays);
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    setTextOverlays((prev) =>
      prev.filter((ov) => ov.id !== id),
    );
    if (id === selectedOverlayId) setSelectedOverlayId(null);
    setDragOverlayInfo(null);
  }, [selectedOverlayId, clips, textOverlays, pushSnapshot]);

  // The text editor's Cancel: a new text is discarded; an existing one is removed (one undo step brings it back).
  const handleTextEditorRemove = useCallback(() => {
    setTextEditorVisible(false);
    const result = cancelTextEdit(textOverlays, editingOverlayId);
    if (result.snapshot) {
      pushSnapshot(clips, textOverlays);
      setTextOverlays(result.overlays);
      if (editingOverlayId === selectedOverlayId) setSelectedOverlayId(null);
    }
    setEditingOverlayId(null);
  }, [editingOverlayId, selectedOverlayId, clips, textOverlays, pushSnapshot]);

  const handleCycleBackgroundStyle = useCallback(
    (id: string) => {
      pushSnapshot(clips, textOverlays);
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      setTextOverlays((prev) =>
        prev.map((ov) => {
          if (ov.id !== id) return ov;
          // A text with the newer look cycles outline -> background -> shadow only; the first Text button's texts keep
          // cycling their old background presets.
          if (!resolveAppearance(ov).legacy) return { ...ov, ...appearancePatch(cycleLook(editorStateOf(ov))) };
          const idx = BG_STYLES.indexOf(
            ov.backgroundStyle ?? "none-white",
          );
          const next = BG_STYLES[(idx + 1) % BG_STYLES.length]!;
          return { ...ov, backgroundStyle: next };
        }),
      );
    },
    [clips, textOverlays, pushSnapshot],
  );

  const handleDuplicateOverlay = useCallback(() => {
    if (!selectedOverlayId) return;
    const ov = textOverlays.find((o) => o.id === selectedOverlayId);
    if (!ov) return;
    pushSnapshot(clips, textOverlays);
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    const newOv: TextOverlay = {
      ...ov,
      id: newOverlayId(),
      x: clampNormalised(ov.x + 0.04, DRAG_EDGE_MARGIN, 1 - DRAG_EDGE_MARGIN),
      y: clampNormalised(ov.y + 0.04, DRAG_EDGE_MARGIN, 1 - DRAG_EDGE_MARGIN),
    };
    setTextOverlays((prev) => [...prev, newOv]);
    setSelectedOverlayId(newOv.id);
  }, [selectedOverlayId, clips, textOverlays, pushSnapshot]);

  const handleDragState = useCallback(
    (id: string, isDragging: boolean, centerX: number, centerY: number) => {
      if (isDragging) {
        setDragOverlayInfo({ id, isDragging, centerX, centerY });
      } else {
        if (dragOverlayInfo && dragOverlayInfo.centerY > 0.88) {
          handleDeleteOverlay(id);
        } else {
          setDragOverlayInfo(null);
        }
      }
    },
    [dragOverlayInfo, handleDeleteOverlay],
  );

  const handleTextOverlayEditStart = useCallback(
    (_id: string) => {
      if (textEditSnapshotTakenRef.current) return;
      textEditSnapshotTakenRef.current = true;
      pushSnapshot(clips, textOverlays);
    },
    [clips, textOverlays, pushSnapshot],
  );

  // A saved snapshot never brings back a pre-merge segment in a merged project (the merged file is the only source).
  const withMergedSource = useCallback(<S extends { clips: DraftClip[] }>(snapshot: S): S | null => {
    const { clips: safe, dropped } = enforceMergedSource(snapshot.clips, mergedRef.current, originalClipsRef.current.map((c) => c.uri));
    if (dropped.length > 0) {
      void recordClientError(new Error("a pre-merge segment was in an undo snapshot"), { kind: "segmentInTimeline", dropped: dropped.map((c) => c.uri), via: "undoRedo" });
    }
    return safe.length > 0 ? { ...snapshot, clips: safe } : null;
  }, []);

  // ── Undo / Redo handlers ─────────────────────────────────────────────
  const handleUndo = useCallback(() => {
    lastJumpOkAtRef.current = Date.now();
    const raw = undo();
    if (!raw) return;
    const snapshot = withMergedSource(raw);
    if (!snapshot) return;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    pushRedo(clipsForUndoRef.current, textOverlaysForUndoRef.current);

    clipsRef.current = snapshot.clips;
    activeIndexRef.current = 0;
    selectedClipIdxRef.current = -1;
    isIsolatedRef.current = false;
    const firstClip = snapshot.clips[0];
    trimStartRef.current = firstClip?.trimStartMs ?? 0;
    trimEndRef.current = firstClip?.trimEndMs ?? (firstClip?.durationMs ?? 0);
    prevTrimStartRef.current = trimStartRef.current;
    prevTrimEndRef.current = trimEndRef.current;
    trimEndHandledRef.current = false;
    trimGenerationRef.current += 1;
    trimSeekDoneRef.current = false;
    segmentOffsetRef.current = 0;
    lastPositionUpdate.current = 0;
    durationSetRef.current = false;
    pendingSeekRef.current = firstClip?.trimStartMs ?? 0;
    currentPlayingClipUriRef.current = firstClip?.uri ?? null;
    safeSeekActiveRef.current = false;

    setClips(snapshot.clips);
    setTextOverlays(snapshot.textOverlays);
    setSelectedClipId(null);
    setSelectedOverlayId(null);
    setActiveIndex(0);
    setPositionMs(0);
    setIsPlaying(true);
    trimNeedsSnapshotRef.current = false;
    textEditSnapshotTakenRef.current = false;
  }, [undo, pushRedo, withMergedSource]);

  const handleRedo = useCallback(() => {
    const raw = redo();
    if (!raw) return;
    const snapshot = withMergedSource(raw);
    if (!snapshot) return;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    pushSnapshot(clipsForUndoRef.current, textOverlaysForUndoRef.current);

    clipsRef.current = snapshot.clips;
    activeIndexRef.current = 0;
    selectedClipIdxRef.current = -1;
    isIsolatedRef.current = false;
    const firstClip = snapshot.clips[0];
    trimStartRef.current = firstClip?.trimStartMs ?? 0;
    trimEndRef.current = firstClip?.trimEndMs ?? (firstClip?.durationMs ?? 0);
    prevTrimStartRef.current = trimStartRef.current;
    prevTrimEndRef.current = trimEndRef.current;
    trimEndHandledRef.current = false;
    trimGenerationRef.current += 1;
    trimSeekDoneRef.current = false;
    segmentOffsetRef.current = 0;
    lastPositionUpdate.current = 0;
    durationSetRef.current = false;
    pendingSeekRef.current = firstClip?.trimStartMs ?? 0;
    currentPlayingClipUriRef.current = firstClip?.uri ?? null;
    safeSeekActiveRef.current = false;

    setClips(snapshot.clips);
    setTextOverlays(snapshot.textOverlays);
    setSelectedClipId(null);
    setSelectedOverlayId(null);
    setActiveIndex(0);
    setPositionMs(0);
    setIsPlaying(true);
    trimNeedsSnapshotRef.current = false;
    textEditSnapshotTakenRef.current = false;
  }, [redo, pushSnapshot, withMergedSource]);

  // ── Auto-edit: background silence analysis ───────────────────────────
  // Root posts only, one untrimmed video clip, once per editor session. Never
  // blocks the editor or Post; every failure is log-only.
  // 0-1 while the post is being rendered; null otherwise.
  const [renderProgress, setRenderProgress] = useState<number | null>(null);
  const [autoEditNote, setAutoEditNote] = useState<string | null>(null);
  // Set once auto-edit changed the timeline. The bar's mode is derived from the
  // live clips, so undo/redo and manual edits need no extra bookkeeping.
  const [autoEditSession, setAutoEditSession] = useState<{
    original: DraftClip;
    originalSig: string;
    producedSig: string;
    savedMs: number;
    /** What produced the current clips, so Review can reopen exactly there. */
    sensitivity: Sensitivity;
    cutEnabled: boolean[];
    analysisDurationMs: number;
  } | null>(null);
  const autoEditWindowsRef = useRef<number[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSens, setReviewSens] = useState<Sensitivity>("normal");
  const [reviewEnabled, setReviewEnabled] = useState<boolean[]>([]);
  const uploadingRef = useRef(false);
  useEffect(() => { uploadingRef.current = uploading; }, [uploading]);

  // Swap the whole clip list (same playback reset as undo/redo, text untouched).
  const replaceClips = useCallback((requested: DraftClip[]) => {
    lastJumpOkAtRef.current = Date.now();
    // A merged project plays the merged file only: a clip of a pre-merge segment never reaches the player.
    const { clips: enforced, dropped } = enforceMergedSource(
      requested,
      mergedRef.current,
      originalClipsRef.current.map((c) => c.uri),
    );
    // the merged file's length is the render's verified one, whatever a player or a plan carried over
    const next = pinMergedLength(enforced, mergedRef.current);
    if (dropped.length > 0) {
      void recordClientError(new Error("a pre-merge segment reached the editor timeline"), {
        kind: "segmentInTimeline",
        dropped: dropped.map((c) => c.uri),
        merged: mergedRef.current?.uri,
      });
    }
    if (next.length === 0) return;
    clipsRef.current = next;
    activeIndexRef.current = 0;
    selectedClipIdxRef.current = -1;
    isIsolatedRef.current = false;
    const firstClip = next[0];
    trimStartRef.current = firstClip?.trimStartMs ?? 0;
    trimEndRef.current = firstClip?.trimEndMs ?? (firstClip?.durationMs ?? 0);
    prevTrimStartRef.current = trimStartRef.current;
    prevTrimEndRef.current = trimEndRef.current;
    trimEndHandledRef.current = false;
    trimGenerationRef.current += 1;
    trimSeekDoneRef.current = false;
    segmentOffsetRef.current = 0;
    lastPositionUpdate.current = 0;
    durationSetRef.current = false;
    pendingSeekRef.current = firstClip?.trimStartMs ?? 0;
    currentPlayingClipUriRef.current = firstClip?.uri ?? null;
    safeSeekActiveRef.current = false;
    setClips(next);
    setSelectedClipId(null);
    setActiveIndex(0);
    setPositionMs(0);
    setIsPlaying(true);
    trimNeedsSnapshotRef.current = false;
  }, []);

  // Run the merge (and Retry). Never throws: a failure becomes a message with Retry, and is recorded.
  const runMerge = useCallback(async () => {
    setMergeUi({ kind: "merging", progress: 0 });
    const result = await mergeVideoClips({
      clips: originalClipsRef.current,
      render: renderMerge,
      // the time limit is hit: the native render is told to stop (the spinner below is closed either way)
      onTimeout: () => void import("@/modules/video-render").then((m) => m.cancelRender()).catch(() => {}),
      newId: newClipId,
      onProgress: (p) => {
        if (mountedRef.current) setMergeUi((prev) => (prev.kind === "merging" ? { kind: "merging", progress: p } : prev));
      },
    });
    if (!mountedRef.current) return;
    if (result.ok) {
      mergedRef.current = { uri: result.clip.uri, durationMs: result.clip.durationMs };
      // the render's verified length is the merged file's length for every clamp and every player event from now on
      setFileLengthMs(result.clip.uri, result.clip.durationMs);
      const timing = result.timing as { issues?: string[] } | undefined;
      if (timing?.issues?.length) void recordClientError(new Error(`merge timing: ${timing.issues.join("; ")}`), { kind: "mergeTiming", ...(timing as object) });
      replaceClips([result.clip]);
      // what the editor holds right after the merge: ONE clip, the merged file
      recordBreadcrumb("merge: editor clips", { clips: describeClips([result.clip]), registryMs: fileLengthMs(result.clip.uri) ?? null, parts: partsCount() });
      setMergeUi({ kind: "idle" });
      // Check in the background that the merged file plays straight through, past every join; the numbers are logged.
      const segmentMs = (timing as { sourceDurationsMs?: Array<number | null> } | undefined)?.sourceDurationsMs;
      if (segmentMs && segmentMs.every((m): m is number => typeof m === "number")) {
        const sum = segmentMs.reduce((n, m) => n + m, 0);
        void verifyJoins({
          createPlayer: () => createVerifyPlayer(result.clip.uri),
          joinsMs: joinTimesMs(segmentMs),
          expectedMs: sum,
          delay: (ms) => new Promise((r) => setTimeout(r, ms)),
        })
          .then((v) => {
            if (__DEV__) console.log("[merge] verify", JSON.stringify(v));
            if (v.stalled || !v.durationOk) {
              void recordClientError(new Error(v.stalled ? "merged file stalls at a join" : "merged file length differs from its segments"), {
                kind: "mergeVerify",
                toleranceMs: DURATION_TOLERANCE_MS,
                ...v,
                timing,
              });
            }
          })
          .catch(() => {});
      }
    } else {
      // Never a spinner without a way out: the overlay closes, the clips stay separate and editable (no AI edit), and the
      // creator is told. The stage that failed and each clip's numbers go to client_errors.
      void recordClientError(new Error(result.message), {
        kind: "mergeClips",
        stage: result.stage ?? null,
        clipCount: originalClipsRef.current.length,
        clips: originalClipsRef.current.map((c, i) => ({ i, uri: c.uri.slice(-24), durationMs: (c as { durationMs?: number }).durationMs ?? null, trimEndMs: (c as { trimEndMs?: number }).trimEndMs ?? null, fileMs: fileLengthMs(c.uri) ?? null })),
      });
      setMergeUi({ kind: "idle" });
      setError(MERGE_TRY_AGAIN_TEXT);
    }
  }, [replaceClips]);
  useEffect(() => {
    if (mergeUi.kind !== "merging" || mergeStartedRef.current) return;
    mergeStartedRef.current = true;
    void runMerge();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const handleMergeRetry = useCallback(() => {
    void runMerge();
  }, [runMerge]);
  // Give up merging: the clips stay separate (no AI edit, as before).
  const handleMergeSkip = useCallback(() => setMergeUi({ kind: "idle" }), []);

  // Back to the original clip (one undoable step); text overlays are kept.
  const handleUseOriginal = useCallback(() => {
    if (!autoEditSession) return;
    pushSnapshot(clips, textOverlays);
    replaceClips([autoEditSession.original]);
  }, [autoEditSession, clips, textOverlays, pushSnapshot, replaceClips]);

  // Review: re-runs detectSilences on the windows kept in memory (no file read).
  const reviewPlan = useMemo(() => {
    if (!reviewOpen || !autoEditSession) return null;
    return planSilenceTrim(
      { uri: autoEditSession.original.uri, durationMs: autoEditSession.analysisDurationMs },
      autoEditWindowsRef.current,
      SENSITIVITY_PRESETS[reviewSens],
    );
  }, [reviewOpen, autoEditSession, reviewSens]);

  // The Review sheet's switches from the decision model: a cut the user reverted
  // earlier stays off, even when the sensitivity moves its edges.
  const reviewEnabledFor = useCallback(
    (sens: Sensitivity, session: NonNullable<typeof autoEditSession>): boolean[] => {
      const plan = planSilenceTrim(
        { uri: session.original.uri, durationMs: session.analysisDurationMs },
        autoEditWindowsRef.current,
        SENSITIVITY_PRESETS[sens],
      );
      const model = editStateRef.current;
      if (!model) return plan.detection.cuts.map(() => true);
      const { resolved } = mergePlan(model.state, silenceCutsFromDetection(plan.detection), ["silenceCut"]);
      return resolved.map((d) => d.state === "applied");
    },
    [],
  );

  const handleOpenReview = useCallback(() => {
    if (!autoEditSession) return;
    setReviewSens(autoEditSession.sensitivity);
    setReviewEnabled(
      editStateRef.current ? reviewEnabledFor(autoEditSession.sensitivity, autoEditSession) : autoEditSession.cutEnabled,
    );
    setReviewOpen(true);
  }, [autoEditSession, reviewEnabledFor]);

  const handleReviewSensitivity = useCallback(
    (value: Sensitivity) => {
      if (!autoEditSession) return;
      setAutoEditSensitivity(value);
      const plan = planSilenceTrim(
        { uri: autoEditSession.original.uri, durationMs: autoEditSession.analysisDurationMs },
        autoEditWindowsRef.current,
        SENSITIVITY_PRESETS[value],
      );
      setReviewSens(value);
      setReviewEnabled(
        editStateRef.current ? reviewEnabledFor(value, autoEditSession) : plan.detection.cuts.map(() => true),
      );
    },
    [autoEditSession, reviewEnabledFor],
  );

  const handleReviewToggle = useCallback((index: number, value: boolean) => {
    setReviewEnabled((prev) => prev.map((v, i) => (i === index ? value : v)));
  }, []);

  const handleReviewDone = useCallback(() => {
    setReviewOpen(false);
    if (!autoEditSession || !reviewPlan) return;
    const { original } = autoEditSession;
    // Each switch is one decision; the render is derived from the model. Without a
    // model (should not happen) the detector's ranges are used as before.
    const model = editStateRef.current;
    let keepClips = keepRangesToClips(
      original.uri,
      mergeKeepRanges(reviewPlan.detection.keepRanges, reviewEnabled, reviewPlan.detection.cuts),
    );
    if (model) {
      const merged = mergePlan(model.state, silenceCutsFromDetection(reviewPlan.detection), ["silenceCut"]);
      const states: Record<string, "applied" | "reverted"> = {};
      merged.resolved.forEach((d, i) => {
        states[d.id] = reviewEnabled[i] ? "applied" : "reverted";
      });
      const next = setStates(merged.state, states);
      if (JSON.stringify(next) !== JSON.stringify(model.state)) {
        historyRef.current = pushEdit(historyRef.current, model.state);
        setHistoryTick((n) => n + 1);
      }
      setEditModel({ state: next, durationMs: model.durationMs });
      keepClips = renderClipsOf(next, model.durationMs);
    }
    const produced = keepClips.map((c) => ({
      ...original,
      id: newClipId(),
      trimStartMs: c.trimStartMs,
      trimEndMs: c.trimEndMs,
    }));
    const producedSig = clipsSignature(produced);
    if (producedSig !== clipsSignature(clips)) {
      pushSnapshot(clips, textOverlays);
      aheadRef.current?.startNextImmediately();
      replaceClips(produced);
    }
    setAutoEditSession({
      ...autoEditSession,
      producedSig,
      savedMs: reviewPlan.detection.cuts.reduce(
        (sum, c, i) => sum + (reviewEnabled[i] ? c.lengthMs : 0),
        0,
      ),
      sensitivity: reviewSens,
      cutEnabled: reviewEnabled,
    });
  }, [autoEditSession, reviewPlan, reviewEnabled, reviewSens, clips, textOverlays, pushSnapshot, replaceClips]);

  const autoBarMode = useMemo<"auto" | "manual" | null>(() => {
    if (!autoEditSession) return null;
    const sig = clipsSignature(clips);
    if (sig === autoEditSession.producedSig) return "auto";
    return sig === autoEditSession.originalSig ? null : "manual";
  }, [autoEditSession, clips]);
  const autoEditStartedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  useEffect(() => {
    if (!AUTO_EDIT_ENABLED || autoEditStartedRef.current) return;
    // Pause removal runs only when chosen (Keep original / Customize without it: never).
    if (!editChoice.silence) return;
    if (reactingTo || rootDropId || draftId) return;
    if (AUTO_TRIM_OWNER_ONLY && (!user?.id || user.id !== OWNER_USER_ID)) return;
    const clip = clips.length === 1 ? clips[0] : undefined;
    if (!clip || clip.type !== "video" || !(clip.durationMs && clip.durationMs > 0)) return;
    const trimEnd = clip.trimEndMs ?? 0;
    if ((clip.trimStartMs ?? 0) > 0 || (trimEnd > 0 && trimEnd < clip.durationMs - 50)) return;
    // After a merge the analysis runs on the merged file only, and only once it is finished and replaced the parts.
    if (analysisSource({ merge: mergeUi.kind, merged: mergedRef.current, clips }) !== clip.uri) return;

    autoEditStartedRef.current = true;
    (async () => {
      // An explicit choice already decided (the setting is its default); without one the setting decides, as before.
      if (!editChoice.explicit && !(await getAutoEditEnabled())) return;
      if (mountedRef.current) setAutoEditRunning(true);
      const sensitivity = await getAutoEditSensitivity();
      const result = await autoEdit(
        { uri: clip.uri, durationMs: clip.durationMs! },
        SENSITIVITY_PRESETS[sensitivity],
        // The loudness must cover the video: if it does not (more than 100 ms apart) it is logged and measured again.
        (uri) =>
          loadLoudnessChecked({
            uri,
            load: (u) => analysis.loudness(u),
            clear: (u) => analysis.clear(u),
            videoDurationMs: clip.durationMs!,
            windowMs: AUTO_EDIT_WINDOW_MS,
            report: (info) =>
              void recordClientError(new Error("loudness length differs from video duration"), { kind: "loudnessMismatch", merged: !!mergedRef.current, ...info }),
          }),
      );
      console.log("[edit] autoEdit result:", result.changed ? "changed" : result.reason);
      if (
        mountedRef.current &&
        !result.changed &&
        (result.reason === "nothing_found" || result.reason === "no_audio")
      ) {
        setAutoEditNote("No long pauses found");
        setTimeout(() => {
          if (mountedRef.current) setAutoEditNote(null);
        }, 3000);
      }
      if (!mountedRef.current || !result.changed || uploadingRef.current) return;
      // Only apply if the user hasn't touched the clip meanwhile.
      const current = clipsForUndoRef.current;
      if (current.length !== 1 || clipsSignature(current) !== clipsSignature([clip])) return;
      const original = { ...current[0]!, trimStartMs: 0, trimEndMs: current[0]!.trimEndMs || clip.durationMs };
      // The render comes from the decision model: every silence cut is one decision.
      const modelState = newEditState(clip.uri, silenceCutsFromDetection(result.detection));
      // What the pause cuts would do, in numbers; a merged multi-clip video is never cut down to a fraction automatically.
      const silenceSummary = summarizePlan(modelState, result.durationMs);
      const multiClip = !!mergedRef.current;
      recordBreadcrumb("ai edit: silence plan", { ...silenceSummary, merged: multiClip, parts: partsCount() });
      if (blocksAutoCuts({ sourceMs: result.durationMs, keptMs: silenceSummary.keptMs, multiClip })) {
        void recordClientError(new Error("ai edit: pause cuts would remove most of a merged video; not applied"), { kind: "autoCutGuard", stage: "silence", ...silenceSummary, parts: partsCount() });
        if (mountedRef.current) {
          setAutoEditNote("Too much would be cut, so your video was left as recorded");
          setTimeout(() => {
            if (mountedRef.current) setAutoEditNote(null);
          }, 4000);
        }
        return;
      }
      setEditModel({ state: modelState, durationMs: result.durationMs });
      const derived = renderClipsOf(modelState, result.durationMs);
      if (__DEV__ && JSON.stringify(derived) !== JSON.stringify(result.clips)) {
        console.warn("[edit] decision model and silence detector disagree");
      }
      const produced = derived.map((c) => ({
        ...original,
        id: newClipId(),
        trimStartMs: c.trimStartMs,
        trimEndMs: c.trimEndMs,
      }));
      pushSnapshot(current, textOverlaysForUndoRef.current);
      aheadRef.current?.startNextImmediately();
      replaceClips(produced);
      recordBreadcrumb("ai edit: silence plan applied", { clips: describeClips(produced), cuts: cutRangesOf(modelState), mergedMs: mergedRef.current?.durationMs ?? null });
      autoEditWindowsRef.current = result.windows;
      setAutoEditSession({
        original,
        originalSig: clipsSignature(current),
        producedSig: clipsSignature(produced),
        savedMs: result.detection.savedMs,
        sensitivity,
        cutEnabled: result.detection.cuts.map(() => true),
        analysisDurationMs: result.durationMs,
      });
    })()
      .catch((e) => console.warn("[edit] autoEdit failed", (e as Error)?.message ?? e))
      .finally(() => {
        if (mountedRef.current) {
          setAutoEditRunning(false);
          setAutoEditFinished(true);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, user?.id, reactingTo, rootDropId, draftId, mergeUi.kind]);

  // Watchdog: if the silence-cut step has not finished a while after the merge, the transcript no longer waits
  // for it, and what the editor knew is logged (so "Transcription: not run" can be explained).
  const autoEditStateRef = useRef({ running: false, started: false, clips: 0 });
  autoEditStateRef.current = { running: autoEditRunning, started: autoEditStartedRef.current, clips: clips.length };
  useEffect(() => {
    if (!autoEditPossible || autoEditFinished || autoEditStalled || mergeUi.kind !== "idle") return;
    const timer = setTimeout(() => {
      if (!mountedRef.current) return;
      setAutoEditStalled(true);
      void recordClientError(new Error("auto edit did not finish; transcription no longer waits for it"), {
        kind: "autoEditStalled",
        merged: !!mergedRef.current,
        ...autoEditStateRef.current,
      });
    }, AUTO_EDIT_STALL_MS);
    return () => clearTimeout(timer);
  }, [autoEditPossible, autoEditFinished, autoEditStalled, mergeUi.kind]);

  // ── AI edits panel, timeline markers, undo/redo (lib/autoEdit/) ───────────────
  const isOwnerAccount = features.debugView;
  // Markers and the panel's counts describe the model; they are drawn only while the
  // timeline still is what the model renders (no hand edits since).
  const modelInSync = useMemo(
    () =>
      !!editModel &&
      clips.length > 0 &&
      sameRanges(clips, renderClipsOf(editModel.state, editModel.durationMs), editModel.durationMs, 60),
    [editModel, clips],
  );
  // The AI edits button, panel and cut markers are for everyone (the debug view and emphasis are owner-only).
  const aiEditsEnabled = features.aiEditsPanel && features.cutMarkers;
  const timelineMarkers = useMemo<TimelineMarker[]>(() => {
    if (!aiEditsEnabled || !editModel || !modelInSync) return [];
    const cuts = buildCutMarkers(editModel.state, editModel.durationMs);
    if (!isOwnerAccount || !aiDebug) return cuts;
    const rendered = renderClipsOf(editModel.state, editModel.durationMs);
    return [
      ...cuts,
      ...buildDebugMarkers(
        aiDebug.proposals,
        aiDebug.candidates,
        rendered,
        editModel.state.sourceUri,
        editModel.state.decisions.filter((d) => d.type === "umCut"),
      ),
    ];
  }, [aiEditsEnabled, editModel, modelInSync, isOwnerAccount, aiDebug]);
  const protectionBands = useMemo(() => {
    if (!aiEditsEnabled || !editModel || !modelInSync) return [];
    const rendered = renderClipsOf(editModel.state, editModel.durationMs);
    return mapNonCutDecisions(editModel.state, rendered)
      .filter((m) => m.decision.type === "laughProtect")
      .flatMap((m) => m.pieces);
  }, [aiEditsEnabled, editModel, modelInSync]);
  const cutRows = useMemo<CutsRow[]>(
    () => (editModel ? cutsRows(editModel.state, { owner: isOwnerAccount }) : []),
    [editModel, isOwnerAccount],
  );
  const cutsSummaryText = useMemo(() => {
    if (editModel) return cutsSummary(editModel.state, editModel.durationMs).text;
    if (autoEditSession) {
      const n = autoEditSession.cutEnabled.filter(Boolean).length;
      return `${n} ${n === 1 ? "cut" : "cuts"} · saved ${(autoEditSession.savedMs / 1000).toFixed(1)} s`;
    }
    return "No cuts";
  }, [editModel, autoEditSession]);

  // Where the playhead is right now (edited time), read from the player itself: exact between progress events.
  const samplePlayheadMs = useCallback((): number | null => {
    const p = videoRef.current;
    const list = clipsRef.current;
    if (!p || list.length === 0 || previewModeRef.current) return null;
    const c = list[activeIndexRef.current];
    if (!c) return null;
    const src = p.currentTime * 1000;
    if (!Number.isFinite(src)) return null;
    return segmentOffsetRef.current + Math.min(effectiveDurationMs(c), Math.max(0, src - trimStartRef.current));
  }, []);

  // The hidden (standby) player is parked for the OLD edit list: after an edit it is paused, muted and forgotten, so it
  // can never be shown or heard at a spot that was cut or moved. The scheduler parks it again for the new list.
  const parkStandbyPlayer = useCallback(() => {
    geStandbyRef.current = null;
    geHeldSince.current = null;
    try {
      const standby = activeSlotRef.current === 0 ? playerB : playerA;
      standby.pause();
      standby.muted = true;
    } catch {
      // a released player has nothing to stop
    }
  }, [playerA, playerB]);

  // An edit on the Cuts screen without stopping anything: the clips become the new edit list, the bookkeeping of the
  // playback follows, and the one player (which plays the source file) is moved only if its moment was cut out.
  const softReplaceClips = useCallback((next: DraftClip[], positionMs: number) => {
    const segs = buildSegments(next);
    const seg = segs[segmentAtEdited(segs, positionMs)];
    if (!seg) return false;
    const clip = next[seg.index]!;
    parkStandbyPlayer();
    lastJumpOkAtRef.current = Date.now();
    // A selected clip stays selected through the edit: it becomes the new clip that overlaps it most (trimming its edge
    // changes its range, a split leaves the half under the playhead). Without one, the selection ends.
    const before = clipsRef.current.find((c) => c.id === selectedClipIdRef.current);
    const range = (c: DraftClip) => ({ srcStartMs: c.trimStartMs ?? 0, srcEndMs: c.trimEndMs && c.trimEndMs > 0 ? c.trimEndMs : (c.durationMs ?? 0) });
    const wantedSource = seg.srcStartMs + Math.min(seg.outEndMs - seg.outStartMs, Math.max(0, positionMs - seg.outStartMs));
    // (any selection now: the simple timeline selects by tap, and dragging an edge must not drop the red frame)
    const successor = before ? selectionSuccessor(range(before), next.map(range), wantedSource) : -1;
    clipsRef.current = next;
    // The two-player loop reads the piece table every frame: it must switch to the new edit list in the same instant as
    // the bookkeeping below. Before, it kept the OLD table until the next render while the index and trim were already
    // the new ones, and in those frames it jumped to the wrong piece (another part of the video, the cursor jumping).
    virtualSegsRef.current = segs;
    activeIndexRef.current = seg.index;
    selectedClipIdxRef.current = successor >= 0 ? successor : -1;
    isIsolatedRef.current = successor >= 0;
    selectedClipIdRef.current = successor >= 0 ? next[successor]!.id : null;
    trimStartRef.current = clip.trimStartMs ?? 0;
    trimEndRef.current = clip.trimEndMs ?? (clip.durationMs ?? 0);
    prevTrimStartRef.current = trimStartRef.current;
    prevTrimEndRef.current = trimEndRef.current;
    segmentOffsetRef.current = seg.outStartMs;
    trimEndHandledRef.current = false;
    trimSeekDoneRef.current = true;
    pendingSeekRef.current = null;
    durationSetRef.current = true;
    lastPositionUpdate.current = 0;
    trimGenerationRef.current += 1;
    currentPlayingClipUriRef.current = clip.uri;
    const wantedMs = seg.srcStartMs + Math.min(seg.outEndMs - seg.outStartMs, Math.max(0, positionMs - seg.outStartMs));
    const player = videoRef.current;
    if (player && Math.abs(player.currentTime * 1000 - wantedMs) > 40) player.currentTime = wantedMs / 1000;
    setClips(next);
    setActiveIndex(seg.index);
    setPositionMs(positionMs);
    setSelectedClipId(successor >= 0 ? next[successor]!.id : null);
    return true;
  }, [parkStandbyPlayer]);

  // Show a new decision state: render again from the model and keep the playhead on
  // the same footage (output time -> source time -> new output time), never back at 0.
  const commitDecisions = useCallback(
    (next: EditState) => {
      const model = editStateRef.current;
      if (!model) return;
      setEditModel({ state: next, durationMs: model.durationMs });
      const derived = renderClipsOf(next, model.durationMs);
      const current = clipsForUndoRef.current;
      if (derived.length === 0 || current.length === 0) return;
      if (sameRanges(current, derived, model.durationMs, 0)) return;
      const before = current.map((c) => ({
        uri: c.uri,
        trimStartMs: c.trimStartMs ?? 0,
        trimEndMs: c.trimEndMs && c.trimEndMs > 0 ? c.trimEndMs : (c.durationMs ?? model.durationMs),
      }));
      const playheadNow = isPlayingRef.current ? (samplePlayheadMs() ?? positionMsRef.current) : positionMsRef.current;
      const newPosition = mapOutputPosition(before, derived, playheadNow, next.sourceUri);
      // Text that was placed on some footage stays on it when the cuts change the output times.
      setTextOverlays((prev) => {
        const moved = remapOverlayTimes(prev, before, derived, next.sourceUri);
        return moved.some((o, i) => o !== prev[i]) ? moved : prev;
      });
      const wasPlaying = isPlayingRef.current;
      const base = current[0]!;
      // Pieces that did not change keep their clip (and id); only new ranges get new clips.
      const reuse = (c: { trimStartMs: number; trimEndMs: number }) =>
        current.find((o) => Math.abs((o.trimStartMs ?? 0) - c.trimStartMs) <= 1 && Math.abs((o.trimEndMs ?? o.durationMs ?? 0) - c.trimEndMs) <= 1);
      const soft = stepRef.current === "cuts" && current.every((c) => c.uri === base.uri && c.type === "video") && !previewModeRef.current;
      if (soft) {
        const nextClips = derived.map((c) => reuse(c) ?? { ...base, id: newClipId(), trimStartMs: c.trimStartMs, trimEndMs: c.trimEndMs });
        if (softReplaceClips(nextClips, newPosition)) return;
      }
      commitInFlightRef.current = true;
      const produced = derived.map((c) => ({ ...base, id: newClipId(), trimStartMs: c.trimStartMs, trimEndMs: c.trimEndMs }));
      replaceClips(produced);
      // One seek, below: replaceClips' own pending seek (to the clip start) and start-trim seek are dropped.
      pendingSeekRef.current = null;
      trimSeekDoneRef.current = true;
      setPositionMs(newPosition);
      setIsPlaying(false);
      if (isPlayingWholeSource(produced, next, model.durationMs)) {
        // Keep original: the source plays directly. The live player is put in the same clean state as after an app
        // resume (fresh item, ready, one seek) and playback resumes only if it was playing. Nothing waits for a render.
        const live = activeSlotRef.current === 0 ? playerA : playerB;
        segmentOffsetRef.current = 0;
        durationSetRef.current = true;
        lastPositionUpdate.current = 0;
        trimEndHandledRef.current = false;
        setVideoReady(false);
        const resetStartedAt = Date.now();
        void resetPlayer({
          player: adaptPlayer(live),
          uri: produced[0]!.uri,
          seekToMs: newPosition + (produced[0]!.trimStartMs ?? 0),
        }).then((r) => {
          lastResetRef.current = { at: Date.now(), uris: playerUris(produced), ready: r.ready, steps: r.steps, ms: Date.now() - resetStartedAt };
          commitInFlightRef.current = false;
          if (!mountedRef.current) return;
          setVideoReady(true);
          setIsPlaying(wasPlaying);
        });
        return;
      }
      setTimeout(() => {
        handleSeek(newPosition);
        if (wasPlaying) {
          // Resume only if it was playing.
          setTimeout(() => {
            setIsPlaying(true);
            commitInFlightRef.current = false;
          }, 60);
        } else {
          commitInFlightRef.current = false;
        }
      }, 50);
    },
    [setEditModel, replaceClips, handleSeek, setTextOverlays, playerA, playerB, samplePlayheadMs, softReplaceClips],
  );

  // With manual edits the model does not contain, an AI-edit action asks first.
  const guardAction = useCallback((apply: () => void) => {
    const model = editStateRef.current;
    if (!model) return;
    guardManualEdits(
      timelineMatchesState(clipsForUndoRef.current, model.state, model.durationMs),
      (onContinue) =>
        Alert.alert("AI edit", MANUAL_EDIT_CONFIRM_MESSAGE, [
          { text: "Cancel", style: "cancel" },
          { text: "Continue", onPress: onContinue },
        ]),
      apply,
    );
  }, []);

  // A creator action: one undo step, then show it.
  const userEdit = useCallback(
    (produce: (s: EditState) => EditState) => {
      guardAction(() => {
        const model = editStateRef.current;
        if (!model) return;
        const next = produce(model.state);
        if (next === model.state) return;
        historyRef.current = pushEdit(historyRef.current, model.state);
        setHistoryTick((n) => n + 1);
        commitDecisions(next);
      });
    },
    [commitDecisions, guardAction],
  );

  // The creator dragged or pinched the caption: one undo step, every caption follows. Not an AI edit,
  // so no confirmation; the render picks it up after the usual caption debounce.
  const handleCaptionStyleCommit = useCallback(
    (style: CaptionStyle) => {
      const model = editStateRef.current;
      if (!model) {
        setLocalCaption((prev) => ({ ...prev, style }));
        return;
      }
      const next = setCaptionStyle(model.state, style);
      if (next === model.state) return;
      historyRef.current = pushEdit(historyRef.current, model.state);
      setHistoryTick((n) => n + 1);
      setEditModel({ state: next, durationMs: model.durationMs });
    },
    [setEditModel],
  );

  // The Style sheet: a font, text color or background chosen (instant; one undo step each).
  const handleCaptionLook = useCallback(
    (patch: CaptionLookPatch) => handleCaptionStyleCommit(withCaptionLook(storedCaptionStyle, patch)),
    [handleCaptionStyleCommit, storedCaptionStyle],
  );
  // "Reset to Trial style": font and colors back to the defaults; size and position stay.
  const handleCaptionLookReset = useCallback(() => {
    if (storedCaptionStyle) handleCaptionStyleCommit(resetCaptionLook(storedCaptionStyle, supportsCaptionFont, supportedFontNames));
  }, [handleCaptionStyleCommit, storedCaptionStyle]);

  // Back to the preset's own caption size and position (undoable).
  const handleCaptionStyleReset = useCallback(() => {
    const model = editStateRef.current;
    if (!model) {
      setLocalCaption((prev) => ({ ...prev, style: undefined }));
      return;
    }
    const next = clearCaptionStyle(model.state);
    if (next === model.state) return;
    historyRef.current = pushEdit(historyRef.current, model.state);
    setHistoryTick((n) => n + 1);
    setEditModel({ state: next, durationMs: model.durationMs });
  }, [setEditModel]);

  // Caption word edits (new text, deleted words / lines): keyed by source word, one undo step each.
  const handleCaptionEdits = useCallback(
    (edits: WordEdits) => {
      const model = editStateRef.current;
      if (!model) {
        setLocalCaption((prev) => ({ ...prev, edits }));
        return;
      }
      const next = setCaptionEdits(model.state, edits);
      if (next === model.state) return;
      historyRef.current = pushEdit(historyRef.current, model.state);
      setHistoryTick((n) => n + 1);
      setEditModel({ state: next, durationMs: model.durationMs });
    },
    [setEditModel],
  );
  captionEditsHandlerRef.current = handleCaptionEdits;

  // Undo on the simple Cuts toolbar: the last decision first (split, delete, edge drag), else a clip snapshot.
  const cutsUndoDecisions = canUndoDecisions(historyRef.current);
  const cutsUndoEnabled = cutsUndoDecisions || canUndo;

  const handleUndoDecisions = useCallback(() => {
    guardAction(() => {
      const model = editStateRef.current;
      if (!model) return;
      const r = undoEdit(historyRef.current, model.state);
      if (!r) return;
      historyRef.current = r.history;
      setHistoryTick((n) => n + 1);
      commitDecisions(r.state);
    });
  }, [commitDecisions, guardAction]);

  const handleRedoDecisions = useCallback(() => {
    guardAction(() => {
      const model = editStateRef.current;
      if (!model) return;
      const r = redoEdit(historyRef.current, model.state);
      if (!r) return;
      historyRef.current = r.history;
      setHistoryTick((n) => n + 1);
      commitDecisions(r.state);
    });
  }, [commitDecisions, guardAction]);

  // A switch of the Cuts sheet: each of its categories as the separate switches did (undo/redo, the confirm
  // dialog before replacing manual edits: userEdit).
  const handleToggleCut = useCallback(
    (row: CutsRow, value: boolean) => userEdit((s) => setCutsRowEnabled(s, row, value)),
    [userEdit],
  );

  // Reset to AI edit: plan again from the cached analysis (no file read, no recognizer).
  const handleResetAi = useCallback(async () => {
    const model = editStateRef.current;
    if (!model) return;
    const loud = await analysis.loudness(model.state.sourceUri);
    if (!loud) return;
    const sensitivity = await getAutoEditSensitivity();
    const fresh = buildAiEditState({
      uri: model.state.sourceUri,
      durationMs: loud.durationMs,
      windows: loud.windows,
      silenceOptions: SENSITIVITY_PRESETS[sensitivity],
      words: captions.words,
      removedWords: captions.removedWords,
    });
    // The creator's caption size, position and word edits are theirs, not the AI's: Reset keeps them.
    userEdit((current) => ({ ...fresh, captionStyle: current.captionStyle, captionEdits: current.captionEdits }));
    captions.setCaptionsOn(true);
  }, [userEdit, captions]);

  // The Cuts sheet opens on the Review state (so a sensitivity change can still be applied on Done) and applies
  // it when it closes.
  const handleOpenCuts = useCallback(() => {
    if (autoEditSession) handleOpenReview();
    setCutsOpen(true);
  }, [autoEditSession, handleOpenReview]);
  const handleCloseCuts = useCallback(() => {
    setCutsOpen(false);
    if (reviewOpen) handleReviewDone();
  }, [reviewOpen, handleReviewDone]);

  // The first time the Cuts screen has automatic cuts to review, its panel opens by itself.
  const cutsAutoOpenedRef = useRef(false);
  useEffect(() => {
    if (step !== "cuts" || cutsAutoOpenedRef.current || !aiEditsEnabled || autoEditRunning) return;
    if (!cutRows.some((r) => r.count > 0)) return;
    cutsAutoOpenedRef.current = true;
    handleOpenCuts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, aiEditsEnabled, autoEditRunning, cutRows]);

  // The caption on screen (the one the toolbar's actions are about).
  const activeCaptionIndex = captions.lines.findIndex((l) => displayPosition >= l.startMs && displayPosition < l.endMs);
  // The bar above the keyboard: Done (the button, the keyboard's Done key, a tap on the dimmed video) saves the line the same
  // way the Captions panel does and closes the keyboard; Back discards the draft.
  const captionDraftRef = useRef(captionDraft);
  captionDraftRef.current = captionDraft;
  const handleCaptionEditDone = useCallback(() => {
    const { save } = finishCaptionDraft(captionDraftRef.current);
    if (!save) return;
    captionDraftRef.current = null;
    setCaptionDraft(null);
    Keyboard.dismiss();
    captions.editLine(save.index, save.text);
  }, [captions]);
  const handleCaptionEditCancel = useCallback(() => {
    discardCaptionDraft();
    captionDraftRef.current = null;
    setCaptionDraft(null);
    Keyboard.dismiss();
  }, []);

  const handleCaptionTool = useCallback(
    (id: CaptionToolId) => {
      if (id === "edit") setCaptionEditRequest((n) => n + 1);
      else if (id === "style") setStyleSheetOpen(true);
      else if (id === "deleteLine") {
        if (activeCaptionIndex >= 0) captions.deleteLine(activeCaptionIndex);
        setCaptionSelected(false);
      } else setCaptionSelected(false);
    },
    [activeCaptionIndex, captions],
  );

  // Restore all: the video as recorded. Captions are not cuts: the Captions panel owns them.
  const handleOriginalVideo = useCallback(() => {
    userEdit(allCategoriesOff);
  }, [userEdit]);

  // Tapping a marker opens its sheet; a red cut marker lists what was cut there, with "Undo this cut".
  const handleMarkerPress = useCallback(
    (marker: TimelineMarker) => {
      if (marker.kind === "proposal" || marker.kind === "filler2" || marker.kind === "laugh" || marker.kind === "um") {
        handleSeekAny(Math.max(0, marker.outputMs - 1000));
      }
      setSelectedClipId(null);
      setMarkerSheet(marker);
    },
    [handleSeekAny],
  );

  // "Delete this part": a cut decision of the creator for that range (or, with manual edits, removing the part).
  // Simple toolbar: Delete removes the selected part, or else the part under the playhead (no selecting needed).
  const handleDeletePart = useCallback(() => {
    const targetId = selectedClipId ?? clipUnderPlayhead(clips, positionMsRef.current)?.clip.id ?? null;
    if (!targetId) return;
    const model = editStateRef.current;
    const plan = planDeletePart({
      clips,
      clipId: targetId,
      model,
      matches: !!model && timelineMatchesState(clipsForUndoRef.current, model.state, model.durationMs),
    });
    if (plan.kind === "blocked") {
      showAlert("Can't delete", LAST_PART_MESSAGE);
      return;
    }
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    if (plan.kind === "user-cut") {
      // the selection ends; playing or paused stays as it was (a paused cursor stays paused, ready for the next edit)
      selectedClipIdxRef.current = -1;
      isIsolatedRef.current = false;
      selectedClipIdRef.current = null;
      setSelectedClipId(null);
      userEdit((st) => addManualCut(st, plan.range.startMs, plan.range.endMs));
    } else {
      pushSnapshot(clips, textOverlays);
      replaceClips(clips.filter((c) => c.id !== plan.clipId));
    }
  }, [selectedClipId, clips, textOverlays, userEdit, pushSnapshot, replaceClips, handleDeselectAndPreview]);

  // A clip edge dragged on the Cuts timeline: a decision (reshapeCutAtEdge), one undo step, no free trim.
  // `minDragMs` lowers the jitter gate for precise drags and one-frame nudges.
  const handleSeamDragEnd = useCallback(
    (edge: SeamEdgeInfo, newSourceMs: number, opts?: { minDragMs?: number }) => {
      const model = editStateRef.current;
      if (!model) return;
      const landed = describeEdgeDrag(model.state, edge, newSourceMs, model.durationMs, opts?.minDragMs).clampedMs;
      userEdit((st) => reshapeCutAtEdge(st, edge, newSourceMs, model.durationMs, opts?.minDragMs));
      // The cursor stays at the edge that was just dragged (not back at where it was before), so the timeline does
      // not jump away from the part being edited; the main screen shows that frame.
      setTimeout(() => {
        if (commitInFlightRef.current) return; // a full reload seeks by itself
        const r = sourceToEdited(buildSegments(clipsRef.current), edge.side === "left" ? landed : Math.max(0, landed - 1));
        if (Number.isFinite(r.editedMs)) handleSeekAny(Math.max(0, r.editedMs));
      }, 60);
    },
    [userEdit, handleSeekAny],
  );

  // Split: the video is cut into two clips at the playhead (nothing is removed). Instant: only the edit list changes.
  const handleSplitAtPlayhead = useCallback(() => {
    const model = editStateRef.current;
    if (!model) return;
    const at = isPlayingRef.current ? (samplePlayheadMs() ?? positionMsRef.current) : positionMsRef.current;
    const src = editedToSource(buildSegments(clipsRef.current), at);
    if (!src) return;
    const next = addSplit(model.state, src.sourceMs, model.durationMs);
    if (next === model.state) {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      return;
    }
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    userEdit(() => next);
  }, [userEdit, samplePlayheadMs]);

  // Simple toolbar Split: always available, cuts at the playhead. With the edit model it is a decision (instant);
  // otherwise the clip under the playhead is split in two (nothing removed). Too close to an edge: a light tap, no-op.
  const handleSplitNow = useCallback(() => {
    if (editStateRef.current) {
      handleSplitAtPlayhead();
      return;
    }
    const at = positionMsRef.current;
    const hit = clipUnderPlayhead(clipsRef.current, at);
    if (!hit || hit.clip.type !== "video") return;
    const offset = at - hit.startMs;
    const eff = effectiveDurationMs(hit.clip);
    if (offset < MIN_SPLIT_EDGE_MS || eff - offset < MIN_SPLIT_EDGE_MS) {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      return;
    }
    pushSnapshot(clipsRef.current, textOverlays);
    const trimStart = hit.clip.trimStartMs ?? 0;
    const trimEnd = hit.clip.trimEndMs ?? hit.clip.durationMs ?? 0;
    const sourceSplit = trimStart + offset;
    const a: DraftClip = { ...hit.clip, id: newClipId(), trimStartMs: trimStart, trimEndMs: sourceSplit };
    const b: DraftClip = { ...hit.clip, id: newClipId(), trimStartMs: sourceSplit, trimEndMs: trimEnd };
    const cur = clipsRef.current;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    setSelectedClipId(null);
    replaceClips([...cur.slice(0, hit.idx), a, b, ...cur.slice(hit.idx + 1)]);
  }, [handleSplitAtPlayhead, pushSnapshot, replaceClips, textOverlays]);

  // Delete: the selected clip / piece is removed at once (a cut of the creator's own: Restore, undo and Reset work).
  const handleDeleteSelected = useCallback(() => {
    if (!selectedClipId) return;
    const model = editStateRef.current;
    const plan = planDeletePart({
      clips,
      clipId: selectedClipId,
      model,
      matches: !!model && timelineMatchesState(clipsForUndoRef.current, model.state, model.durationMs),
    });
    if (plan.kind === "blocked") {
      showAlert("Can't delete", LAST_PART_MESSAGE);
      return;
    }
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    if (plan.kind === "user-cut") userEdit(() => plan.next);
    else {
      pushSnapshot(clips, textOverlays);
      replaceClips(clips.filter((c) => c.id !== plan.clipId));
    }
  }, [selectedClipId, clips, textOverlays, userEdit, pushSnapshot, replaceClips]);

  // Selecting a clip on the precision timeline: playback switches to THAT clip only (the same players, seeking inside the
  // source: nothing is loaded or rendered). The playhead stays if it is already inside the clip, else it goes to the clip's
  // start; playing or paused stays as it was. The clip loops until the creator taps off or selects another one.
  const handleClearSelection = useCallback(() => {
    // Tapping off: full-video playback goes on from the same moment, playing or paused as it was.
    selectedClipIdxRef.current = -1;
    isIsolatedRef.current = false;
    selectedClipIdRef.current = null;
    setSelectedClipId(null);
  }, []);
  const handleSelectPiece = useCallback(
    (clipId: string) => {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
      setSelectedOverlayId(null);
      if (selectedClipIdRef.current === clipId) {
        handleClearSelection();
        return;
      }
      const loop = clipLoopOf(clipsRef.current, clipId);
      if (!loop) return;
      selectedClipIdRef.current = clipId;
      selectedClipIdxRef.current = loop.index;
      isIsolatedRef.current = true;
      setSelectedClipId(clipId);
      const wasPlaying = isPlayingRef.current;
      const here = wasPlaying ? (samplePlayheadMs() ?? positionMsRef.current) : positionMsRef.current;
      const at = playheadOnSelect(loop, here);
      if (Math.abs(at - here) > 1 || activeIndexRef.current !== loop.index) handleSeek(at);
      // A tapped piece plays (and loops) at once, whether the video was playing or paused.
      setTimeout(() => setIsPlaying(true), 60);
    },
    [handleClearSelection, handleSeek, samplePlayheadMs],
  );

  // While a clip is selected it loops: a moment BEFORE its end the player jumps back to its start, so no frame of the footage
  // after it is shown at the loop point; a player outside the clip (the playhead was moved elsewhere) is put at its start.
  useEffect(() => {
    if (!clipMode || !isPlaying || !videoReady) return;
    let raf = 0;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      try {
        const player = videoRef.current;
        const seg = virtualSegsRef.current.find((sg) => sg.id === selectedClipIdRef.current);
        if (player && seg && !commitInFlightRef.current) {
          const loop = loopOfSegment(seg);
          const r = loopTick(loop, player.currentTime * 1000);
          if (r.kind !== "play") {
            // the bookkeeping of the playback follows the clip that plays
            const clip = clipsRef.current[seg.index];
            if (clip && activeIndexRef.current !== seg.index) {
              activeIndexRef.current = seg.index;
              trimStartRef.current = clip.trimStartMs ?? 0;
              trimEndRef.current = clip.trimEndMs ?? (clip.durationMs ?? 0);
              prevTrimStartRef.current = trimStartRef.current;
              prevTrimEndRef.current = trimEndRef.current;
              setActiveIndex(seg.index);
            }
            segmentOffsetRef.current = seg.outStartMs;
            player.currentTime = r.seekToSourceMs / 1000;
            lastPositionUpdate.current = 0;
            setPositionMs(seg.outStartMs);
          }
        }
      } catch {
        // the status events keep the position
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [clipMode, isPlaying, videoReady]);

  // A range cut on the Cuts timeline (a range held and dragged inside a clip, or a missed-silence hint): the creator's
  // own cut, one undo step. Captions, text and the cut count follow because the edit is the decision state.
  const handleCutRange = useCallback(
    (startMs: number, endMs: number) => {
      const model = editStateRef.current;
      if (!model) return;
      const plan = planRangeCut(model.state, startMs, endMs, model.durationMs);
      if (plan.kind === "none") {
        if (plan.reason === "everything") showAlert("Can't cut", LAST_PART_MESSAGE);
        return;
      }
      triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
      userEdit(() => plan.next);
    },
    [userEdit],
  );
  const handleRestoreCut = useCallback((marker: TimelineMarker) => userEdit((s) => undoThisCut(s, marker)), [userEdit]);
  const handleReapplyCut = useCallback((marker: TimelineMarker) => userEdit((s) => reapplyMarker(s, marker)), [userEdit]);

  // While an edge is dragged or selected, the preview shows that frame of the source from its own paused player.
  // It never touches the playback players, the clips or the play state.
  const edgePlayer = useVideoPlayer(null, (p) => {
    p.loop = false;
    p.muted = true;
    // exact seeks: the frame shown is the frame at the edge, not the nearest keyframe
    try {
      p.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    } catch {
      // an older player: the default is exact too
    }
  });
  const [edgePreviewing, setEdgePreviewing] = useState(false);
  const edgeUriRef = useRef<string | null>(null);
  const edgeWantedMsRef = useRef<number | null>(null);
  useEffect(() => {
    try {
      const sub = edgePlayer.addListener("statusChange", ({ status }) => {
        try {
          if (status === "readyToPlay" && edgeWantedMsRef.current !== null) {
            edgePlayer.currentTime = edgeWantedMsRef.current / 1000;
            edgePlayer.pause();
          }
        } catch {
          // the preview is optional
        }
      });
      return () => {
        try {
          sub.remove();
        } catch {
          // already released
        }
      };
    } catch {
      return undefined;
    }
  }, [edgePlayer]);
  const handleEdgePreview = useCallback(
    (ms: number | null, sourceUri?: string) => {
      // The frame preview is a nicety: if its player complains, the timeline works without it.
      try {
        if (ms === null) {
          edgeWantedMsRef.current = null;
          setEdgePreviewing(false);
          if (edgeUriRef.current) {
            edgePlayer.pause();
            try {
              edgePlayer.scrubbingModeOptions = { scrubbingModeEnabled: false };
            } catch {
              // optional
            }
          }
          return;
        }
        // the automatic edit's source, or (the simple timeline) the file of the clip being trimmed
        const uri = sourceUri ?? editStateRef.current?.state.sourceUri;
        if (!uri || !Number.isFinite(ms)) return;
        edgeWantedMsRef.current = ms;
        if (edgeUriRef.current !== uri) {
          edgeUriRef.current = uri;
          recordBreadcrumb("precision timeline: edge preview player loading");
          edgePlayer.replace(uri);
        } else {
          // seeks that arrive faster than they finish chase the latest position instead of piling up, so the frame
          // on screen is never one from earlier in the drag
          try {
            if (!edgePlayer.scrubbingModeOptions?.scrubbingModeEnabled) edgePlayer.scrubbingModeOptions = { scrubbingModeEnabled: true };
          } catch {
            // optional
          }
          edgePlayer.currentTime = ms / 1000;
        }
        edgePlayer.pause();
        setIsPlaying(false);
        setEdgePreviewing(true);
      } catch (e) {
        setEdgePreviewing(false);
        if (__DEV__) console.warn("[edge preview]", (e as Error)?.message);
      }
    },
    [edgePlayer],
  );
  // The preview player is loaded as soon as a clip is selected (its handles can be dragged), so the first drag already
  // shows exact frames instead of waiting for the file to load.
  useEffect(() => {
    if (step !== "cuts" || !selectedClipId) return;
    try {
      const uri = editStateRef.current?.state.sourceUri ?? clipsRef.current.find((c) => c.id === selectedClipId && c.type === "video")?.uri;
      if (uri && edgeUriRef.current !== uri) {
        edgeUriRef.current = uri;
        edgePlayer.replace(uri);
        edgePlayer.pause();
      }
    } catch {
      // the preview is optional
    }
  }, [step, selectedClipId, edgePlayer]);
  // Playing the video ends the edge preview (the edge stays selected on the timeline).
  useEffect(() => {
    if (isPlaying && edgePreviewing) handleEdgePreview(null);
  }, [isPlaying, edgePreviewing, handleEdgePreview]);
  // Leaving the Cuts screen ends it too.
  useEffect(() => {
    if (step !== "cuts" && edgePreviewing) handleEdgePreview(null);
  }, [step, edgePreviewing, handleEdgePreview]);

  // The source's frame rate, for the one-frame nudge (30 when the player does not report one).
  const [sourceFps, setSourceFps] = useState<number | null>(null);
  useEffect(() => {
    // Only reads: a player that does not answer just leaves the default (30 fps).
    const read = (p: VideoPlayer) => {
      try {
        const fr = p.videoTrack?.frameRate;
        if (typeof fr === "number" && fr > 0) setSourceFps(fr);
      } catch {
        // keep the default
      }
    };
    read(playerA);
    read(playerB);
    const subs: Array<{ remove: () => void }> = [];
    for (const p of [playerA, playerB]) {
      try {
        subs.push(p.addListener("videoTrackChange", ({ videoTrack }) => {
          const fr = videoTrack?.frameRate;
          if (typeof fr === "number" && fr > 0) setSourceFps(fr);
        }));
      } catch {
        // no frame rate events on this build
      }
    }
    return () => subs.forEach((sub) => {
      try {
        sub.remove();
      } catch {
        // already released
      }
    });
  }, [playerA, playerB, videoReady, activeSlot]);

  const timelineSeams = useMemo(() => {
    if (!aiEditsEnabled || !editModel || !modelInSync) return undefined;
    const handles = buildSeamHandles(clips, editModel.state.sourceUri);
    if (handles.length === 0) return undefined;
    return {
      handles,
      sourceUri: editModel.state.sourceUri,
      describe: (edge: SeamEdgeInfo, ms: number, minDragMs?: number) => describeEdgeDrag(editModel.state, edge, ms, editModel.durationMs, minDragMs),
      boundaries: aiBoundariesOf(editModel.state),
      onDragEnd: handleSeamDragEnd,
      words: (captions.words ?? []).map((w) => ({ startMs: w.startMs, endMs: w.endMs })),
      frameRate: sourceFps,
      sourceDurationMs: editModel.durationMs,
      canAnalyze: !autoEditRunning,
      onEdgePreview: handleEdgePreview,
      onCutRange: handleCutRange,
      protectedRanges: protectedRangesOf(editModel.state),
    };
  }, [aiEditsEnabled, editModel, modelInSync, clips, handleSeamDragEnd, captions.words, sourceFps, handleEdgePreview, autoEditRunning, handleCutRange]);

  // "Keep original": the automatic cuts off, nothing else (captions, text and the creator's own deletes stay).
  const handleKeepOriginal = useCallback(() => {
    // For a merged project the original is the merged file: say which file(s) the player will load.
    if (__DEV__) console.log("[keepOriginal] player loads", JSON.stringify(playerUris(clipsRef.current)), "merged:", mergedRef.current?.uri ?? null);
    if (editStateRef.current) userEdit(cutCategoriesOff);
    else handleUseOriginal();
  }, [userEdit, handleUseOriginal]);

  // Owner: forget everything cached for this clip and analyse it again (transcript, loudness).
  const handleClearAnalysisCache = useCallback(async () => {
    const model = editStateRef.current;
    const uri = model?.state.sourceUri ?? captions.transcribedUri;
    if (!uri) return;
    const key = await analysis.clear(uri);
    console.log("[analysis] cleared", key);
    setAiDebug(null);
    setPlanDone(false);
    captions.restart();
    setCutsOpen(false);
  }, [captions]);

  // "Cut this sound": the creator decides about one method-2 candidate.
  const handleCutSound = useCallback(
    (marker: TimelineMarker) => {
      const sound = aiDebug?.candidates.find((c) => c.startMs === marker.srcStartMs);
      if (!sound) return;
      userEdit((s) => addUserSoundCut(s, sound, editStateRef.current?.durationMs ?? 0));
      setMarkerSheet(null);
    },
    [aiDebug, userEdit],
  );

  const handleShareAiDebug = useCallback(async () => {
    const model = editStateRef.current;
    if (!model) return;
    // The transcript alignment summary: from the planning run, or worked out now from the cached analysis.
    let alignment = aiDebug?.alignment ?? null;
    let speechBaselineDb = aiDebug?.speechBaselineDb;
    const words = captions.words;
    const uri = captions.transcribedUri;
    if ((!alignment || speechBaselineDb === undefined) && words && uri) {
      const loud = await analysis.loudness(uri);
      if (loud) {
        const thresholdDb = silenceThresholdDb(loud.windows, 20, loud.durationMs);
        alignment = alignment ?? checkAlignment(loud.windows, 20, words, thresholdDb);
        speechBaselineDb =
          speechBaselineDb ?? speechMedianDb({ windows: loud.windows, windowMs: 20, words, thresholdDb });
      }
    }
    const text = formatAiDebug({
      sourceDurationMs: model.durationMs,
      clips: renderClipsOf(model.state, model.durationMs),
      sourceUri: model.state.sourceUri,
      proposals: aiDebug?.proposals ?? [],
      candidates: aiDebug?.candidates ?? [],
      alignment,
      umReport: aiDebug?.umReport,
      stretched: aiDebug?.stretched,
      adjacent: aiDebug?.adjacent,
      stretches: aiDebug?.stretches,
      protection: protectionReport(model.state),
      userCuts: model.state.decisions.filter((d) => d.type === "umCut" && d.origin === "user"),
      transcription: captions.transcriptionInfo,
      playback: {
        merged: mergedRef.current,
        segmentUris: originalClipsRef.current.map((c) => c.uri),
        clips: clipsRef.current.map((c) => ({ uri: c.uri, trimStartMs: c.trimStartMs ?? 0, trimEndMs: c.trimEndMs ?? c.durationMs ?? 0 })),
        players: [
          { name: "A", uri: loadedAUriRef.current, durationMs: Math.round((playerA.duration || 0) * 1000), status: String(playerA.status), positionMs: Math.round((playerA.currentTime || 0) * 1000) },
          { name: "B", uri: loadedBUriRef.current, durationMs: Math.round((playerB.duration || 0) * 1000), status: String(playerB.status), positionMs: Math.round((playerB.currentTime || 0) * 1000) },
          { name: "preview", uri: previewUriRef.current, durationMs: Math.round((playerR.duration || 0) * 1000), status: String(playerR.status), positionMs: Math.round((playerR.currentTime || 0) * 1000) },
        ],
        lastReset: lastResetRef.current,
      },
      transcriptionWaitingFor: transcriptionGate({ merge: mergeUi.kind, autoEditPossible, autoEditRunning, autoEditFinished, autoEditStalled }).waitingFor,
      transcriptWords: captions.words,
      speechBaselineDb,
      hookTrims: model.state.decisions.filter((d) => d.type === "hookTrim" && d.state === "applied"),
      fillers: model.state.decisions.filter((d) => d.type === "fillerCut" && d.state === "applied"),
    });
    Share.share({ message: text }).catch(() => {});
  }, [aiDebug, captions.words, captions.transcribedUri, captions.transcriptionInfo, mergeUi.kind, autoEditPossible, autoEditRunning, autoEditFinished, autoEditStalled]);

  // ── Auto-edit v2 (owner): decisions planned from the transcript ──────────────
  // Hook trim and filler cuts join the decision model (applied, each reversible) and
  // the render is derived again. Unexplained sounds and emphasis moments are only
  // logged. Skipped when the user already edited the timeline by hand.
  useEffect(() => {
    const words = captions.words;
    const uri = captions.transcribedUri;
    if (!words || !uri || planDone) return;
    // Ums, filler words and a slow start are cut only when chosen (editChoice.cleanup); the word guard (pause cuts never
    // eat into a word) and laugh protection always apply to the cuts that exist.
    (async () => {
      try {
        const loud = await analysis.loudness(uri);
        if (!loud || !mountedRef.current) return;
        const durationMs = loud.durationMs;
        const model = editStateRef.current ?? { state: newEditState(uri), durationMs };
        const current = clipsForUndoRef.current;
        const untouched =
          current.length > 0 &&
          current.every((c) => c.uri === uri) &&
          sameRanges(current, renderClipsOf(model.state, model.durationMs), durationMs);

        // Method 2: the 'um' sounds become reversible cuts (category Ums); laughs and
        // unsure sounds are display only.
        const sounds = analyzeUnexplained(loud.windows, 20, durationMs, words, undefined, captions.removedWords);
        // Pause cuts were made from loudness alone: now that the words are known, none may clip one.
        const guarded = guardSilenceCutsAgainstWords(model.state, words);
        if (guarded.shortened + guarded.split + guarded.dropped > 0 || guarded.distrusted) {
          console.log("[wordGuard]", JSON.stringify({ shortened: guarded.shortened, split: guarded.split, dropped: guarded.dropped, distrusted: !!guarded.distrusted }));
        }
        const planned = editChoice.cleanup ? [...planHookTrim(words, durationMs), ...planFillerCuts(words), ...planRetakeCuts(words, detectSilences(loud.windows, durationMs / Math.max(1, loud.windows.length), { durationMs, minSilenceMs: MIN_AUDIO_PAUSE_MS }).silences)] : [];
        const afterMethod1 = mergePlan(guarded.state, planned, ["hookTrim", "fillerCut", "retakeCut"]);
        // Laughs are protected first: no cut may remove time inside one.
        const protectPlan = planLaughProtection(sounds);
        const protectedState = mergePlan(afterMethod1.state, protectPlan, ["laughProtect"]);
        const stretchedPlan = planStretchedUms(loud.windows, 20, durationMs, words);
        const umPlan = planUmCuts(protectedState.state, [...sounds, ...blockUmsOverlapping(stretchedPlan.sounds, captions.removedWords)], durationMs);
        const umDecisions = editChoice.cleanup ? umPlan.decisions : [];
        const merged = mergePlan(protectedState.state, umDecisions, ["umCut"]);
        // The whole plan in numbers (pause cuts, slow start, fillers, ums), and the guard for a merged multi-clip video.
        const planSummary = summarizePlan(merged.state, durationMs);
        const planMultiClip = !!mergedRef.current;
        recordBreadcrumb("ai edit: transcript plan", { ...planSummary, merged: planMultiClip, parts: partsCount() });
        if (blocksAutoCuts({ sourceMs: durationMs, keptMs: planSummary.keptMs, multiClip: planMultiClip })) {
          void recordClientError(new Error("ai edit: the plan would remove most of a merged video; not applied"), { kind: "autoCutGuard", stage: "transcript", ...planSummary, parts: partsCount() });
          return;
        }
        // AI planning is not an undo step: saved snapshots are re-planned, not extended.
        historyRef.current = mapHistory(historyRef.current, (snap) =>
          mergePlan(
            mergePlan(mergePlan(guardSilenceCutsAgainstWords(snap, words).state, planned, ["hookTrim", "fillerCut", "retakeCut"]).state, protectPlan, ["laughProtect"]).state,
            umDecisions,
            ["umCut"],
          ).state,
        );
        setEditModel({ state: merged.state, durationMs });

        const derived = renderClipsOf(merged.state, durationMs);
        if (untouched && !uploadingRef.current && derived.length > 0 && !sameRanges(current, derived, durationMs, 0)) {
          const base = current[0]!;
          const produced = derived.map((c) => ({
            ...base,
            id: newClipId(),
            trimStartMs: c.trimStartMs,
            trimEndMs: c.trimEndMs,
          }));
          pushSnapshot(current, textOverlaysForUndoRef.current);
          aheadRef.current?.startNextImmediately();
          replaceClips(produced);
          recordBreadcrumb("ai edit: transcript plan applied", { clips: describeClips(produced), cuts: cutRangesOf(merged.state), mergedMs: mergedRef.current?.durationMs ?? null });
          const keptMs = derived.reduce((sum, c) => sum + (c.trimEndMs - c.trimStartMs), 0);
          setAutoEditSession((prev) =>
            prev
              ? { ...prev, producedSig: clipsSignature(produced), savedMs: Math.max(0, prev.analysisDurationMs - keptMs) }
              : prev,
          );
        }

        // Owner only: emphasis proposals and the debug view. Everyone else is done here.
        if (!features.emphasis) return;
        // After classification: confirmed laughs join the emphasis signals. The loudness
        // baseline skips silence and the footage the edit removes.
        const thresholdDb = silenceThresholdDb(loud.windows, 20, durationMs);
        const candidates = sounds;
        const proposals = planEmphasis({
          windows: loud.windows,
          windowMs: 20,
          words,
          durationMs,
          laughs: sounds.filter((s) => s.cls === "laugh"),
          silenceThresholdDb: thresholdDb,
          cuts: appliedCutRanges(merged.state),
        });
        const adjacent = analyzeAdjacent(loud.windows, 20, words, thresholdDb, speechMedianDb({ windows: loud.windows, windowMs: 20, words, thresholdDb })).findings;
        const alignment = checkAlignment(loud.windows, 20, words, thresholdDb);
        const speechBaselineDb = speechMedianDb({ windows: loud.windows, windowMs: 20, words, thresholdDb });
        console.log("[timeline]", JSON.stringify({ alignment, speechBaselineDb, thresholdDb }));
        console.log("[fillers] method2:", JSON.stringify(candidates));
        console.log(
          "[emphasis]",
          JSON.stringify(emphasisLogEntries(proposals, renderClipsOf(merged.state, durationMs), uri)),
        );
        console.log("[ums]", JSON.stringify(umPlan.report));
        console.log("[stretched]", JSON.stringify(stretchedPlan.report.words.map((s) => [s.text, s.durationMs, Math.round(s.expectedMs), s.dipFound, s.cut ?? null])));
        setAiDebug({ proposals, candidates, alignment, speechBaselineDb, umReport: umPlan.report, stretched: stretchedPlan.report, adjacent, stretches: nonWordStretchReport(loud.windows, 20, durationMs, words) });
      } catch (e) {
        console.warn("[edit] hook/filler planning failed", (e as Error)?.message ?? e);
      } finally {
        if (mountedRef.current) setPlanDone(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captions.words, captions.transcribedUri, planDone, user?.id]);

  // ── Thumbnail generation helper ────────────────────────────────────────────

  const generateThumbnail = useCallback(async (videoUri: string, timeMs = 0): Promise<string | null> => {
    try {
      const result = await getThumbnailAsync(videoUri, { time: timeMs });
      if (!result?.uri) return null;
      const permanentDir = `${documentDirectory}thumbnails/`;
      await makeDirectoryAsync(permanentDir, { intermediates: true });
      const permanentUri = `${permanentDir}cover_${Date.now()}.jpg`;
      try {
        await copyAsync({ from: result.uri, to: permanentUri });
      } finally {
        // the frame grabber's own file (in the cache) is not needed once copied
        await deleteAsync(result.uri, { idempotent: true }).catch(() => {});
      }
      return permanentUri;
    } catch {
      return null;
    }
  }, []);

  const handleSaveDraftPress = useCallback(() => {
    if (clips.length === 0) return;
    setError(null);
    setSuccess(null);
    executeSaveDraftRef.current().catch((e: any) => {
      setError(e instanceof Error ? e.message : "Could not save draft.");
    });
  }, [clips]);

  const executeSaveDraft = useCallback(async () => {
    if (clips.length === 0) return;
    setError(null);
    try {
      // Auto-generate cover thumbnail from first video frame
      const firstVideo = clips.find((c) => c.type === "video");
      const thumbnailUri = firstVideo ? await generateThumbnail(firstVideo.uri, firstVideo.trimStartMs ?? 0) : null;
      if (firstVideo) {
        }

      const draftIdFinal: string =
        draftId ??
        `draft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const draftDir = `${documentDirectory}drafts/${draftIdFinal}/`;
      await makeDirectoryAsync(draftDir, { intermediates: true });

      // Every distinct source file is copied ONCE and all clips of it share that copy: a timeline of several clips of one
      // file (a merged video with cuts) must stay one source, or the saved draft loses its edit state and plays N files.
      const copies = new Map<string, Promise<string>>();
      const copyOnce = (c: DraftClip, i: number): Promise<string> => {
        let job = copies.get(c.uri);
        if (!job) {
          job = (async (): Promise<string> => {
            // Verify the source file exists and is non-zero BEFORE attempting copy.
            const srcInfo = await getInfoAsync(c.uri);
            if (!srcInfo.exists || (srcInfo.size ?? 0) === 0) {
              console.warn(
                `[edit] executeSaveDraft: source clip[${i}] missing or empty — keeping original URI`,
              );
              return c.uri;
            }
            const srcSize = srcInfo.size ?? 0;

            // Already this draft's own file (saving an opened draft again): keep it, never a second copy.
            if (c.uri.startsWith(draftDir)) return c.uri;
            const ext = c.uri.match(/\.(\w+)(?:\?|$)/)?.[1] ?? (c.type === "video" ? "mp4" : "jpg");
            const destUri = `${draftDir}${c.id}.${ext}`;
            if (c.uri !== destUri) {
              try {
                await copyAsync({ from: c.uri, to: destUri });
                // Verify destination size matches source size
                const destInfo = await getInfoAsync(destUri);
                if (!destInfo.exists) {
                  console.warn(
                    `[edit] executeSaveDraft: copy failed for clip[${i}] — destination missing, keeping original URI`,
                  );
                  return c.uri;
                }
                const destSize = destInfo.size;
                if (destSize === 0) {
                  console.warn(
                    `[edit] executeSaveDraft: copy produced empty file for clip[${i}] — keeping original URI`,
                  );
                  return c.uri;
                }
                if (destSize !== srcSize) {
                  console.error(
                    `[edit] executeSaveDraft: SIZE MISMATCH clip[${i}] — source: ${srcSize}, dest: ${destSize}. Keeping original URI.`,
                  );
                  return c.uri;
                }
                // clip copied & verified
              } catch {
                console.warn(
                  `[edit] executeSaveDraft: copy threw for clip[${i}] — keeping original URI`,
                );
                return c.uri;
              }
            }
            return destUri;
          })();
          copies.set(c.uri, job);
        }
        return job;
      };
      const permanentClips = await Promise.all(
        clips.map(async (c, i) => ({ ...c, uri: await copyOnce(c, i) })),
      );

      // The decisions behind the clips, only while they still match (no hand edits since).
      const model = editStateRef.current;
      const sourceUri = permanentClips[0]?.uri;
      const savedEditState =
        model &&
        sourceUri &&
        permanentClips.every((c) => c.uri === sourceUri) &&
        sameRanges(permanentClips, renderClipsOf(model.state, model.durationMs), model.durationMs)
          ? {
              state: { ...model.state, sourceUri },
              durationMs: model.durationMs,
              clipsSig: clipsSignature(permanentClips),
            }
          : undefined;
      const project: DraftProject = {
        id: draftIdFinal,
        clips: permanentClips,
        editState: savedEditState,
        caption: "",
        textOverlays,
        coverThumbnailUri: thumbnailUri ?? undefined,
        coverThumbnailMs: thumbnailUri ? 0 : undefined,
        createdAt: draftId
          ? (draftProjects.find((d) => d.id === draftId)?.createdAt ??
            Date.now())
          : Date.now(),
        updatedAt: Date.now(),
      };
      await saveDraftProject(project);
      // Space: the previous cover of this draft, and files in its folder the saved draft no longer uses (clips deleted
      // or replaced since the last save). Only after the new version is stored.
      const previous = draftId ? draftProjects.find((d) => d.id === draftId) : undefined;
      if (previous?.coverThumbnailUri && previous.coverThumbnailUri !== project.coverThumbnailUri) {
        for (const u of stagedCopiesToDelete([previous.coverThumbnailUri])) await deleteAsync(u, { idempotent: true }).catch(() => {});
      }
      try {
        const names = await readDirectoryAsync(draftDir);
        for (const u of draftLeftovers(names.map((n) => `${draftDir}${n}`), permanentClips.map((c) => c.uri))) {
          await deleteAsync(u, { idempotent: true }).catch(() => {});
        }
      } catch {
        // tidying up is optional
      }
      setSuccess("Draft saved");
      setTimeout(() => {
        if (!draftId) {
          // New draft: dismiss all modals to return to the feed
          router.dismissAll();
        } else if (navigation.canGoBack()) {
          router.back();
        } else {
          router.replace("/(tabs)");
        }
      }, 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save draft.");
    }
  }, [clips, draftId, draftProjects, textOverlays, saveDraftProject, generateThumbnail, router]);

  const executePost = useCallback(async () => {
    try {
      // Every clip is measured and clamped to the real end of its file (a clip that holds nothing is dropped) before the
      // render AND before the raw fallback, so broken trim data is never rendered or uploaded.
      const clips = await measureClips(clipsRef.current);
      if (clips.length === 0) {
        console.error("[edit] executePost: clips array is empty — cannot post");
        setError("Nothing to post. Please record or select media first.");
        return;
      }
      setError(null);
      setSuccess(null);
      setPostFailed(false);
      setUploading(true);

      // ── Pause the video IMMEDIATELY before any upload work begins ───
      setIsPlaying(false);
      try {
        videoRef.current?.pause();
      } catch {
        // Best-effort — continue with upload regardless
      }

      const primary = clips[0]!;

      // ── 1. Copy all clip files to a stable permanent location ────────
      const stableDir = `${documentDirectory}post_uploads/`;
      await makeDirectoryAsync(stableDir, { intermediates: true });

      const isWeb = Platform.OS === "web";

      // Render-at-post: ROOT posts only (never reactions), and only when the
      // timeline has cuts. Any problem (or Cancel) leaves `rendered` null and the
      // post goes out the old way. A blocking "Preparing your video..." overlay
      // with progress and Cancel is shown while it runs.
      // Captions the creator saw in the editor: burned in (a render is needed even with no cuts). When Post
      // had to stop waiting for them, this post goes out without.
      const captionOverlaysForPost = skipCaptionsForPostRef.current ? [] : captionOverlaysRef.current;
      const captionsSeen = !reactingTo && !rootDropId && captionOverlaysRef.current.length > 0;
      const skipReason = renderSkipReason({
        isRoot: !reactingTo && !rootDropId,
        userId: user?.id,
        clips,
        hasOverlays: captionOverlaysForPost.length > 0,
      });
      if (__DEV__) console.log("[edit] render at post:", skipReason ?? "yes");
      let rendered: RenderedEdit | null = null;
      // What the internal-tester message says about the render path.
      let renderNote: string = skipReason ? `Not rendered: ${skipReason}` : "";

      // One render attempt for these overlays: a finished render-ahead file, the running one, or a new render.
      // Never throws on a render problem (it says why); anything unexpected is caught by the caller.
      const renderOnce = async (overlays: EditOverlay[]): Promise<RenderStepResult<RenderedEdit>> => {
        // With captions the FINAL render (captions burned in) is the one to use; without, the preview render is.
        const ahead = postRenderSource(overlays.length) === "final" ? finalRef.current : aheadRef.current;
        const signature = ahead?.signatureOf(clips, overlays) ?? null;
        const { editMs } = buildRenderEdit(clips);

        if (ahead && signature) {
          // 1. A finished render-ahead file for exactly this timeline: use it, no wait.
          const taken = ahead.takeReady(signature);
          if (taken) {
            const info = await getInfoAsync(taken.uri).catch(() => null);
            if (info?.exists && (info.size ?? 0) > 0 && taken.durationMs >= editMs - 300) {
              return {
                ok: true,
                value: { uri: taken.uri, durationMs: taken.durationMs, sizeBytes: taken.sizeBytes },
                note: formatRenderStats({ kind: "ahead", renderMs: taken.renderMs, durationMs: taken.durationMs, sizeBytes: taken.sizeBytes }),
              };
            }
            await deleteAsync(taken.uri, { idempotent: true }).catch(() => {});
            return { ok: false, reason: "output too short", note: "Not rendered: output too short" };
          }
          if (ahead.isRenderingFor(signature)) {
            // 2. One for this timeline is running: wait for it ("Finishing video…" with progress, timeout, Cancel).
            setRenderProgress(0);
            const off = ahead.subscribe((st) => {
              if (st.kind === "rendering") setRenderProgress(st.progress);
            });
            let timedOutWaiting = false;
            const timeout = setTimeout(() => {
              timedOutWaiting = true;
              safeCancelRender();
            }, renderTimeoutMs(editMs));
            try {
              const outcome = await ahead.waitFor(signature);
              if (outcome.ok) {
                const r = outcome.ready;
                return {
                  ok: true,
                  value: { uri: r.uri, durationMs: r.durationMs, sizeBytes: r.sizeBytes },
                  note: formatRenderStats({ kind: "ahead", renderMs: r.renderMs, durationMs: r.durationMs, sizeBytes: r.sizeBytes }),
                };
              }
              const reason = timedOutWaiting ? `timeout after ${Math.round(renderTimeoutMs(editMs) / 1000)} s` : outcome.reason;
              return { ok: false, reason, note: `Not rendered: ${reason}` };
            } finally {
              clearTimeout(timeout);
              off();
              setRenderProgress(null);
            }
          }
        }

        // 3. Otherwise exactly as before: stop any render-ahead (one native render at a time) and render now.
        await aheadRef.current?.cancelAndSuspend();
        await finalRef.current?.cancelAndSuspend();
        setRenderProgress(0);
        try {
          const outcome = await renderForPost(clips, setRenderProgress, overlays);
          if (outcome.ok) {
            const stats = { kind: "post" as const, renderMs: outcome.renderMs, durationMs: outcome.edit.durationMs, sizeBytes: outcome.edit.sizeBytes };
            recordRenderStats(stats);
            return { ok: true, value: outcome.edit, note: formatRenderStats(stats) };
          }
          return { ok: false, reason: outcome.reason, note: `Not rendered: ${outcome.reason}` };
        } finally {
          setRenderProgress(null);
        }
      };

      if (!skipReason) {
        const result = await renderWithCaptionFallback<RenderedEdit>({
          hasCaptions: captionOverlaysForPost.length > 0,
          renderWith: (withCaptions) => renderOnce(withCaptions ? captionOverlaysForPost : []),
          confirmWithoutCaptions: () => askPostWithoutCaptions(),
          onError: (e) => void recordClientError(e, { kind: "post", stage: "render" }),
        });
        if (result.status === "cancelled") {
          // The creator would rather not post without captions: stay in the editor with every edit.
          resumeRenders();
          setUploading(false);
          return;
        }
        rendered = result.value;
        renderNote = result.note;
        if (captionOverlaysForPost.length > 0 && !result.withCaptions) skipCaptionsForPostRef.current = true;
        // Several recordings that could not be rendered into one video are NOT posted as raw pieces with trim data (they
        // play once and freeze): stay in the editor and say so.
        if (!rendered && clips.length > 1) {
          void recordClientError(new Error(`post: multi-clip render failed (${renderNote})`), { kind: "post", stage: "render" });
          resumeRenders();
          setUploading(false);
          setError("Couldn't prepare your video. Please try again.");
          return;
        }
      } else if (captionsSeen && !skipCaptionsForPostRef.current) {
        // Captions cannot be burned in on this device/build: ask before posting without.
        if (!(await askPostWithoutCaptions())) {
          setUploading(false);
          return;
        }
      }
      if (rendered) {
        // Move the render out of the cache into the stable upload folder (the
        // upload runs in the background). If that fails, post the old way.
        const tempRender = rendered.uri;
        try {
          const stableRender = `${stableDir}render_${Date.now()}.mp4`;
          await copyAsync({ from: tempRender, to: stableRender });
          const copied = await getInfoAsync(stableRender);
          if (!copied.exists || (copied.size ?? 0) !== rendered.sizeBytes) {
            throw new Error("copy of the rendered file failed");
          }
          rendered = { ...rendered, uri: stableRender };
        } catch (copyErr) {
          if (__DEV__) console.log("[render] could not stage the rendered file:", (copyErr as Error)?.message);
          rendered = null;
          renderNote = "Not rendered: render error ERR_STAGE";
        }
        await deleteAsync(tempRender, { idempotent: true }).catch(() => {});
      }

      const copyClip = async (c: (typeof clips)[number], i: number) => {
          // On web there is no real filesystem — data:/blob: URIs hold the
          // bytes in memory and are uploaded directly by createPost.
          if (isWeb && (c.uri.startsWith("data:") || c.uri.startsWith("blob:"))) {
            return c;
          }

          const srcInfo = await getInfoAsync(c.uri);
          if (!srcInfo.exists) {
            throw new Error(
              `Source file missing before copy — clip[${i}]: …${c.uri.slice(-80)}`,
            );
          }
          const srcSize = srcInfo.size ?? 0;
          if (srcSize === 0) {
            throw new Error(
              `Source file is empty (0 bytes) before copy — clip[${i}]: ${c.uri.slice(0, 60)}`,
            );
          }
          const ext = c.uri.match(/\.(\w+)(?:\?|$)/)?.[1] ?? (c.type === "video" ? "mov" : "jpg");
          const stableUri = `${stableDir}clip_${i}_${Date.now()}.${ext}`;

          await copyAsync({ from: c.uri, to: stableUri });

          const destInfo = await getInfoAsync(stableUri);
          if (!destInfo.exists) {
            throw new Error(
              `Copy failed — destination missing clip[${i}]: ${stableUri.slice(0, 60)}`,
            );
          }
          const destSize = destInfo.size;
          if (destSize === 0) {
            throw new Error(
              `Copy failed — destination is empty (0 bytes) clip[${i}]: ${stableUri.slice(0, 60)}`,
            );
          }
          if (destSize !== srcSize) {
            throw new Error(
              `Copy failed — size mismatch clip[${i}]: source ${srcSize} bytes, destination ${destSize} bytes. File may be corrupted.`,
            );
          }
          return { ...c, uri: stableUri };
      };
      // Clips that share a source uri (segments of one recording) are copied
      // once; every such clip then points at the same stable file.
      const copyCache = new Map<string, ReturnType<typeof copyClip>>();
      const copiedClips = rendered ? [] : await Promise.all(
        clips.map(async (c, i) => {
          let pending = copyCache.get(c.uri);
          if (!pending) {
            pending = copyClip(c, i);
            copyCache.set(c.uri, pending);
          }
          return { ...c, uri: (await pending).uri };
        }),
      );

      // A rendered post uploads the rendered file as the ONLY segment (no
      // segments, no trim_data); otherwise the source clips, as before.
      const stablePrimary: DraftClip = rendered
        ? { id: "rendered", uri: rendered.uri, type: "video", trimStartMs: 0 }
        : copiedClips[0]!;

      // ── 2b. Generate cover thumbnail from first video frame ──────────
      let thumbnailUri: string | null = null;
      if (stablePrimary.type === "video") {
        thumbnailUri = await generateThumbnail(stablePrimary.uri, stablePrimary.trimStartMs ?? 0);
      }

      // For multi-clip Drops, upload each segment individually.
      const segmentUris =
        copiedClips.length > 1 ? copiedClips.map((c) => c.uri) : undefined;
      const hasAnyTrim = !rendered && copiedClips.some(
        (c) =>
          (c.trimStartMs ?? 0) > 0 ||
          (c.trimEndMs ?? 0) < (c.durationMs ?? Infinity),
      );
      const trimData: Array<{ trimStartMs: number; trimEndMs: number }> | undefined =
        hasAnyTrim
          ? copiedClips.map((c) => ({
              trimStartMs: c.trimStartMs ?? 0,
              trimEndMs: c.trimEndMs ?? (c.durationMs ?? 0),
            }))
          : undefined;
      const overlaysForPost = textOverlays.length > 0 ? textOverlays : undefined;

      // ── 3. Create optimistic post — appears immediately in the feed ──
      //    Pass reactingTo as parentPostId so the optimistic post is only
      //    inserted into the fyp cache for root Drops, not reactions.
      const tempId = addOptimisticPost(
        {
          uri: stablePrimary.uri,
          mediaType: stablePrimary.type,
          caption: undefined,
          draftId: draftId ?? undefined,
          segmentUris,
          trimData,
          textOverlays: overlaysForPost,
          thumbnailUri: thumbnailUri ?? undefined,
        },
        reactingTo || null,
      );

      // Save to camera roll, alongside the upload; it never touches the post. Without text it is the posted video
      // (cuts and captions), copied first because the upload deletes it. With text (a build that can draw it and the
      // "Include text in saved video" switch on) it is a separate render of the same edit with the text burned in;
      // the posted video stays as it is and the feed draws the text live. Any problem shows "Couldn't save to camera
      // roll"; it is also recorded.
      try {
        const savedText = textOverlaysForSave({
          supportsTextOverlays,
          includeText: includeTextRef.current,
          overlays: textOverlays,
          fontNames: supportedFontNames,
        });
        // Reactions and replies are never saved to the camera roll: only the creator's own posts.
        const saveThis = isRootPost && saveToRollRef.current;
        const postedUri = saveThis && rendered && savedText.length === 0 ? await stageExportFallback(rendered.uri) : null;
        void startPostExport({
          enabled: saveThis && Platform.OS !== "web",
          clips,
          captionOverlays: captionOverlaysForPost,
          textOverlays: savedText,
          userId: user?.id,
          postedUri,
        }).catch((e) => void recordClientError(e, { kind: "saveToRoll", stage: "start" }));
      } catch (e) {
        void recordClientError(e, { kind: "saveToRoll", stage: "start" });
      }

      // ── 4. Fire-and-forget upload in the background ──────────────────
      //    MUST come BEFORE navigation — if navigation throws, the mutation
      //    is already registered with TanStack Query and will still upload.
      //    onSuccess → finalizeOptimisticPost (swap for real post)
      //    onError   → failOptimisticPost (show error + retry on card)
      //    onProgress → updateOptimisticProgress (0–100% bar on the card)
      createPost.mutate({
        uri: stablePrimary.uri,
        mediaType: stablePrimary.type,
        draftId: draftId ?? undefined,
        parentPostId: reactingTo || undefined,
        segmentUris,
        trimData,
        textOverlays: overlaysForPost,
        thumbnailUri: thumbnailUri ?? undefined,
        isMature,
        followerVisibility,
        onTrial: reactingTo ? undefined : onTrial,
        link: reactingTo ? null : postLink,
        cleanupUri: rendered?.uri,
        // If the rendered file cannot be uploaded: the old way, from the source clips.
        renderedFallback: rendered
          ? {
              uri: clips[0]!.uri,
              segmentUris: clips.length > 1 ? clips.map((c) => c.uri) : undefined,
              trimData: clips.some(
                (c) =>
                  (c.trimStartMs ?? 0) > 0 ||
                  (c.trimEndMs ?? 0) < (c.durationMs ?? Infinity),
              )
                ? clips.map((c) => ({
                    trimStartMs: c.trimStartMs ?? 0,
                    trimEndMs: c.trimEndMs ?? (c.durationMs ?? 0),
                  }))
                : undefined,
            }
          : undefined,
        optimisticTempId: tempId,
        onProgress: (percent: number) => {
          updateOptimisticProgress(tempId, percent);
        },
      });

      // Internal testers: say what the render path did (a fixed-wording message, ~6 s).
      // Never post silently without captions the creator saw: say so, briefly.
      if (captionsSeen && !rendered) {
        reportRender(
          skipCaptionsForPostRef.current
            ? "Posted without captions (they were not ready in time)"
            : "Posted without captions",
        );
      } else if (renderNote && isInternalTester(user?.id)) reportRender(renderNote);

      // ── 5. Navigate to the right screen (best-effort) ───────────────
      //    Root Drops → feed tab. Reactions & replies → reaction-tree
      //    Wrapped in try/catch so navigation failures are logged but
      //    NEVER prevent the post from being saved.
      const reactionTreeId = rootDropId || reactingTo;
      try {
        // Close the camera/editor first, then go on once they are gone (lib/afterPostNav.ts): doing both at once froze
        // the next camera.
        leaveAfterPost(router as unknown as NavLike, reactionTreeId ? `/post/${reactionTreeId}/reaction-tree` : "/(tabs)");
      } catch (navErr) {
        // Navigation failed but the post IS already saving — log it, don't throw.
        console.warn("[edit] executePost: navigation after post failed (post is still uploading)", (navErr as Error)?.message);
      }

      setSuccess("Posted!");
    } catch (postErr) {
      // Posting is not available for this creator (graduated / restricted): the matching message, no Retry (retrying
      // cannot work), and the editor stays as it is.
      const blockedKind = postingBlockedKind(postErr);
      if (blockedKind) {
        const block = blockForKind(blockedKind);
        setError(`${block.title}. ${block.body}`);
        resumeRenders();
        setUploading(false);
        return;
      }
      const errMsg = postErr instanceof Error ? postErr.message : "Could not post. Please try again.";
      const errAny = postErr as unknown as Record<string, unknown> | undefined;
      console.error("[edit] executePost: FAILED —", errMsg);
      console.error("[edit] executePost: FULL ERROR DUMP:", {
        message: (postErr as Error)?.message,
        name: (postErr as Error)?.name,
        stack: (postErr as Error)?.stack?.slice(0, 500),
        code: errAny?.code,
        details: errAny?.details,
        hint: errAny?.hint,
        status: errAny?.status,
        statusCode: errAny?.statusCode,
        raw: safeStringify(errAny),
      });
      // Stay on the edit screen with every edit: "Couldn't post. Try again." with a Retry button; log it.
      void recordClientError(postErr, { kind: "post", stage: "post" });
      setError(errMsg);
      setPostFailed(true);
      resumeRenders();
      setUploading(false);
      // DO NOT re-throw and DO NOT navigate.
    }
  }, [clips, draftId, textOverlays, isMature, followerVisibility, onTrial, postLink, createPost, addOptimisticPost, updateOptimisticProgress, generateThumbnail, router, reactingTo, rootDropId, user?.id]);

  useEffect(() => { executeSaveDraftRef.current = executeSaveDraft; }, [executeSaveDraft]);
  // Assigned during render (not in an effect) so it is never a render behind: Post uses it after waiting for captions.
  executePostRef.current = executePost;

  // The Post screen shows the final video's first frame (or the photo).
  const [postThumb, setPostThumb] = useState<string | null>(null);
  useEffect(() => {
    if (step !== "post") return;
    let alive = true;
    void (async () => {
      const first = clips[0];
      if (!first) return;
      try {
        const uri = first.type === "video" ? await generateThumbnail(first.uri, first.trimStartMs ?? 0) : first.uri;
        if (alive) setPostThumb(uri ?? null);
      } catch (e) {
        void recordClientError(e, { kind: "postThumbnail" });
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // handlePostPress calls executePost directly (no ref indirection) so the
  // `clips` closure used at tap time is always the most recent one. Earlier the
  // handler read executePostRef.current, whose sync effect ran after render —
  // so a tap that landed between a trim edit and the effect would invoke a
  // stale executePost closure and silently drop trimmed clips from the upload.
  const handlePostPress = useCallback(() => {
    try {
      if (!router) {
        console.error("[edit] handlePostPress: router is null/undefined");
        setError("Navigation is not available. Please restart the app.");
        return;
      }
      if (!clips || clips.length === 0) {
        console.warn("[edit] handlePostPress: no clips to post");
        return;
      }
      if (!user?.id || !session) {
        console.error("[edit] handlePostPress: not authenticated", { hasUser: !!user, hasSession: !!session });
        setError("You must be signed in to post. Please sign in and try again.");
        return;
      }

      if (finishingCaptionsRef.current) return; // already waiting for captions: one Post at a time
      // A video reaction is at most 10 s (the camera stops there; a clip from the library or a longer edit is caught here).
      const tooLong = reactingTo ? reactionTooLong(totalDurationMs) : null;
      if (tooLong) {
        setError(tooLong);
        return;
      }
      setError(null);
      setSuccess(null);
      // Captions still on their way: "Finishing captions…" and wait up to 10 s, then post without them.
      skipCaptionsForPostRef.current = false;
      const waitForCaptions = captionsOnRef.current && captionsBusyRef.current;
      // The whole post (waiting, render, copy, upload, database insert) runs inside safePost: a throw or a
      // rejected promise anywhere becomes "Couldn't post. Try again." and the editor keeps every edit.
      void safePost(
        async () => {
          if (waitForCaptions) {
            const settled = await settleCaptionsForPost({
              captionsOn: true,
              isBusy: () => captionsBusyRef.current,
              onWaiting: (waiting) => {
                finishingCaptionsRef.current = waiting;
                setFinishingCaptions(waiting);
              },
            });
            skipCaptionsForPostRef.current = !settled.captions;
            // The timeline may have changed while waiting (the AI plan applies cuts): run the LATEST post closure.
            await executePostRef.current();
          } else {
            await executePost();
          }
        },
        (e) => {
          console.error("[edit] handlePostPress: post failed", (e as Error)?.message ?? e);
          finishingCaptionsRef.current = false;
          setFinishingCaptions(false);
          setRenderProgress(null);
          setUploading(false);
          setPostFailed(true);
          resumeRenders();
          void recordClientError(e, { kind: "post", stage: "flow" });
        },
      );
    } catch (err) {
      console.error("[edit] handlePostPress: CRASH in handler", (err as Error)?.message ?? err);
      showAlert(
        "Post Failed",
        err instanceof Error ? err.message : "Something went wrong. Please try again.",
      );
      setError(
        err instanceof Error ? err.message : "Something went wrong. Please try again.",
      );
    }
  }, [clips, router, user, session, executePost, reactingTo, totalDurationMs]);

  // ── Loading state ────────────────────────────────────────────────────────
  if (draftId && !draftsLoaded) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <StatusBar style="dark" />
        <ActivityIndicator color={theme.accent} size="large" />
        <UiText style={[styles.emptyText, { marginTop: 16 }]}>
          Loading draft…
        </UiText>
      </View>
    );
  }

  // ── Empty state ──────────────────────────────────────────────────────────
  if (clips.length === 0) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <StatusBar style="dark" />
        <UiText style={styles.emptyText}>Nothing to preview</UiText>
        <Pressable onPress={() => { if (navigation.canGoBack()) router.back(); else router.replace("/(tabs)"); }} style={styles.emptyBtn}>
          <UiText style={styles.emptyBtnText}>Go back</UiText>
        </Pressable>
      </View>
    );
  }

  const fullVideoW = frameDims.w / feedCrop.visibleW;
  const fullVideoH = frameDims.h / feedCrop.visibleH;
  // While the text editor is open there is ONE copy of the text: the field itself. The overlay being edited is hidden on the
  // video (no dimmed duplicate behind the field).
  const displayOverlays: TextOverlay[] = textEditorVisible && editingOverlayId ? textOverlays.filter((ov) => ov.id !== editingOverlayId) : textOverlays;
  const flow = stepLayout(step);
  const leaveEditor = () => {
    if (navigation.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };
  // Back, from any state: the topmost open thing closes first (see backAction), then the step goes back, then the editor is left.
  const performBack = (fromHardware = false): boolean => {
    const action = backAction({
      step,
      isVideo,
      captionEditing: captionDraft !== null,
      textEditorVisible,
      styleSheetOpen,
      captionsPanelOpen,
      markerSheetOpen: !!markerSheet,
      cutsSheetOpen: cutsOpen && aiEditsEnabled,
      explainerVisible: captions.explainerVisible,
      hasSelection: !!selectedOverlayId || captionSelected,
    });
    if (action.type === "close") {
      switch (action.what) {
        case "captionEdit":
          handleCaptionEditCancel();   // Back discards the draft
          break;
        case "textEditor":
          handleTextEditorCancel();
          break;
        case "styleSheet":
          setStyleSheetOpen(false);
          break;
        case "captionsPanel":
          setCaptionsPanelOpen(false);
          break;
        case "markerSheet":
          setMarkerSheet(null);
          break;
        case "cutsSheet":
          handleCloseCuts();
          break;
        case "explainer":
          captions.onNotNow();
          break;
        case "selection":
          setCaptionSelected(false);
          setSelectedOverlayId(null);
          break;
      }
      return true;
    }
    setIsPlaying(false);
    if (action.type === "exit") {
      // The hardware button leaves through the navigator (false = not handled here).
      if (fromHardware) return false;
      leaveEditor();
      return true;
    }
    setStep(action.to);
    return true;
  };
  backRef.current = performBack;
  const handleBackPress = () => {
    performBack();
  };
  // "Next" / "Done": nothing stays selected going forward, and the clip selection of the timeline ends.
  // On the Cuts screen undo / redo are about the cuts first (the automatic edit's history), then the timeline.
  const goNext = () => {
    setIsPlaying(false);
    setCaptionSelected(false);
    setSelectedOverlayId(null);
    if (selectedClipId) handleDeselectAndPreview();
    setStep(nextStep(step));
  };
  const goToCuts = () => {
    setIsPlaying(false);
    setCaptionSelected(false);
    setSelectedOverlayId(null);
    setStep("cuts");
  };
  const selectedOverlay = selectedOverlayId ? textOverlays.find((o) => o.id === selectedOverlayId) ?? null : null;
  const captionBarOn = toolbarMode({ captionSelected, captionsOn: captions.captionsOn, hasLines: activeCaptionIndex >= 0 }) === "caption";
  const hasSelection = !!selectedOverlay || captionBarOn;
  const panelOpen = captionsPanelOpen || styleSheetOpen || (cutsOpen && aiEditsEnabled) || !!markerSheet || captions.explainerVisible;
  const aheadChipShown = isInternalTester(user?.id) && (aheadState.kind === "ready" || aheadState.kind === "waiting" || aheadState.kind === "rendering");
  const vis = chromeVisibility({
    step: step as "cuts" | "edit" | "post",
    textEditing: textEditorVisible,
    panelOpen,
    keyboardUp: keyboardH > 0,
    hasSelection,
    isPlaying,
    pendingPlay,
    readyLabelActive: aheadChipShown,
  });
  // TikTok style: the top bar and the tool column step back while the video plays, fade out while an overlay or the
  // caption is dragged or pinched, and the column fades when the selected text is under it.
  const columnRect = editorRects({ w: SCREEN_W, h: SCREEN_H, insetTop: insets.top, insetBottom: insets.bottom }, { ...vis, toolColumn: true }, { toolCount: 3 }).find((r) => r.name === "tools") ?? null;
  const selectedTextRect = selectedOverlay
    ? overlayScreenRect({
        text: selectedOverlay.text,
        fontSize: selectedOverlay.fontSize,
        scale: selectedOverlay.scale ?? 1,
        centerX: ((selectedOverlay.x - feedCrop.cropLeft) / feedCrop.visibleW) * frameDims.w,
        centerY: ((selectedOverlay.y - feedCrop.cropTop) / feedCrop.visibleH) * frameDims.h,
        maxWidth: (frameDims.w / feedCrop.visibleW) * TEXT_MAX_WIDTH,
      })
    : null;
  const fade = chromeFade({
    isPlaying,
    gesturing: guideGesture.active || !!dragOverlayInfo?.isDragging,
    selectedRect: selectedTextRect,
    columnRect,
    awake: chromeAwake,
    editing: textEditorVisible || panelOpen || keyboardH > 0,
  });
  // With the Captions panel open the video slides up so the caption stays visible above the panel (or the keyboard).
  const screenH = Dimensions.get("window").height;
  const previewLift = (captionsPanelOpen || styleSheetOpen) && isVideo && captions.captionsOn
    ? captionLift({
        frameTop: (previewAreaSize.h - frameDims.h) / 2,
        frameHeight: frameDims.h,
        captionYFrac: captionStyle?.yCenter ?? defaultCaptionStyle().yCenter,
        captionHalfHeight: 44,
        visibleBottom: screenH - keyboardH - Math.max(styleSheetOpen ? styleSheetH : captionsSheetH, keyboardH > 0 ? CAPTIONS_EDIT_BAR_HEIGHT : 0),
      })
    : 0;
  const selectionY = selectedOverlay ? selectedOverlay.y : (captionStyle?.yCenter ?? defaultCaptionStyle().yCenter);
  const barSide = selectionBarSide(selectionY);
  const previewUsername = ((user?.user_metadata?.username as string | undefined) ?? "").trim() || "you";
  const isIsolated = selectedClipId !== null;
  const editingOverlay = editingOverlayId
    ? textOverlays.find((ov) => ov.id === editingOverlayId)
    : null;

  // ── RENDER — Full Production Editor ─────────────────────────────────────

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={styles.screen} onTouchStart={wakeChrome}>
        <StatusBar style={step === "edit" ? "light" : "dark"} />

        {/* ── Top bar: the Cuts screen ─────────────────────────────── */}
        {step === "cuts" && (
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <TouchableOpacity onPress={handleBackPress} style={styles.topBtn} accessibilityLabel="Back">
            <ArrowLeft size={20} color={theme.text} strokeWidth={2.5} />
          </TouchableOpacity>
          <UiText style={styles.topTitle}>Cuts</UiText>
          {/* same width as the back button, so the title sits exactly in the middle */}
          <View style={styles.topSpacer} />
        </View>
        )}
        {step === "post" && (
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <TouchableOpacity onPress={handleBackPress} style={styles.topBtn} accessibilityLabel="Back to the editor">
            <ArrowLeft size={20} color={theme.text} strokeWidth={2.5} />
          </TouchableOpacity>
          <UiText style={styles.topTitle}>{reactingTo ? "Post reaction" : "Post"}</UiText>
          <View style={styles.topSpacer} />
        </View>
        )}

        {/* ── Preview area ───────────────────────────────────────────── */}
        {aheadChipShown && (
          <PreviewStatusChip
            text={
              aheadMatches
                ? "Preview ready"
                : aheadState.kind === "rendering"
                  ? `Making preview ${Math.round(aheadState.progress * 100)}%`
                  : "Updating preview..."
            }
            ready={aheadMatches}
            hidden={!vis.readyLabel}
            style={{ top: insets.top + E_READY.topOffset }}
          />
        )}
        {Platform.OS === "ios" && isRootPost && ["denied", "unavailable"].includes(captions.transcriptionInfo?.status ?? "") && (step !== "edit" || vis.next) && (
          <View style={[styles.speechNote, step === "edit" ? { bottom: insets.bottom + E_NEXT.bottomOffset + E_NEXT.height + 12, right: 16 } : { top: insets.top + 92 }]}>
            <UiText style={styles.speechNoteText}>Captions and um removal need speech access</UiText>
            <Pressable onPress={() => void Linking.openSettings()} hitSlop={8}>
              <UiText style={styles.speechNoteLink}>Settings</UiText>
            </Pressable>
          </View>
        )}
        {flow.timeline || flow.fullScreenVideo ? (
        <Pressable
          style={step === "edit" ? styles.previewAreaFull : styles.previewArea}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            setPreviewAreaSize({ w: width, h: height });
          }}
          onPress={() => {
            if (selectedClipId) {
              // tapping off a selected clip: back to the whole video, playing or paused as it was
              if (precisionOn) handleClearSelection();
              else handleDeselectAndPreview();
            }
          }}
        >
          <View
            style={[
              styles.previewFrame,
              step === "edit" && styles.previewFrameFull,
              { width: frameDims.w, height: frameDims.h },
              previewLift > 0 && { transform: [{ translateY: -previewLift }] },
            ]}
          >
            {/* Video or Image */}
            {isVideo && videoSource ? (
              <>
                {/* Slot A — active when activeSlot === 0, else preloading next clip */}
                {(activeSlot === 0 || preloadSource !== undefined) && (
                  <ReAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, slotAStyle]}>
                    <VideoView
                      player={playerA}
                      style={{ width: "100%", height: "100%" }}
                      contentFit="cover"
                      nativeControls={false}
                      onFirstFrameRender={onReadySlot0}
                      pointerEvents="none"
                    />
                  </ReAnimated.View>
                )}
                {/* Slot B — active when activeSlot === 1, else preloading next clip */}
                {(activeSlot === 1 || preloadSource !== undefined) && (
                  <ReAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, slotBStyle]}>
                    <VideoView
                      player={playerB}
                      style={{ width: "100%", height: "100%" }}
                      contentFit="cover"
                      nativeControls={false}
                      onFirstFrameRender={onReadySlot1}
                      pointerEvents="none"
                    />
                  </ReAnimated.View>
                )}
                {edgePreviewing && (
                  <VideoView
                    player={edgePlayer}
                    style={{
                      width: "100%",
                      height: "100%",
                      position: "absolute",
                      top: 0,
                      left: 0,
                      zIndex: 5,
                    }}
                    contentFit="cover"
                    nativeControls={false}
                    pointerEvents="none"
                  />
                )}
                {previewMode && (
                  <VideoView
                    player={playerR}
                    style={{
                      width: "100%",
                      height: "100%",
                      position: "absolute",
                      top: 0,
                      left: 0,
                    }}
                    contentFit="cover"
                    nativeControls={false}
                    pointerEvents="none"
                  />
                )}
                {videoLoadError && (
                  <View style={styles.videoErrorOverlay}>
                    <UiText style={styles.videoErrorText}>{videoLoadError}</UiText>
                    <Pressable
                      onPress={() => { if (navigation.canGoBack()) router.back(); else router.replace("/(tabs)"); }}
                      style={styles.videoErrorBackBtn}
                    >
                      <UiText style={styles.videoErrorBackBtnText}>Go Back</UiText>
                    </Pressable>
                  </View>
                )}
              </>
            ) : activeClip?.uri ? (
              <Image
                source={{ uri: activeClip.uri }}
                style={{ width: "100%", height: "100%" }}
                contentFit="cover"
                pointerEvents="none"
              />
            ) : (
              <View
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <UiText style={{ color: theme.textDim, fontSize: 13 }}>
                  No preview
                </UiText>
              </View>
            )}

            {/* Play overlay — video only; photos render as a static image */}
            {isVideo && pendingPlay && waitForPreview && (
              <View style={styles.waitOverlay}>
                <ActivityIndicator color="#fff" />
                <UiText style={styles.waitText}>
                  {(() => {
                    if (aheadState.kind !== "rendering" || aheadState.progress < 0.05) return "Making your preview...";
                    const elapsed = Date.now() - renderStartedAtRef.current;
                    const secs = Math.max(1, Math.round((elapsed * (1 - aheadState.progress)) / aheadState.progress / 1000));
                    return `Preview ready in about ${secs} s`;
                  })()}
                </UiText>
                <Pressable
                  onPress={() => {
                    setPendingPlay(false);
                    setRoughPlay(true);
                    setIsPlaying(true);
                  }}
                  hitSlop={8}
                  style={styles.waitRoughBtn}
                >
                  <UiText style={styles.waitRoughText}>Play rough preview</UiText>
                </Pressable>
              </View>
            )}
            {/* Tap the video: play or pause, the same on the Cuts screen and in the editor (in the editor a selection is
                dropped first). Below the overlays, so a tap on one never reaches it. */}
            {isVideo && (
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityLabel={isPlaying ? "Pause" : "Play"}
                onPress={() => {
                  if (clipMode) {
                    handleClearSelection();
                  } else if (videoTapAction({ step, hasSelection }) === "drop-selection") {
                    setSelectedOverlayId(null);
                    setCaptionSelected(false);
                  } else {
                    togglePlay();
                  }
                }}
              />
            )}
            {isVideo && <PlayIndicator visible={vis.playButton} />}

            <View pointerEvents={flow.touchOverlays ? "box-none" : "none"} style={StyleSheet.absoluteFill}>
            {isVideo && features.captionControls && captions.captionsOn && (
              <View
                pointerEvents="box-none"
                style={{
                  position: "absolute",
                  left: -feedCrop.cropLeft * fullVideoW,
                  top: -feedCrop.cropTop * fullVideoH,
                  width: fullVideoW,
                  height: fullVideoH,
                }}
              >
              <CaptionPreview
                key={captionLookKey(captionStyle)}
                lines={captions.lines}
                positionMs={displayPosition}
                frameW={fullVideoW}
                frameH={fullVideoH}
                invisible={!drawCaptionsLive(null, lookSignature(captionStyle, textOverlays))}
                style={captionStyle}
                isPlaying={isPlaying}
                selected={captionSelected}
                onSelectedChange={setCaptionSelected}
                editRequest={captionEditRequest}
                editing={captionDraft}
                onEditRequest={(i, t) => {
                  setIsPlaying(false);
                  setCaptionDraft(startCaptionDraft(i, t));
                }}
                onStyleCommit={handleCaptionStyleCommit}
                onGestureState={handleGestureState}
              />
              </View>
            )}

            {/* Draggable text overlays */}
            {displayOverlays.map((ov) => (
              <DraggableTextOverlay
                key={ov.id}
                overlay={ov}
                frameWidth={frameDims.w}
                frameHeight={frameDims.h}
                crop={feedCrop}
                isSelected={selectedOverlayId === ov.id}
                onSelect={handleSelectOverlay}
                onUpdate={handleOverlayUpdate}
                onDelete={() => handleDeleteOverlay(ov.id)}
                onDuplicate={handleDuplicateOverlay}
                onCycleBackgroundStyle={handleCycleBackgroundStyle}
                onEditStart={handleTextOverlayEditStart}
                onDragState={handleDragState}
                onGestureState={handleGestureState}
              />
            ))}
            </View>

            {flow.guides && (
              <FeedSafeZones
                frameW={frameDims.w}
                frameH={frameDims.h}
                screenW={SCREEN_W}
                topInset={insets.top}
                visible={guidesVisible({ dragging: guideGesture.active, pinching: false })}
                centered={guideGesture.centered}
              />
            )}
          </View>
        </Pressable>
        ) : null}

        {/* ── Cuts screen: the timeline and the Cuts panel ───────────── */}
        {step === "cuts" && (
          <>
        {isVideo && clips.length > 0 && (
          <PlaybackControls
            isPlaying={isPlaying}
            ended={playEnded}
            positionMs={displayPosition}
            totalMs={totalDurationMs}
            onToggle={togglePlay}
            onReplay={handleReplay}
          />
        )}
        {aiChosen && aiShown ? (
          <View style={styles.aiProgressWrap} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: aiPercent }}>
            <View style={styles.aiProgressTop}>
              <UiText style={styles.autoEditText}>{aiEditLabel(aiPhase)}...</UiText>
              <UiText style={styles.aiProgressPct}>{aiPercent}%</UiText>
            </View>
            <View style={styles.aiProgressTrack}>
              <View style={[styles.aiProgressFill, { width: `${aiPercent}%` }]} />
            </View>
          </View>
        ) : autoEditRunning ? (
          <View style={styles.autoEditRow}>
            <ActivityIndicator size="small" color={theme.textMuted} />
            <UiText style={styles.autoEditText}>Auto-editing...</UiText>
          </View>
        ) : null}
        {autoEditNote && !autoEditRunning && (
          <View style={styles.autoEditRow}>
            <UiText style={styles.autoEditText}>{autoEditNote}</UiText>
          </View>
        )}
        {isVideo && aiEditsEnabled && (autoEditSession || editModel) && (
          <View style={styles.autoBar}>
            <UiText style={styles.autoBarText} numberOfLines={1}>
              {autoBarMode === "manual" ? "Edited manually" : cutsSummaryText}
            </UiText>
            <Pressable onPress={handleOpenCuts} hitSlop={{ top: 12, bottom: 12, left: 16, right: 12 }} style={styles.autoBarBtn} accessibilityRole="button" accessibilityLabel="Edit cuts">
              <UiText style={styles.autoBarAction}>Edit cuts</UiText>
            </Pressable>
          </View>
        )}
        {/* One Cuts screen for every video, AI edited or not: the simple timeline (tap = cursor there, red edges to trim)
            with the Split / Delete / Undo toolbar. The AI's cuts show on it as markers (tap one to restore it) and its
            seams can be dragged. The precision timeline (components/PrecisionTimeline.tsx) is kept but not shown. */}
        {isVideo && (
          <TimelineEditor
            clips={clips}
            totalDurationMs={totalDurationMs}
            positionMs={displayPosition}
            activeClipIndex={activeIndex}
            selectedClipId={selectedClipId}
            onSeek={handleSeekAny}
            onScrubStart={() => {
              // Dragging the timeline: playback stops and a selected part stops holding the cursor inside itself (its
              // loop pulled the cursor - and the strip - back to it after every drag while paused). The part STAYS
              // selected: its red frame and edges remain, so it can still be trimmed or moved.
              setIsPlaying(false);
              isIsolatedRef.current = false;
            }}
            playing={isPlaying}
            onSelectClip={handleSelectClip}
            onClipUpdate={handleClipUpdate}
            onTrimRelease={handleTrimRelease}
            onScrub={handleEdgePreview}
            onDeselectAndPreview={() => handleDeselectAndPreview()}
            onReorderClips={handleReorderClips}
            markers={timelineMarkers}
            onMarkerPress={handleMarkerPress}
            bands={protectionBands}
            seams={timelineSeams}
          />
        )}

        {/* Simple Cuts toolbar (CapCut / TikTok style): three buttons, always visible, nothing to select first.
            Split cuts at the playhead, Delete removes the part under the playhead (or the selected one),
            Undo takes back the last change. Trimming: tap a part and drag its red edges. */}
        {(
        <View style={styles.toolbar}>
          <Pressable
            onPress={handleSplitNow}
            disabled={clips.length === 0}
            style={({ pressed }) => [styles.toolBtn, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel="Split"
            hitSlop={8}
          >
            <Split size={20} color={theme.text} />
            <UiText style={styles.toolLabel}>Split</UiText>
          </Pressable>
          <Pressable
            onPress={handleDeletePart}
            disabled={clips.length === 0}
            style={({ pressed }) => [styles.toolBtn, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel="Delete"
            hitSlop={8}
          >
            <Trash2 size={20} color={theme.text} />
            <UiText style={styles.toolLabel}>Delete</UiText>
          </Pressable>
          <Pressable
            onPress={cutsUndoDecisions ? handleUndoDecisions : handleUndo}
            disabled={!cutsUndoEnabled}
            style={({ pressed }) => [styles.toolBtn, !cutsUndoEnabled && styles.toolBtnOff, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            hitSlop={8}
          >
            <Undo2 size={20} color={cutsUndoEnabled ? theme.text : theme.textDim} />
            <UiText style={[styles.toolLabel, !cutsUndoEnabled && styles.toolLabelOff]}>Undo</UiText>
          </Pressable>
        </View>
        )}
        <View style={[styles.bottomSection, { paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.actionRow}>
            {isVideo && aiEditsEnabled && (autoEditSession || editModel) && (
              <Pressable
                onPress={handleKeepOriginal}
                style={({ pressed }) => [styles.draftBtn, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel="Keep original"
              >
                <UiText style={styles.draftBtnText}>Keep original</UiText>
              </Pressable>
            )}
            <Pressable
              onPress={goNext}
              style={({ pressed }) => [styles.postBtn, pressed && { opacity: 0.8 }]}
              accessibilityRole="button"
              accessibilityLabel="Done with cuts"
            >
              <UiText style={styles.postBtnText}>Done</UiText>
            </Pressable>
          </View>
        </View>
          </>
        )}

        {/* ── Post screen ────────────────────────────────────────────── */}
        {step === "post" && (
          <>
          <ScrollView
            style={styles.postScroll}
            contentContainerStyle={[styles.postScrollContent, { paddingBottom: 16 }]}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.thumbWrap}>
              {postThumb ? (
                <Image source={{ uri: postThumb }} style={styles.thumb} contentFit="cover" />
              ) : (
                <View style={[styles.thumb, styles.thumbEmpty]}>
                  <ActivityIndicator color={theme.textDim} />
                </View>
              )}
            </View>
        {postFailed && (
          <View style={styles.postFailedRow}>
            <UiText style={styles.postFailedText}>{POST_FAILED_TEXT}</UiText>
            <Pressable
              onPress={handlePostPress}
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
              style={styles.postFailedBtn}
              accessibilityRole="button"
              accessibilityLabel="Retry posting"
            >
              <UiText style={styles.postFailedBtnText}>Retry</UiText>
            </Pressable>
          </View>
        )}
          {error && (
            <View style={styles.bannerError}>
              <UiText style={styles.bannerErrorText}>{error}</UiText>
            </View>
          )}
          {success && (
            <View style={styles.bannerSuccess}>
              <UiText style={styles.bannerSuccessText}>{success}</UiText>
            </View>
          )}
          {!reactingTo && (
            <View style={styles.matureRow}>
              <View style={styles.matureLabelWrap}>
                <UiText style={styles.matureLabel}>Let strangers decide</UiText>
                <UiText style={styles.matureHint}>
                  {onTrial
                    ? "Only strangers see it. They decide if it survives and climbs to more people. If not, it's deleted."
                    : "Your friends and contacts can see it too, but only strangers decide if it survives. If not, it's deleted."}
                </UiText>
              </View>
              <Switch
                value={onTrial}
                onValueChange={setOnTrial}
                trackColor={{ false: theme.border, true: theme.accent }}
                thumbColor="#fff"
                ios_backgroundColor={theme.border}
                accessibilityLabel="Let strangers decide"
              />
            </View>
          )}
          {!reactingTo && (
            <Pressable
              style={styles.matureRow}
              onPress={() => setLinkSheetOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={postLink ? "Edit link" : "Add a link"}
            >
              <View style={styles.matureLabelWrap}>
                <UiText style={styles.matureLabel}>{postLink ? "Link added" : "Add a link"}</UiText>
                <UiText style={styles.matureHint} numberOfLines={1}>
                  {postLink ? postLink.url.replace(/^https:\/\//, "") : "Promote a video, shop, music or tickets."}
                </UiText>
              </View>
              <LinkIcon size={20} color={postLink ? theme.accent : theme.textMuted} />
            </Pressable>
          )}
          <PostLinkSheet
            visible={linkSheetOpen}
            value={postLink}
            onSave={(l) => {
              setPostLink(l);
              setLinkSheetOpen(false);
            }}
            onClose={() => setLinkSheetOpen(false)}
          />
          <View style={styles.matureRow}>
            <View style={styles.matureLabelWrap}>
              <UiText style={styles.matureLabel}>Mark as mature content</UiText>
              <UiText style={styles.matureHint}>Hidden from teen viewers.</UiText>
            </View>
            <Switch
              value={isMature}
              onValueChange={setIsMature}
              trackColor={{ false: theme.border, true: theme.danger }}
              thumbColor="#fff"
              ios_backgroundColor={theme.border}
            />
          </View>
          {isVideo && isRootPost && Platform.OS !== "web" && (
            <View style={styles.saveRollRow}>
              <UiText style={styles.saveRollText}>Save to camera roll</UiText>
              <Switch
                value={saveToRoll}
                onValueChange={(v) => {
                  setSaveToRoll(v);
                  setSaveEditedToRoll(v, user?.id);
                }}
                trackColor={{ false: theme.border, true: theme.accent }}
                thumbColor="#fff"
                ios_backgroundColor={theme.border}
                accessibilityLabel="Save to camera roll"
              />
            </View>
          )}
          {isVideo && isRootPost && Platform.OS !== "web" && saveToRoll && supportsTextOverlays && (
            <View style={styles.saveRollRow}>
              <UiText style={styles.saveRollText}>Include text in saved video</UiText>
              <Switch
                value={includeText}
                onValueChange={(v) => {
                  setIncludeText(v);
                  setIncludeTextInSave(v, user?.id);
                }}
                trackColor={{ false: theme.border, true: theme.accent }}
                thumbColor="#fff"
                ios_backgroundColor={theme.border}
                accessibilityLabel="Include text in saved video"
              />
            </View>
          )}
          </ScrollView>
          {/* Save Draft / Post stay pinned at the bottom of the screen, whatever the options above add up to */}
          <View style={[styles.postFooter, { paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.actionRow}>
              <Pressable
                onPress={handleSaveDraftPress}
                disabled={clips.length === 0}
                style={({ pressed }) => [
                  styles.draftBtn,
                  clips.length === 0 && { opacity: 0.35 },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <UiText style={styles.draftBtnText}>Save Draft</UiText>
              </Pressable>
              <Pressable
                onPress={handlePostPress}
                disabled={clips.length === 0 || uploading}
                style={({ pressed }) => [
                  styles.postBtn,
                  (clips.length === 0 || uploading) && { opacity: 0.35 },
                  pressed && !uploading && { opacity: 0.8 },
                ]}
              >
                {uploading ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <ActivityIndicator size="small" color="#fff" />
                    <UiText style={styles.postBtnText}>Preparing...</UiText>
                  </View>
                ) : (
                  <UiText style={styles.postBtnText}>{reactingTo ? "Post Reaction" : "Post"}</UiText>
                )}
              </Pressable>
            </View>
          </View>
          </>
        )}

        {/* ── Full-screen editor: tools, selection bar, Next ─────────── */}
        {step === "edit" && (
          <>
            {vis.topBar && (
            <FadeView style={[styles.eTopBar, { top: insets.top + E_TOP_BAR.top }]} opacity={fade.topBar}>
              <EditorRoundButton label="Back" onPress={handleBackPress}>
                <ArrowLeft size={20} color="#fff" strokeWidth={2.5} />
              </EditorRoundButton>
              <View style={styles.eTopRight}>
                <EditorRoundButton label="Undo" onPress={handleUndo} disabled={!canUndo}>
                  <Undo2 size={18} color="#fff" strokeWidth={2} />
                </EditorRoundButton>
                <EditorRoundButton label="Redo" onPress={handleRedo} disabled={!canRedo}>
                  <Redo2 size={18} color="#fff" strokeWidth={2} />
                </EditorRoundButton>
              </View>
            </FadeView>
            )}

            {vis.toolColumn && (
            <FadeView style={[styles.eTools, { top: insets.top + E_TOOLS.top }]} opacity={fade.toolColumn}>
              <EditorToolButton label="Text" onPress={() => { setSelectedOverlayId(null); setCaptionSelected(false); setEditingOverlayId(null); setTextEditorVisible(true); }}>
                <Type size={22} color="#fff" strokeWidth={2} />
              </EditorToolButton>
              {isVideo && features.captionControls && (
                <EditorToolButton label="Captions" onPress={() => setCaptionsPanelOpen(true)} dim={!captions.captionsOn}>
                  <Captions size={22} color="#fff" strokeWidth={2} />
                </EditorToolButton>
              )}
              {isVideo && (
                <EditorToolButton label="Cuts" onPress={goToCuts}>
                  <Scissors size={22} color="#fff" strokeWidth={2} />
                </EditorToolButton>
              )}
            </FadeView>
            )}

            {isVideo && vis.transport && (
              <EditorTransport
                screenW={SCREEN_W}
                screenH={SCREEN_H}
                insetBottom={insets.bottom}
                positionMs={displayPosition}
                totalMs={totalDurationMs}
                isPlaying={isPlaying}
                getPositionMs={samplePlayheadMs}
                onSeek={handleSeekAny}
                onResume={() => setTimeout(() => setIsPlaying(true), 60)}
                onReplay={handleReplay}
              />
            )}

            {vis.selectionBar ? (
              <View
                style={[styles.eSelectionBar, barSide === "top" ? { top: insets.top + E_BAR.topOffset } : { bottom: insets.bottom + E_BAR.bottomOffset }]}
                accessibilityLabel="Selected item controls"
              >
                {captionBarOn
                  ? CAPTION_TOOLS.map((tool) => (
                      <Pressable
                        key={tool.id}
                        onPress={() => handleCaptionTool(tool.id)}
                        style={styles.eBarBtn}
                        accessibilityRole="button"
                        accessibilityLabel={tool.label}
                      >
                        <UiText style={[styles.eBarLabel, tool.id === "done" && { color: "#fff", fontWeight: "900" }, tool.id === "deleteLine" && { color: "#FF8A4C" }]} numberOfLines={1}>
                          {tool.label}
                        </UiText>
                      </Pressable>
                    ))
                  : (
                    <>
                      <Pressable onPress={() => { setEditingOverlayId(selectedOverlayId); setTextEditorVisible(true); }} style={styles.eBarBtn} accessibilityRole="button" accessibilityLabel="Edit text">
                        <UiText style={styles.eBarLabel}>Edit</UiText>
                      </Pressable>
                      <Pressable onPress={() => handleCycleBackgroundStyle(selectedOverlayId!)} style={styles.eBarBtn} accessibilityRole="button" accessibilityLabel="Change text style">
                        <UiText style={styles.eBarLabel}>Style</UiText>
                      </Pressable>
                      <Pressable onPress={() => handleDeleteOverlay()} style={styles.eBarBtn} accessibilityRole="button" accessibilityLabel="Delete text">
                        <UiText style={[styles.eBarLabel, { color: "#FF6B5E" }]}>Delete</UiText>
                      </Pressable>
                      <Pressable onPress={() => setSelectedOverlayId(null)} style={styles.eBarBtn} accessibilityRole="button" accessibilityLabel="Done">
                        <UiText style={[styles.eBarLabel, { color: "#fff", fontWeight: "900" }]}>Done</UiText>
                      </Pressable>
                    </>
                  )}
              </View>
            ) : vis.next ? (
              <Pressable
                onPress={goNext}
                style={[styles.eNext, { bottom: insets.bottom + E_NEXT.bottomOffset }]}
                accessibilityRole="button"
                accessibilityLabel="Next"
              >
                <UiText style={styles.eNextText}>Next</UiText>
              </Pressable>
            ) : null}
          </>
        )}

        {/* ── Drag-to-trash zone ────────────────────────────────────── */}
        {step === "edit" && dragOverlayInfo?.isDragging && (
          <View
            style={[
              styles.trashZone,
              dragOverlayInfo.centerY > 0.88 && styles.trashZoneActive,
            ]}
            pointerEvents="none"
          >
            <Trash2
              size={20}
              color={
                dragOverlayInfo.centerY > 0.88
                  ? "#FF5F15"
                  : theme.textDim
              }
            />
            <UiText
              style={[
                styles.trashLabel,
                dragOverlayInfo.centerY > 0.88 && styles.trashLabelActive,
              ]}
            >
              Drop to delete
            </UiText>
          </View>
        )}
      </View>

      {step === "edit" && captionDraft ? (
        <CaptionEditBar
          text={captionDraft.text}
          onChangeText={(text) => setCaptionDraft((d) => changeCaptionDraft(d, text))}
          onDone={handleCaptionEditDone}
          keyboardHeight={keyboardH}
          bottomInset={insets.bottom}
        />
      ) : null}

      <CaptionStyleSheet
        visible={styleSheetOpen}
        style={storedCaptionStyle}
        supportsFont={supportsCaptionFont}
        embeddedFonts={supportedFontNames}
        supportsOutline={supportsTextOutline}
        onChange={handleCaptionLook}
        onReset={handleCaptionLookReset}
        onHeight={setStyleSheetH}
        onClose={() => setStyleSheetOpen(false)}
      />

      <CaptionsExplainer
        visible={captions.explainerVisible}
        onContinue={captions.onContinue}
        onNotNow={captions.onNotNow}
      />

      {/* ── Text overlay editor modal ─────────────────────────────── */}
      {mergeUi.kind === "merging" && (
        <View style={styles.renderOverlay} accessibilityLabel="Preparing your video">
          <ActivityIndicator color={theme.accent} />
          <UiText style={styles.renderTitle}>{MERGE_PREPARING_TEXT}</UiText>
          <View style={styles.renderTrack}>
            <View style={[styles.renderFill, { width: `${Math.round(Math.min(1, mergeUi.progress) * 100)}%` }]} />
          </View>
        </View>
      )}
      {mergeUi.kind === "failed" && (
        <View style={styles.renderOverlay} accessibilityLabel="Could not prepare your video">
          <UiText style={styles.renderTitle}>{MERGE_FAILED_TEXT}</UiText>
          <UiText style={styles.renderCancel}>{mergeUi.message}</UiText>
          <Pressable onPress={handleMergeRetry} style={styles.postBtn} accessibilityRole="button" accessibilityLabel="Retry">
            <UiText style={styles.postBtnText}>Retry</UiText>
          </Pressable>
          <Pressable onPress={handleMergeSkip} hitSlop={10} accessibilityRole="button" accessibilityLabel="Continue without AI edits">
            <UiText style={styles.renderCancel}>Continue without AI edits</UiText>
          </Pressable>
          <Pressable onPress={leaveEditor} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back">
            <UiText style={styles.renderCancel}>Go back</UiText>
          </Pressable>
        </View>
      )}
      {finishingCaptions && (
        <View style={styles.renderOverlay}>
          <ActivityIndicator color={theme.accent} />
          <UiText style={styles.renderTitle}>Finishing captions…</UiText>
        </View>
      )}
      {renderProgress !== null && (
        <View style={styles.renderOverlay}>
          <ActivityIndicator color={theme.accent} />
          <UiText style={styles.renderTitle}>Finishing video…</UiText>
          <View style={styles.renderTrack}>
            <View style={[styles.renderFill, { width: `${Math.round(Math.min(1, renderProgress) * 100)}%` }]} />
          </View>
          <Pressable onPress={safeCancelRender} hitSlop={10}>
            <UiText style={styles.renderCancel}>Cancel</UiText>
          </Pressable>
        </View>
      )}
      <CutsSheet
        visible={cutsOpen && aiEditsEnabled}
        summary={cutsSummaryText}
        rows={cutRows}
        sensitivity={autoEditSession ? reviewSens : undefined}
        onSensitivity={handleReviewSensitivity}
        canUndo={canUndoDecisions(historyRef.current)}
        canRedo={canRedoDecisions(historyRef.current)}
        onToggle={handleToggleCut}
        onUndo={handleUndoDecisions}
        onRedo={handleRedoDecisions}
        onReset={handleResetAi}
        onRestoreAll={editModel ? handleOriginalVideo : handleUseOriginal}
        onShareDebug={isOwnerAccount ? handleShareAiDebug : undefined}
        onClearCache={isOwnerAccount ? handleClearAnalysisCache : undefined}
        onClose={handleCloseCuts}
      />
      <CaptionsSheet
        visible={captionsPanelOpen}
        captionsOn={captions.captionsOn}
        onToggle={captions.setCaptionsOn}
        lines={captions.lines}
        onEditLine={captions.editLine}
        onDeleteLine={captions.deleteLine}
        onStyle={() => {
          // One sheet at a time (iOS cannot stack two modals).
          setCaptionsPanelOpen(false);
          setStyleSheetOpen(true);
        }}
        onResetStyle={handleCaptionLookReset}
        onClose={() => setCaptionsPanelOpen(false)}
        onHeight={setCaptionsSheetH}
      />
      <MarkerSheet
        marker={markerSheet}
        onRestore={(m) => {
          userEdit((s) => undoThisCut(s, m));
          setMarkerSheet(null);
        }}
        onReapply={(m) => {
          userEdit((s) => reapplyMarker(s, m));
          setMarkerSheet(null);
        }}
        onCutSound={isOwnerAccount ? handleCutSound : undefined}
        onClose={() => setMarkerSheet(null)}
      />
      <TextOverlayEditor
        visible={textEditorVisible}
        initialText={
          editingOverlay
            ? editingOverlay.text
            : ""
        }
        initialAppearance={editorStateOf(editingOverlay)}
        onDone={handleTextEditorDone}
        onCancel={handleTextEditorCancel}
        onRemove={handleTextEditorRemove}
      />
    </GestureHandlerRootView>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F3EE" },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 18,
    padding: 32,
    backgroundColor: theme.bg,
  },
  emptyText: {
    color: theme.textMuted,
    fontSize: 15,
    fontWeight: "600" as const,
  },
  emptyBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.accent,
  },
  emptyBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" as const },

  // ── Top bar ──
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingBottom: 6,
    backgroundColor: "#F5F3EE",
  },
  topBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(10,10,10,0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  topTitle: {
    flex: 1,
    color: theme.textMuted,
    fontSize: 13,
    fontWeight: "600" as const,
    letterSpacing: 0.4,
    textAlign: "center",
  },
  topBtnRow: {
    flexDirection: "row",
    gap: 8,
  },
  topSpacer: { width: 38, height: 38 },
  previewBtn: { width: "auto", paddingHorizontal: 12 },
  previewBtnText: { color: theme.text, fontSize: 13, fontWeight: "700" as const },
  topBtnOff: {
    opacity: 0.25,
  },

  // ── Three steps: full-screen editor and Post screen ──
  previewAreaFull: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000",
  },
  previewFrameFull: { backgroundColor: "#000" },
  eRound: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  eTopBar: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    zIndex: 20,
  },
  eTopRight: { flexDirection: "row", gap: 8 },
  eTools: { position: "absolute", right: 10, alignItems: "center", gap: 14, zIndex: 20 },
  eTool: { alignItems: "center", gap: 3 },
  eToolLabel: { color: "#fff", fontSize: 11, fontWeight: "700" as const, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 3 },
  eSelectionBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    backgroundColor: "rgba(0,0,0,0.72)",
    borderRadius: 14,
    paddingHorizontal: 6,
    zIndex: 30,
  },
  eBarBtn: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center" },
  eBarLabel: { color: "rgba(255,255,255,0.9)", fontSize: 14, fontWeight: "700" as const },
  eNext: {
    position: "absolute",
    right: 16,
    minHeight: 48,
    paddingHorizontal: 30,
    borderRadius: 24,
    backgroundColor: theme.accent,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 30,
  },
  eNextText: { color: "#fff", fontSize: 16, fontWeight: "900" as const },
  cutActionRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  cutActionRowHidden: { opacity: 0 },
  deletePartBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, backgroundColor: "#FF5F15" },
  undoCutBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, backgroundColor: theme.text },
  cutActionText: { color: "#fff", fontSize: 15, fontWeight: "900" as const },
  cutActionClose: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  cutActionCloseText: { color: theme.textMuted, fontSize: 18, fontWeight: "700" as const },
  postScroll: { flex: 1 },
  postScrollContent: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  thumbWrap: { alignItems: "center", paddingVertical: 8 },
  thumb: { width: 120, height: 213, borderRadius: 10, backgroundColor: "#000", overflow: "hidden" },
  thumbEmpty: { alignItems: "center", justifyContent: "center" },

  // ── Preview area ──
  previewArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  previewFrame: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#F5F3EE",
  },

  // ── Play overlay ──
  playOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  waitOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  waitText: { color: "#fff", fontSize: 14, fontWeight: "700" as const },
  waitRoughBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.5)",
  },
  waitRoughText: { color: "#fff", fontSize: 12, fontWeight: "700" as const },
  playCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(10,10,10,0.12)",
  },

  // ── Video error overlay ──
  videoErrorOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.85)",
    padding: 24,
  },
  videoErrorText: {
    color: theme.danger,
    fontSize: 13,
    fontWeight: "600" as const,
    textAlign: "center",
    lineHeight: 19,
    marginBottom: 20,
  },
  videoErrorBackBtn: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: "rgba(10,10,10,0.1)",
    borderWidth: 1,
    borderColor: "rgba(10,10,10,0.15)",
  },
  videoErrorBackBtnText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 14,
    fontWeight: "700" as const,
  },

  // ── Toolbar ──
  // Six tools (Trim, Split, Text, Captions, Cuts, Delete) share the width equally: 60 pt each at 375 pt, never off-screen.
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(10,10,10,0.07)",
  },
  toolBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 2,
    paddingVertical: 6,
    borderRadius: 999,
    minWidth: 0,
    minHeight: 44,
  },
  toolBtnActive: {
    backgroundColor: "rgba(255,95,21,0.1)",
  },
  toolBtnOff: {
    opacity: 0.3,
  },
  toolLabel: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: "700" as const,
    letterSpacing: 0.1,
  },
  toolLabelOff: {
    color: theme.textDim,
  },

  // ── Bottom section ──
  bottomSection: {
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(10,10,10,0.05)",
    backgroundColor: "#F5F3EE",
  },
  aiProgressWrap: { marginHorizontal: 20, marginTop: 6, marginBottom: 2, gap: 5 },
  aiProgressTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  aiProgressPct: { color: theme.text, fontSize: 12, fontWeight: "700" as const, fontVariant: ["tabular-nums"] },
  aiProgressTrack: { height: 4, borderRadius: 2, backgroundColor: theme.border, overflow: "hidden" },
  aiProgressFill: { height: 4, borderRadius: 2, backgroundColor: theme.accent },
  autoEditRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 6,
  },
  aheadChip: {
    position: "absolute",
    left: 16,
    zIndex: 5,
    backgroundColor: theme.text,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  aheadChipText: { color: "#fff", fontSize: 11, fontWeight: "700" as const },
  speechNote: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: theme.text,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  speechNoteText: { color: "#fff", fontSize: 11, fontWeight: "600" as const },
  speechNoteLink: { color: "#fff", fontSize: 11, fontWeight: "800" as const, textDecorationLine: "underline" },
  renderOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    backgroundColor: "rgba(245,243,238,0.96)",
    paddingHorizontal: 40,
  },
  renderTitle: { color: theme.text, fontSize: 16, fontWeight: "800" as const },
  renderTrack: { width: "100%", height: 4, backgroundColor: theme.border },
  renderFill: { height: 4, backgroundColor: theme.accent },
  renderCancel: { color: theme.textMuted, fontSize: 14, fontWeight: "700" as const },
  autoBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "rgba(10,10,10,0.07)",
  },
  autoBarBtn: { justifyContent: "center" },
  postFailedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    backgroundColor: theme.accent,
  },
  postFailedText: { flex: 1, color: "#fff", fontSize: 13, fontWeight: "700" as const },
  postFailedBtn: { minHeight: 44, minWidth: 60, alignItems: "center", justifyContent: "center" },
  postFailedBtnText: { color: "#fff", fontSize: 14, fontWeight: "900" as const, textDecorationLine: "underline" },
  autoBarText: {
    flex: 1,
    color: theme.text,
    fontSize: 13,
    fontWeight: "600" as const,
  },
  autoBarAction: {
    color: theme.accent,
    fontSize: 13,
    fontWeight: "800" as const,
  },
  autoEditText: {
    color: theme.textMuted,
    fontSize: 12,
    fontWeight: "600" as const,
  },
  bannerError: {
    backgroundColor: "rgba(255,95,21,0.12)",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,95,21,0.25)",
  },
  matureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: theme.card,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 8,
  },
  matureLabelWrap: { flex: 1, paddingRight: 12 },
  matureLabel: {
    color: theme.text,
    fontSize: 14,
    fontWeight: "600" as const,
  },
  matureHint: {
    color: theme.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  bannerErrorText: {
    color: theme.danger,
    fontSize: 13,
    fontWeight: "600" as const,
    textAlign: "center",
  },
  bannerSuccess: {
    backgroundColor: "rgba(48,209,88,0.12)",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(48,209,88,0.25)",
  },
  bannerSuccessText: {
    color: theme.success,
    fontSize: 13,
    fontWeight: "600" as const,
    textAlign: "center",
  },

  // ── Upload progress ──
  uploadProgressWrap: {
    gap: 8,
  },
  uploadProgressTrack: {
    height: 6,
    borderRadius: 12,
    backgroundColor: "rgba(10,10,10,0.08)",
    overflow: "hidden",
  },
  uploadProgressFill: {
    height: "100%" as unknown as number,
    borderRadius: 12,
    backgroundColor: theme.accent,
  },
  uploadProgressText: {
    color: theme.textMuted,
    fontSize: 12,
    fontWeight: "700" as const,
    textAlign: "center",
  },

  saveRollRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 8,
  },
  saveRollText: { color: theme.text, fontSize: 13, fontWeight: "600" as const },
  postBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: theme.accent,
    shadowColor: theme.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 4,
  },
  postBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "900" as const,
    letterSpacing: 0.3,
  },
  trialNote: {
    color: theme.textMuted,
    fontSize: 12,
    lineHeight: 16,
    textAlign: "center",
    marginBottom: 8,
  },
  postFooter: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, backgroundColor: theme.bg },
  actionRow: {
    flexDirection: "row",
    gap: 10,
  },
  draftBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: "rgba(10,10,10,0.07)",
    borderWidth: 1,
    borderColor: "rgba(10,10,10,0.1)",
  },
  draftBtnText: {
    color: theme.text,
    fontSize: 15,
    fontWeight: "700" as const,
    letterSpacing: 0.2,
  },

  // ── Text editing toolbar ──
  textToolbarWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(10,10,10,0.07)",
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 10,
  },
  textActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  textActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "rgba(10,10,10,0.07)",
    justifyContent: "center",
  },
  textActionBtnDanger: {
    backgroundColor: "rgba(255,95,21,0.08)",
  },
  textActionLabel: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: "700" as const,
    letterSpacing: 0.2,
  },
  textActionLabelDanger: {
    color: "#FF5F15",
  },

  // ── Drag-to-trash zone ──
  trashZone: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 80,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.5)",
    borderTopWidth: 1,
    borderTopColor: "rgba(10,10,10,0.08)",
    zIndex: 300,
  },
  trashZoneActive: {
    backgroundColor: "rgba(255,95,21,0.15)",
    borderTopColor: "rgba(255,95,21,0.35)",
  },
  trashLabel: {
    color: theme.textMuted,
    fontSize: 13,
    fontWeight: "700" as const,
  },
  trashLabelActive: {
    color: "#FF5F15",
  },
});
