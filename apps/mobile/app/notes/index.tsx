import React, { useState } from "react";
import { TextInput, View } from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Txt, s } from "../../src/components/ui";
import { api } from "../../src/lib/api";
import { colors } from "../../src/theme/tokens";

interface Note { id: string; title: string; excerpt: string; pinned: boolean; is_idea: boolean; updated_at: string; tags: string[] }

export default function Notes() {
  const [q, setQ] = useState("");
  const [ideas, setIdeas] = useState(false);
  const list = useQuery({ queryKey: ["notes", q, ideas], queryFn: () => api<{ notes: Note[] }>(`/v1/notes?${ideas ? "ideas=true&" : ""}${q ? `q=${encodeURIComponent(q)}` : ""}`) });
  return (
    <Screen>
      <View style={s.row}>
        <Button label="+ Nowa notatka" onPress={() => router.push("/notes/new")} />
        <Button label={ideas ? "✓ Inbox pomysłów" : "Inbox pomysłów"} variant={ideas ? "primary" : "ghost"} onPress={() => setIdeas(!ideas)} />
      </View>
      <TextInput style={s.input} placeholder="Szukaj w notatkach…" placeholderTextColor={colors.textMuted} value={q} onChangeText={setQ} />
      {list.isLoading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.notes.length ? <EmptyState title="Brak notatek" hint="Powiedz „Zapisz notatkę…”" /> :
        list.data.notes.map((n) => (
          <Card key={n.id} onPress={() => router.push(`/notes/${n.id}`)} label={`Notatka ${n.title}`}>
            <Txt bold>{n.pinned ? "📌 " : ""}{n.is_idea ? "💡 " : ""}{n.title || "Bez tytułu"}</Txt>
            <Txt small muted>{n.excerpt.slice(0, 160)}</Txt>
            <Txt small muted>{new Date(n.updated_at).toLocaleString("pl-PL")}{n.tags.length ? ` · ${n.tags.map((t) => `#${t}`).join(" ")}` : ""}</Txt>
          </Card>
        ))}
    </Screen>
  );
}
