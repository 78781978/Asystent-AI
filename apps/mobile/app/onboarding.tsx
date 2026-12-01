import React, { useState } from "react";
import { Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Screen, Txt, s } from "../src/components/ui";
import { api, deviceTimezone } from "../src/lib/api";
import { colors, space } from "../src/theme/tokens";

function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={[s.row, { justifyContent: "space-between" }]}>
      <Txt style={{ flex: 1 }}>{label}</Txt>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.cyan }} />
    </View>
  );
}

/** Onboarding 18+ (spec §44). Uprawnienia systemowe (mikrofon, powiadomienia) proszone później, w kontekście funkcji. */
export default function Onboarding() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [ai, setAi] = useState(false);
  const [memory, setMemory] = useState(true);
  const m = useMutation({
    mutationFn: () => api("/v1/onboarding", { method: "POST", body: { confirm_age_18_plus: true, accept_terms: true, accept_privacy_policy: true, acknowledge_ai: true, memory_opt_in: memory, display_name: name.trim() || undefined, timezone: deviceTimezone() } }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["me"] }); router.replace("/"); },
  });
  return (
    <Screen title="Witaj w VERO">
      <Txt muted>Kilka ustaleń, zanim zaczniemy.</Txt>
      <TextInput style={s.input} placeholder="Jak mam się do Ciebie zwracać? (opcjonalnie)" placeholderTextColor={colors.textMuted} value={name} onChangeText={setName} />
      <Card style={{ gap: space.md }}>
        <Check label="Mam ukończone 18 lat" value={age} onChange={setAge} />
        <Check label="Akceptuję regulamin" value={terms} onChange={setTerms} />
        <Check label="Zapoznałem(-am) się z polityką prywatności" value={privacy} onChange={setPrivacy} />
        <Check label="Rozumiem, że VERO jest systemem AI, który może się mylić, i że zawsze pokaże, co faktycznie wykonał" value={ai} onChange={setAi} />
      </Card>
      <Card>
        <Check label="Pamięć długoterminowa (możesz ją przeglądać, edytować i wyłączyć)" value={memory} onChange={setMemory} />
        <Txt small muted>Surowe audio nie jest przechowywane. Dane wrażliwe zapisuję tylko po osobnej zgodzie.</Txt>
      </Card>
      <Button label="Rozpocznij" disabled={!(age && terms && privacy && ai)} loading={m.isPending} onPress={() => m.mutate()} />
      {m.error ? <Txt style={{ color: colors.danger }}>{(m.error as Error).message}</Txt> : null}
    </Screen>
  );
}
