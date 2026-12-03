import React, {
  useRef,
  useMemo,
  useCallback,
  useEffect,
  useState,
} from "react";
import { tapMsInClip } from "@/lib/tapToSeek";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { clampZoom } from "@/lib/timelineZoom";
import {
  View,
  ScrollView,
  PanResponder,
  StyleSheet,
  Pressable,
  Image,
  Animated,
} from "react-native";
import UiText from "@/components/UiText";
import { getThumbnailAsync, type VideoThumbnailsResult } from "expo-video-thumbnails";
import * as Haptics from "expo-haptics";
import type { DraftClip } from "@/providers/PostsProvider";
import { theme } from "@/constants/theme";
import type { MarkerKind, TimelineMarker } from "@/lib/autoEdit/markers";
import type { SeamEdgeInfo, SeamHandleSpec } from "@/lib/autoEdit/seams";
import { crossedBoundary, type EdgeDrag } from "@/lib/autoEdit/reshape";
import { SeamDragOverlay, SeamHandle, type SeamDragView } from "@/components/SeamHandles";

// ── Constants ────────────────────────────────────────────────────────────────
const PX_PER_SEC = 44;
// Pinch to zoom: the pixels per second of the timeline on screen (one timeline is mounted at a time). Clip lengths in
// ms never depend on it (effectiveDurationMs uses PX_PER_SEC).
let pxPerSec = PX_PER_SEC;
const TIMELINE_H = 64;
const CLIP_H = 48;
const CLIP_TOP = (TIMELINE_H - CLIP_H) / 2;
const PLAYHEAD_ZONE = 44;
const CLIP_GAP = 0;
const MIN_CLIP_PX = 20;
// The strip's padding at each end: HALF the timeline's width (set on layout), so the fixed centre playhead can sit
// over the very first and the very last frame (CapCut / TikTok: you drag the timeline under the playhead).
let EDGE_PAD = 20;
const TRIM_HANDLE_W = 32;
const MIN_TRIM_MS = 200;
const LONG_PRESS_MS = 400;
/** A marker's touch target (points), at least the 44 pt minimum. */
export const MARKER_TOUCH = 44;

// ── Types ────────────────────────────────────────────────────────────────────
interface ClipLayout {
  clip: DraftClip;
  index: number;
  leftPx: number;
  widthPx: number;
  /** Effective duration after trim (trimEnd - trimStart) */
  durationMs: number;
  /** Original full source duration (ignoring trim) */
  sourceDurationMs: number;
  /** Effective start in content-px (the trimStart offset from clip left) — used only for dim */
  trimLeftOffsetPx: number;
  /** Effective end trim from right edge in content-px */
  trimRightOffsetPx: number;
}

interface DragState {
  clipId: string;
  fromIndex: number;
  originalLeftPx: number;
  clipWidthPx: number;
  offsetX: number;
}

interface TimelineEditorProps {
  clips: DraftClip[];
  totalDurationMs: number;
  positionMs: number;
  activeClipIndex: number;
  selectedClipId: string | null;
  onSeek: (positionMs: number) => void;
  /** A clip was tapped; atMs = the exact moment under the finger (the cursor goes there and stops). */
  onSelectClip: (clipId: string, atMs?: number) => void;
  onClipUpdate: (clipId: string, updates: Partial<DraftClip>) => void;
  /** Called when the user releases a trim handle — the parent should start isolated playback */
  onTrimRelease?: () => void;
  /** While a handle is dragged: the frame of `sourceUri` at `sourceMs` is shown in the preview; null ends it. */
  onScrub?: (sourceMs: number | null, sourceUri?: string) => void;
  /** The creator started dragging the timeline under the playhead (playback should stop). */
  onScrubStart?: () => void;
  /** Playing: the strip glides between position updates (they come ~5 times a second). */
  playing?: boolean;
  /** Called when the user taps empty space to deselect and preview the full timeline */
  onDeselectAndPreview?: () => void;
  /** Called when the user reorders a clip via long-press drag */
  onReorderClips?: (fromIndex: number, toIndex: number) => void;
  /** AI edit markers on the output timeline (see lib/autoEdit/markers.ts). */
  markers?: TimelineMarker[];
  onMarkerPress?: (marker: TimelineMarker) => void;
  /** Output-timeline ranges drawn as a subtle band (protected laughs). */
  bands?: Array<{ startMs: number; endMs: number }>;
  /**
   * Drag handles on every seam (start, end and between clips) when the timeline is the automatic edit's. A drag
   * ends in onSeamDragEnd, which routes it through the decision model; the old per-clip trim handles are hidden.
   */
  seams?: {
    handles: SeamHandleSpec[];
    sourceUri: string;
    /** What a drag to `newSourceMs` would do (clamped position, footage that comes back or goes). */
    describe: (edge: SeamEdgeInfo, newSourceMs: number) => EdgeDrag;
    /** The places the automatic edit cut at: a light haptic when the edge passes one. */
    boundaries: number[];
    onDragEnd: (edge: SeamEdgeInfo, newSourceMs: number) => void;
  };
}

/** One look per marker kind. "zoom" is reserved for future zoom decisions. */
export const MARKER_LOOK: Record<MarkerKind, { glyph: object; bottom: boolean }> = {
  cut: { glyph: { backgroundColor: theme.accent, transform: [{ rotate: "45deg" }] }, bottom: false },
  restored: {
    glyph: { borderWidth: 1.5, borderColor: theme.textMuted, transform: [{ rotate: "45deg" }], opacity: 0.8 },
    bottom: true,
  },
  zoom: { glyph: { backgroundColor: theme.trending, borderRadius: 6 }, bottom: false },
  proposal: { glyph: { backgroundColor: theme.trending, borderWidth: 1, borderColor: theme.text, borderRadius: 6 }, bottom: false },
  filler2: { glyph: { borderWidth: 1.5, borderColor: theme.success, borderRadius: 6 }, bottom: true },
  laugh: { glyph: { backgroundColor: "#F28C28", borderRadius: 6 }, bottom: true },
  um: { glyph: { borderWidth: 1.5, borderColor: "#4C6EF5", transform: [{ rotate: "45deg" }] }, bottom: true },
};

// ── Helpers ──────────────────────────────────────────────────────────────────
function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function msToPx(ms: number) {
  return (ms / 1000) * pxPerSec;
}

function pxToMs(px: number) {
  return (px / pxPerSec) * 1000;
}

function msToLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 10) return `0:0${s}`;
  if (s < 60) return `0:${s}`;
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

/** Effective (post-trim) duration in ms — this is what the timeline bar shows */
export function effectiveDurationMs(c: DraftClip): number {
  const dur = Math.max(0, c.durationMs ?? 0);
  const start = c.trimStartMs ?? 0;
  const end = c.trimEndMs ?? dur;
  return Math.max(end - start, (MIN_CLIP_PX / PX_PER_SEC) * 1000);
}

