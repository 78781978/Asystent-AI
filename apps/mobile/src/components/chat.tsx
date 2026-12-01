import React from "react";
import { View } from "react-native";
import type { StepView } from "@vero/contracts";
import { colors, radius, space } from "../theme/tokens";
import { StatusPill, Txt } from "./ui";

const TOOL_LABELS: Record<string, string> = {
  create_note: "Notatka", create_task: "Zadanie", create_reminder: "Przypomnienie", propose_memory: "Pamięć", retrieve_memory: "Odczyt pamięci",
  delete_memory: "Usunięcie z pamięci", get_day_plan: "Plan dnia", send_email: "E-mail", device_action: "Działanie na telefonie", update_task: "Zmiana zadania",
};

export function TranscriptBubble({ role, text }: { role: "user" | "assistant" | string; text: string }) {
  const mine = role === "user";
  return (
    <View accessibilityLabel={`${mine ? "Ty" : "VERO"}: ${text}`} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "88%", backgroundColor: mine ? colors.violet : colors.deepNavy, borderRadius: radius.lg, padding: space.md, borderWidth: mine ? 0 : 1, borderColor: colors.border }}>
      <Txt>{text}</Txt>
    </View>
  );
}

/** ActionPreview: każdy krok z rzeczywistym statusem — odróżnia wykonane od oczekujących i nieudanych. */
export function ActionPreview({ steps }: { steps: Pick<StepView, "id" | "tool_name" | "status" | "user_message">[] }) {
  if (!steps.length) return null;
  return (
    <View style={{ gap: space.xs }}>
      {steps.map((st) => (
        <View key={st.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
          <StatusPill status={st.status} />
          <Txt small muted>{TOOL_LABELS[st.tool_name] ?? st.tool_name}</Txt>
        </View>
      ))}
    </View>
  );
}
