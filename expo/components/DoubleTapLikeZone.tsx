import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet, View, type GestureResponderEvent, type ViewStyle } from "react-native";
import { classifyTap, isSecondTap, type Tap } from "@/lib/doubleTap";
import * as Haptics from "expo-haptics";
import { Heart } from "lucide-react-native";
import { theme } from "@/constants/theme";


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
  children,
  style,
}: DoubleTapLikeZoneProps) {
  const heartIdRef = useRef<number>(0);
  const [hearts, setHearts] = useState<HeartInstance[]>([]);
  const onLikeRef = useRef(onLike);
  onLikeRef.current = onLike;
  // The touch in progress, and the last finished tap (both kept in refs: no re-render per touch).
  const downRef = useRef<{ x: number; y: number; px: number; py: number; t: number } | null>(null);
  const lastTapRef = useRef<Tap | null>(null);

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

  // Raw touches, not a gesture recogniser: iOS hands these over even while the feed is still settling after a swipe,
  // when a recogniser (or a Pressable) loses the first tap to the scroll view stopping. A short touch that barely moved
  // is a tap; two taps close in time and place are a like, fired the moment the second finger lifts.
  const onTouchStart = useCallback((e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length > 1) {
      downRef.current = null; // a pinch or two fingers: never a like
      return;
    }
    const n = e.nativeEvent;
    downRef.current = { x: n.locationX, y: n.locationY, px: n.pageX, py: n.pageY, t: Date.now() };
  }, []);

  const onTouchEnd = useCallback(
    (e: GestureResponderEvent) => {
      const down = downRef.current;
      downRef.current = null;
      if (!down) return;
      const n = e.nativeEvent;
      const tap = classifyTap(down, { px: n.pageX, py: n.pageY, t: Date.now() });
      if (!tap) {
        lastTapRef.current = null; // a swipe or a hold resets the pair
        return;
      }
      if (isSecondTap(lastTapRef.current, tap)) {
        lastTapRef.current = null;
        like(down.x, down.y);
      } else {
        lastTapRef.current = tap;
      }
    },
    [like],
  );

  const onTouchCancel = useCallback(() => {
    downRef.current = null;
  }, []);

  return (
    <View
      style={[styles.zone, style]}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
    >
      {children}
      {hearts.map((h) => (
        <FloatingHeart key={h.id} x={h.x} y={h.y} onDone={() => removeHeart(h.id)} />
      ))}
    </View>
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
