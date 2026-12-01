import React, { useEffect, useState } from "react";
import { Alert, TextInput } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, LoadingState, Screen, StatusPill, Txt, s } from "../../src/components/ui";
import { fmtDate } from "../../src/components/cards";
import { api } from "../../src/lib/api";
import { colors } from "../../src/theme/tokens";

interface TaskFull { id: string; title: string; description: string | null; status: string; priority: number; due_at: string | null; due_all_day: boolean; version: number }

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["task", id], queryFn: () => api<{ task: TaskFull }>(`/v1/tasks/${id}`) });
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  useEffect(() => { if (q.data) { setTitle(q.data.task.title); setDesc(q.data.task.description ?? ""); } }, [q.data]);
  const save = useMutation({ mutationFn: (b: object) => api(`/v1/tasks/${id}`, { method: "PATCH", body: { ...b, expected_version: q.data?.task.version } }), onSuccess: () => void qc.invalidateQueries(), onError: (e: Error) => Alert.alert("Nie zapisano", e.message) });
  const del = useMutation({ mutationFn: () => api(`/v1/tasks/${id}`, { method: "DELETE" }), onSuccess: () => { void qc.invalidateQueries(); router.back(); } });
  if (q.isLoading) return <Screen><LoadingState /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>;
  const t = q.data.task;
  return (
    <Screen>
      <StatusPill status={t.status} />
      <TextInput style={s.input} value={title} onChangeText={setTitle} accessibilityLabel="Tytuł" />
      <TextInput style={[s.input, { minHeight: 100 }]} value={desc} onChangeText={setDesc} multiline placeholder="Opis" placeholderTextColor={colors.textMuted} accessibilityLabel="Opis" />
      <Txt muted small>{t.due_at ? `Termin: ${fmtDate(t.due_at, t.due_all_day)}` : "Bez terminu — powiedz np. „przenieś na piątek” lub edytuj w czacie."}</Txt>
      <Button label="Zapisz" loading={save.isPending} onPress={() => save.mutate({ title: title.trim(), description: desc || null })} />
      <Button label={t.status === "done" ? "Przywróć" : "Oznacz jako zrobione"} variant="secondary" onPress={() => save.mutate({ status: t.status === "done" ? "todo" : "done" })} />
      <Button label="Usuń zadanie" variant="danger" onPress={() => Alert.alert("Usunąć zadanie?", "", [{ text: "Anuluj", style: "cancel" }, { text: "Usuń", style: "destructive", onPress: () => del.mutate() }])} />
    </Screen>
  );
}
