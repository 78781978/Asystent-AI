import React, { useEffect, useState } from "react";
import { Alert, Share, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, LoadingState, Screen, Txt, s } from "../../src/components/ui";
import { api, ApiError } from "../../src/lib/api";
import { enqueue } from "../../src/lib/outbox";
import { appConfig } from "../../src/lib/config";
import { getAccessToken } from "../../src/lib/session";
import { colors } from "../../src/theme/tokens";

interface Note { id: string; title: string; body: string; pinned: boolean; version: number; source_text: string | null }

export default function NoteEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["note", id], queryFn: () => api<{ note: Note }>(`/v1/notes/${id}`), enabled: !isNew });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  useEffect(() => { if (q.data) { setTitle(q.data.note.title); setBody(q.data.note.body); } }, [q.data]);
  const save = useMutation({
    mutationFn: async () => {
      if (isNew) {
        try { const r = await api<{ note: Note }>("/v1/notes", { method: "POST", body: { title: title.trim(), body } }); return r.note.id; }
        catch (e) { if (e instanceof ApiError && e.code === "offline") { await enqueue("note", { title: title.trim(), body }); return "queued"; } throw e; }
      }
      await api(`/v1/notes/${id}`, { method: "PATCH", body: { title: title.trim(), body, expected_version: q.data?.note.version } });
      return id;
    },
    onSuccess: (r) => {
      void qc.invalidateQueries();
      if (r === "queued") setInfo("Zapisano lokalnie (offline) — zsynchronizuję po odzyskaniu połączenia.");
      else if (isNew) router.replace(`/notes/${r}`);
      else setInfo("Zapisano.");
    },
    onError: (e) => setInfo(e instanceof ApiError && e.code === "version_conflict" ? "Konflikt: notatkę zmieniono na innym urządzeniu. Twoja wersja została zapisana jako osobna notatka." : (e as Error).message),
  });
  const del = useMutation({ mutationFn: () => api(`/v1/notes/${id}`, { method: "DELETE" }), onSuccess: () => { void qc.invalidateQueries(); router.back(); } });
  const exportMd = async () => {
    const token = await getAccessToken();
    const res = await fetch(`${appConfig.apiUrl}/v1/notes/${id}/export?format=md`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    await Share.share({ message: await res.text() });
  };
  if (!isNew && q.isLoading) return <Screen><LoadingState /></Screen>;
  if (!isNew && q.error) return <Screen><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>;
  return (
    <Screen>
      <TextInput style={s.input} placeholder="Tytuł" placeholderTextColor={colors.textMuted} value={title} onChangeText={setTitle} accessibilityLabel="Tytuł notatki" />
      <TextInput style={[s.input, { minHeight: 240, textAlignVertical: "top" }]} placeholder="Treść…" placeholderTextColor={colors.textMuted} value={body} onChangeText={setBody} multiline accessibilityLabel="Treść notatki" />
      {q.data?.note.source_text && q.data.note.source_text !== body ? <Txt small muted>Oryginalny zapis: „{q.data.note.source_text}”</Txt> : null}
      <Button label="Zapisz" loading={save.isPending} disabled={!title.trim() && !body.trim()} onPress={() => save.mutate()} />
      {info ? <Txt small muted accessibilityLiveRegion="polite">{info}</Txt> : null}
      {!isNew ? (
        <View style={[s.row, { flexWrap: "wrap" }]}>
          <Button label="Eksport .md" variant="ghost" onPress={() => void exportMd()} />
          <Button label="Usuń" variant="danger" onPress={() => Alert.alert("Usunąć notatkę?", "", [{ text: "Anuluj", style: "cancel" }, { text: "Usuń", style: "destructive", onPress: () => del.mutate() }])} />
        </View>
      ) : null}
    </Screen>
  );
}
