/**
 * VoiceProvider — adapter ElevenLabs Agents (spec §42). Domena aplikacji nie zależy od SDK: ekrany używają useVero().
 * - Token rozmowy pobiera backend (POST /v1/voice/sessions); klucz API nie trafia do aplikacji.
 * - Agent wywołuje client tools; każdy trafia do tego samego API (executor, policy, RLS) co czat tekstowy.
 * - Długie działania: zwracamy status i run_id — rozmowa nie jest blokowana.
 * Wymaga Development Build (WebRTC/LiveKit). Weryfikacja na urządzeniu: docs/TEST_REPORT.md (status: not run).
 */
import React, { createContext, useCallback, useContext, useMemo } from "react";
import { PermissionsAndroid, Platform } from "react-native";
import { ConversationProvider, useConversation } from "@elevenlabs/react-native";
import type { CommandResponse } from "@vero/contracts";
import { api, ApiError, newId } from "../lib/api";
import { runDeviceAction } from "../lib/deviceActions";
import { useUi } from "../state/ui";
import { useVoiceStore } from "./voiceStore";

interface VoiceSessionResponse {
  voice_session_id: string;
  conversation_token: string;
  server_location: "us" | "eu-residency" | "in-residency" | "global";
  dynamic_variables: Record<string, string>;
  overrides: Record<string, unknown>;
}

interface VeroVoice {
  status: "disconnected" | "connecting" | "connected";
  isSpeaking: boolean;
  isMuted: boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  setMuted: (m: boolean) => void;
  sendText: (t: string) => void;
}
const Ctx = createContext<VeroVoice | null>(null);

async function ensureMicPermission(): Promise<boolean> {
  if (Platform.OS !== "android") return true; // iOS: systemowy prompt przy pierwszym użyciu mikrofonu (NSMicrophoneUsageDescription)
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: "Mikrofon dla rozmowy z VERO",
    message: "Mikrofon jest używany tylko w trakcie rozmowy, którą rozpoczynasz. Bez zgody możesz korzystać z czatu tekstowego.",
    buttonPositive: "Zezwól",
  });
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

/** Client tools zarejestrowane w agencie ElevenLabs (nazwy muszą być zgodne z konfiguracją agenta — docs/ELEVENLABS_SETUP.md). */
const clientTools = {
  vero_command: async (params: { text: string }) => {
    try {
      const r = await api<CommandResponse>("/v1/commands", { method: "POST", body: { text: String(params.text ?? "").slice(0, 4000), source: "voice", idempotency_key: newId() } });
      for (const a of r.device_actions) await runDeviceAction(a);
      useUi.getState().setOrb(r.status === "awaiting_approval" ? "awaiting_approval" : "speaking");
      return r.reply;
    } catch (e) {
      return e instanceof ApiError && e.code === "offline" ? "Nie mam połączenia z serwerem — niczego nie zapisałam. Spróbuj ponownie." : `Nie udało się wykonać polecenia: ${(e as Error).message}`;
    }
  },
  get_run_status: async (params: { run_id: string }) => {
    try {
      const r = await api<{ run: { status: string; summary: string | null } }>(`/v1/runs/${encodeURIComponent(params.run_id)}`);
      return `Status: ${r.run.status}. ${r.run.summary ?? ""}`;
    } catch (e) {
      return `Nie mogę sprawdzić statusu: ${(e as Error).message}`;
    }
  },
};

function Inner({ children }: { children: React.ReactNode }) {
  const conversation = useConversation();
  const store = useVoiceStore();
  const setOrb = useUi((s) => s.setOrb);

  const start = useCallback(async () => {
    store.setError(null);
    if (!(await ensureMicPermission())) {
      store.setError("Brak zgody na mikrofon — rozmowa głosowa niedostępna. Czat tekstowy działa normalnie.");
      setOrb("idle");
      return;
    }
    setOrb("thinking");
    try {
      const s = await api<VoiceSessionResponse>("/v1/voice/sessions", { method: "POST", body: {} });
      store.setSession(s.voice_session_id);
      await conversation.startSession({ conversationToken: s.conversation_token, dynamicVariables: s.dynamic_variables, overrides: s.overrides } as Parameters<typeof conversation.startSession>[0]);
      setOrb("listening");
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Nie udało się połączyć z usługą głosową.";
      store.setError(msg);
      store.setSession(null);
      setOrb(e instanceof ApiError && e.code === "offline" ? "offline" : "error");
    }
  }, [conversation, store, setOrb]);

  const stop = useCallback(async () => {
    const { sessionId, startedAt } = useVoiceStore.getState();
    const providerId = conversation.getId?.();
    await conversation.endSession();
    if (sessionId) {
      await api(`/v1/voice/sessions/${sessionId}/end`, { method: "POST", body: { duration_seconds: startedAt ? Math.round((Date.now() - startedAt) / 1000) : undefined, ...(providerId ? { provider_conversation_id: providerId } : {}) } }).catch(() => undefined);
    }
    store.setSession(null);
    setOrb("idle");
  }, [conversation, store, setOrb]);

  const value = useMemo<VeroVoice>(() => ({
    status: conversation.status as VeroVoice["status"],
    isSpeaking: conversation.isSpeaking,
    isMuted: conversation.isMuted,
    start,
    stop,
    setMuted: (m) => conversation.setMuted(m),
    sendText: (t) => conversation.sendUserMessage(t),
  }), [conversation, start, stop]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function VeroVoiceProvider({ children }: { children: React.ReactNode }) {
  const add = useVoiceStore((s) => s.add);
  const setOrb = useUi((s) => s.setOrb);
  return (
    <ConversationProvider
      clientTools={clientTools}
      onMessage={(m: { source?: string; message?: string }) => {
        if (m?.message) add({ role: m.source === "user" ? "user" : "assistant", text: m.message });
      }}
      onModeChange={(m: { mode?: string }) => setOrb(m?.mode === "speaking" ? "speaking" : "listening")}
      onDisconnect={() => setOrb("idle")}
      onError={() => { useVoiceStore.getState().setError("Połączenie głosowe zostało przerwane. Możesz wznowić rozmowę lub przejść do czatu."); setOrb("error"); }}
    >
      <Inner>{children}</Inner>
    </ConversationProvider>
  );
}

export function useVero(): VeroVoice {
  const v = useContext(Ctx);
  if (!v) throw new Error("useVero poza VeroVoiceProvider");
  return v;
}