function buildClipLayouts(clips: DraftClip[]): ClipLayout[] {
  const layouts: ClipLayout[] = [];
  let timelineMs = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i]!;
    const sourceDur = Math.max(0, c.durationMs ?? 0);
    const eff = effectiveDurationMs(c);
    const wPx = Math.max(MIN_CLIP_PX, msToPx(eff));
    const trimStartMs = c.trimStartMs ?? 0;
    const trimEndMs = c.trimEndMs ?? sourceDur;
    const trimLeftOffsetPx = msToPx(trimStartMs);
    const trimRightOffsetPx = msToPx(sourceDur - trimEndMs);
    layouts.push({
      clip: c,
      index: i,
      leftPx: EDGE_PAD + msToPx(timelineMs),
      widthPx: wPx,
      durationMs: eff,
      sourceDurationMs: sourceDur,
      trimLeftOffsetPx,
      trimRightOffsetPx,
    });
    timelineMs += eff;
  }
  return layouts;
}

/**
 * Compute the target insertion index for a dragged clip.
 *
 * `dragCenterX` is the screen-space center of the dragged clip in content
 * coordinates (original position + drag offset + half width).
 */
function computeDropTarget(
  layouts: ClipLayout[],
  fromIndex: number,
  originalLeftPx: number,
  clipWidthPx: number,
  offsetX: number,
): number {
  if (layouts.length <= 1) return 0;

  const dragCenterX = originalLeftPx + offsetX + clipWidthPx / 2;

  // Walk through all clip midpoints to find the insertion point
  let bestIdx = fromIndex;
  let bestDist = Infinity;

  for (let i = 0; i <= layouts.length; i++) {
    // Compute the "gap center" at position i
    let gapX: number;
    if (i === 0) {
      gapX = layouts[0]!.leftPx - 4;
    } else if (i === layouts.length) {
      const last = layouts[layouts.length - 1]!;
      gapX = last.leftPx + last.widthPx + 4;
    } else {
      const prev = layouts[i - 1]!;
      const next = layouts[i]!;
      gapX = (prev.leftPx + prev.widthPx + next.leftPx) / 2;
    }

    const dist = Math.abs(dragCenterX - gapX);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  // Adjust: if inserting after the original position, the target index shifts
  if (bestIdx > fromIndex) {
    return bestIdx - 1;
  }
  return bestIdx;
}

/** Trigger haptic if not on web */
function triggerHaptic(style: Haptics.ImpactFeedbackStyle) {
  Haptics.impactAsync(style).catch(() => {});
}

// ── Thumbnail hook ───────────────────────────────────────────────────────────
function useThumbnails(clips: DraftClip[]) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const newThumbs: Record<string, string> = {};
    async function load() {
      for (const clip of clips) {
        if (clip.type !== "video") continue;
        if (thumbs[clip.id]) {
          newThumbs[clip.id] = thumbs[clip.id]!;
          continue;
        }
        try {
              const result: VideoThumbnailsResult = await getThumbnailAsync(clip.uri, {
            time: Math.round((clip.durationMs ?? 1000) / 2),
          });
          newThumbs[clip.id] = result.uri;
        } catch {
          console.warn(`[timeline-thumb] FAILED clip ${clip.id.slice(-8)}`);
        }
      }
      if (!cancelled) {
        setThumbs((prev) => ({ ...prev, ...newThumbs }));
      }
    }

    load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips.map((c) => c.id).join(",")]);

  return thumbs;
}

