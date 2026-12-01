import React, { useState } from "react";
import { TextInput } from "react-native";
import { router } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Screen, Txt, s } from "../src/components/ui";
import { devLogin, signInWithEmailOtp, supabase, verifyEmailOtp } from "../src/lib/session";
import { appConfig } from "../src/lib/config";
import { colors } from "../src/theme/tokens";

export default function Login() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const done = async () => { await qc.invalidateQueries(); router.replace("/"); };
  return (
    <Screen title="VERO">
      <Txt muted>Your voice. Your life. Your AI.</Txt>
      <Txt small muted>VERO to asystent AI (nie człowiek). Aplikacja przeznaczona dla osób pełnoletnich.</Txt>
      <TextInput style={s.input} placeholder="E-mail" placeholderTextColor={colors.textMuted} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} accessibilityLabel="Adres e-mail" />
      {supabase ? (
        !sent ? (
          <Button label="Wyślij kod logowania" loading={busy} onPress={() => run(async () => { await signInWithEmailOtp(email.trim()); setSent(true); })} />
        ) : (
          <>
            <TextInput style={s.input} placeholder="Kod z e-maila" placeholderTextColor={colors.textMuted} keyboardType="number-pad" value={code} onChangeText={setCode} accessibilityLabel="Kod jednorazowy" />
            <Button label="Zaloguj" loading={busy} onPress={() => run(async () => { await verifyEmailOtp(email.trim(), code.trim()); await done(); })} />
          </>
        )
      ) : (
        <Txt small muted>Supabase Auth nie jest skonfigurowany (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).</Txt>
      )}
      {appConfig.devLogin ? <Button label="[DEV] Zaloguj lokalnie" variant="ghost" loading={busy} onPress={() => run(async () => { await devLogin(email.trim() || "dev@vero.local"); await done(); })} /> : null}
      {err ? <Txt style={{ color: colors.danger }}>{err}</Txt> : null}
    </Screen>
  );
}
