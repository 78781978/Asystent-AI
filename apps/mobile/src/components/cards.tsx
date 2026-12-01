import React from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Card, StatusPill, Txt } from "./ui";
import { space } from "../theme/tokens";

export interface Task { id: string; title: string; status: string; priority: number; due_at: string | null; due_all_day: boolean; version: number }
export interface Reminder { id: string; title: string; remind_at: string; status: string; recurrence_rule: string | null; last_delivery_status?: string | null }

export const fmtDate = (iso: string, allDay = false) =>
  new Date(iso).toLocaleString("pl-PL", allDay ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function TaskCard({ task, onToggle }: { task: Task; onToggle?: () => void }) {
  return (
    <Card onPress={() => router.push(`/tasks/${task.id}`)} label={`Zadanie: ${task.title}`}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.sm }}>
        <Txt bold style={{ flex: 1, textDecorationLine: task.status === "done" ? "line-through" : "none" }}>{task.priority === 1 ? "‼ " : ""}{task.title}</Txt>
        <StatusPill status={task.status} />
      </View>
      {task.due_at ? <Txt small muted>Termin: {fmtDate(task.due_at, task.due_all_day)}</Txt> : <Txt small muted>Bez terminu</Txt>}
      {onToggle ? <Txt small style={{ color: "#32E5FF" }} >{task.status === "done" ? "↺ Przywróć" : "✓ Oznacz jako zrobione"}</Txt> : null}
    </Card>
  );
}

export function ReminderCard({ r }: { r: Reminder }) {
  return (
    <Card onPress={() => router.push(`/reminders?focus=${r.id}`)} label={`Przypomnienie: ${r.title}`}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.sm }}>
        <Txt bold style={{ flex: 1 }}>{r.title}</Txt>
        <StatusPill status={r.status} />
      </View>
      <Txt small muted>{fmtDate(r.remind_at)}{r.recurrence_rule ? ` · powtarza się (${r.recurrence_rule})` : ""}</Txt>
      {r.last_delivery_status === "no_device" ? <Txt small muted>Powiadomienie nie mogło zostać wysłane — włącz powiadomienia w Profilu.</Txt> : null}
    </Card>
  );
}
