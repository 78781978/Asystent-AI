import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, Text, View } from "react-native";
import { colors, orbStates, type OrbState } from "../theme/tokens";

/** Kula głosowa: animacja zależna od stanu i poziomu audio; respektuje „ogranicz ruch”. Stan opisany tekstem. */
export function VoiceOrb({ state, level = 0, onPress, size = 180 }: { state: OrbState; level?: number; onPress?: () => void; size?: number }) {
  const pulse = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (reduceMotion || state === "idle" || state === "offline") {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: state === "speaking" ? 500 : 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: state === "speaking" ? 500 : 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [state, reduceMotion, pulse]);
  const meta = orbStates[state];
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08 + Math.min(0.15, level * 0.3)] });
  return (
    <View style={{ alignItems: "center" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Asystent: ${meta.label}. Dotknij, aby ${state === "idle" ? "rozpocząć rozmowę" : "zmienić stan rozmowy"}`} onPress={onPress}>
        <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: meta.color, opacity: 0.9, transform: [{ scale }], shadowColor: meta.color, shadowOpacity: 0.8, shadowRadius: 30, elevation: 12, borderWidth: 3, borderColor: colors.text + "33" }} />
      </Pressable>
      <Text style={{ color: colors.text, marginTop: 14, fontSize: 16, fontWeight: "600" }} accessibilityLiveRegion="polite">{meta.label}</Text>
    </View>
  );
}
