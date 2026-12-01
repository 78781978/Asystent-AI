import React, { useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { colors, radius, space } from "../theme/tokens";
import { Button, Txt } from "./ui";

export interface Approval { id: string; tool_name: string; risk: string; payload_hash: string; preview: Record<string, unknown>; expires_at: string }

/** Świadoma zgoda na DOKŁADNĄ operację (spec §43). Hash payloadu wysyłany z tym, co użytkownik zobaczył. */
export function ApprovalSheet({ approval, onClose }: { approval: Approval | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: async (ok: boolean) =>
      ok
        ? api<{ userMessage: string }>(`/v1/approvals/${approval!.id}/confirm`, { method: "POST", body: { payload_hash: approval!.payload_hash } }).then((r) => r.userMessage)
        : api<{ message: string }>(`/v1/approvals/${approval!.id}/reject`, { method: "POST", body: {} }).then((r) => r.message),
    onSuccess: (msg) => { setResult(msg); void qc.invalidateQueries(); },
    onError: (e) => setResult((e as Error).message),
  });
  return (
    <Modal visible={!!approval} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#000a" }}>
        <View style={{ backgroundColor: colors.deepNavy, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.xl, gap: space.md, maxHeight: "85%" }}>
          <Txt bold style={{ fontSize: 20 }}>Zatwierdź działanie</Txt>
          <Txt muted small>Ryzyko {approval?.risk}: {approval?.tool_name}. Zgoda dotyczy wyłącznie poniższej treści i wygasa {approval ? new Date(approval.expires_at).toLocaleTimeString("pl-PL") : ""}.</Txt>
          <ScrollView style={{ maxHeight: 320 }}>
            {approval && Object.entries(approval.preview).map(([k, v]) => (
              <View key={k} style={{ marginBottom: space.sm }}>
                <Txt small muted>{k}</Txt>
                <Txt>{String(v)}</Txt>
              </View>
            ))}
          </ScrollView>
          {result ? (
            <>
              <Txt accessibilityLiveRegion="polite">{result}</Txt>
              <Button label="Zamknij" onPress={() => { setResult(null); onClose(); }} />
            </>
          ) : (
            <View style={{ flexDirection: "row", gap: space.md }}>
              <Button label="Odrzuć" variant="secondary" style={{ flex: 1 }} onPress={() => decide.mutate(false)} disabled={decide.isPending} />
              <Button label="Zatwierdź" style={{ flex: 1 }} loading={decide.isPending} onPress={() => decide.mutate(true)} />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
