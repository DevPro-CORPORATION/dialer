/**
 * Dedicated React Native GPU-accelerated spring-physics animation engine
 * for `DevPro Dialer` (`transform` & `opacity` only via `useNativeDriver: true`,
 * locked 60/120fps with zero DOM dependencies and zero bundle bloat).
 */

import React, { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ViewStyle,
} from "react-native";

export const SPRING_SNAPPY = { stiffness: 420, damping: 32, mass: 0.8, useNativeDriver: true };
export const SPRING_FLUID = { stiffness: 260, damping: 28, mass: 1, useNativeDriver: true };
export const SPRING_CALL_MORPH = { stiffness: 300, damping: 30, mass: 0.9, useNativeDriver: true };

/** Tactile spring dialpad circle key with radial gold ripple ring. */
export function SpringKeypadButton({
  digit,
  sub,
  onPress,
  onLongPress,
}: {
  digit: string;
  sub: string;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const rippleScale = useRef(new Animated.Value(0.6)).current;
  const rippleOpacity = useRef(new Animated.Value(0)).current;

  const triggerRipple = () => {
    rippleScale.setValue(0.65);
    rippleOpacity.setValue(0.55);
    Animated.parallel([
      Animated.spring(scale, { toValue: 0.9, ...SPRING_SNAPPY }),
      Animated.timing(rippleScale, {
        toValue: 1.38,
        duration: 380,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(rippleOpacity, {
        toValue: 0,
        duration: 380,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  };

  const releaseSpring = () => {
    Animated.spring(scale, { toValue: 1, ...SPRING_SNAPPY }).start();
  };

  return React.createElement(
    TouchableOpacity,
    {
      activeOpacity: 1,
      onPressIn: triggerRipple,
      onPressOut: releaseSpring,
      onPress,
      onLongPress,
      style: styles.keyTouch,
    },
    React.createElement(Animated.View, {
      pointerEvents: "none",
      style: [
        styles.ripple,
        {
          opacity: rippleOpacity,
          transform: [{ scale: rippleScale }],
        },
      ],
    }),
    React.createElement(
      Animated.View,
      {
        style: [styles.keyCircle, { transform: [{ scale }] }],
      },
      React.createElement(Text, { style: styles.keyDigit }, digit),
      sub ? React.createElement(Text, { style: styles.keySub }, sub) : null
    )
  );
}

/** Animated obsidian-and-gold voice-frequency waveform ring for active calls. */
export function WaveformRing({
  active,
  muted,
  size = 132,
}: {
  active: boolean;
  muted?: boolean;
  size?: number;
}) {
  const pulseA = useRef(new Animated.Value(1)).current;
  const pulseB = useRef(new Animated.Value(1)).current;
  const opA = useRef(new Animated.Value(0.45)).current;
  const opB = useRef(new Animated.Value(0.28)).current;
  const bars = useRef([0, 1, 2, 3, 4].map(() => new Animated.Value(0.3))).current;

  useEffect(() => {
    if (!active || muted) {
      pulseA.setValue(1);
      pulseB.setValue(1);
      opA.setValue(0.18);
      opB.setValue(0.1);
      bars.forEach((b) => b.setValue(0.22));
      return;
    }

    const ringAnim = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pulseA, { toValue: 1.24, duration: 950, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(pulseA, { toValue: 1, duration: 950, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.timing(opA, { toValue: 0.08, duration: 950, useNativeDriver: true }),
          Animated.timing(opA, { toValue: 0.5, duration: 950, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.delay(320),
          Animated.timing(pulseB, { toValue: 1.42, duration: 1100, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(pulseB, { toValue: 1, duration: 800, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.delay(320),
          Animated.timing(opB, { toValue: 0.02, duration: 1100, useNativeDriver: true }),
          Animated.timing(opB, { toValue: 0.3, duration: 800, useNativeDriver: true }),
        ]),
      ])
    );

    const barAnims = bars.map((bar, idx) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(bar, {
            toValue: 0.55 + ((idx * 19) % 45) / 100,
            duration: 280 + idx * 75,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(bar, {
            toValue: 0.2,
            duration: 300 + idx * 60,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ])
      )
    );

    ringAnim.start();
    barAnims.forEach((a) => a.start());
    return () => {
      ringAnim.stop();
      barAnims.forEach((a) => a.stop());
    };
  }, [active, muted, pulseA, pulseB, opA, opB, bars]);

  return React.createElement(
    View,
    { style: { width: size, height: size, alignItems: "center", justifyContent: "center" } },
    React.createElement(Animated.View, {
      style: [
        styles.ring,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          opacity: opB,
          transform: [{ scale: pulseB }],
        },
      ],
    }),
    React.createElement(Animated.View, {
      style: [
        styles.ring,
        {
          width: size * 0.86,
          height: size * 0.86,
          borderRadius: size * 0.43,
          opacity: opA,
          transform: [{ scale: pulseA }],
        },
      ],
    }),
    React.createElement(
      View,
      {
        style: [
          styles.waveCore,
          { width: size * 0.72, height: size * 0.72, borderRadius: size * 0.36 },
        ],
      },
      React.createElement(
        View,
        { style: styles.barsRow },
        bars.map((val, i) =>
          React.createElement(Animated.View, {
            key: String(i),
            style: [
              styles.waveBar,
              {
                opacity: muted ? 0.3 : 1,
                transform: [{ scaleY: val }],
              },
            ],
          })
        )
      )
    )
  );
}

/** Spring-driven morph entrance wrapper for incoming / active call overlays. */
export function MorphCallSurface({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.95)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, ...SPRING_CALL_MORPH }),
    ]).start();
  }, [opacity, scale]);

  return React.createElement(
    Animated.View,
    { style: [{ flex: 1, opacity, transform: [{ scale }] }, style] },
    children
  );
}

/** Fluid spring-sliding pill indicator across the bottom 4-tab bar. */
export function ActiveTabPill({
  activeIndex,
  tabCount,
  barWidth,
}: {
  activeIndex: number;
  tabCount: number;
  barWidth: number;
}) {
  const translateX = useRef(new Animated.Value(0)).current;
  const slotW = tabCount > 0 ? barWidth / tabCount : 0;

  useEffect(() => {
    Animated.spring(translateX, {
      toValue: activeIndex * slotW + 6,
      ...SPRING_SNAPPY,
    }).start();
  }, [activeIndex, slotW, translateX]);

  if (slotW <= 0) return null;
  return React.createElement(Animated.View, {
    pointerEvents: "none",
    style: [
      styles.tabPill,
      {
        width: Math.max(0, slotW - 12),
        transform: [{ translateX }],
      },
    ],
  });
}

const styles = StyleSheet.create({
  keyTouch: { width: 78, height: 78, alignItems: "center", justifyContent: "center" },
  ripple: {
    position: "absolute",
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 2,
    borderColor: "#d4af37",
    backgroundColor: "rgba(212, 175, 55, 0.12)",
  },
  keyCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: "rgba(255, 255, 255, 0.055)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  keyDigit: { color: "#f4f4f6", fontSize: 32, fontWeight: "400" },
  keySub: {
    color: "#d4af37",
    fontSize: 9,
    letterSpacing: 1.5,
    fontWeight: "700",
    marginTop: -2,
    opacity: 0.85,
  },
  ring: {
    position: "absolute",
    borderWidth: 1.5,
    borderColor: "#d4af37",
  },
  waveCore: {
    backgroundColor: "rgba(212, 175, 55, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(212, 175, 55, 0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  barsRow: { flexDirection: "row", alignItems: "center", gap: 6, height: 42 },
  waveBar: {
    width: 4,
    height: 36,
    borderRadius: 2,
    backgroundColor: "#d4af37",
  },
  tabPill: {
    position: "absolute",
    top: 6,
    bottom: 6,
    left: 0,
    borderRadius: 14,
    backgroundColor: "rgba(212, 175, 55, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(212, 175, 55, 0.38)",
  },
});
