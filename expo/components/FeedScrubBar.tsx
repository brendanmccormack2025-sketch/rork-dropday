import React, { useMemo, useRef, useState } from "react";
import { Animated, PanResponder, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import * as Haptics from "expo-haptics";

import UiText from "@/components/UiText";
import { clock } from "@/lib/feedScrub";

const REST_HEIGHT = 2;
const HELD_HEIGHT = 6;
/** Touch area above and around the thin line, so it is easy to grab. */
const TOUCH_HEIGHT = 22;
/** At most one seek every this many ms while dragging (the player catches up). */
const SEEK_EVERY_MS = 60;

type Props = {
  /** 0..1, driven by the post's player (no re-render per frame). */
  progress: Animated.Value;
  /** Length of the post as the viewer sees it (cuts removed). */
  durationMs: number;
  bottom: number;
  onScrubStart: () => void;
  /** A position on the post, ms. */
  onScrub: (ms: number) => void;
  onScrubEnd: (ms: number) => void;
};

/**
 * The thin progress line at the bottom of a feed post (TikTok / Reels): drag it, or tap on it, to rewind or skip.
 * While held it grows, shows a knob and "0:04 / 0:12", and the post pauses; letting go plays from there.
 */
export default function FeedScrubBar({ progress, durationMs, bottom, onScrubStart, onScrub, onScrubEnd }: Props) {
  const widthRef = useRef(1);
  const lastSeekRef = useRef(0);
  const [held, setHeld] = useState(false);
  const [heldMs, setHeldMs] = useState(0);
  const durRef = useRef(durationMs);
  durRef.current = durationMs;
  const cbRef = useRef({ onScrubStart, onScrub, onScrubEnd });
  cbRef.current = { onScrubStart, onScrub, onScrubEnd };

  const msAt = (x: number) => {
    const f = Math.min(1, Math.max(0, x / Math.max(1, widthRef.current)));
    progress.setValue(f);
    return f * durRef.current;
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => durRef.current > 0,
        onMoveShouldSetPanResponder: () => durRef.current > 0,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (e) => {
          void Haptics.selectionAsync().catch(() => {});
          setHeld(true);
          cbRef.current.onScrubStart();
          const ms = msAt(e.nativeEvent.locationX);
          setHeldMs(ms);
          lastSeekRef.current = Date.now();
          cbRef.current.onScrub(ms);
        },
        onPanResponderMove: (e, g) => {
          const ms = msAt(g.moveX);
          setHeldMs(ms);
          const now = Date.now();
          if (now - lastSeekRef.current >= SEEK_EVERY_MS) {
            lastSeekRef.current = now;
            cbRef.current.onScrub(ms);
          }
        },
        onPanResponderRelease: (_e, g) => {
          const ms = msAt(g.moveX || g.x0);
          setHeld(false);
          cbRef.current.onScrubEnd(ms);
        },
        onPanResponderTerminate: (_e, g) => {
          const ms = msAt(g.moveX || g.x0);
          setHeld(false);
          cbRef.current.onScrubEnd(ms);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progress],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width;
  };
  const lineH = held ? HELD_HEIGHT : REST_HEIGHT;
  const fillWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"], extrapolate: "clamp" });

  return (
    <View
      style={[styles.zone, { bottom }]}
      onLayout={onLayout}
      {...responder.panHandlers}
      accessibilityRole="adjustable"
      accessibilityLabel="Video position. Drag to rewind or skip"
    >
      {held && (
        <View pointerEvents="none" style={styles.labelWrap}>
          <UiText style={styles.label}>
            {clock(heldMs)} / {clock(durationMs)}
          </UiText>
        </View>
      )}
      <View pointerEvents="none" style={[styles.track, { height: lineH, borderRadius: lineH / 2 }]}>
        <Animated.View style={[styles.fill, { width: fillWidth, borderRadius: lineH / 2 }]} />
      </View>
      {held && (
        <Animated.View
          pointerEvents="none"
          style={[styles.knob, { left: fillWidth }]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  zone: {
    position: "absolute",
    left: 0,
    right: 0,
    height: TOUCH_HEIGHT,
    justifyContent: "flex-end",
    paddingBottom: 2,
    zIndex: 1000,
  },
  track: { backgroundColor: "rgba(255,255,255,0.25)", overflow: "hidden" },
  fill: { height: "100%", backgroundColor: "rgba(255,255,255,0.9)" },
  knob: {
    position: "absolute",
    bottom: 2 + HELD_HEIGHT / 2 - 7,
    width: 14,
    height: 14,
    marginLeft: -7,
    borderRadius: 7,
    backgroundColor: "#FFFFFF",
  },
  labelWrap: { position: "absolute", left: 0, right: 0, bottom: TOUCH_HEIGHT + 8, alignItems: "center" },
  label: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 1 },
  },
});
