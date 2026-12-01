/** Design tokens VERO (spec §38). Dark-first; kontrast tekstu ≥ WCAG AA na tłach Midnight/Deep Navy. */
export const colors = {
  midnight: "#080B17",
  deepNavy: "#131B30",
  surface: "#1A2440",
  border: "#2A3555",
  cyan: "#32E5FF",
  violet: "#8260FF",
  magenta: "#EF37BE",
  text: "#F5F7FF",
  textMuted: "#A8AFC2",
  success: "#3DDC97",
  warning: "#FFC857",
  danger: "#FF5A6E",
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 14, lg: 20, pill: 999 } as const;
export const font = { body: 16, small: 13, title: 22, hero: 28 } as const;

/** Stany kuli głosowej — zawsze z etykietą tekstową (stan nie tylko kolorem). */
export type OrbState = "idle" | "listening" | "thinking" | "speaking" | "executing" | "awaiting_approval" | "offline" | "error";
export const orbStates: Record<OrbState, { color: string; label: string }> = {
  idle: { color: colors.violet, label: "Gotowa" },
  listening: { color: colors.cyan, label: "Słucham" },
  thinking: { color: colors.violet, label: "Myślę" },
  speaking: { color: colors.magenta, label: "Mówię" },
  executing: { color: colors.cyan, label: "Wykonuję" },
  awaiting_approval: { color: colors.warning, label: "Czekam na zatwierdzenie" },
  offline: { color: colors.textMuted, label: "Offline" },
  error: { color: colors.danger, label: "Błąd" },
};
