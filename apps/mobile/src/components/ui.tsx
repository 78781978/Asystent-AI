import React from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type PressableProps, type TextProps, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, font, radius, space } from "../theme/tokens";
import { useUi } from "../state/ui";

export function Screen({ children, scroll = true, title }: { children: React.ReactNode; scroll?: boolean; title?: string }) {
  const online = useUi((s) => s.online);
  const body = (
    <>
      {title ? <Text accessibilityRole="header" style={s.h1}>{title}</Text> : null}
      {children}
    </>
  );
  return (
    <SafeAreaView style={s.screen} edges={["top", "left", "right"]}>
      {!online ? <OfflineBanner /> : null}
      {scroll ? <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">{body}</ScrollView> : <View style={[s.content, { flex: 1 }]}>{body}</View>}
    </SafeAreaView>
  );
}

export function OfflineBanner() {
  return (
    <View style={s.offline} accessibilityRole="alert">
      <Text style={s.offlineText}>⚠ Offline — notatki i zadania zapiszę lokalnie. Asystent AI wymaga internetu.</Text>
    </View>
  );
}

export function Button({ label, variant = "primary", loading, style, ...rest }: PressableProps & { label: string; variant?: "primary" | "secondary" | "danger" | "ghost"; loading?: boolean; style?: ViewStyle }) {
  const bg = variant === "primary" ? colors.cyan : variant === "danger" ? colors.danger : variant === "secondary" ? colors.surface : "transparent";
  const fg = variant === "primary" ? colors.midnight : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: pressed || rest.disabled ? 0.7 : 1 }, variant === "ghost" && s.btnGhost, style]} {...rest}>
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function Card({ children, style, onPress, label }: { children: React.ReactNode; style?: ViewStyle; onPress?: () => void; label?: string }) {
  if (onPress) return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>{children}</Pressable>;
  return <View style={[s.card, style]}>{children}</View>;
}

export function Txt({ children, muted, small, bold, style, ...rest }: Omit<TextProps, "style"> & { children: React.ReactNode; muted?: boolean; small?: boolean; bold?: boolean; style?: object }) {
  return <Text {...rest} style={[{ color: muted ? colors.textMuted : colors.text, fontSize: small ? font.small : font.body, fontWeight: bold ? "700" : "400" }, style]}>{children}</Text>;
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text accessibilityRole="header" style={s.h2}>{children}</Text>;
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={s.state}>
      <Txt bold>{title}</Txt>
      {hint ? <Txt muted small style={{ textAlign: "center", marginTop: space.xs }}>{hint}</Txt> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : "Coś poszło nie tak.";
  return (
    <View style={s.state} accessibilityRole="alert">
      <Txt bold>✕ Błąd</Txt>
      <Txt muted small style={{ textAlign: "center", marginVertical: space.sm }}>{msg}</Txt>
      {onRetry ? <Button label="Spróbuj ponownie" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function LoadingState({ label = "Ładowanie…" }: { label?: string }) {
  return (
    <View style={s.state} accessibilityLabel={label}>
      <ActivityIndicator color={colors.cyan} />
    </View>
  );
}

/** Status zawsze z tekstem (nie tylko kolorem) — WCAG. */
export function StatusPill({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    succeeded: ["✓ Wykonano", colors.success], partially_succeeded: ["◐ Częściowo", colors.warning], failed: ["✕ Błąd", colors.danger],
    awaiting_approval: ["⏸ Czeka na zgodę", colors.warning], running: ["… W toku", colors.cyan], queued: ["→ Przekazano", colors.cyan],
    cancelled: ["⊘ Anulowano", colors.textMuted], unsupported: ["⚠ Niedostępne", colors.warning], pending: ["… Oczekuje", colors.textMuted],
    connected: ["● Połączono", colors.success], not_configured: ["○ Nieskonfigurowane", colors.textMuted], revoked: ["⊘ Odłączono", colors.textMuted],
    expired: ["⚠ Wygasło", colors.warning], proposed: ["? Propozycja", colors.warning], confirmed: ["✓ Potwierdzone", colors.success], archived: ["▢ Archiwum", colors.textMuted],
    active: ["● Aktywne", colors.cyan], done: ["✓ Zrobione", colors.success], todo: ["○ Do zrobienia", colors.textMuted], in_progress: ["◐ W toku", colors.cyan],
  };
  const [label, color] = map[status] ?? [status, colors.textMuted];
  return <View style={[s.pill, { borderColor: color }]}><Text style={{ color, fontSize: font.small }}>{label}</Text></View>;
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.midnight },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.md },
  h1: { color: colors.text, fontSize: font.hero, fontWeight: "700", marginBottom: space.sm },
  h2: { color: colors.text, fontSize: font.title - 4, fontWeight: "700", marginTop: space.md },
  card: { backgroundColor: colors.deepNavy, borderRadius: radius.md, padding: space.lg, borderWidth: 1, borderColor: colors.border, gap: space.xs },
  btn: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: space.xl, alignItems: "center", justifyContent: "center" },
  btnGhost: { borderWidth: 1, borderColor: colors.border },
  btnText: { fontSize: font.body, fontWeight: "700" },
  state: { alignItems: "center", justifyContent: "center", padding: space.xl },
  pill: { alignSelf: "flex-start", borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 },
  offline: { backgroundColor: colors.warning, padding: space.sm },
  offlineText: { color: colors.midnight, fontSize: font.small, fontWeight: "600" },
  input: { backgroundColor: colors.surface, color: colors.text, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.md, fontSize: font.body, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
