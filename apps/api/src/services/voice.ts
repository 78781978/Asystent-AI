/**
 * VoiceProvider — adapter ElevenLabs Agents (spec §42).
 * Backend pobiera KRÓTKOTRWAŁY token rozmowy (WebRTC) dla prywatnego agenta; klucz API nigdy nie trafia do klienta.
 * Sesja jest powiązana z user/workspace/device w tabeli voice_sessions.
 *
 * Status weryfikacji: endpointy ElevenLabs zgodne z dokumentacją (2026-11), NIEZWERYFIKOWANE na żywo (brak klucza).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "../config.js";

export interface VoiceTokenResult { token: string; agentId: string; serverLocation: string }

export interface VoiceProvider {
  readonly name: string;
  readonly configured: boolean;
  createConversationToken(args: { userId: string }): Promise<VoiceTokenResult>;
  verifyWebhook(rawBody: string, signatureHeader: string | undefined, now?: Date): boolean;
}

export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = "elevenlabs";
  constructor(private config: AppConfig, private fetchImpl: typeof fetch = fetch) {}

  get configured(): boolean {
    return this.config.voiceConfigured;
  }

  async createConversationToken(_args: { userId: string }): Promise<VoiceTokenResult> {
    if (!this.configured) throw new Error("voice_not_configured");
    const url = `${this.config.ELEVENLABS_API_BASE}/v1/convai/conversation/token?agent_id=${encodeURIComponent(this.config.ELEVENLABS_AGENT_ID!)}`;
    const res = await this.fetchImpl(url, { headers: { "xi-api-key": this.config.ELEVENLABS_API_KEY! }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`elevenlabs_token_failed_${res.status}`);
    const body = (await res.json()) as { token?: string };
    if (!body.token) throw new Error("elevenlabs_token_missing");
    return { token: body.token, agentId: this.config.ELEVENLABS_AGENT_ID!, serverLocation: this.config.ELEVENLABS_SERVER_LOCATION };
  }

  /**
   * Weryfikacja podpisu webhooka ElevenLabs: nagłówek "ElevenLabs-Signature: t=<unix>,v0=<hex hmac sha256 of `${t}.${body}`>".
   * Ochrona replay: odrzucamy podpisy starsze niż 30 minut.
   */
  verifyWebhook(rawBody: string, signatureHeader: string | undefined, now = new Date()): boolean {
    return verifyElevenLabsSignature(this.config.ELEVENLABS_WEBHOOK_SECRET, rawBody, signatureHeader, now);
  }
}

export function verifyElevenLabsSignature(secret: string | undefined, rawBody: string, header: string | undefined, now = new Date()): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const v0 = parts.v0;
  if (!Number.isFinite(t) || !v0) return false;
  if (Math.abs(now.getTime() / 1000 - t) > 30 * 60) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(v0, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
