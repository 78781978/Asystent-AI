import React, { useState } from "react";
import { Alert, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, LoadingState, Screen, SectionTitle, Txt, s } from "../../src/components/ui";
import { api } from "../../src/lib/api";
import { useMe } from "../../src/lib/hooks";
import { signOut } from "../../src/lib/session";
import { clearOutbox } from "../../src/lib/outbox";
import { enableNotificationsAndRegister, unregisterDevice } from "../../src/lib/notifications";
import { useVoiceStore } from "../../src/voice/voiceStore";
import { colors } from "../../src/theme/tokens";

const PERSONAS: Array<[string, string]> = [["secretary", "Sekretarz"], ["manager", "Menedżer"], ["friendly", "Przyjazny rozmówca"], ["advisor", "Konkretny doradca"], ["focus", "Tryb skupienia"]];
const AUTONOMY: Array<[number, string, string]> = [
  [1, "Doradca", "Tylko odpowiedzi i propozycje"],
  [2, "Sekretarz", "Notatki, zadania, przypomnienia i szkice (domyślnie)"],
  [3, "Wykonawca", "Odwracalne działania w podłączonych narzędziach"],
];

export default function Profile() {
  const qc = useQueryClient();
  const me = useMe();
  const [name, setName] = useState<string | null>(null);
  const [quiet, setQuiet] = useState<{ start: string; end: string } | null>(null);
  const [notifStatus, setNotifStatus] = useState<string | null>(null);
  const inval = () => void qc.invalidateQueries({ queryKey: ["me"] });
  const patchPrefs = useMutation({ mutationFn: (b: object) => api("/v1/me/preferences", { method: "PATCH", body: b }), onSuccess: inval });
  const patchAssistant = useMutation({ mutationFn: (b: object) => api("/v1/me/assistant", { method: "PATCH", body: b }), onSuccess: inval });

  if (me.isLoading) return <Screen><LoadingState /></Screen>;
  if (me.error || !me.data) return <Screen><ErrorState error={me.error} onRetry={() => me.refetch()} /></Screen>;
  const { assistant, preferences } = me.data;

  const logout = async () => {
    await unregisterDevice();
    await clearOutbox();
    useVoiceStore.getState().reset();
    await signOut();
    qc.clear();
    router.replace("/login");
  };

  return (
    <Screen title="Profil">
      <SectionTitle>Asystent</SectionTitle>
      <Card>
        <Txt small muted>Imię asystenta</Txt>
        <View style={s.row}>
          <TextInput style={[s.input, { flex: 1 }]} value={name ?? assistant.name} onChangeText={setName} accessibilityLabel="Imię asystenta" />
          <Button label="Zapisz" variant="secondary" disabled={!name?.trim()} onPress={() => patchAssistant.mutate({ name: name!.trim() })} />
        </View>
        <Txt small muted>Osobowość</Txt>
        <View style={[s.row, { flexWrap: "wrap" }]}>
          {PERSONAS.map(([k, l]) => <Button key={k} label={assistant.persona === k ? `✓ ${l}` : l} variant={assistant.persona === k ? "primary" : "ghost"} onPress={() => patchAssistant.mutate({ persona: k })} />)}
        </View>
        <Txt small muted>Długość odpowiedzi</Txt>
        <View style={s.row}>
          {(["short", "medium", "long"] as const).map((k) => <Button key={k} label={{ short: "Krótko", medium: "Średnio", long: "Szczegółowo" }[k]} variant={assistant.response_length === k ? "primary" : "ghost"} onPress={() => patchAssistant.mutate({ response_length: k })} />)}
        </View>
        <Txt small muted>Głos: wybór z legalnego katalogu ElevenLabs po konfiguracji agenta (V1). VERO nie podszywa się pod realne osoby.</Txt>
      </Card>

      <SectionTitle>Poziom autonomii</SectionTitle>
      {AUTONOMY.map(([lvl, label, desc]) => (
        <Card key={lvl} onPress={() => patchPrefs.mutate({ autonomy_level: lvl })} label={`Poziom ${label}`} style={preferences.autonomy_level === lvl ? { borderColor: colors.cyan } : undefined}>
          <Txt bold>{preferences.autonomy_level === lvl ? "✓ " : ""}{lvl}. {label}</Txt>
          <Txt small muted>{desc}</Txt>
        </Card>
      ))}
      <Txt small muted>Wysyłka do odbiorców, publikacja, usunięcia i połączenia zawsze wymagają osobnej zgody. Płatności są wyłączone.</Txt>

      <SectionTitle>Powiadomienia</SectionTitle>
      <Card>
        <Button label="Włącz powiadomienia na tym urządzeniu" variant="secondary" onPress={() => void enableNotificationsAndRegister().then(setNotifStatus).catch((e: Error) => setNotifStatus(e.message))} />
        {notifStatus ? <Txt small muted>Status: {notifStatus === "granted" ? "włączone" : notifStatus === "denied" ? "zablokowane — zmień w ustawieniach systemu" : notifStatus}</Txt> : null}
        <Txt small muted>Godziny ciszy (dotyczą planu dnia i powiadomień proaktywnych)</Txt>
        <View style={s.row}>
          <TextInput style={[s.input, { width: 90 }]} placeholder="22:00" placeholderTextColor={colors.textMuted} value={quiet?.start ?? preferences.quiet_hours_start ?? ""} onChangeText={(t) => setQuiet({ start: t, end: quiet?.end ?? preferences.quiet_hours_end ?? "" })} accessibilityLabel="Początek ciszy" />
          <TextInput style={[s.input, { width: 90 }]} placeholder="07:00" placeholderTextColor={colors.textMuted} value={quiet?.end ?? preferences.quiet_hours_end ?? ""} onChangeText={(t) => setQuiet({ start: quiet?.start ?? preferences.quiet_hours_start ?? "", end: t })} accessibilityLabel="Koniec ciszy" />
          <Button label="Zapisz" variant="secondary" disabled={!quiet} onPress={() => patchPrefs.mutate({ quiet_hours_start: quiet?.start || null, quiet_hours_end: quiet?.end || null })} />
        </View>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <Txt style={{ flex: 1 }}>Pokazuj treść wrażliwych przypomnień na ekranie blokady</Txt>
          <Switch value={preferences.lock_screen_previews} onValueChange={(v) => patchPrefs.mutate({ lock_screen_previews: v })} trackColor={{ true: colors.cyan }} />
        </View>
        <Txt small muted>Powiadomienia push nie gwarantują dostarczenia co do sekundy. Nie używaj VERO jako alarmu bezpieczeństwa ani przypomnień o lekach krytycznych.</Txt>
      </Card>
      {patchPrefs.error ? <Txt style={{ color: colors.danger }}>{(patchPrefs.error as Error).message}</Txt> : null}

      <SectionTitle>Prywatność i konto</SectionTitle>
      <Button label="Prywatność, zgody i eksport danych" variant="secondary" onPress={() => router.push("/settings/privacy")} />
      <Button label="Wyloguj" variant="ghost" onPress={() => void logout()} />
      <Button label="Usuń konto" variant="danger" onPress={() => Alert.alert("Usunąć konto?", "Zatrzymamy automatyzacje, odwołamy urządzenia i integracje oraz usuniemy dane. Tej operacji nie można cofnąć.", [
        { text: "Anuluj", style: "cancel" },
        { text: "Usuń", style: "destructive", onPress: () => void api<{ message: string }>("/v1/account", { method: "DELETE", body: { confirm: "USUŃ KONTO" } }).then(async (r) => { Alert.alert("Konto usunięte", r.message); await clearOutbox(); await signOut(); qc.clear(); router.replace("/login"); }).catch((e: Error) => Alert.alert("Błąd", e.message)) },
      ])} />
    </Screen>
  );
}
