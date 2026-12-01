import React, { useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, SectionTitle, StatusPill, Txt, s } from "../../src/components/ui";
import { ApprovalSheet, type Approval } from "../../src/components/ApprovalSheet";
import { api } from "../../src/lib/api";
import { useMe } from "../../src/lib/hooks";
import { colors } from "../../src/theme/tokens";

interface Run { id: string; source: string; status: string; summary: string | null; input_text: string | null; created_at: string; steps_count: number }
interface Integration { provider: string; label: string; status: string; mode: string | null; stage: string }
interface Workflow { id: string; name: string; status: string; definition: { trigger: { time: string; days: number[] } } | null; recent_runs: Array<{ status: string; started_at: string }> | null }

/** Command Center (spec §36): zgody, przebiegi, automatyzacje, integracje, użycie i STOP ALL. */
export default function Actions() {
  const qc = useQueryClient();
  const me = useMe();
  const [selected, setSelected] = useState<Approval | null>(null);
  const [time, setTime] = useState("08:00");
  const approvals = useQuery({ queryKey: ["approvals"], queryFn: () => api<{ approvals: Approval[] }>("/v1/approvals") });
  const runs = useQuery({ queryKey: ["runs"], queryFn: () => api<{ runs: Run[] }>("/v1/runs?limit=20") });
  const integrations = useQuery({ queryKey: ["integrations"], queryFn: () => api<{ integrations: Integration[] }>("/v1/integrations") });
  const workflows = useQuery({ queryKey: ["workflows"], queryFn: () => api<{ workflows: Workflow[] }>("/v1/workflows") });
  const usage = useQuery({ queryKey: ["usage"], queryFn: () => api<{ usage: Array<{ kind: string; provider: string; quantity: number; estimated: boolean }> }>("/v1/usage/summary") });
  const stopped = me.data?.controls.stopped;

  const stop = useMutation({ mutationFn: () => api<{ message: string }>(stopped ? "/v1/control/resume" : "/v1/control/stop-all", { method: "POST", body: {} }), onSuccess: (r) => { Alert.alert(stopped ? "Wznowiono" : "STOP ALL", r.message); void qc.invalidateQueries(); } });
  const briefing = useMutation({ mutationFn: () => api<{ preview: string; workflow_id: string }>("/v1/workflows/daily-briefing", { method: "POST", body: { time, days: [1, 2, 3, 4, 5], activate: false } }),
    onSuccess: (r) => Alert.alert("Podgląd automatyzacji", r.preview, [{ text: "Anuluj", style: "cancel" }, { text: "Włącz", onPress: () => void api(`/v1/workflows/${r.workflow_id}/status`, { method: "POST", body: { status: "active" } }).then(() => qc.invalidateQueries({ queryKey: ["workflows"] })).catch((e: Error) => Alert.alert("Błąd", e.message)) }]) });
  const wfStatus = useMutation({ mutationFn: (a: { id: string; status: string }) => api(`/v1/workflows/${a.id}/status`, { method: "POST", body: { status: a.status } }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["workflows"] }) });
  const cancelRun = useMutation({ mutationFn: (id: string) => api<{ message: string }>(`/v1/runs/${id}/cancel`, { method: "POST", body: {} }), onSuccess: (r) => { Alert.alert("Anulowano", r.message); void qc.invalidateQueries(); } });

  return (
    <Screen title="Centrum działań">
      <Button
        label={stopped ? "▶ Wznów agentów" : "⛔ STOP ALL AGENTS"} variant={stopped ? "primary" : "danger"} loading={stop.isPending}
        onPress={() => Alert.alert(stopped ? "Wznowić agentów?" : "Zatrzymać wszystkich agentów?", stopped ? "Wstrzymane automatyzacje włączysz ręcznie." : "Nowe działania zostaną zablokowane, oczekujące anulowane. Wykonane już działania NIE zostaną cofnięte.", [{ text: "Anuluj", style: "cancel" }, { text: "Tak", style: "destructive", onPress: () => stop.mutate() }])}
      />

      <SectionTitle>Oczekujące zgody</SectionTitle>
      {approvals.isLoading ? <LoadingState /> : approvals.error ? <ErrorState error={approvals.error} onRetry={() => approvals.refetch()} /> : !approvals.data?.approvals.length ? <EmptyState title="Brak oczekujących zgód" /> :
        approvals.data.approvals.map((a) => (
          <Card key={a.id} onPress={() => setSelected(a)} label={`Zgoda na ${a.tool_name}`}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Txt bold>{a.tool_name}</Txt><StatusPill status="awaiting_approval" /></View>
            <Txt small muted>Ryzyko {a.risk} · wygasa {new Date(a.expires_at).toLocaleTimeString("pl-PL")}</Txt>
          </Card>
        ))}

      <SectionTitle>Automatyzacje</SectionTitle>
      {workflows.data?.workflows.map((w) => (
        <Card key={w.id}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Txt bold>{w.name} {w.definition ? `· ${w.definition.trigger.time}` : ""}</Txt><StatusPill status={w.status === "active" ? "active" : w.status} /></View>
          {w.recent_runs?.[0] ? <Txt small muted>Ostatnio: {w.recent_runs[0].status} ({new Date(w.recent_runs[0].started_at).toLocaleString("pl-PL")})</Txt> : <Txt small muted>Jeszcze nie uruchomiono</Txt>}
          <Button label={w.status === "active" ? "Wstrzymaj" : "Włącz"} variant="secondary" onPress={() => wfStatus.mutate({ id: w.id, status: w.status === "active" ? "paused" : "active" })} />
        </Card>
      ))}
      <Card>
        <Txt bold>Codzienny plan dnia (dni robocze)</Txt>
        <View style={s.row}>
          <TextInput style={[s.input, { width: 100 }]} value={time} onChangeText={setTime} placeholder="08:00" placeholderTextColor={colors.textMuted} accessibilityLabel="Godzina planu dnia" />
          <Button label="Podgląd i zapis" variant="secondary" loading={briefing.isPending} onPress={() => briefing.mutate()} />
        </View>
        {briefing.error ? <Txt small style={{ color: colors.danger }}>{(briefing.error as Error).message}</Txt> : null}
      </Card>

      <SectionTitle>Ostatnie przebiegi</SectionTitle>
      {runs.isLoading ? <LoadingState /> : runs.error ? <ErrorState error={runs.error} onRetry={() => runs.refetch()} /> : !runs.data?.runs.length ? <EmptyState title="Brak przebiegów" /> :
        runs.data.runs.map((r) => (
          <Card key={r.id}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Txt small muted>{r.source} · {new Date(r.created_at).toLocaleString("pl-PL")}</Txt><StatusPill status={r.status} /></View>
            {r.input_text ? <Txt>„{r.input_text.slice(0, 140)}”</Txt> : null}
            {r.summary ? <Txt small muted>{r.summary.slice(0, 300)}</Txt> : null}
            {["awaiting_approval", "running", "queued"].includes(r.status) ? <Button label="Anuluj przebieg" variant="ghost" onPress={() => cancelRun.mutate(r.id)} /> : null}
          </Card>
        ))}

      <SectionTitle>Integracje</SectionTitle>
      {integrations.data?.integrations.map((i) => (
        <Card key={i.provider}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Txt bold>{i.label}</Txt><StatusPill status={i.status} /></View>
          <Txt small muted>{i.mode === "mock" ? "Tryb MOCK (dev) — nic nie opuszcza systemu" : `Planowane: ${i.stage}`}</Txt>
          {i.status === "connected" ? <Button label="Odłącz" variant="ghost" onPress={() => void api(`/v1/integrations/${i.provider}/disconnect`, { method: "POST", body: {} }).then(() => qc.invalidateQueries({ queryKey: ["integrations"] }))} /> : null}
        </Card>
      ))}

      <SectionTitle>Użycie w tym miesiącu</SectionTitle>
      <Card>
        {usage.data?.usage.length ? usage.data.usage.map((u) => <Txt key={`${u.kind}-${u.provider}`} small>{u.kind} ({u.provider}): {Math.round(u.quantity)}{u.estimated ? " · szacunek" : ""}</Txt>) : <Txt small muted>Brak zarejestrowanego użycia.</Txt>}
      </Card>
      <ApprovalSheet approval={selected} onClose={() => setSelected(null)} />
    </Screen>
  );
}
