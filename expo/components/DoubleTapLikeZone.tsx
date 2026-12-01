import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as Haptics from "expo-haptics";
import { Heart } from "lucide-react-native";
import { theme } from "@/constants/theme";

/** Longest gap between the two taps of a double tap (also how long a single tap waits before it pauses). */
export const DOUBLE_TAP_MAX_DELAY_MS = 320;

// ── Floating Heart ──────────────────────────────────────────────────────────

function FloatingHeart({
  x,
  y,
  onDone,
}: {
  x: number;
  y: number;
  onDone: () => void;
}) {
  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const translateY = useRef(new Animated.Value(0)).current;

  // Crisp and short: pop in 140 ms, settle, hold, then float up and fade (about 0.8 s in all, all on the native thread).
  useEffect(() => {
    Animated.sequence([
      Animated.timing(scale, { toValue: 1.18, duration: 140, easing: Easing.out(Easing.back(2)), useNativeDriver: true }),
      Animated.timing(scale, { toValue: 1, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.delay(220),
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: 340, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(translateY, { toValue: -70, duration: 340, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(scale, { toValue: 0.8, duration: 340, useNativeDriver: true }),
      ]),
    ]).start(() => onDone());
  }, []);

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: x - 45,
        top: y - 45,
        opacity,
        transform: [{ scale }, { translateY }],
      }}
    >
      <Heart
        color="rgba(255,255,255,0.95)"
        fill={theme.danger}
        size={90}
        strokeWidth={0}
      />
    </Animated.View>
  );
}

// ── Double-tap zone ─────────────────────────────────────────────────────────

interface HeartInstance {
  id: number;
  x: number;
  y: number;
}

interface DoubleTapLikeZoneProps {
  /** Called when a double-tap is detected — always likes, never unlikes. */
  onLike: () => void;
  /** Called on single-tap (after the double-tap delay window expires). */
  onSingleTap?: () => void;
  /** Optional children to render inside the zone (behind the hearts). */
  children?: React.ReactNode;
  /** Optional style to constrain the tap zone (e.g. exclude button areas). */
  style?: ViewStyle;
}

/**
 * Transparent tap zone that sits on top of video content.
 *
 * - Double-tap likes (with a light haptic) + a floating heart at the tap point.
 * - Single-tap (pause) fires once a double tap is no longer possible (DOUBLE_TAP_MAX_DELAY_MS).
 * - Taps that move (a scroll) are neither: the feed scroll always wins.
 */
export default function DoubleTapLikeZone({
  onLike,
  onSingleTap,
  children,
  style,
}: DoubleTapLikeZoneProps) {
  const heartIdRef = useRef<number>(0);
  const [hearts, setHearts] = useState<HeartInstance[]>([]);
  // Latest callbacks, so the gestures are built once and never go stale.
  const onLikeRef = useRef(onLike);
  const onSingleTapRef = useRef(onSingleTap);
  onLikeRef.current = onLike;
  onSingleTapRef.current = onSingleTap;
  const hasSingleTap = !!onSingleTap;

  const removeHeart = useCallback((id: number) => {
    setHearts((prev) => prev.filter((h) => h.id !== id));
  }, []);

  const like = useCallback((x: number, y: number) => {
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const id = heartIdRef.current++;
    // At most 3 hearts on screen: fast repeated double taps never pile up.
    setHearts((prev) => [...prev.slice(-2), { id, x, y }]);
    onLikeRef.current();
  }, []);

  // Native tap recognition (react-native-gesture-handler): the double tap is recognised on the second touch-down's
  // release by iOS itself, never confused with a scroll, and the single tap (pause) only fires once a double tap
  // has become impossible.
  const gesture = useMemo(() => {
    // Forgiving: a relaxed thumb's two taps land up to 40 pt apart and up to a third of a second apart.
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDelay(DOUBLE_TAP_MAX_DELAY_MS)
      .maxDistance(40)
      .runOnJS(true)
      .onEnd((e, success) => {
        if (success) like(e.x, e.y);
      });
    // No single-tap action: the double tap fires the moment the second tap lands, nothing waits to tell them apart.
    if (!hasSingleTap) return doubleTap;
    const singleTap = Gesture.Tap()
      .maxDistance(12)
      .runOnJS(true)
      .onEnd((_e, success) => {
        if (success) onSingleTapRef.current?.();
      });
    return Gesture.Exclusive(doubleTap, singleTap);
  }, [like, hasSingleTap]);

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.zone, style]} collapsable={false}>
        {children}
        {hearts.map((h) => (
          <FloatingHeart key={h.id} x={h.x} y={h.y} onDone={() => removeHeart(h.id)} />
        ))}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  zone: {
    position: "absolute",
    top: 120,
    left: 0,
    right: 80,
    bottom: 0,
  },
});
