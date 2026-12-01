import React, { useState } from "react";
import { Alert, Share, Switch, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, StatusPill, Txt, s } from "../../src/components/ui";
import { api } from "../../src/lib/api";
import { useMe } from "../../src/lib/hooks";
import { colors } from "../../src/theme/tokens";

interface Item { id: string; content: string; category: string; layer: string; status: string; source_type?: string; created_at?: string }

/** Ekran pamięci (spec §5): wyszukaj, edytuj, zatwierdź, archiwizuj, usuń, eksportuj, wyłącz pamięć. */
export default function Memory() {
  const qc = useQueryClient();
  const me = useMe();
  const [q, setQ] = useState("");
  const [newText, setNewText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const list = useQuery({ queryKey: ["memory", q], queryFn: () => api<{ items: Item[] }>(`/v1/memory${q ? `?q=${encodeURIComponent(q)}` : ""}`) });
  const inval = () => void qc.invalidateQueries({ queryKey: ["memory"] });
  const patch = useMutation({ mutationFn: (a: { id: string; body: object }) => api(`/v1/memory/${a.id}`, { method: "PATCH", body: a.body }), onSuccess: () => { setEditing(null); inval(); } });
  const del = useMutation({ mutationFn: (id: string) => api(`/v1/memory/${id}`, { method: "DELETE" }), onSuccess: inval });
  const add = useMutation({ mutationFn: () => api("/v1/memory", { method: "POST", body: { content: newText.trim() } }), onSuccess: () => { setNewText(""); inval(); } });
  const toggle = useMutation({ mutationFn: (v: boolean) => api("/v1/consents", { method: "POST", body: { consent_type: "memory", granted: v } }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["me"] }) });
  const enabled = me.data?.preferences.memory_enabled ?? false;

  return (
    <Screen title="Pamięć">
      <Card>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <Txt style={{ flex: 1 }}>Pamięć długoterminowa {enabled ? "włączona" : "wyłączona"}</Txt>
          <Switch value={enabled} onValueChange={(v) => toggle.mutate(v)} accessibilityLabel="Pamięć długoterminowa" trackColor={{ true: colors.cyan }} />
        </View>
        <Txt small muted>Powiedz „Nie zapisuj tego”, aby rozmowa była w trybie bez pamięci. Propozycje asystenta wymagają Twojego zatwierdzenia.</Txt>
      </Card>
      <TextInput style={s.input} placeholder="Szukaj w pamięci…" placeholderTextColor={colors.textMuted} value={q} onChangeText={setQ} accessibilityLabel="Szukaj w pamięci" />
      <View style={s.row}>
        <TextInput style={[s.input, { flex: 1 }]} placeholder="Dodaj fakt lub preferencję" placeholderTextColor={colors.textMuted} value={newText} onChangeText={setNewText} />
        <Button label="+" accessibilityLabel="Dodaj do pamięci" disabled={!newText.trim() || !enabled} onPress={() => add.mutate()} />
      </View>
      {list.isLoading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.items.length ? <EmptyState title="Pamięć jest pusta" hint="Powiedz „Zapamiętaj, że…”" /> :
        list.data.items.map((m) => (
          <Card key={m.id}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Txt small muted>{m.layer} · {m.category}</Txt><StatusPill status={m.status} /></View>
            {editing?.id === m.id ? (
              <>
                <TextInput style={s.input} value={editing.text} onChangeText={(t) => setEditing({ id: m.id, text: t })} multiline />
                <View style={s.row}><Button label="Zapisz" onPress={() => patch.mutate({ id: m.id, body: { content: editing.text } })} /><Button label="Anuluj" variant="ghost" onPress={() => setEditing(null)} /></View>
              </>
            ) : <Txt>{m.content}</Txt>}
            {m.source_type ? <Txt small muted>Źródło: {m.source_type === "user_explicit" ? "Twoje polecenie" : m.source_type === "assistant_proposal" ? "propozycja asystenta" : m.source_type}{m.created_at ? ` · ${new Date(m.created_at).toLocaleDateString("pl-PL")}` : ""}</Txt> : null}
            <View style={[s.row, { flexWrap: "wrap" }]}>
              {m.status === "proposed" ? <Button label="Zatwierdź" variant="secondary" onPress={() => patch.mutate({ id: m.id, body: { status: "confirmed" } })} /> : null}
              <Button label="Edytuj" variant="ghost" onPress={() => setEditing({ id: m.id, text: m.content })} />
              {m.status !== "archived" ? <Button label="Archiwizuj" variant="ghost" onPress={() => patch.mutate({ id: m.id, body: { status: "archived" } })} /> : null}
              <Button label="Usuń" variant="ghost" onPress={() => Alert.alert("Usunąć z pamięci?", "Treść zostanie trwale usunięta z bazy i indeksów.", [{ text: "Anuluj", style: "cancel" }, { text: "Usuń", style: "destructive", onPress: () => del.mutate(m.id) }])} />
            </View>
          </Card>
        ))}
      <Button label="Eksportuj pamięć (JSON)" variant="ghost" onPress={() => void api("/v1/memory/export").then((d) => Share.share({ message: JSON.stringify(d, null, 2) }))} />
    </Screen>
  );
}
