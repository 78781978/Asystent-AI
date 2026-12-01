import React from "react";
import { Share, Switch, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Screen, SectionTitle, Txt, s } from "../../src/components/ui";
import { api } from "../../src/lib/api";
import { colors } from "../../src/theme/tokens";

export default function Privacy() {
  const qc = useQueryClient();
  const consents = useQuery({ queryKey: ["consents"], queryFn: () => api<{ consents: Array<{ consent_type: string; granted: boolean; granted_at: string }> }>("/v1/consents") });
  const set = useMutation({ mutationFn: (b: { consent_type: string; granted: boolean }) => api("/v1/consents", { method: "POST", body: b }), onSuccess: () => void qc.invalidateQueries() });
  const has = (t: string) => consents.data?.consents.find((c) => c.consent_type === t)?.granted ?? false;
  return (
    <Screen>
      <SectionTitle>Zgody</SectionTitle>
      <Card>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <Txt style={{ flex: 1 }}>Zapisywanie danych wrażliwych w pamięci (np. zdrowie)</Txt>
          <Switch value={has("sensitive_memory")} onValueChange={(v) => set.mutate({ consent_type: "sensitive_memory", granted: v })} trackColor={{ true: colors.cyan }} />
        </View>
        <Txt small muted>Cofnięcie zgody usuwa zapisane dane wrażliwe. Hasła, PIN-y, numery kart i klucze nigdy nie są zapisywane.</Txt>
      </Card>
      <SectionTitle>Jak przetwarzamy dane</SectionTitle>
      <Card>
        <Txt small>• Surowe audio nie jest przechowywane. Głos przetwarza ElevenLabs w czasie rozmowy.</Txt>
        <Txt small>• Rozumienie złożonych poleceń może wykorzystywać model Anthropic Claude (tylko gdy skonfigurowany).</Txt>
        <Txt small>• Dane są izolowane per użytkownik i przestrzeń (Row Level Security).</Txt>
        <Txt small>• Usunięte dane znikają z bazy i indeksów; kopie zapasowe wygasają do 30 dni.</Txt>
        <Txt small muted>To nie jest porada prawna. Pełna polityka prywatności: docs/PRIVACY.md (do weryfikacji prawnej przed premierą).</Txt>
      </Card>
      <Button label="Eksportuj wszystkie moje dane (JSON)" variant="secondary" onPress={() => void api("/v1/account/export").then((d) => Share.share({ message: JSON.stringify(d, null, 2) }))} />
      <Button label="Historia działań (audyt)" variant="ghost" onPress={() => void api<{ events: Array<{ action: string; created_at: string }> }>("/v1/audit").then((d) => Share.share({ message: d.events.map((e) => `${e.created_at} ${e.action}`).join("\n") }))} />
    </Screen>
  );
}
