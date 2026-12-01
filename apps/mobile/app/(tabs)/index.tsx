import React, { useState } from "react";
import { TextInput, View } from "react-native";
import { router } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CommandResponse } from "@vero/contracts";
import { Button, Card, EmptyState, ErrorState, Screen, SectionTitle, Txt, s } from "../../src/components/ui";
import { VoiceOrb } from "../../src/components/VoiceOrb";
import { ActionPreview, TranscriptBubble } from "../../src/components/chat";
import { ApprovalSheet, type Approval } from "../../src/components/ApprovalSheet";
import { TaskCard, type Task } from "../../src/components/cards";
import { api, ApiError, newId } from "../../src/lib/api";
import { runDeviceAction } from "../../src/lib/deviceActions";
import { useMe } from "../../src/lib/hooks";
import { useUi } from "../../src/state/ui";
import { useVero } from "../../src/voice/VoiceProvider";
import { useVoiceStore } from "../../src/voice/voiceStore";
import { colors, space } from "../../src/theme/tokens";

function greeting(name?: string | null) {
  const h = new Date().getHours();
  const g = h < 5 ? "Dobrej nocy" : h < 12 ? "Dzień dobry" : h < 18 ? "Cześć" : "Dobry wieczór";
  return name ? `${g}, ${name}` : g;
}

export default function Start() {
  const qc = useQueryClient();
  const me = useMe();
  const voice = useVero();
  const orb = useUi((x) => x.orb);
  const online = useUi((x) => x.online);
  const setOrb = useUi((x) => x.setOrb);
  const voiceLines = useVoiceStore((x) => x.lines);
  const voiceError = useVoiceStore((x) => x.error);
  const [text, setText] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [last, setLast] = useState<CommandResponse | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);

  const plan = useQuery({ queryKey: ["tasks", "today"], queryFn: () => api<{ tasks: Task[] }>("/v1/tasks?view=today&limit=10") });

  const send = useMutation({
    mutationFn: (t: string) => api<CommandResponse>("/v1/commands", { method: "POST", body: { text: t, conversation_id: conversationId, idempotency_key: newId() } }),
    onMutate: () => setOrb("executing"),
    onSuccess: async (r) => {
      setLast(r);
      setConversationId(r.conversation_id);
      setText("");
      for (const a of r.device_actions) await runDeviceAction(a);
      if (r.status === "awaiting_approval") {
        setOrb("awaiting_approval");
        const ap = await api<{ approvals: Approval[] }>("/v1/approvals");
        setApproval(ap.approvals[0] ?? null);
      } else setOrb(r.status === "failed" ? "error" : "idle");
      void qc.invalidateQueries();
    },
    onError: (e) => setOrb(e instanceof ApiError && e.code === "offline" ? "offline" : "error"),
  });

  const inSession = voice.status !== "disconnected";
  return (
    <Screen>
      <Txt bold style={{ fontSize: 24 }}>{greeting(me.data?.profile.display_name)}</Txt>
      {me.data?.controls.stopped ? <Card style={{ borderColor: colors.danger }}><Txt bold>⛔ Agenci zatrzymani (STOP ALL)</Txt><Txt small muted>Nowe działania są zablokowane. Wznów w zakładce Akcje.</Txt></Card> : null}
      <View style={{ alignItems: "center", marginVertical: space.lg }}>
        <VoiceOrb state={online ? orb : "offline"} onPress={() => (inSession ? voice.stop() : online ? voice.start() : undefined)} />
      </View>
      {inSession ? (
        <View style={[s.row, { justifyContent: "center" }]}>
          <Button label={voice.isMuted ? "Włącz mikrofon" : "Wycisz"} variant="secondary" onPress={() => voice.setMuted(!voice.isMuted)} />
          <Button label="Zakończ" variant="danger" onPress={() => voice.stop()} />
        </View>
      ) : (
        <Button label={online ? "Porozmawiaj głosowo" : "Głos niedostępny offline"} disabled={!online} onPress={() => voice.start()} />
      )}
      {voiceError ? <Txt small style={{ color: colors.warning }} accessibilityLiveRegion="polite">{voiceError}</Txt> : null}
      {voiceLines.slice(-4).map((l) => <TranscriptBubble key={l.id} role={l.role} text={l.text} />)}

      <View style={[s.row]}>
        <TextInput style={[s.input, { flex: 1 }]} placeholder="Napisz polecenie, np. „Przypomnij mi jutro o 10…”" placeholderTextColor={colors.textMuted} value={text} onChangeText={setText} onSubmitEditing={() => text.trim() && send.mutate(text.trim())} returnKeyType="send" accessibilityLabel="Polecenie tekstowe" editable={!send.isPending} />
        <Button label="➤" accessibilityLabel="Wyślij" loading={send.isPending} disabled={!text.trim() || !online} onPress={() => send.mutate(text.trim())} />
      </View>
      {!online ? <Txt small muted>Bez internetu asystent AI nie odpowiada — notatkę lub zadanie zapiszesz lokalnie poniżej.</Txt> : null}
      {send.error ? <ErrorState error={send.error} onRetry={() => text.trim() && send.mutate(text.trim())} /> : null}
      {last ? (
        <Card>
          <TranscriptBubble role="assistant" text={last.reply} />
          <ActionPreview steps={last.steps} />
        </Card>
      ) : null}

      <SectionTitle>Szybkie akcje</SectionTitle>
      <View style={[s.row, { flexWrap: "wrap" }]}>
        <Button label="+ Notatka" variant="secondary" onPress={() => router.push("/notes/new")} />
        <Button label="+ Zadanie" variant="secondary" onPress={() => router.push("/tasks?add=1")} />
        <Button label="+ Przypomnienie" variant="secondary" onPress={() => router.push("/reminders?add=1")} />
      </View>

      <SectionTitle>Plan dnia</SectionTitle>
      {plan.isLoading ? <Txt muted>Ładowanie…</Txt> : plan.error ? <ErrorState error={plan.error} onRetry={() => plan.refetch()} /> : plan.data?.tasks.length ? plan.data.tasks.map((t) => <TaskCard key={t.id} task={t} />) : <EmptyState title="Nic na dziś" hint="Powiedz „Dodaj zadanie na dziś…” albo dodaj ręcznie." />}
      <View style={[s.row, { flexWrap: "wrap" }]}>
        <Button label="Wszystkie zadania" variant="ghost" onPress={() => router.push("/tasks")} />
        <Button label="Notatki" variant="ghost" onPress={() => router.push("/notes")} />
        <Button label="Przypomnienia" variant="ghost" onPress={() => router.push("/reminders")} />
      </View>
      <ApprovalSheet approval={approval} onClose={() => { setApproval(null); setOrb("idle"); }} />
    </Screen>
  );
}
