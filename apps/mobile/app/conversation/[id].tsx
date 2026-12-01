import React, { useState } from "react";
import { TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, LoadingState, Screen, s } from "../../src/components/ui";
import { TranscriptBubble } from "../../src/components/chat";
import { api, newId } from "../../src/lib/api";
import { colors } from "../../src/theme/tokens";

export default function Conversation() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const q = useQuery({ queryKey: ["messages", id], queryFn: () => api<{ messages: Array<{ id: string; role: string; content: string }> }>(`/v1/conversations/${id}/messages`) });
  const send = useMutation({
    mutationFn: (t: string) => api("/v1/commands", { method: "POST", body: { text: t, conversation_id: id, idempotency_key: newId() } }),
    onSuccess: () => { setText(""); void qc.invalidateQueries({ queryKey: ["messages", id] }); },
  });
  return (
    <Screen>
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data?.messages.map((m) => <TranscriptBubble key={m.id} role={m.role} text={m.content} />)}
      <View style={s.row}>
        <TextInput style={[s.input, { flex: 1 }]} value={text} onChangeText={setText} placeholder="Kontynuuj rozmowę…" placeholderTextColor={colors.textMuted} />
        <Button label="➤" accessibilityLabel="Wyślij" loading={send.isPending} disabled={!text.trim()} onPress={() => send.mutate(text.trim())} />
      </View>
      {send.error ? <ErrorState error={send.error} /> : null}
    </Screen>
  );
}
