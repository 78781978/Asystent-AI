import React from "react";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorState, LoadingState, Screen, Txt } from "../../src/components/ui";
import { api } from "../../src/lib/api";

interface Conv { id: string; title: string | null; channel: string; memory_mode: string; updated_at: string; last_message: string | null }

export default function Conversations() {
  const q = useQuery({ queryKey: ["conversations"], queryFn: () => api<{ conversations: Conv[] }>("/v1/conversations") });
  return (
    <Screen title="Rozmowy">
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.conversations.length ? (
        <EmptyState title="Brak rozmów" hint="Rozpocznij rozmowę na ekranie Start." />
      ) : q.data.conversations.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/conversation/${c.id}`)} label={`Rozmowa ${c.title ?? ""}`}>
          <Txt bold>{c.channel === "voice" ? "🎙 " : "💬 "}{c.title ?? "Rozmowa"}</Txt>
          <Txt small muted>{new Date(c.updated_at).toLocaleString("pl-PL")}{c.memory_mode === "no_memory" ? " · bez pamięci" : ""}</Txt>
          {c.last_message ? <Txt small muted>{c.last_message.slice(0, 120)}</Txt> : null}
        </Card>
      ))}
    </Screen>
  );
}
