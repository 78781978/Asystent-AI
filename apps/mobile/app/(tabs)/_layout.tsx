import React from "react";
import { Tabs } from "expo-router";
import { Text } from "react-native";
import { colors } from "../../src/theme/tokens";

const icon = (glyph: string) => ({ color }: { color: unknown }) => <Text style={{ color: String(color), fontSize: 18 }} accessibilityElementsHidden>{glyph}</Text>;

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarStyle: { backgroundColor: colors.deepNavy, borderTopColor: colors.border }, tabBarActiveTintColor: colors.cyan, tabBarInactiveTintColor: colors.textMuted }}>
      <Tabs.Screen name="index" options={{ title: "Start", tabBarIcon: icon("◉") }} />
      <Tabs.Screen name="conversations" options={{ title: "Rozmowy", tabBarIcon: icon("☰") }} />
      <Tabs.Screen name="actions" options={{ title: "Akcje", tabBarIcon: icon("⚡") }} />
      <Tabs.Screen name="memory" options={{ title: "Pamięć", tabBarIcon: icon("✦") }} />
      <Tabs.Screen name="profile" options={{ title: "Profil", tabBarIcon: icon("☺") }} />
    </Tabs>
  );
}