// ── Component ────────────────────────────────────────────────────────────────
export default function TimelineEditor({
  clips,
  totalDurationMs,
  positionMs,
  activeClipIndex,
  selectedClipId,
  onSeek,
  onSelectClip,
  onClipUpdate,
  onTrimRelease,
  onScrub,
  onScrubStart,
  playing = false,
  onDeselectAndPreview,
  onReorderClips,
  markers,
  onMarkerPress,
  bands,
  seams,
}: TimelineEditorProps) {
  // ── Pinch to zoom (CapCut style): two fingers spread = longer clips, easier to hit a short one ──
  const [zoom, setZoom] = useState(1);
  // while two fingers pinch, the strip does not scroll (the scroll view would take the gesture)
  const [pinching, setPinching] = useState(false);
  pxPerSec = PX_PER_SEC * zoom;
  // Declared BEFORE the gesture: Reanimated captures the gesture callbacks' variables when the gesture is built, and
  // zoomRef declared after it was captured as undefined ("Cannot read property 'current' of undefined" on pinch).
  const zoomRef = useRef(1);
  const pinchStartZoom = useRef(1);
  const lastPinchAtRef = useRef(0);
  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .runOnJS(true)
        .onTouchesDown((e) => {
          if (e.numberOfTouches >= 2) setPinching(true);
        })
        .onStart(() => {
          setPinching(true);
          pinchStartZoom.current = zoomRef.current;
          lastPinchAtRef.current = Date.now();
        })
        .onUpdate((e) => {
          lastPinchAtRef.current = Date.now();
          const z = clampZoom(pinchStartZoom.current * e.scale);
          if (Math.abs(z - zoomRef.current) > 0.02) {
            zoomRef.current = z;
            setZoom(z);
          }
        })
        .onFinalize(() => {
          lastPinchAtRef.current = Date.now();
          setPinching(false);
        }),
    [],
  );
  const scrollRef = useRef<ScrollView>(null);
  const containerW = useRef(1);
  const [stripW, setStripW] = useState(0);

  // scrollX as state so overlays re-render
  const [scrollX, setScrollX] = useState(0);
  const scrollXRef = useRef(0);
  useEffect(() => { scrollXRef.current = scrollX; }, [scrollX]);

  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  const [isTrimming, setIsTrimming] = useState<"left" | "right" | null>(null);

  // Visual drag offset for left trim handle — follows the finger during drag,
  // resets to 0 on release so the handle snaps back to the clip edge.
  const [leftTrimDragPx, setLeftTrimDragPx] = useState(0);

  // ── Drag-to-reorder state ────────────────────────────────────────────────
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  useEffect(() => { dragStateRef.current = dragState; }, [dragState]);
  const dragActiveRef = useRef(false);
  useEffect(() => { dragActiveRef.current = dragState !== null; }, [dragState]);
  const dragOriginRef = useRef<"playhead" | "pressable" | null>(null);
  const dragGrantSnapshotRef = useRef<{ offsetX: number; pageX: number } | null>(null);

  const thumbnails = useThumbnails(clips);

  // ── Seam drag (recover or give up footage at a cut) ─────────────────────────
  const [seamDrag, setSeamDrag] = useState<{ edge: SeamEdgeInfo; drag: EdgeDrag } | null>(null);
  const seamLastMsRef = useRef(0);
  const seamsRef = useRef(seams);
  seamsRef.current = seams;
  const handleSeamStart = useCallback((edge: SeamEdgeInfo) => {
    seamLastMsRef.current = edge.atMs;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
  }, []);
  const handleSeamMove = useCallback((edge: SeamEdgeInfo, newMs: number) => {
    const cfg = seamsRef.current;
    if (!cfg) return;
    const drag = cfg.describe(edge, newMs);
    if (crossedBoundary(cfg.boundaries, seamLastMsRef.current, drag.clampedMs)) triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    seamLastMsRef.current = drag.clampedMs;
    setSeamDrag({ edge, drag });
    scrub(drag.clampedMs, cfg.sourceUri);
  }, []);
  // A tap on a seam handle is a tap on the timeline at that spot: the cursor goes there and stops (same as a clip tap).
  const handleSeamTap = useCallback((seamOutputMs: number, offsetPx: number, fallbackClipId: string) => {
    if (Date.now() - lastPinchAtRef.current < 400) return;
    const contentPx = EDGE_PAD + msToPx(seamOutputMs) + offsetPx;
    const l = layoutsRef.current.find((x) => contentPx >= x.leftPx && contentPx <= x.leftPx + x.widthPx);
    if (!l) {
      onSelectClipRef.current(fallbackClipId);
      return;
    }
    onSelectClipRef.current(l.clip.id, tapMsInClip(pxToMs(l.leftPx - EDGE_PAD), l.durationMs, l.widthPx, contentPx - l.leftPx));
  }, []);
  const handleSeamEnd = useCallback((edge: SeamEdgeInfo, newMs: number) => {
    setSeamDrag(null);
    scrub(null);
    seamsRef.current?.onDragEnd(edge, newMs);
  }, []);

  // ── Layouts ──────────────────────────────────────────────────────────────
  // zoom is a dependency: the layout is in pixels
  const layouts = useMemo(() => buildClipLayouts(clips), [clips, zoom, stripW]);
  const contentW = useMemo(
    () => Math.max(EDGE_PAD + msToPx(totalDurationMs) + EDGE_PAD, 400),
    [totalDurationMs, zoom, stripW],
  );

  const selectedLayout = useMemo(
    () => layouts.find((l) => l.clip.id === selectedClipId) ?? null,
    [layouts, selectedClipId],
  );

  // Playhead px in content coordinates — absolute positioning so trim
  // operations (which change totalDurationMs) never shift the playhead
  const playheadPx = useMemo(
    () => EDGE_PAD + clamp(msToPx(positionMs), 0, msToPx(totalDurationMs)),
    [positionMs, totalDurationMs, zoom, stripW],
  );

  // ── Drop target indicator position ───────────────────────────────────────
  const dropTargetIdx = useMemo(() => {
    if (!dragState) return null;
    return computeDropTarget(
      layouts,
      dragState.fromIndex,
      dragState.originalLeftPx,
      dragState.clipWidthPx,
      dragState.offsetX,
    );
  }, [dragState, layouts]);

  // Drop indicator X position in content coordinates
  const dropIndicatorX = useMemo(() => {
    if (dropTargetIdx === null || !dragState) return null;
    const fromIdx = dragState.fromIndex;
    let targetIdx = dropTargetIdx;

    // If target >= fromIdx, the visual position is one slot to the right
    // (because the original clip is "removed" during drag)
    if (targetIdx >= fromIdx) {
      targetIdx = Math.min(targetIdx + 1, layouts.length);
    }

    if (targetIdx === 0) {
      return layouts[0]!.leftPx - 1;
    }
    if (targetIdx >= layouts.length) {
      const last = layouts[layouts.length - 1]!;
      return last.leftPx + last.widthPx + 1;
    }
    return layouts[targetIdx]!.leftPx - 1;
  }, [dropTargetIdx, dragState, layouts]);

  // ── The playhead stays in the CENTRE; the strip follows it (CapCut / TikTok) ─────────────────────────────────
  // Scroll x = msToPx(position): the moment under the centre line is the cursor. While the creator drags the strip,
  // it is not moved from here (the finger leads) and the video follows the finger, paused.
  const userScrollingRef = useRef(false);
  const totalDurationMsRef = useRef(totalDurationMs);
  totalDurationMsRef.current = totalDurationMs;
  const momentumRef = useRef(false);
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrubSeekAtRef = useRef(0);
  const settleUntilRef = useRef(0);
  const glideBaseRef = useRef({ ms: 0, at: 0 });
  useEffect(() => {
    glideBaseRef.current = { ms: positionMs, at: Date.now() };
    if (userScrollingRef.current || isTrimming || dragState || !scrollRef.current || containerW.current < 100) return;
    if (playing) return; // the glide loop below moves it
    // Right after the finger let go, a late position from an earlier seek must not pull the strip back.
    if (Date.now() < settleUntilRef.current) return;
    const x = clamp(msToPx(positionMs), 0, msToPx(totalDurationMs));
    if (Math.abs(x - scrollXRef.current) < 0.5) return;
    scrollRef.current.scrollTo({ x, animated: false });
    scrollXRef.current = x;
  }, [positionMs, totalDurationMs, isTrimming, dragState, contentW, zoom, stripW, playing]);
  // While playing: every frame, the strip is at the last reported position plus the time since (never more than
  // 300 ms ahead of it, so a stall does not run away), so it glides instead of stepping 5 times a second.
  useEffect(() => {
    if (!playing || isTrimming || dragState) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (userScrollingRef.current || !scrollRef.current || containerW.current < 100) return;
      const b = glideBaseRef.current;
      const ms = b.ms + Math.min(300, Date.now() - b.at);
      const x = clamp(msToPx(ms), 0, msToPx(totalDurationMsRef.current));
      if (Math.abs(x - scrollXRef.current) < 0.3) return;
      scrollRef.current.scrollTo({ x, animated: false });
      scrollXRef.current = x;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, isTrimming, dragState]);

  // ── Stable refs ──────────────────────────────────────────────────────────
  const onSeekRef = useRef(onSeek);
  const onSelectClipRef = useRef(onSelectClip);
  const onClipUpdateRef = useRef(onClipUpdate);
  const onTrimReleaseRef = useRef(onTrimRelease);
  const onDeselectAndPreviewRef = useRef(onDeselectAndPreview);
  const onReorderClipsRef = useRef(onReorderClips);
  const selectedLayoutRef = useRef(selectedLayout);
  useEffect(() => { onSeekRef.current = onSeek; }, [onSeek]);
  const onScrubStartRef = useRef(onScrubStart);
  onScrubStartRef.current = onScrubStart;

  // Dragging the strip: playback stops, the video follows the finger (a seek every ~60 ms), the last spot is exact.
  const handleUserScrollBegin = useCallback(() => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    userScrollingRef.current = true;
    momentumRef.current = false;
    onScrubStartRef.current?.();
  }, []);
  const handleUserScroll = useCallback((x: number) => {
    if (!userScrollingRef.current) return;
    const now = Date.now();
    if (now - lastScrubSeekAtRef.current < 60) return;
    lastScrubSeekAtRef.current = now;
    onSeekRef.current(Math.max(0, pxToMs(x)));
  }, []);
  const handleUserScrollEnd = useCallback(() => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    if (!userScrollingRef.current) return;
    momentumRef.current = false;
    settleUntilRef.current = Date.now() + 500;
    onSeekRef.current(Math.max(0, pxToMs(scrollXRef.current)));
    userScrollingRef.current = false;
  }, []);
  const handleMomentumBegin = useCallback(() => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    momentumRef.current = true;
  }, []);
  const handleUserScrollEndDrag = useCallback(() => {
    // no momentum coming: the drag ended where the finger let go
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    endTimerRef.current = setTimeout(() => {
      if (!momentumRef.current) handleUserScrollEnd();
    }, 120);
  }, [handleUserScrollEnd]);
  useEffect(() => { onSelectClipRef.current = onSelectClip; }, [onSelectClip]);
  useEffect(() => { onClipUpdateRef.current = onClipUpdate; }, [onClipUpdate]);
  useEffect(() => { onTrimReleaseRef.current = onTrimRelease; }, [onTrimRelease]);
  const onScrubRef = useRef(onScrub);
  onScrubRef.current = onScrub;
  // ~30 previews a second at most: each one is a seek of the preview player
  const lastScrubAtRef = useRef(0);
  const scrub = (ms: number | null, uri?: string) => {
    if (ms !== null) {
      const now = Date.now();
      if (now - lastScrubAtRef.current < 33) return;
      lastScrubAtRef.current = now;
    }
    try {
      onScrubRef.current?.(ms, uri);
    } catch {
      // the preview is optional
    }
  };
  useEffect(() => { onDeselectAndPreviewRef.current = onDeselectAndPreview; }, [onDeselectAndPreview]);
  useEffect(() => { onReorderClipsRef.current = onReorderClips; }, [onReorderClips]);
  useEffect(() => { selectedLayoutRef.current = selectedLayout; }, [selectedLayout]);

  const totalDurRef = useRef(totalDurationMs);
  useEffect(() => { totalDurRef.current = totalDurationMs; }, [totalDurationMs]);
  const contentWRef = useRef(contentW);
  useEffect(() => { contentWRef.current = contentW; }, [contentW]);
  const layoutsRef = useRef(layouts);
  useEffect(() => { layoutsRef.current = layouts; }, [layouts]);
  const playheadPxRef = useRef(playheadPx);
  useEffect(() => { playheadPxRef.current = playheadPx; }, [playheadPx]);

  // ── Playhead drag with long-press-to-drag detection ──────────────────────
  const dragStartPx = useRef(0);
  const dragInitTotalMs = useRef(0);
  // Tracks whether a touch inside the playhead zone actually moved.
  // When false on release, the touch was a tap and should be forwarded
  // to the underlying clip Pressable / deselection logic instead of
  // being silently consumed.
  const dragMovedRef = useRef(false);

  // Long-press timer for clip drag detection within the playhead zone
  const playheadLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playheadLongPressFired = useRef(false);
  // Track whether the long press activated drag mode so we can handle
  // release correctly (commit reorder vs tap/seek).
  const playheadDragActive = useRef(false);

  const playheadPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length < 2 && !isTrimming && !dragActiveRef.current,
        onMoveShouldSetPanResponder: (_, gs) =>
          !isTrimming && !dragActiveRef.current && Math.abs(gs.dx) > 2,
        onPanResponderGrant: (evt) => {
          const touchPx =
            evt.nativeEvent.locationX +
            playheadPxRef.current -
            PLAYHEAD_ZONE / 2;
          setIsDraggingPlayhead(true);
          dragStartPx.current = clamp(
            touchPx,
            EDGE_PAD,
            contentWRef.current - EDGE_PAD,
          );
          dragInitTotalMs.current = totalDurRef.current;
          dragMovedRef.current = false;
          playheadLongPressFired.current = false;
          playheadDragActive.current = false;

          // Start long-press timer for clip drag detection
          if (playheadLongPressTimer.current) {
            clearTimeout(playheadLongPressTimer.current);
          }
          playheadLongPressTimer.current = setTimeout(() => {
            playheadLongPressFired.current = true;
            // Check if the touch is over a clip — if so, start drag mode
            const touchPx2 = dragStartPx.current;
            for (const l of layoutsRef.current) {
              if (touchPx2 >= l.leftPx && touchPx2 <= l.leftPx + l.widthPx) {
                triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
                playheadDragActive.current = true;
                dragOriginRef.current = "playhead";
                setDragState({
                  clipId: l.clip.id,
                  fromIndex: l.index,
                  originalLeftPx: l.leftPx,
                  clipWidthPx: l.widthPx,
                  offsetX: 0,
                });
                return;
              }
            }
          }, LONG_PRESS_MS);
        },
        onPanResponderMove: (_, gs) => {
          // Mark as a genuine drag once the finger moves beyond the jitter threshold.
          if (Math.abs(gs.dx) > 3) dragMovedRef.current = true;

          // Cancel long-press timer if user started moving significantly
          // before the timer fired (they're trying to scrub, not drag a clip)
          if (
            Math.abs(gs.dx) > 8 &&
            !playheadLongPressFired.current &&
            playheadLongPressTimer.current
          ) {
            clearTimeout(playheadLongPressTimer.current);
            playheadLongPressTimer.current = null;
          }

          if (playheadDragActive.current) {
            // In drag mode — update the drag offset
            setDragState((prev) =>
              prev ? { ...prev, offsetX: gs.dx } : null,
            );
            return;
          }

          const newPx = clamp(
            dragStartPx.current + gs.dx,
            EDGE_PAD,
            contentWRef.current - EDGE_PAD,
          );
          const ms = clamp(
            pxToMs(newPx - EDGE_PAD),
            0,
            dragInitTotalMs.current,
          );
          onSeekRef.current(ms);
        },
        onPanResponderRelease: (_, gs) => {
          setIsDraggingPlayhead(false);

          if (playheadLongPressTimer.current) {
            clearTimeout(playheadLongPressTimer.current);
            playheadLongPressTimer.current = null;
          }

          if (playheadDragActive.current) {
            // Commit the drag reorder — playhead handles own release
            playheadDragActive.current = false;
            dragOriginRef.current = null;
            const ds = dragStateRef.current;
            if (ds) {
              const dropIdx = computeDropTarget(
                layoutsRef.current,
                ds.fromIndex,
                ds.originalLeftPx,
                ds.clipWidthPx,
                ds.offsetX,
              );
              if (dropIdx !== ds.fromIndex) {
                onReorderClipsRef.current?.(ds.fromIndex, dropIdx);
              }
            }
            setDragState(null);
            return;
          }

          // ── Tap fallback ──────────────────────────────────────────────
          if (!dragMovedRef.current && Date.now() - lastPinchAtRef.current > 400) {
            const touchPx = dragStartPx.current;
            let hitClip = false;
            for (const l of layoutsRef.current) {
              if (touchPx >= l.leftPx && touchPx <= l.leftPx + l.widthPx) {
                onSelectClipRef.current(l.clip.id, tapMsInClip(pxToMs(l.leftPx - EDGE_PAD), l.durationMs, l.widthPx, touchPx - l.leftPx));
                hitClip = true;
                break;
              }
            }
            if (!hitClip) {
              const sel = selectedLayoutRef.current;
              const dur = totalDurRef.current;
              const ms = clamp(pxToMs(touchPx - EDGE_PAD), 0, dur);
              if (sel) {
                onDeselectAndPreviewRef.current?.();
              } else {
                onSeekRef.current(ms);
              }
            }
          }

          playheadLongPressFired.current = false;
        },
        onPanResponderTerminate: () => {
          setIsDraggingPlayhead(false);
          if (playheadLongPressTimer.current) {
            clearTimeout(playheadLongPressTimer.current);
            playheadLongPressTimer.current = null;
          }
          // If a clip drag was in progress, switch origin so the
          // drag overlay’s PanResponder can capture the touch on the
          // next move event.  Otherwise the drag is lost.
          const wasDragging = playheadDragActive.current;
          playheadDragActive.current = false;
          playheadLongPressFired.current = false;
          if (wasDragging) dragOriginRef.current = "pressable";
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTrimming],
  );

  // ── Drag overlay PanResponder ────────────────────────────────────────────
  // When a clip Pressable fires onLongPress, dragState is set. This overlay
  // steals the touch via onMoveShouldSetPanResponderCapture (capture phase)
  // and tracks the drag using absolute pageX coordinates so the offset is
  // correct regardless of where the touch was stolen from.
  const dragPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponderCapture: () =>
          dragOriginRef.current === "pressable",
        onPanResponderGrant: (evt) => {
          const ds = dragStateRef.current;
          if (ds) {
            dragGrantSnapshotRef.current = {
              offsetX: ds.offsetX,
              pageX: evt.nativeEvent.pageX,
            };
          }
        },
        onPanResponderMove: (evt) => {
          const snap = dragGrantSnapshotRef.current;
          const ds = dragStateRef.current;
          if (!snap || !ds) return;
          const newOffsetX =
            snap.offsetX + (evt.nativeEvent.pageX - snap.pageX);
          setDragState((prev) =>
            prev ? { ...prev, offsetX: newOffsetX } : null,
          );
        },
        onPanResponderRelease: (evt) => {
          dragOriginRef.current = null;
          const snap = dragGrantSnapshotRef.current;
          const ds = dragStateRef.current;
          if (snap && ds) {
            const finalOffsetX =
              snap.offsetX + (evt.nativeEvent.pageX - snap.pageX);
            const dropIdx = computeDropTarget(
              layoutsRef.current,
              ds.fromIndex,
              ds.originalLeftPx,
              ds.clipWidthPx,
              finalOffsetX,
            );
            if (dropIdx !== ds.fromIndex) {
              onReorderClipsRef.current?.(ds.fromIndex, dropIdx);
            }
          }
          dragGrantSnapshotRef.current = null;
          setDragState(null);
        },
        onPanResponderTerminate: () => {
          dragOriginRef.current = null;
          dragGrantSnapshotRef.current = null;
          setDragState(null);
        },
      }),
    [],
  );

  // ── Tap on content area ──────────────────────────────────────────────────
  // Only handles taps on empty space (between/outside clips).
  // Clip selection is handled by the Pressable.onPress on each clip bar.
  const handleContentTouchEnd = useCallback(
    (ev: { nativeEvent: { locationX: number } }) => {
      if (isDraggingPlayhead || isTrimming || dragState) return;
      const touchPx = ev.nativeEvent.locationX + scrollXRef.current;

      // Check if the tap landed on any clip bar — if so, let the Pressable
      // handle it and don't also seek.
      for (const l of layoutsRef.current) {
        if (touchPx >= l.leftPx && touchPx <= l.leftPx + l.widthPx) {
          return; // Pressable.onPress will handle selection
        }
      }

      // Tap empty area: deselect and switch to full-timeline preview.
      const cw = contentWRef.current;
      const dur = totalDurRef.current;
      if (cw > EDGE_PAD * 2 && dur > 0) {
        const ms = clamp(pxToMs(touchPx - EDGE_PAD), 0, dur);
        if (selectedClipId) {
          onDeselectAndPreviewRef.current?.();
        } else {
          onSeekRef.current(ms);
        }
      }
    },
    [isDraggingPlayhead, isTrimming, dragState, selectedClipId],
  );

  // ── Trim handle drag with auto-scroll ───────────────────────────────────
  const trimDragStartMs = useRef(0);
  const trimAutoScrollRaf = useRef<number | null>(null);

  // Stable refs so trim bounds survive layout recalc / stale PanResponder closures
  const sourceDurRef = useRef(0);
  const sourceLeftPxRef = useRef(0);
  useEffect(() => {
    if (selectedLayout) sourceDurRef.current = selectedLayout.sourceDurationMs;
  }, [selectedLayout]);

  const leftTrimPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const sl = selectedLayoutRef.current;
          if (!sl) return;
          setIsTrimming("left");
          trimDragStartMs.current = sl.clip.trimStartMs ?? 0;
          sourceDurRef.current = sl.sourceDurationMs;
          sourceLeftPxRef.current = sl.leftPx - sl.trimLeftOffsetPx;
          setLeftTrimDragPx(0);
        },
        onPanResponderMove: (_, gs) => {
          const sl = selectedLayoutRef.current;
          if (!sl) return;
          const msDelta = pxToMs(gs.dx);
          const trimEnd = sl.clip.trimEndMs ?? sourceDurRef.current;
          const newStart = clamp(
            trimDragStartMs.current + msDelta,
            0,
            trimEnd - MIN_TRIM_MS,
          );
          onClipUpdateRef.current(sl.clip.id, {
            trimStartMs: newStart,
          });
          if (sl.clip.type === "video") scrub(newStart, sl.clip.uri);
          const dragPx = msToPx(newStart - trimDragStartMs.current);
          setLeftTrimDragPx(dragPx);
          trimAutoScroll(TRIM_HANDLE_W, "left");
        },
        onPanResponderRelease: () => {
          setIsTrimming(null);
          setLeftTrimDragPx(0);
          cancelTrimAutoScroll();
          scrub(null);
          onTrimReleaseRef.current?.();
        },
        onPanResponderTerminate: () => {
          setIsTrimming(null);
          setLeftTrimDragPx(0);
          cancelTrimAutoScroll();
          scrub(null);
          onTrimReleaseRef.current?.();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedLayout?.clip.id],
  );

  const rightTrimPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const sl = selectedLayoutRef.current;
          if (!sl) return;
          setIsTrimming("right");
          trimDragStartMs.current =
            sl.clip.trimEndMs ?? sl.sourceDurationMs;
          sourceDurRef.current = sl.sourceDurationMs;
        },
        onPanResponderMove: (_, gs) => {
          const sl = selectedLayoutRef.current;
          if (!sl) return;
          const msDelta = pxToMs(gs.dx);
          const trimStart = sl.clip.trimStartMs ?? 0;
          const newEnd = clamp(
            trimDragStartMs.current + msDelta,
            trimStart + MIN_TRIM_MS,
            sourceDurRef.current,
          );
          onClipUpdateRef.current(sl.clip.id, {
            trimEndMs: newEnd,
          });
          if (sl.clip.type === "video") scrub(newEnd, sl.clip.uri);
          trimAutoScroll(TRIM_HANDLE_W, "right");
        },
        onPanResponderRelease: () => {
          setIsTrimming(null);
          cancelTrimAutoScroll();
          scrub(null);
          onTrimReleaseRef.current?.();
        },
        onPanResponderTerminate: () => {
          setIsTrimming(null);
          cancelTrimAutoScroll();
          scrub(null);
          onTrimReleaseRef.current?.();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedLayout?.clip.id],
  );

  // ── Auto-scroll helper during trim ──────────────────────────────────────
  const cancelTrimAutoScroll = useCallback(() => {
    if (trimAutoScrollRaf.current !== null) {
      cancelAnimationFrame(trimAutoScrollRaf.current);
      trimAutoScrollRaf.current = null;
    }
  }, []);

  const trimAutoScroll = useCallback(
    (handleW: number, side: "left" | "right") => {
      if (!scrollRef.current || !selectedLayout) return;
      const cw = containerW.current;
      if (cw < 100) return;

      const handleScreenX =
        side === "left"
          ? selectedLayout.leftPx - scrollXRef.current
          : selectedLayout.leftPx + selectedLayout.widthPx - scrollXRef.current;

      const edgeMargin = 44;
      let velocity = 0;
      if (handleScreenX < edgeMargin) {
        velocity = -(edgeMargin - handleScreenX) * 0.3;
      } else if (handleScreenX > cw - edgeMargin) {
        velocity = (handleScreenX - (cw - edgeMargin)) * 0.3;
      }

      if (velocity === 0) {
        cancelTrimAutoScroll();
        return;
      }

      const step = () => {
        const newX = clamp(
          scrollXRef.current + velocity,
          0,
          Math.max(0, contentWRef.current - cw),
        );
        scrollRef.current?.scrollTo({ x: newX, animated: false });
        trimAutoScrollRaf.current = requestAnimationFrame(step);
      };
      if (trimAutoScrollRaf.current === null) {
        trimAutoScrollRaf.current = requestAnimationFrame(step);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedLayout],
  );

  // While a seam handle of the selected part is dragged (an AI edit), its red edge follows the finger: a later start
  // moves the left edge right, a later end moves the right edge right.
  const seamEdgeShiftPx = (side: "left" | "right"): number => {
    if (!seamDrag || !selectedLayout || seamDrag.edge.clipId !== selectedLayout.clip.id || seamDrag.edge.side !== side) return 0;
    return msToPx(seamDrag.drag.clampedMs - seamDrag.edge.atMs);
  };

  // ── Trim handle screen positions ─────────────────────────────────────────
  const trimLeftScreen = useMemo(() => {
    if (!selectedLayout) return -999;
    return selectedLayout.leftPx + leftTrimDragPx + seamEdgeShiftPx("left") - scrollX - TRIM_HANDLE_W / 2;
  }, [selectedLayout, scrollX, leftTrimDragPx, seamDrag]);

  const trimRightScreen = useMemo(() => {
    if (!selectedLayout) return -999;
    return selectedLayout.leftPx + selectedLayout.widthPx + seamEdgeShiftPx("right") - scrollX - TRIM_HANDLE_W / 2;
  }, [selectedLayout, scrollX, seamDrag]);

  // ── Dimmed segment screen positions ──────────────────────────────────────
  const leftDimmedScreen = useMemo(() => {
    if (!selectedLayout) return null;
    const isDraggingLeft = isTrimming === "left";

    if (isDraggingLeft) {
      const handlePx = selectedLayout.leftPx + leftTrimDragPx;
      const w = handlePx - sourceLeftPxRef.current;
      if (w <= 1) return null;
      return {
        left: sourceLeftPxRef.current - scrollX,
        width: w,
      };
    }

    const w = selectedLayout.trimLeftOffsetPx;
    if (w <= 1) return null;
    return {
      left: selectedLayout.leftPx - w - scrollX,
      width: w,
    };
  }, [selectedLayout, scrollX, leftTrimDragPx, isTrimming]);

  const rightDimmedScreen = useMemo(() => {
    if (!selectedLayout) return null;
    const w = selectedLayout.trimRightOffsetPx;
    if (w <= 1) return null;
    return {
      left: selectedLayout.leftPx + selectedLayout.widthPx - scrollX,
      width: w,
    };
  }, [selectedLayout, scrollX]);

  // ── Render ────────────────────────────────────────────────────────────────
  // the playhead is fixed in the centre (the strip moves under it)
  const playheadScreen = stripW > 0 ? stripW / 2 : playheadPx - scrollX;

  // Drag visuals: dragged clip overlay, ghost, and drop indicator
  const draggedClipScreen = useMemo(() => {
    if (!dragState) return null;
    return {
      left: dragState.originalLeftPx + dragState.offsetX - scrollX,
      width: dragState.clipWidthPx,
    };
  }, [dragState, scrollX]);

  const dragGhostScreen = useMemo(() => {
    if (!dragState) return null;
    return {
      left: dragState.originalLeftPx - scrollX,
      width: dragState.clipWidthPx,
    };
  }, [dragState, scrollX]);

  const dropIndicatorScreen = useMemo(() => {
    if (dropIndicatorX === null) return null;
    return dropIndicatorX - scrollX;
  }, [dropIndicatorX, scrollX]);

  // Find the dragged clip's layout for thumbnail
  const draggedLayout = useMemo(() => {
    if (!dragState) return null;
    return layouts.find((l) => l.clip.id === dragState.clipId) ?? null;
  }, [dragState, layouts]);

  return (
    // The pinch covers the WHOLE timeline, the cut handles and red edges on top of it included: they sat outside the
    // pinch area before and took every two-finger touch (no zoom at all on an AI edit).
    <GestureDetector gesture={pinch}>
    <View style={styles.container} collapsable={false}>
      {/* ── Drag overlay (captures touch after long-press) ── */}
      {dragState && (
        <View
          style={[styles.dragOverlay, { backgroundColor: "rgba(255,95,21,0.3)", borderWidth: 2, borderColor: "red" }]}
          {...dragPan.panHandlers}
        />
      )}

      {/* ── Drop indicator line ── */}
      {dropIndicatorScreen !== null && dropIndicatorScreen !== undefined && (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicator,
            { left: dropIndicatorScreen },
          ]}
        />
      )}

      {/* ── Dragged clip overlay (follows finger) ── */}
      {draggedClipScreen && draggedLayout && (
        <View
          pointerEvents="none"
          style={[
            styles.dragClipOverlay,
            {
              left: draggedClipScreen.left,
              width: draggedClipScreen.width,
            },
          ]}
        >
          {thumbnails[draggedLayout.clip.id] ? (
            <Image
              source={{ uri: thumbnails[draggedLayout.clip.id] }}
              style={styles.clipThumb}
              resizeMode="cover"
            />
          ) : (
            <View style={styles.clipPlaceholder} />
          )}
          <View pointerEvents="none" style={styles.clipLabelWrap}>
            <UiText style={styles.clipLabel} numberOfLines={1}>
              {msToLabel(draggedLayout.durationMs)}
            </UiText>
          </View>
        </View>
      )}

      {/* ── ScrollView with clip bars ── */}
      <View style={styles.scrollWrap} collapsable={false}>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          bounces={false}
          scrollEventThrottle={16}
          decelerationRate="fast"
          onScroll={(e) => {
            setScrollX(e.nativeEvent.contentOffset.x);
            handleUserScroll(e.nativeEvent.contentOffset.x);
          }}
          onLayout={(e) => {
            containerW.current = e.nativeEvent.layout.width;
            EDGE_PAD = Math.max(20, Math.round(e.nativeEvent.layout.width / 2));
            setStripW(e.nativeEvent.layout.width);
          }}
          onScrollBeginDrag={handleUserScrollBegin}
          onScrollEndDrag={handleUserScrollEndDrag}
          onMomentumScrollBegin={handleMomentumBegin}
          onMomentumScrollEnd={handleUserScrollEnd}
          scrollEnabled={!isDraggingPlayhead && !isTrimming && !dragState && !pinching}
        >
          <View
            style={[styles.content, { width: contentW, height: TIMELINE_H }]}
            onTouchEnd={handleContentTouchEnd}
          >
            {/* Clip bars */}
            {layouts.map((layout) => {
              const isSelected = layout.clip.id === selectedClipId;
              const isActive = layout.index === activeClipIndex && !selectedClipId;
              const thumb = thumbnails[layout.clip.id];
              const isBeingDragged = dragState?.clipId === layout.clip.id;

              return (
                <Pressable
                  key={layout.clip.id}
                  onPress={(e) => {
                    if (dragState || Date.now() - lastPinchAtRef.current < 400) return;
                    onSelectClip(layout.clip.id, tapMsInClip(pxToMs(layout.leftPx - EDGE_PAD), layout.durationMs, layout.widthPx, e.nativeEvent.locationX));
                  }}
                  onLongPress={() => {
                    // only a selected clip can be dragged: an unselected one never moves under a scrolling finger
                    if (layout.clip.id !== selectedClipId) return;
                    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
                    dragOriginRef.current = "pressable";
                    setDragState({
                      clipId: layout.clip.id,
                      fromIndex: layout.index,
                      originalLeftPx: layout.leftPx,
                      clipWidthPx: layout.widthPx,
                      offsetX: 0,
                    });
                  }}
                  delayLongPress={LONG_PRESS_MS}
                  style={[
                    styles.clipBar,
                    {
                      left: layout.leftPx,
                      width: layout.widthPx,
                    },
                    isSelected && !isBeingDragged && styles.clipBarSelected,
                    isBeingDragged && styles.clipBarGhost,
                  ]}
                >
                  {/* Thumbnail */}
                  {thumb ? (
                    <Image
                      source={{ uri: thumb }}
                      style={styles.clipThumb}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.clipPlaceholder} />
                  )}

                  {/* Duration label */}
                  <View pointerEvents="none" style={styles.clipLabelWrap}>
                    <UiText style={styles.clipLabel} numberOfLines={1}>
                      {msToLabel(layout.durationMs)}
                    </UiText>
                  </View>

                  {/* Active indicator dot */}
                  {isActive && !isBeingDragged && (
                    <View pointerEvents="none" style={styles.activeDot} />
                  )}
                </Pressable>
              );
            })}

            {/* Protected laughs: a subtle orange band over the clips */}
            {bands?.map((b, i) => (
              <View
                key={`band${i}`}
                pointerEvents="none"
                style={[
                  styles.protectBand,
                  { left: EDGE_PAD + msToPx(b.startMs), width: Math.max(2, msToPx(b.endMs - b.startMs)) },
                ]}
              />
            ))}

            {/* Faint playhead guide line inside content */}
            <View
              pointerEvents="none"
              style={[
                styles.playheadLineInner,
                { left: playheadPx - 0.5 },
              ]}
            />
          </View>
        </ScrollView>
      </View>

      {/* ── Dimmed trim segments (outside ScrollView, behind handles) ── */}
      {selectedLayout && selectedLayout.clip.type === "video" && !dragState && !seams && (
        <>
          {leftDimmedScreen && (
            <View
              pointerEvents="none"
              style={[
                styles.trimDimmedSegment,
                { left: leftDimmedScreen.left, width: leftDimmedScreen.width },
              ]}
            />
          )}
          {rightDimmedScreen && (
            <View
              pointerEvents="none"
              style={[
                styles.trimDimmedSegment,
                { left: rightDimmedScreen.left, width: rightDimmedScreen.width },
              ]}
            />
          )}
        </>
      )}

      {/* ── Trim handles overlay (outside ScrollView) ── */}
      {/* With seams (an AI edit) the seam handles on top do the dragging; the red frame and handles still show which
          part is selected, and a touch on either red handle grabs that part's edge (preferClipId). */}
      {selectedLayout && selectedLayout.clip.type === "video" && !dragState && (
        <>
          {/* Red frame along the kept part, joining the two handles: what stays is obvious at a glance */}
          <View
            pointerEvents="none"
            style={[
              styles.trimFrame,
              {
                left: trimLeftScreen + TRIM_HANDLE_W / 2,
                width: Math.max(0, trimRightScreen - trimLeftScreen),
              },
              isTrimming !== null && styles.trimFrameActive,
            ]}
          />
          {/* Left trim handle */}
          <View
            style={[
              styles.trimHandleZone,
              { left: trimLeftScreen },
              isTrimming === "left" && styles.trimHandleZoneActive,
            ]}
            pointerEvents={seams ? "none" : "auto"}
            {...leftTrimPan.panHandlers}
          >
            <View style={styles.trimHandleBar}>
              <View style={styles.trimHandleGrip} />
              <View style={styles.trimHandleGrip} />
            </View>
          </View>

          {/* Right trim handle */}
          <View
            style={[
              styles.trimHandleZone,
              { left: trimRightScreen },
              isTrimming === "right" && styles.trimHandleZoneActive,
            ]}
            pointerEvents={seams ? "none" : "auto"}
            {...rightTrimPan.panHandlers}
          >
            <View style={styles.trimHandleBar}>
              <View style={styles.trimHandleGrip} />
              <View style={styles.trimHandleGrip} />
            </View>
          </View>
        </>
      )}

      {/* ── Seam drag handles (outside ScrollView; under the playhead and the markers) ── */}
      {/* Only the SELECTED part's two edges can be dragged: with nothing selected the whole strip scrolls freely
          (the edge handles used to cover it and a timeline drag became an edge drag). */}
      {seams && !dragState && selectedClipId &&
        seams.handles.map((h) => {
          if (h.prev?.clipId !== selectedClipId && h.next?.clipId !== selectedClipId) return null;
          const x = EDGE_PAD + msToPx(h.outputMs) - scrollX;
          if (x < -2 * MARKER_TOUCH || x > containerW.current + 2 * MARKER_TOUCH) return null;
          return (
            <SeamHandle
              key={h.id}
              spec={h}
              x={x}
              top={CLIP_TOP}
              height={CLIP_H}
              msPerPx={1000 / pxPerSec}
              active={seamDrag !== null && (seamDrag.edge.clipId === h.prev?.clipId || seamDrag.edge.clipId === h.next?.clipId) && seamDrag.edge.side === (h.prev?.clipId === seamDrag.edge.clipId ? "right" : "left")}
              onDragStart={handleSeamStart}
              onDragMove={handleSeamMove}
              onDragEnd={handleSeamEnd}
              onTap={(clipId, offsetPx) => handleSeamTap(h.outputMs, offsetPx, clipId)}
              preferClipId={selectedClipId}
            />
          );
        })}
      {seams && seamDrag && seamDrag.drag.kind !== "none" && (() => {
        const h = seams.handles.find((hh) => hh.prev?.clipId === seamDrag.edge.clipId && seamDrag.edge.side === "right" || hh.next?.clipId === seamDrag.edge.clipId && seamDrag.edge.side === "left");
        if (!h) return null;
        const view: SeamDragView = {
          uri: seams.sourceUri,
          side: seamDrag.edge.side,
          kind: seamDrag.drag.kind as "reveal" | "cut",
          startMs: seamDrag.drag.range.startMs,
          endMs: seamDrag.drag.range.endMs,
          edgeMs: seamDrag.drag.clampedMs,
          deltaMs: (seamDrag.drag.kind === "reveal" ? 1 : -1) * (seamDrag.drag.range.endMs - seamDrag.drag.range.startMs),
        };
        return (
          <SeamDragOverlay
            view={view}
            x={EDGE_PAD + msToPx(h.outputMs) - scrollX}
            top={CLIP_TOP}
            height={CLIP_H}
            pxPerMs={pxPerSec / 1000}
            containerW={containerW.current}
            bubbleTop={-112}
          />
        );
      })()}

      {/* ── Playhead dot overlay (outside ScrollView) ── */}
      <View
        style={[
          styles.playheadOverlay,
          { left: playheadScreen - PLAYHEAD_ZONE / 2 },
        ]}
        pointerEvents="none"
      >
        <View style={styles.playheadLine} />
        <View
          style={[
            styles.playheadDot,
            isDraggingPlayhead && styles.playheadDotActive,
          ]}
        />
      </View>

      {/* ── AI edit markers (outside the scrolling content, above the scrubber and the clips) ──
          A cut diamond sits at the seam, near the playhead; inside the scroll view it lost the tap to the
          playhead's drag zone and to the clip underneath. Each is a 44 x 44 target. */}
      {markers?.map((m) => {
        const look = MARKER_LOOK[m.kind];
        const x = EDGE_PAD + msToPx(m.outputMs) - scrollX;
        if (x < -MARKER_TOUCH || x > containerW.current + MARKER_TOUCH) return null;
        return (
          <Pressable
            key={m.id}
            onPress={() => onMarkerPress?.(m)}
            accessibilityRole="button"
            accessibilityLabel={m.kind === "cut" ? "Cut here. Show what was cut" : "Marker"}
            style={[styles.markerHit, { left: x - MARKER_TOUCH / 2, top: look.bottom ? TIMELINE_H - MARKER_TOUCH + 8 : -4 }]}
          >
            <View style={[styles.markerGlyph, look.glyph]} />
          </Pressable>
        );
      })}
    </View>
    </GestureDetector>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  markerHit: {
    position: "absolute",
    width: MARKER_TOUCH,
    height: MARKER_TOUCH,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
  },
  markerGlyph: { width: 12, height: 12 },
  protectBand: { position: "absolute", top: 0, height: TIMELINE_H, backgroundColor: "rgba(242,140,40,0.28)", zIndex: 4 },
  container: {
    height: TIMELINE_H + 12,
    position: "relative",
    overflow: "visible",
  },
  scrollWrap: {
    flex: 1,
  },
  content: {
    position: "relative",
  },

  // ── Drag overlay ──
  dragOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    backgroundColor: "transparent",
  },

  // ── Drop indicator ──
  dropIndicator: {
    position: "absolute",
    top: CLIP_TOP - 4,
    width: 3,
    height: CLIP_H + 8,
    borderRadius: 2,
    backgroundColor: theme.accent,
    zIndex: 45,
    shadowColor: theme.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
    elevation: 6,
  },

  // ── Dragged clip overlay ──
  dragClipOverlay: {
    position: "absolute",
    top: CLIP_TOP,
    height: CLIP_H,
    borderRadius: 12,
    overflow: "hidden",
    zIndex: 46,
    backgroundColor: "#FFFFFF",
    borderWidth: 2,
    borderColor: theme.accent,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 10,
    opacity: 0.9,
  },

  // ── Clip bars ──
  clipBar: {
    position: "absolute",
    top: CLIP_TOP,
    height: CLIP_H,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "rgba(10,10,10,0.06)",
  },
  clipBarSelected: {
    backgroundColor: "#FFFFFF",
  },
  clipBarGhost: {
    opacity: 0.25,
    backgroundColor: "rgba(28,28,34,0.4)",
  },
  clipThumb: {
    ...StyleSheet.absoluteFill,
    opacity: 0.55,
  },
  clipPlaceholder: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#FFFFFF",
  },
  clipLabelWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  clipLabel: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 10,
    fontWeight: "900" as const,
    fontVariant: ["tabular-nums"],
    letterSpacing: 0.2,
  },
  activeDot: {
    position: "absolute",
    bottom: 3,
    alignSelf: "center",
    width: 5,
    height: 5,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.5)",
  },

  // ── Trim dimmed segment (shows trimmed portion outside active bar) ──
  trimDimmedSegment: {
    position: "absolute",
    top: CLIP_TOP,
    height: CLIP_H,
    borderRadius: 0,
    backgroundColor: "rgba(20, 20, 26, 0.55)",
    borderWidth: 1,
    borderColor: "rgba(10,10,10,0.07)",
    borderStyle: "dashed" as const,
  },

  // ── Trim handles ──
  trimHandleZone: {
    position: "absolute",
    top: CLIP_TOP - 4,
    width: TRIM_HANDLE_W,
    height: CLIP_H + 8,
    zIndex: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  trimHandleZoneActive: {
    // visual feedback while dragging
    transform: [{ scaleY: 1.06 }],
  },
  // The signature red: the handles and the frame between them.
  trimFrame: {
    position: "absolute",
    top: CLIP_TOP,
    height: CLIP_H,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: theme.accent,
    zIndex: 29,
  },
  trimFrameActive: {
    borderTopWidth: 4,
    borderBottomWidth: 4,
  },
  trimHandleBar: {
    width: 8,
    height: "100%",
    borderRadius: 4,
    backgroundColor: theme.accent,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 3,
    elevation: 4,
  },
  trimHandleGrip: {
    width: 2,
    height: 10,
    borderRadius: 1,
    backgroundColor: "rgba(255,255,255,0.9)",
  },

  // ── Playhead elements ──
  playheadLineInner: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: "rgba(10,10,10,0.08)",
  },
  playheadOverlay: {
    position: "absolute",
    top: 0,
    width: PLAYHEAD_ZONE,
    height: TIMELINE_H,
    alignItems: "center",
    zIndex: 25,
  },
  playheadLine: {
    position: "absolute",
    width: 2,
    top: 0,
    bottom: 0,
    backgroundColor: "#FFFFFF",
    left: PLAYHEAD_ZONE / 2 - 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
  },
  playheadDot: {
    position: "absolute",
    top: 2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: theme.accent,
    left: PLAYHEAD_ZONE / 2 - 7,
    borderWidth: 2,
    borderColor: "#fff",
    shadowColor: theme.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 6,
    elevation: 8,
  },
  playheadDotActive: {
    transform: [{ scale: 1.3 }],
    shadowOpacity: 0.9,
    shadowRadius: 10,
  },
});
