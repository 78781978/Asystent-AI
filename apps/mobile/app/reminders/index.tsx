import React, { useState } from "react";
import { TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, SectionTitle, Txt, s } from "../../src/components/ui";
import { ReminderCard, type Reminder } from "../../src/components/cards";
import { api, deviceTimezone } from "../../src/lib/api";
import { colors } from "../../src/theme/tokens";

/** Lokalny czas „YYYY-MM-DD HH:mm” w strefie urządzenia → ISO z offsetem (zapisywany w UTC + IANA timezone). */
function localToIso(date: string, time: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m || !t) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export default function Reminders() {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const tomorrow = new Date(Date.now() + 86_400_000);
  const [date, setDate] = useState(`${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`);
  const [time, setTime] = useState("10:00");
  const list = useQuery({ queryKey: ["reminders"], queryFn: () => api<{ reminders: Reminder[] }>("/v1/reminders") });
  const add = useMutation({
    mutationFn: () => {
      const iso = localToIso(date, time);
      if (!iso) throw new Error("Podaj datę RRRR-MM-DD i godzinę GG:MM.");
      return api("/v1/reminders", { method: "POST", body: { title: title.trim(), remind_at: iso, timezone: deviceTimezone() } });
    },
    onSuccess: () => { setTitle(""); void qc.invalidateQueries({ queryKey: ["reminders"] }); },
  });
  const act = useMutation({ mutationFn: (a: { id: string; body: object }) => api(`/v1/reminders/${a.id}`, { method: "PATCH", body: a.body }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["reminders"] }) });
  return (
    <Screen>
      <Card>
        <TextInput style={s.input} placeholder="O czym przypomnieć?" placeholderTextColor={colors.textMuted} value={title} onChangeText={setTitle} accessibilityLabel="Treść przypomnienia" />
        <View style={s.row}>
          <TextInput style={[s.input, { flex: 1 }]} value={date} onChangeText={setDate} accessibilityLabel="Data" />
          <TextInput style={[s.input, { width: 90 }]} value={time} onChangeText={setTime} accessibilityLabel="Godzina" />
        </View>
        <Button label="Dodaj przypomnienie" disabled={!title.trim()} loading={add.isPending} onPress={() => add.mutate()} />
        {add.error ? <Txt small style={{ color: colors.danger }}>{(add.error as Error).message}</Txt> : null}
        <Txt small muted>Strefa: {deviceTimezone()}</Txt>
      </Card>
      <SectionTitle>Twoje przypomnienia</SectionTitle>
      {list.isLoading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.reminders.length ? <EmptyState title="Brak przypomnień" hint="Powiedz „Przypomnij mi jutro o 10…”" /> :
        list.data.reminders.map((r) => (
          <View key={r.id}>
            <ReminderCard r={r} />
            {r.status === "active" ? (
              <View style={[s.row, { flexWrap: "wrap" }]}>
                <Button label="Wykonane" variant="ghost" onPress={() => act.mutate({ id: r.id, body: { status: "done" } })} />
                <Button label="+1 h" variant="ghost" onPress={() => act.mutate({ id: r.id, body: { snooze_minutes: 60 } })} />
                <Button label="Jutro" variant="ghost" onPress={() => act.mutate({ id: r.id, body: { snooze_tomorrow: true } })} />
                <Button label="Anuluj" variant="ghost" onPress={() => act.mutate({ id: r.id, body: { status: "cancelled" } })} />
              </View>
            ) : null}
          </View>
        ))}
    </Screen>
  );
}
