import React, { useState } from "react";
import { TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState, ErrorState, LoadingState, Screen, Txt, s } from "../../src/components/ui";
import { TaskCard, type Task } from "../../src/components/cards";
import { api, ApiError } from "../../src/lib/api";
import { enqueue } from "../../src/lib/outbox";
import { colors } from "../../src/theme/tokens";

const VIEWS: Array<[string, string]> = [["today", "Dziś"], ["week", "Tydzień"], ["backlog", "Backlog"], ["overdue", "Zaległe"], ["all", "Wszystkie"]];

export default function Tasks() {
  const params = useLocalSearchParams<{ add?: string }>();
  const qc = useQueryClient();
  const [view, setView] = useState("all");
  const [title, setTitle] = useState("");
  const [q, setQ] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["tasks", view, q], queryFn: () => api<{ tasks: Task[] }>(`/v1/tasks?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ""}`) });
  const add = useMutation({
    mutationFn: async () => {
      try { await api("/v1/tasks", { method: "POST", body: { title: title.trim() } }); return "saved"; }
      catch (e) { if (e instanceof ApiError && e.code === "offline") { await enqueue("task", { title: title.trim() }); return "queued"; } throw e; }
    },
    onSuccess: (r) => { setTitle(""); setInfo(r === "queued" ? "Zapisano lokalnie — wyślę po odzyskaniu połączenia." : null); void qc.invalidateQueries({ queryKey: ["tasks"] }); },
  });
  const toggle = useMutation({ mutationFn: (t: Task) => api(`/v1/tasks/${t.id}`, { method: "PATCH", body: { status: t.status === "done" ? "todo" : "done", expected_version: t.version } }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["tasks"] }) });
  return (
    <Screen>
      <View style={s.row}>
        <TextInput autoFocus={params.add === "1"} style={[s.input, { flex: 1 }]} placeholder="Nowe zadanie" placeholderTextColor={colors.textMuted} value={title} onChangeText={setTitle} onSubmitEditing={() => title.trim() && add.mutate()} accessibilityLabel="Tytuł nowego zadania" />
        <Button label="+" accessibilityLabel="Dodaj zadanie" disabled={!title.trim()} loading={add.isPending} onPress={() => add.mutate()} />
      </View>
      {info ? <Txt small muted>{info}</Txt> : null}
      <View style={[s.row, { flexWrap: "wrap" }]}>{VIEWS.map(([k, l]) => <Button key={k} label={l} variant={view === k ? "primary" : "ghost"} onPress={() => setView(k)} />)}</View>
      <TextInput style={s.input} placeholder="Szukaj…" placeholderTextColor={colors.textMuted} value={q} onChangeText={setQ} />
      {list.isLoading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.tasks.length ? <EmptyState title="Brak zadań" /> :
        list.data.tasks.map((t) => <View key={t.id}><TaskCard task={t} /><Button label={t.status === "done" ? "↺ Przywróć" : "✓ Zrobione"} variant="ghost" onPress={() => toggle.mutate(t)} /></View>)}
    </Screen>
  );
}
